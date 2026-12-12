import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomHub, MAX_LISTENERS, HOST_GRACE_MS } from '../server/rooms.js';

function setup() {
  let t = 0;
  const timers = [];
  const hub = new RoomHub({
    now: () => t,
    setTimer: (fn, ms) => { const h = { fn, at: t + ms }; timers.push(h); return h; },
    clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = (ms) => { t += ms; for (const h of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
  const client = () => { const c = { inbox: [], send: (m) => c.inbox.push(m) }; c.last = (type) => c.inbox.filter((m) => m.t === type).at(-1); return c; };
  return { hub, client, advance };
}

function room(s) {
  const host = s.client();
  s.hub.handle(host, { t: 'create', name: 'Nima' });
  const { room: id, hostKey } = host.last('created');
  return { host, id, hostKey };
}

test('host creates a room with a 6-char id and a secret key', () => {
  const s = setup();
  const { host, id, hostKey } = room(s);
  assert.match(id, /^[a-z2-9]{6}$/);
  assert.equal(hostKey.length, 32);
  assert.equal(host.role, 'host');
});

test('listener joins, host is told, and both get the count', () => {
  const s = setup();
  const { host, id } = room(s);
  const l = s.client();
  s.hub.handle(l, { t: 'join', room: id.toUpperCase(), name: 'Sara' });
  assert.equal(l.last('joined').host, 'Nima');
  assert.deepEqual(host.last('peer-joined'), { t: 'peer-joined', peerId: l.id, name: 'Sara' });
  assert.equal(host.last('count').n, 1);
  assert.equal(l.last('count').n, 1);
});

test('joining an unknown room errors', () => {
  const s = setup();
  const l = s.client();
  s.hub.handle(l, { t: 'join', room: 'zzzzzz', name: 'x' });
  assert.equal(l.last('error').code, 'no-room');
});

test(`room is capped at ${MAX_LISTENERS} listeners`, () => {
  const s = setup();
  const { id } = room(s);
  for (let i = 0; i < MAX_LISTENERS; i++) s.hub.handle(s.client(), { t: 'join', room: id, name: `l${i}` });
  const extra = s.client();
  s.hub.handle(extra, { t: 'join', room: id, name: 'late' });
  assert.equal(extra.last('error').code, 'full');
});

test('signals only flow between host and listeners', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client(), b = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.handle(b, { t: 'join', room: id, name: 'b' });
  s.hub.handle(host, { t: 'signal', to: a.id, data: { sdp: 1 } });
  assert.deepEqual(a.last('signal'), { t: 'signal', from: host.id, data: { sdp: 1 } });
  assert.equal(b.last('signal'), undefined);
  // A listener cannot target another listener; its signal always goes to the host.
  s.hub.handle(a, { t: 'signal', to: b.id, data: { x: 1 } });
  assert.equal(b.last('signal'), undefined);
  assert.equal(host.last('signal').from, a.id);
});

test('only the host can broadcast; track/pos are cached for late joiners', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.handle(a, { t: 'broadcast', kind: 'track', data: { title: 'fake' } });
  s.hub.handle(host, { t: 'broadcast', kind: 'track', data: { title: 'Gole Sangam' } });
  assert.equal(a.last('state').data.title, 'Gole Sangam');
  const late = s.client();
  s.hub.handle(late, { t: 'join', room: id, name: 'late' });
  assert.equal(late.last('joined').snapshot.track.title, 'Gole Sangam');
});

test('chat is trimmed, capped and rate limited; reactions are whitelisted', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.handle(a, { t: 'chat', text: `  ${'x'.repeat(600)}  ` });
  assert.equal(host.last('chat').text.length, 500);
  for (let i = 0; i < 10; i++) s.hub.handle(a, { t: 'chat', text: `m${i}` });
  assert.equal(host.inbox.filter((m) => m.t === 'chat').length, 5); // burst of 5
  s.advance(1000);
  s.hub.handle(a, { t: 'react', emoji: '❤️' });
  s.hub.handle(a, { t: 'react', emoji: '<script>' });
  assert.equal(host.inbox.filter((m) => m.t === 'react').length, 1);
});

test('host can reclaim the room within the grace period', () => {
  const s = setup();
  const { host, id, hostKey } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.disconnect(host);
  assert.ok(a.last('host-away'));
  s.advance(HOST_GRACE_MS - 1);
  const host2 = s.client();
  s.hub.handle(host2, { t: 'create', name: 'Nima', room: id, hostKey: 'wrong' });
  assert.equal(host2.last('error').code, 'bad-host-key');
  const host3 = s.client();
  s.hub.handle(host3, { t: 'create', name: 'Nima', room: id, hostKey });
  assert.equal(host3.last('created').room, id);
  assert.deepEqual(host3.last('created').peers, [{ peerId: a.id, name: 'a' }]);
  assert.ok(a.last('host-back'));
  s.advance(10 * HOST_GRACE_MS);
  assert.equal(a.last('closed'), undefined);
});

test('room closes when the host stays away past the grace period', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.disconnect(host);
  s.advance(HOST_GRACE_MS);
  assert.equal(a.last('closed').reason, 'host-left');
  const b = s.client();
  s.hub.handle(b, { t: 'join', room: id, name: 'b' });
  assert.equal(b.last('error').code, 'no-room');
});

test('listener leaving notifies the host', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.disconnect(a);
  assert.equal(host.last('peer-left').peerId, a.id);
  assert.equal(host.last('count').n, 0);
});

test('names are cleaned and defaulted', () => {
  const s = setup();
  const { id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: '\u0007   ' });
  assert.equal(a.name, 'Guest');
});

test('control goes listener -> host only, and is rate limited', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client(), b = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'Sara' });
  s.hub.handle(b, { t: 'join', room: id, name: 'b' });
  s.hub.handle(a, { t: 'control', data: { a: 'next' } });
  assert.deepEqual(host.last('control'), { t: 'control', from: a.id, name: 'Sara', data: { a: 'next' } });
  assert.equal(b.last('control'), undefined);
  s.hub.handle(host, { t: 'control', data: { a: 'next' } });
  assert.equal(host.inbox.filter((m) => m.t === 'control').length, 1); // the host's own control is dropped
  s.hub.handle(s.client(), { t: 'control', data: { a: 'next' } }); // room-less sender
  for (let i = 0; i < 10; i++) s.hub.handle(a, { t: 'control', data: { a: 'toggle' } });
  assert.equal(host.inbox.filter((m) => m.t === 'control').length, 5); // burst of 5
  // Control has its own bucket: a burst of skips doesn't mute her chat.
  s.hub.handle(a, { t: 'chat', text: 'hi' });
  assert.equal(host.last('chat').text, 'hi');
});

test('control junk is dropped; only {a, id, t} of the right types is relayed', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'Sara' });
  s.hub.handle(a, { t: 'control', data: { a: 'rm -rf' } });
  s.hub.handle(a, { t: 'control', data: 'next' });
  s.hub.handle(a, { t: 'control' });
  assert.equal(host.last('control'), undefined);
  s.hub.handle(a, { t: 'control', data: { a: 'play', id: 'x'.repeat(65), t: 'NaN', blob: 'y'.repeat(1000) } });
  assert.deepEqual(host.last('control').data, { a: 'play' });
  s.hub.handle(a, { t: 'control', data: { a: 'seek', t: 83.5, id: 'abc' } });
  assert.deepEqual(host.last('control').data, { a: 'seek', id: 'abc', t: 83.5 });
});

test('queue is cached for late joiners', () => {
  const s = setup();
  const { host, id } = room(s);
  s.hub.handle(host, { t: 'broadcast', kind: 'queue', data: { items: [{ id: 'x', state: 'played' }] } });
  const late = s.client();
  s.hub.handle(late, { t: 'join', room: id, name: 'late' });
  assert.equal(late.last('joined').snapshot.queue.items[0].state, 'played');
});

test('after a server restart the host recreates its room under the same id and key', () => {
  const { id, hostKey } = room(setup());
  const s = setup(); // a fresh hub: the old room is forgotten
  const host = s.client();
  s.hub.handle(host, { t: 'create', name: 'Nima', room: id, hostKey });
  assert.equal(host.last('created').room, id);
  assert.equal(host.last('created').hostKey, hostKey);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  assert.ok(a.last('joined'));
});

test('a recreated room with a malformed hostKey or room id gets fresh values', () => {
  const s = setup();
  const h1 = s.client();
  s.hub.handle(h1, { t: 'create', name: 'Nima', room: 'abcdef', hostKey: 'not-a-key' });
  assert.equal(h1.last('created').room, 'abcdef');
  assert.match(h1.last('created').hostKey, /^[0-9a-f]{32}$/);
  assert.notEqual(h1.last('created').hostKey, 'not-a-key');
  const h2 = s.client();
  s.hub.handle(h2, { t: 'create', name: 'Nima', room: 'ABC!!!', hostKey: 'x' });
  assert.match(h2.last('created').room, /^[a-z2-9]{6}$/);
  assert.notEqual(h2.last('created').room, 'ABC!!!');
});
