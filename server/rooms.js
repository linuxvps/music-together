import { randomBytes, randomInt } from 'node:crypto';
import { countsAsPlayed } from '../public/js/format.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const MAX_LISTENERS = 10;
export const IDLE_MS = 10 * 60_000; // a room with nobody connected is deleted after this
export const MAX_AGE_MS = 12 * 3600_000; // and every room after this, whatever happens
export const MAX_FILE = 60 * 1024 * 1024;
export const ROOM_QUOTA = 1024 ** 3;
export const END_GRACE_MS = 1500; // the server timer advances only if no client reported `ended` by then
const MAX_CHAT = 500;
const MAX_COVER = 300_000;
const REACTIONS = new Set(['❤️', '🔥', '😍', '🎶', '😂']);
const RATE = { burst: 5, perSec: 5 }; // token bucket: one for chat/react, one for control
const CONTROLS = new Set(['toggle', 'pause', 'resume', 'next', 'prev', 'play', 'seek', 'shuffle', 'repeat', 'remove', 'move', 'clear']);

export const ROOM_ID = new RegExp(`^[${ALPHABET}]{6}$`);
export const FILE_ID = /^[0-9a-f]{16}$/;
const newRoomId = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const cleanName = (n) => clean(n, 24) || 'Guest';
const shuffled = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/**
 * In-memory room hub, and the single source of truth for each room's queue and playback clock.
 * A "client" is any object with `send(obj)`; the hub attaches {id, room, role, name, token} to it.
 * Pure logic (injectable clock and timers) so it can be unit-tested without sockets.
 * Files live outside: index.js stores them, the hub only books them (`reserve`, `stored`) and asks
 * for them to be deleted through `onDelete(roomId, fileId?)` (no fileId = the whole room).
 */
export class RoomHub {
  constructor({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, idleMs = IDLE_MS, maxAgeMs = MAX_AGE_MS, onDelete = () => {} } = {}) {
    Object.assign(this, { rooms: new Map(), now, setTimer, clearTimer, idleMs, maxAgeMs, onDelete, seq: 0 });
  }

  handle(client, msg) {
    if (!msg || typeof msg !== 'object') return;
    client.id ??= `p${++this.seq}`;
    switch (msg.t) {
      case 'create': return this.#create(client, msg);
      case 'join': return this.#join(client, msg);
      case 'chat': return this.#chat(client, msg);
      case 'react': return this.#react(client, msg);
      case 'control': return this.#control(client, msg);
      case 'add': return this.#add(client, msg);
      case 'ended': return this.#reportEnded(client, msg);
      // Clock sync: the client measures its offset from the server clock with these.
      case 'ping': return Number.isFinite(msg.c) && client.send({ t: 'pong', c: msg.c, s: this.now() });
      case 'leave': return this.disconnect(client);
      default: client.send({ t: 'error', code: 'bad-type' });
    }
  }

  /** Any member leaving (the host included) never stops the room; only an empty room expires. */
  disconnect(client) {
    const room = this.rooms.get(client.room);
    client.room = null;
    if (!room || room.members.get(client.id) !== client) return;
    room.members.delete(client.id);
    if (room.host === client) room.host = null;
    this.#people(room);
    if (!room.members.size) room.idleTimer = this.setTimer(() => this.#delete(room, 'expired'), this.idleMs);
  }

  /* ---------- files: booked here, stored by index.js ---------- */
  reserve(room, bytes) {
    if (!(bytes > 0 && bytes <= MAX_FILE) || room.bytes + bytes > ROOM_QUOTA) return false;
    room.bytes += bytes;
    return true;
  }
  release(room, bytes) { room.bytes -= bytes; }
  stored(room, id, bytes, type) { room.files.set(id, { bytes, type }); }

  /* ---------- membership ---------- */
  #create(client, { name, room: roomId, hostKey }) {
    if (client.room) return client.send({ t: 'error', code: 'already-in-room' });
    let room = roomId && this.rooms.get(roomId);
    if (room) {
      // Host reclaiming its room after reload / network drop.
      if (room.hostKey !== hostKey) return client.send({ t: 'error', code: 'bad-host-key' });
      const old = room.host;
      if (old) { old.send({ t: 'closed', reason: 'replaced' }); this.disconnect(old); }
    } else {
      // Rooms live in memory: after a server restart the host recreates its room under the same id, so the invite link keeps working.
      const reuse = typeof roomId === 'string' && ROOM_ID.test(roomId);
      let id = reuse ? roomId : null;
      while (!id || (!reuse && this.rooms.has(id))) id = newRoomId();
      const key = typeof hostKey === 'string' && /^[0-9a-f]{32}$/.test(hostKey) ? hostKey : randomBytes(16).toString('hex');
      room = {
        id, inst: randomBytes(4).toString('hex'), hostKey: key, host: null, hostName: '', members: new Map(), tokens: new Set(),
        files: new Map(), bytes: 0, tracks: [], covers: new Map(), order: [], played: new Set(), shuffle: false, repeat: 'off', finished: false,
        play: { trackId: null, epoch: 0, startedAt: 0, paused: true, pausedPos: 0, durationMs: 0 },
      };
      room.maxTimer = this.setTimer(() => this.#delete(room, 'expired'), this.maxAgeMs);
      this.rooms.set(id, room);
    }
    room.host = client;
    room.hostName = cleanName(name);
    this.#enter(room, client, 'host', room.hostName);
    client.send({ t: 'created', hostKey: room.hostKey, ...this.#welcome(room, client) });
  }

  #join(client, { room: roomId, name }) {
    if (client.room) return client.send({ t: 'error', code: 'already-in-room' });
    const room = this.rooms.get(String(roomId ?? '').toLowerCase());
    if (!room) return client.send({ t: 'error', code: 'no-room' });
    if ([...room.members.values()].filter((m) => m.role === 'listener').length >= MAX_LISTENERS) return client.send({ t: 'error', code: 'full' });
    this.#enter(room, client, 'listener', cleanName(name));
    client.send({ t: 'joined', ...this.#welcome(room, client) });
  }

  #enter(room, client, role, name) {
    this.clearTimer(room.idleTimer);
    room.idleTimer = null;
    // A per-member random token: uploads and downloads of this room's files need it.
    Object.assign(client, { room: room.id, role, name, token: randomBytes(16).toString('hex') });
    room.tokens.add(client.token);
    room.members.set(client.id, client);
    this.#people(room);
  }

  #welcome(room, client) {
    return { room: room.id, inst: room.inst, peerId: client.id, token: client.token, host: room.hostName,
      people: this.#peopleList(room), covers: Object.fromEntries(room.covers), ...this.state(room) };
  }

  #peopleList(room) { return [...room.members.values()].map((m) => ({ id: m.id, name: m.name, host: m === room.host })); }
  #people(room) { this.#toAll(room, { t: 'people', list: this.#peopleList(room) }); }

  #delete(room, reason) {
    if (this.rooms.get(room.id) !== room) return;
    for (const t of [room.idleTimer, room.maxTimer, room.endTimer]) this.clearTimer(t);
    this.#toAll(room, { t: 'closed', reason });
    for (const m of room.members.values()) m.room = null;
    this.rooms.delete(room.id);
    this.onDelete(room.id);
  }

  /* ---------- chat ---------- */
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

  /* ---------- playback: every member has equal control ---------- */
  #pos(room) { const p = room.play; return p.paused ? p.pausedPos : (this.now() - p.startedAt) / 1000; }
  #order(room) { return room.shuffle ? room.order : room.tracks.map((t) => t.id); }
  #track(room, id) { return room.tracks.find((t) => t.id === id); }

  /** Everything a client needs to render and play: the clock state and the queue with played/current/upcoming. */
  state(room) {
    const cur = room.finished ? null : room.play.trackId;
    const stateOf = (id) => (id === cur ? 'current' : room.played.has(id) ? 'played' : 'upcoming');
    const o = this.#order(room), i = o.indexOf(room.play.trackId);
    const next = room.repeat === 'one' ? null : o[i + 1] ?? (room.repeat === 'all' ? o[0] : null);
    return {
      play: { ...room.play },
      queue: { items: room.tracks.map((t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.durationMs / 1000, by: t.by, state: stateOf(t.id) })),
        order: o, next: next ?? null, shuffle: room.shuffle, repeat: room.repeat },
    };
  }

  #sync(room) { this.#toAll(room, { t: 'sync', ...this.state(room) }); }

  /** A new play epoch: anything that changes the timeline bumps it, so stale `ended` reports are ignored. */
  #set(room, patch) {
    room.play = { ...room.play, ...patch, epoch: room.play.epoch + 1 };
    this.clearTimer(room.endTimer);
    room.endTimer = null;
    const p = room.play;
    if (p.trackId && !p.paused && p.durationMs) {
      const epoch = p.epoch;
      room.endTimer = this.setTimer(() => { if (this.#ended(room, p.trackId, epoch)) this.#sync(room); },
        Math.max(0, p.startedAt + p.durationMs + END_GRACE_MS - this.now()));
    }
  }

  #start(room, id, pos = 0) {
    const t = this.#track(room, id);
    if (!t) return;
    const p = room.play;
    if (p.trackId && p.trackId !== id && !room.finished && countsAsPlayed(this.#pos(room), p.durationMs / 1000)) room.played.add(p.trackId);
    room.finished = false;
    this.#set(room, { trackId: id, startedAt: this.now() - pos * 1000, paused: false, pausedPos: 0, durationMs: t.durationMs });
  }

  #stop(room) {
    room.finished = false;
    this.#set(room, { trackId: null, paused: true, pausedPos: 0, durationMs: 0 });
  }

  /** Advances once per track per epoch, whoever reports it first (a client or the server timer). */
  #ended(room, id, epoch) {
    const p = room.play;
    if (id !== p.trackId || epoch !== p.epoch || p.paused || this.#pos(room) < 1) return false;
    room.played.add(id);
    if (room.repeat === 'one') this.#start(room, id); else this.#next(room, true);
    return true;
  }

  #next(room, auto = false) {
    const o = this.#order(room);
    if (!o.length) return;
    const i = o.indexOf(room.play.trackId) + 1;
    if (i < o.length) return this.#start(room, o[i]);
    // Ran out with repeat off: the last song is played, nothing is current, and a newly added song starts at once.
    if (auto && room.repeat === 'off') { room.finished = true; return this.#set(room, { paused: true, pausedPos: 0 }); }
    // A new cycle starts: everything is up next again.
    if (room.shuffle) room.order = shuffled(room.tracks.map((t) => t.id));
    this.#start(room, this.#order(room)[0]);
    room.played.clear();
  }

  #reportEnded(client, { id, epoch }) {
    const room = this.rooms.get(client.room);
    if (room && this.#ended(room, id, epoch)) this.#sync(room);
  }

  #control(client, { data }) {
    const room = this.rooms.get(client.room);
    const a = data?.a;
    if (!room || !CONTROLS.has(a) || !this.#allow(client, 'ctlBucket')) return;
    const p = room.play, id = typeof data.id === 'string' ? data.id : '', t = Number(data.t);
    const did = (extra = {}) => this.#toAll(room, { t: 'did', name: client.name, a, ...extra });
    if (a === 'toggle' || a === 'pause' || a === 'resume') {
      const pause = a === 'pause' || (a === 'toggle' && p.trackId && !p.paused && !room.finished);
      if (pause) {
        if (!p.trackId || p.paused) return;
        this.#set(room, { paused: true, pausedPos: Math.min(this.#pos(room), p.durationMs ? p.durationMs / 1000 : Infinity) });
      } else if (!p.trackId) {
        const first = this.#order(room)[0];
        if (!first) return;
        this.#start(room, first);
      } else {
        if (!p.paused) return;
        room.finished = false;
        this.#set(room, { paused: false, startedAt: this.now() - p.pausedPos * 1000 });
      }
      did({ a: pause ? 'pause' : 'resume' });
    } else if (a === 'next') {
      if (!room.tracks.length) return;
      this.#next(room);
      did();
    } else if (a === 'prev') {
      if (!room.tracks.length) return;
      if (p.trackId && this.#pos(room) > 3) this.#set(room, p.paused ? { pausedPos: 0 } : { startedAt: this.now() });
      else { const o = this.#order(room); this.#start(room, o[(Math.max(0, o.indexOf(p.trackId)) - 1 + o.length) % o.length]); }
      did();
    } else if (a === 'play') {
      const tr = this.#track(room, id);
      if (!tr) return;
      this.#start(room, id);
      did({ title: tr.title });
    } else if (a === 'seek') {
      if (!p.trackId || !Number.isFinite(t)) return;
      const s = Math.min(Math.max(t, 0), p.durationMs ? p.durationMs / 1000 : Infinity);
      this.#set(room, p.paused ? { pausedPos: s } : { startedAt: this.now() - s * 1000 });
      did({ t: s });
    } else if (a === 'shuffle') {
      room.shuffle = !room.shuffle;
      if (room.shuffle) room.order = [p.trackId, ...shuffled(room.tracks.map((x) => x.id).filter((x) => x !== p.trackId))].filter(Boolean);
      did({ on: room.shuffle });
    } else if (a === 'repeat') {
      room.repeat = { off: 'all', all: 'one', one: 'off' }[room.repeat];
      did({ mode: room.repeat });
    } else if (a === 'move') {
      const i = room.tracks.findIndex((x) => x.id === id);
      if (i < 0 || !Number.isFinite(t)) return;
      const [tr] = room.tracks.splice(i, 1);
      room.tracks.splice(Math.min(Math.max(Math.round(t), 0), room.tracks.length), 0, tr);
    } else if (a === 'remove') {
      const tr = this.#track(room, id);
      if (!tr) return;
      if (id === p.trackId) {
        const o = this.#order(room), nextId = o.slice(o.indexOf(id) + 1).find((x) => x !== id), wasPaused = p.paused;
        if (nextId && !room.finished) { this.#start(room, nextId); if (wasPaused) this.#set(room, { paused: true, pausedPos: 0 }); } else this.#stop(room);
      }
      this.#forget(room, [id]);
      did({ title: tr.title });
    } else if (a === 'clear') {
      this.#stop(room);
      this.#forget(room, room.tracks.map((x) => x.id));
      did();
    }
    this.#sync(room);
  }

  /** Drops tracks and deletes their files. */
  #forget(room, ids) {
    for (const id of ids) {
      room.tracks = room.tracks.filter((x) => x.id !== id);
      room.order = room.order.filter((x) => x !== id);
      room.played.delete(id);
      room.covers.delete(id);
      const f = room.files.get(id);
      if (f) { room.files.delete(id); room.bytes -= f.bytes; this.onDelete(room.id, id); }
    }
  }

  /** An uploaded file joins the queue with its tags. Duration comes from the uploader, clamped to [1 s, 2 h] (0 = unknown). */
  #add(client, msg) {
    const room = this.rooms.get(client.room);
    const id = String(msg.id ?? '');
    if (!room || !room.files.has(id) || this.#track(room, id)) return;
    const d = Number(msg.duration);
    const tr = { id, title: clean(msg.title, 200) || 'Untitled', artist: clean(msg.artist, 200), album: clean(msg.album, 200),
      durationMs: d > 0 ? Math.round(Math.min(Math.max(d, 1), 7200) * 1000) : 0, by: client.name };
    room.tracks.push(tr);
    if (typeof msg.cover === 'string' && msg.cover.length <= MAX_COVER && /^data:image\/(jpeg|png);base64,[\w+/=]+$/.test(msg.cover)) {
      room.covers.set(id, msg.cover);
      this.#toAll(room, { t: 'cover', id, cover: msg.cover });
    }
    if (room.shuffle) { const at = room.order.indexOf(room.play.trackId) + 1; room.order.splice(at + Math.floor(Math.random() * (room.order.length - at + 1)), 0, id); }
    this.#toAll(room, { t: 'did', name: client.name, a: 'add', title: tr.title });
    // Nothing playing (empty queue, or it ran out): the new song starts for everyone.
    if (!room.play.trackId || room.finished) this.#start(room, id);
    this.#sync(room);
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

  #toAll(room, msg) { for (const m of room.members.values()) m.send(msg); }
}
