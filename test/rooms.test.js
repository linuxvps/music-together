import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomHub, MAX_LISTENERS, IDLE_MS, MAX_AGE_MS, END_GRACE_MS, ROOM_QUOTA, MAX_FILE } from '../server/rooms.js';

function setup() {
  let t = 1_000_000;
  const timers = [], deleted = [];
  const hub = new RoomHub({
    now: () => t,
    setTimer: (fn, ms) => { const h = { fn, at: t + ms }; timers.push(h); return h; },
    clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
    onDelete: (room, file) => deleted.push(file ? `${room}/${file}` : room),
  });
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      t = Math.max(t, due.at);
      timers.splice(timers.indexOf(due), 1);
      due.fn();
    }
    t = end;
  };
  const client = () => { const c = { inbox: [], send: (m) => c.inbox.push(m) }; c.last = (type) => c.inbox.filter((m) => m.t === type).at(-1); return c; };
  return { hub, client, advance, deleted, now: () => t };
}

function room(s) {
  const host = s.client();
  s.hub.handle(host, { t: 'create', name: 'Nima' });
  const { room: id, hostKey } = host.last('created');
  return { host, id, hostKey, room: s.hub.rooms.get(id) };
}

/** A room with host + Sara and tracks of the given lengths (seconds), uploaded and added by the host. */
function withTracks(s, durations) {
  const r = room(s);
  const sara = s.client();
  s.hub.handle(sara, { t: 'join', room: r.id, name: 'Sara' });
  const ids = durations.map((d, i) => {
    const id = `${i}`.padStart(16, 'a');
    s.hub.reserve(r.room, 1000);
    s.hub.stored(r.room, id, 1000, 'audio/mpeg');
    s.hub.handle(r.host, { t: 'add', id, title: `T${i}`, duration: d });
    return id;
  });
  return { ...r, sara, ids };
}
const ctl = (s, c, data) => s.hub.handle(c, { t: 'control', data });
const play = (c) => c.last('sync').play;
const states = (c) => c.last('sync').queue.items.map((x) => x.state);

test('host creates a room with a 6-char id, a secret key and a member token', () => {
  const s = setup();
  const { host, id, hostKey } = room(s);
  assert.match(id, /^[a-z2-9]{6}$/);
  assert.equal(hostKey.length, 32);
  assert.match(host.last('created').token, /^[0-9a-f]{32}$/);
  assert.equal(host.role, 'host');
});

test('listener joins with its own token; everyone gets the people list', () => {
  const s = setup();
  const { host, id, room: r } = room(s);
  const l = s.client();
  s.hub.handle(l, { t: 'join', room: id.toUpperCase(), name: 'Sara' });
  const j = l.last('joined');
  assert.equal(j.host, 'Nima');
  assert.notEqual(j.token, host.last('created').token);
  assert.ok(r.tokens.has(j.token) && r.tokens.has(host.token));
  assert.deepEqual(host.last('people').list.map((p) => [p.name, p.host]), [['Nima', true], ['Sara', false]]);
});

test('joining an unknown room errors; a room is capped at MAX_LISTENERS', () => {
  const s = setup();
  const l = s.client();
  s.hub.handle(l, { t: 'join', room: 'zzzzzz', name: 'x' });
  assert.equal(l.last('error').code, 'no-room');
  const { id } = room(s);
  for (let i = 0; i < MAX_LISTENERS; i++) s.hub.handle(s.client(), { t: 'join', room: id, name: `l${i}` });
  const extra = s.client();
  s.hub.handle(extra, { t: 'join', room: id, name: 'late' });
  assert.equal(extra.last('error').code, 'full');
});

test('chat is trimmed, capped and rate limited; reactions are whitelisted', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.handle(a, { t: 'chat', text: `  ${'x'.repeat(600)}  ` });
  assert.equal(host.last('chat').text.length, 500);
  for (let i = 0; i < 10; i++) s.hub.handle(a, { t: 'chat', text: `m${i}` });
  assert.equal(host.inbox.filter((m) => m.t === 'chat').length, 5);
  s.advance(1000);
  s.hub.handle(a, { t: 'react', emoji: '❤️' });
  s.hub.handle(a, { t: 'react', emoji: '<script>' });
  assert.equal(host.inbox.filter((m) => m.t === 'react').length, 1);
});

test('ping is answered with the server clock', () => {
  const s = setup();
  const c = s.client();
  s.hub.handle(c, { t: 'ping', c: 42 });
  assert.deepEqual(c.last('pong'), { t: 'pong', c: 42, s: s.now() });
});

test('the first added song starts for everyone, with "added by"', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [180, 200]);
  assert.equal(play(sara).trackId, ids[0]);
  assert.equal(play(sara).paused, false);
  assert.equal(play(sara).startedAt, s.now());
  assert.equal(sara.last('sync').queue.items[0].by, 'Nima');
  assert.deepEqual(states(host), ['current', 'upcoming']);
  assert.equal(sara.last('did').a, 'add');
});

test('add needs an uploaded file in this room; duration is clamped to [1 s, 2 h]', () => {
  const s = setup();
  const { host, room: r } = room(s);
  s.hub.handle(host, { t: 'add', id: 'ffffffffffffffff', title: 'x' });
  assert.equal(r.tracks.length, 0);
  for (const [id, d] of [['aaaaaaaaaaaaaaa1', 0.2], ['aaaaaaaaaaaaaaa2', 99999], ['aaaaaaaaaaaaaaa3', 'x']]) {
    s.hub.stored(r, id, 10, 'audio/mpeg');
    s.hub.handle(host, { t: 'add', id, title: 't', duration: d });
  }
  assert.deepEqual(r.tracks.map((t) => t.durationMs), [1000, 7_200_000, 0]);
  s.hub.handle(host, { t: 'add', id: 'aaaaaaaaaaaaaaa1', title: 'dup' });
  assert.equal(r.tracks.length, 3);
});

test('controls from any member: a listener skips and everyone moves; chat logs it', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [180, 200, 220]);
  s.advance(5000); // a skip at 0:05 is not "played"
  ctl(s, sara, { a: 'next' });
  for (const c of [host, sara]) assert.equal(play(c).trackId, ids[1]);
  assert.deepEqual(states(host), ['upcoming', 'current', 'upcoming']);
  assert.deepEqual(host.last('did'), { t: 'did', name: 'Sara', a: 'next' });
  s.advance(100_000); // 1:40 → played
  ctl(s, host, { a: 'next' });
  assert.deepEqual(states(sara), ['upcoming', 'played', 'current']);
});

test('pause, resume and seek move the shared clock', () => {
  const s = setup();
  const { sara, host } = withTracks(s, [180]);
  s.advance(10_000);
  ctl(s, sara, { a: 'toggle' });
  assert.deepEqual([play(host).paused, play(host).pausedPos], [true, 10]);
  assert.equal(host.last('did').a, 'pause');
  s.advance(60_000);
  ctl(s, host, { a: 'resume' });
  assert.equal(play(sara).paused, false);
  assert.equal(play(sara).startedAt, s.now() - 10_000);
  ctl(s, sara, { a: 'seek', t: 999 });
  assert.equal(play(sara).startedAt, s.now() - 180_000); // clamped to the duration
  ctl(s, sara, { a: 'pause' });
  ctl(s, sara, { a: 'pause' }); // already paused: no change
  assert.equal(play(sara).pausedPos, 180);
});

test('ended advances once per track per epoch, however many clients report it', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [180, 200]);
  s.advance(180_000);
  const { epoch } = play(sara);
  s.hub.handle(sara, { t: 'ended', id: ids[0], epoch });
  s.hub.handle(host, { t: 'ended', id: ids[0], epoch });
  assert.equal(play(host).trackId, ids[1]);
  assert.equal(host.inbox.filter((m) => m.t === 'sync').length, 3); // 2 adds + 1 advance
  assert.deepEqual(states(host), ['played', 'current']);
  // A stale report (old epoch, or an id that isn't playing) is ignored.
  s.hub.handle(host, { t: 'ended', id: ids[1], epoch });
  assert.equal(play(host).trackId, ids[1]);
});

test('the server timer advances when no client reports ended, and only after the grace', () => {
  const s = setup();
  const { host, ids } = withTracks(s, [180, 200]);
  s.advance(180_000 + END_GRACE_MS - 1);
  assert.equal(play(host).trackId, ids[0]);
  s.advance(1);
  assert.equal(play(host).trackId, ids[1]);
  // Ran out with repeat off: the last song is played and the room is paused.
  s.advance(200_000 + END_GRACE_MS);
  assert.equal(play(host).paused, true);
  assert.deepEqual(states(host), ['played', 'played']);
  // A seek or pause re-arms the timer: no advance while paused.
  s.advance(10 * 60_000);
  assert.equal(play(host).trackId, ids[1]);
});

test('unknown duration: no timer, only a client ended advances', () => {
  const s = setup();
  const { host, ids } = withTracks(s, [0, 0]);
  s.advance(3600_000);
  assert.equal(play(host).trackId, ids[0]);
  s.hub.handle(host, { t: 'ended', id: ids[0], epoch: play(host).epoch });
  assert.equal(play(host).trackId, ids[1]);
});

test('repeat one replays, repeat all wraps and resets played; shuffle keeps the current song first', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100, 100]);
  ctl(s, sara, { a: 'repeat' });
  assert.equal(host.last('sync').queue.repeat, 'all');
  ctl(s, sara, { a: 'repeat' });
  assert.equal(host.last('sync').queue.repeat, 'one');
  const e0 = play(host).epoch;
  s.advance(100_000 + END_GRACE_MS);
  assert.equal(play(host).trackId, ids[0]);
  assert.ok(play(host).epoch > e0);
  ctl(s, sara, { a: 'repeat' });
  ctl(s, sara, { a: 'repeat' }); // off → all
  ctl(s, host, { a: 'play', id: ids[2] });
  s.advance(100_000 + END_GRACE_MS);
  assert.equal(play(host).trackId, ids[0]);
  assert.deepEqual(states(host), ['current', 'upcoming', 'upcoming']);
  ctl(s, host, { a: 'shuffle' });
  const q = host.last('sync').queue;
  assert.equal(q.shuffle, true);
  assert.equal(q.order[0], ids[0]);
  assert.deepEqual([...q.order].sort(), [...ids].sort());
});

test('a new song while the queue ran out starts at once; prev restarts after 3 s', () => {
  const s = setup();
  const { host, room: r, ids } = withTracks(s, [10]);
  s.advance(10_000 + END_GRACE_MS);
  assert.equal(play(host).paused, true);
  s.hub.stored(r, 'bbbbbbbbbbbbbbbb', 1, 'audio/wav');
  s.hub.handle(host, { t: 'add', id: 'bbbbbbbbbbbbbbbb', title: 'new', duration: 50 });
  assert.equal(play(host).trackId, 'bbbbbbbbbbbbbbbb');
  s.advance(5000);
  ctl(s, host, { a: 'prev' });
  assert.equal(play(host).trackId, 'bbbbbbbbbbbbbbbb');
  assert.equal(play(host).startedAt, s.now());
  ctl(s, host, { a: 'prev' });
  assert.equal(play(host).trackId, ids[0]);
});

test('remove and clear drop the songs and delete their files', () => {
  const s = setup();
  const { host, sara, room: r, ids, id } = withTracks(s, [100, 100, 100]);
  ctl(s, sara, { a: 'remove', id: ids[0] });
  assert.equal(play(host).trackId, ids[1]);
  assert.deepEqual(s.deleted, [`${id}/${ids[0]}`]);
  assert.equal(r.bytes, 2000);
  ctl(s, host, { a: 'move', id: ids[2], t: 0 });
  assert.deepEqual(host.last('sync').queue.items.map((x) => x.id), [ids[2], ids[1]]);
  s.advance(1000);
  ctl(s, host, { a: 'clear' });
  assert.equal(play(host).trackId, null);
  assert.equal(r.tracks.length, 0);
  assert.equal(r.bytes, 0);
  assert.equal(s.deleted.length, 3);
});

test('control junk is ignored and controls are rate limited', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100]);
  const n = host.inbox.length;
  ctl(s, sara, { a: 'rm -rf' });
  s.hub.handle(sara, { t: 'control', data: 'next' });
  ctl(s, sara, { a: 'play', id: 'nope' });
  ctl(s, sara, { a: 'seek', t: 'NaN' });
  assert.equal(host.inbox.length, n);
  for (let i = 0; i < 10; i++) ctl(s, sara, { a: 'next' });
  assert.equal(host.inbox.filter((m) => m.t === 'did' && m.a === 'next').length, 3); // burst of 5, two spent on the bad play/seek above
  s.hub.handle(sara, { t: 'chat', text: 'hi' }); // control has its own bucket
  assert.equal(host.last('chat').text, 'hi');
  assert.ok(ids);
});

test('upload quota: 60 MB a file, 1 GB a room', () => {
  const s = setup();
  const { room: r } = room(s);
  assert.equal(s.hub.reserve(r, MAX_FILE + 1), false);
  assert.equal(s.hub.reserve(r, 0), false);
  let n = 0;
  while (s.hub.reserve(r, MAX_FILE)) n++;
  assert.equal(n, Math.floor(ROOM_QUOTA / MAX_FILE));
  s.hub.release(r, MAX_FILE);
  assert.equal(s.hub.reserve(r, MAX_FILE), true);
});

test('the host disconnecting does not close the room while others are connected', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100]);
  s.hub.disconnect(host);
  s.advance(IDLE_MS * 3);
  assert.equal(sara.last('closed'), undefined);
  assert.equal(play(sara).trackId, ids[1]); // the server kept advancing
  assert.deepEqual(sara.last('people').list.map((p) => p.name), ['Sara']);
});

test('an empty room is deleted after 10 minutes, with its files; a member returning in time keeps it', () => {
  const s = setup();
  const { host, id, hostKey, sara } = withTracks(s, [100]);
  s.hub.disconnect(sara);
  s.hub.disconnect(host);
  s.advance(IDLE_MS - 1);
  const back = s.client();
  s.hub.handle(back, { t: 'create', name: 'Nima', room: id, hostKey });
  assert.equal(back.last('created').room, id);
  assert.equal(back.last('created').queue.items.length, 1); // same room, same queue
  s.hub.disconnect(back);
  s.advance(IDLE_MS);
  assert.ok(!s.hub.rooms.has(id));
  assert.deepEqual(s.deleted, [id]);
  const late = s.client();
  s.hub.handle(late, { t: 'join', room: id, name: 'x' });
  assert.equal(late.last('error').code, 'no-room');
});

test('every room is deleted after 12 h, even with people in it', () => {
  const s = setup();
  const { host, id, sara } = withTracks(s, [0]);
  s.advance(MAX_AGE_MS);
  assert.equal(sara.last('closed').reason, 'expired');
  assert.equal(host.last('closed').reason, 'expired');
  assert.ok(!s.hub.rooms.has(id));
  assert.equal(sara.room, null);
});

test('host reclaims with its key; a wrong key is refused; the old page is replaced', () => {
  const s = setup();
  const { host, id, hostKey } = room(s);
  const h2 = s.client();
  s.hub.handle(h2, { t: 'create', name: 'Nima', room: id, hostKey: 'wrong' });
  assert.equal(h2.last('error').code, 'bad-host-key');
  const h3 = s.client();
  s.hub.handle(h3, { t: 'create', name: 'Nima', room: id, hostKey });
  assert.equal(host.last('closed').reason, 'replaced');
  assert.equal(h3.last('created').inst, host.last('created').inst);
});

test('after a server restart the host recreates its room under the same id and key, as a new instance', () => {
  const first = room(setup());
  const s = setup(); // a fresh hub: the old room is forgotten
  const host = s.client();
  s.hub.handle(host, { t: 'create', name: 'Nima', room: first.id, hostKey: first.hostKey });
  const c = host.last('created');
  assert.deepEqual([c.room, c.hostKey, c.queue.items.length], [first.id, first.hostKey, 0]);
  assert.notEqual(c.inst, first.host.last('created').inst);
});

test('a recreated room with a malformed hostKey or room id gets fresh values', () => {
  const s = setup();
  const h1 = s.client();
  s.hub.handle(h1, { t: 'create', name: 'Nima', room: 'abcdef', hostKey: 'not-a-key' });
  assert.equal(h1.last('created').room, 'abcdef');
  assert.match(h1.last('created').hostKey, /^[0-9a-f]{32}$/);
  const h2 = s.client();
  s.hub.handle(h2, { t: 'create', name: 'Nima', room: 'ABC!!!', hostKey: 'x' });
  assert.match(h2.last('created').room, /^[a-z2-9]{6}$/);
});

test('names are cleaned and defaulted', () => {
  const s = setup();
  const { id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: '\u0007   ' });
  assert.equal(a.name, 'Guest');
});
