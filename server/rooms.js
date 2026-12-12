import { randomBytes, randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const MAX_LISTENERS = 10;
export const HOST_GRACE_MS = 60_000;
const MAX_CHAT = 500;
const REACTIONS = new Set(['❤️', '🔥', '😍', '🎶', '😂']);
const CACHED_KINDS = new Set(['track', 'pos', 'queue']);
const RATE = { burst: 5, perSec: 5 }; // token bucket: one for chat/react, one for control
const CONTROLS = new Set(['toggle', 'next', 'prev', 'play', 'seek']);

const ROOM_ID = new RegExp(`^[${ALPHABET}]{6}$`);
const newRoomId = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) || 'Guest';

/**
 * In-memory room hub. A "client" is any object with `send(obj)`; the hub
 * attaches {id, room, role, name} to it. Pure logic so it can be unit-tested
 * without sockets.
 */
export class RoomHub {
  constructor({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    this.rooms = new Map();
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.seq = 0;
  }

  handle(client, msg) {
    if (!msg || typeof msg !== 'object') return;
    client.id ??= `p${++this.seq}`;
    switch (msg.t) {
      case 'create': return this.#create(client, msg);
      case 'join': return this.#join(client, msg);
      case 'signal': return this.#signal(client, msg);
      case 'broadcast': return this.#broadcast(client, msg);
      case 'chat': return this.#chat(client, msg);
      case 'react': return this.#react(client, msg);
      case 'control': return this.#control(client, msg);
      case 'leave': return this.disconnect(client);
      default: client.send({ t: 'error', code: 'bad-type' });
    }
  }

  disconnect(client) {
    const room = this.rooms.get(client.room);
    if (!room) return;
    if (client.role === 'host' && room.host === client) {
      room.host = null;
      this.#toListeners(room, { t: 'host-away' });
      room.awayTimer = this.setTimer(() => this.#close(room), HOST_GRACE_MS);
    } else if (room.listeners.get(client.id) === client) {
      room.listeners.delete(client.id);
      room.host?.send({ t: 'peer-left', peerId: client.id });
      this.#toAll(room, { t: 'count', n: room.listeners.size });
    }
    client.room = null;
  }

  #create(client, { name, room: roomId, hostKey }) {
    if (client.room) return client.send({ t: 'error', code: 'already-in-room' });
    let room = roomId && this.rooms.get(roomId);
    if (room) {
      // Host reclaiming its room after reload / network drop.
      if (room.hostKey !== hostKey) return client.send({ t: 'error', code: 'bad-host-key' });
      room.host?.send({ t: 'closed', reason: 'replaced' });
      if (room.host) room.host.room = null;
      this.clearTimer(room.awayTimer);
    } else {
      // Rooms live in memory: after a server restart the host recreates its room under the same id, so the invite link keeps working.
      const reuse = typeof roomId === 'string' && ROOM_ID.test(roomId);
      let id = reuse ? roomId : null;
      while (!id || (!reuse && this.rooms.has(id))) id = newRoomId();
      const key = typeof hostKey === 'string' && /^[0-9a-f]{32}$/.test(hostKey) ? hostKey : randomBytes(16).toString('hex');
      room = { id, hostKey: key, host: null, hostName: '', listeners: new Map(), snapshot: {} };
      this.rooms.set(id, room);
    }
    room.host = client;
    room.hostName = cleanName(name);
    Object.assign(client, { room: room.id, role: 'host', name: room.hostName });
    client.send({ t: 'created', room: room.id, hostKey: room.hostKey, peerId: client.id,
      peers: [...room.listeners.values()].map((l) => ({ peerId: l.id, name: l.name })) });
    this.#toListeners(room, { t: 'host-back', host: room.hostName });
  }

  #join(client, { room: roomId, name }) {
    if (client.room) return client.send({ t: 'error', code: 'already-in-room' });
    const room = this.rooms.get(String(roomId ?? '').toLowerCase());
    if (!room) return client.send({ t: 'error', code: 'no-room' });
    if (room.listeners.size >= MAX_LISTENERS) return client.send({ t: 'error', code: 'full' });
    Object.assign(client, { room: room.id, role: 'listener', name: cleanName(name) });
    room.listeners.set(client.id, client);
    client.send({ t: 'joined', room: room.id, peerId: client.id, host: room.hostName,
      hostOnline: !!room.host, snapshot: room.snapshot });
    room.host?.send({ t: 'peer-joined', peerId: client.id, name: client.name });
    this.#toAll(room, { t: 'count', n: room.listeners.size });
  }

  #signal(client, { to, data }) {
    const room = this.rooms.get(client.room);
    if (!room) return;
    // Only host <-> listener; listeners never talk to each other.
    const target = client.role === 'host' ? room.listeners.get(to) : room.host;
    target?.send({ t: 'signal', from: client.id, data });
  }

  #broadcast(client, { kind, data }) {
    const room = this.rooms.get(client.room);
    if (!room || room.host !== client || typeof kind !== 'string') return;
    if (CACHED_KINDS.has(kind)) room.snapshot[kind] = data;
    this.#toListeners(room, { t: 'state', kind, data });
  }

  #chat(client, { text }) {
    const room = this.rooms.get(client.room);
    const t = String(text ?? '').trim().slice(0, MAX_CHAT);
    if (!room || !t || !this.#allow(client)) return;
    this.#toAll(room, { t: 'chat', from: client.id, name: client.name, host: client.role === 'host', text: t, at: this.now() });
  }

  #react(client, { emoji }) {
    const room = this.rooms.get(client.room);
    if (!room || !REACTIONS.has(emoji) || !this.#allow(client)) return;
    this.#toAll(room, { t: 'react', from: client.id, name: client.name, emoji });
  }

  /** Listener -> host playback command; the host validates and applies it. */
  #control(client, { data }) {
    const room = this.rooms.get(client.room);
    if (!room?.host || client.role !== 'listener' || !CONTROLS.has(data?.a)) return;
    // Relay only known fields, so the host never gets junk of arbitrary shape or size.
    const clean = { a: data.a };
    if (typeof data.id === 'string' && data.id.length <= 64) clean.id = data.id;
    if (Number.isFinite(data.t)) clean.t = data.t;
    if (!this.#allow(client, 'ctlBucket')) return;
    room.host.send({ t: 'control', from: client.id, name: client.name, data: clean });
  }

  #allow(client, key = 'bucket') {
    const now = this.now();
    const b = (client[key] ??= { tokens: RATE.burst, at: now });
    b.tokens = Math.min(RATE.burst, b.tokens + ((now - b.at) / 1000) * RATE.perSec);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  #close(room) {
    this.#toListeners(room, { t: 'closed', reason: 'host-left' });
    for (const l of room.listeners.values()) l.room = null;
    this.rooms.delete(room.id);
  }

  #toListeners(room, msg) { for (const l of room.listeners.values()) l.send(msg); }
  #toAll(room, msg) { room.host?.send(msg); this.#toListeners(room, msg); }
}
