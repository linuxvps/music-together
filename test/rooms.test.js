import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomHub, MAX_LISTENERS, IDLE_MS, MAX_AGE_MS, END_GRACE_MS, ROOM_QUOTA, MAX_FILE, GRACE_MS, UNADDED_MS, MAX_TRACKS } from '../server/rooms.js';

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
  assert.deepEqual(names(sara), ['Sara:on']); // the host's seat was dropped after the grace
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

/* ---------- rejoin: a member's seat survives a dropped connection ---------- */
const names = (c) => c.last('people').list.map((p) => `${p.name}:${p.online ? 'on' : 'off'}`);

test('a dropped member keeps their seat (offline) and reclaims it with their token: same id, same name, same count', () => {
  const s = setup();
  const { host, id } = room(s);
  const sara = s.client();
  s.hub.handle(sara, { t: 'join', room: id, name: 'Sara' });
  const { peerId, token } = sara.last('joined');
  s.hub.disconnect(sara);
  assert.deepEqual(names(host), ['Nima:on', 'Sara:off']); // still listed: no "left" during the grace
  assert.equal(host.last('people').list[1].since, s.now());
  s.advance(GRACE_MS - 1);
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, name: 'Someone else', token });
  const j = back.last('joined');
  assert.deepEqual([j.peerId, back.name, j.token], [peerId, 'Sara', token]);
  assert.deepEqual(names(host), ['Nima:on', 'Sara:on']);
  s.advance(GRACE_MS * 2); // the old grace timer is gone
  assert.deepEqual(names(host), ['Nima:on', 'Sara:on']);
  s.hub.handle(back, { t: 'chat', text: 'hi' });
  assert.equal(host.last('chat').from, peerId);
});

test('after the grace the seat is dropped ("left"); the token still brings the same member back', () => {
  const s = setup();
  const { host, id } = room(s);
  const sara = s.client();
  s.hub.handle(sara, { t: 'join', room: id, name: 'Sara' });
  const { peerId, token } = sara.last('joined');
  s.hub.disconnect(sara);
  s.advance(GRACE_MS);
  assert.deepEqual(names(host), ['Nima:on']);
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, name: 'x', token });
  assert.equal(back.last('joined').peerId, peerId);
  assert.deepEqual(names(host), ['Nima:on', 'Sara:on']);
});

test('a wrong or host token is treated as a new member; a reclaim works even when the room is full', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a', token: 'f'.repeat(32) });
  assert.notEqual(a.last('joined').token, 'f'.repeat(32));
  const h = s.client();
  s.hub.handle(h, { t: 'join', room: id, name: 'h', token: host.last('created').token });
  assert.equal(h.role, 'listener');
  assert.notEqual(h.id, host.id);
  for (let i = 2; i < MAX_LISTENERS; i++) s.hub.handle(s.client(), { t: 'join', room: id, name: `l${i}` });
  const { token } = a.last('joined');
  s.hub.disconnect(a);
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, name: 'a', token });
  assert.ok(back.last('joined'));
});

test('the same member on a second page replaces the first; the old socket closing later changes nothing', () => {
  const s = setup();
  const { host, id } = room(s);
  const p1 = s.client();
  s.hub.handle(p1, { t: 'join', room: id, name: 'Sara' });
  const p2 = s.client();
  s.hub.handle(p2, { t: 'join', room: id, token: p1.last('joined').token });
  assert.equal(p1.last('closed').reason, 'replaced');
  s.hub.disconnect(p1);
  assert.deepEqual(names(host), ['Nima:on', 'Sara:on']);
});

test('the host reclaims its own seat with the host key: same id', () => {
  const s = setup();
  const { host, id, hostKey } = room(s);
  const hid = host.last('created').peerId;
  s.hub.disconnect(host);
  const h2 = s.client();
  s.hub.handle(h2, { t: 'create', name: 'Nima', room: id, hostKey });
  assert.equal(h2.last('created').peerId, hid);
  assert.deepEqual(names(h2), ['Nima:on']);
});

test('leave gives up the seat at once', () => {
  const s = setup();
  const { host, id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  s.hub.handle(a, { t: 'leave' });
  assert.deepEqual(names(host), ['Nima:on']);
});

/* ---------- remove a member, lock the room ---------- */
function trio(s) {
  const r = room(s);
  const sara = s.client(), ava = s.client();
  s.hub.handle(sara, { t: 'join', room: r.id, name: 'Sara' });
  s.hub.handle(ava, { t: 'join', room: r.id, name: 'Ava' });
  return { ...r, sara, ava, saraId: sara.last('joined').peerId, saraToken: sara.last('joined').token };
}

test('only the host removes members; the removed member is told, their token dies, everyone else sees it', () => {
  const s = setup();
  const { host, id, sara, ava, saraId, saraToken, room: r } = trio(s);
  s.hub.handle(ava, { t: 'kick', id: saraId }); // not the host: ignored
  s.hub.handle(host, { t: 'kick', id: host.id }); // the host can't remove themselves
  assert.equal(names(host).length, 3);
  s.hub.handle(host, { t: 'kick', id: saraId });
  assert.ok(sara.last('removed'));
  assert.equal(sara.room, null);
  assert.deepEqual(ava.last('did'), { t: 'did', name: 'Nima', a: 'kick', id: saraId, title: 'Sara' });
  assert.deepEqual(names(ava), ['Nima:on', 'Ava:on']);
  assert.ok(!r.tokens.has(saraToken)); // so uploads/downloads with it get 403
  s.hub.handle(sara, { t: 'chat', text: 'still here?' });
  assert.notEqual(ava.last('chat')?.text, 'still here?');
  // Her saved token can't bring her back; the link without it makes her a new member.
  const again = s.client();
  s.hub.handle(again, { t: 'join', room: id, name: 'Sara', token: saraToken });
  assert.equal(again.last('error').code, 'removed');
  const fresh = s.client();
  s.hub.handle(fresh, { t: 'join', room: id, name: 'Sara' });
  assert.notEqual(fresh.last('joined').peerId, saraId);
});

test('an offline member (in the grace) can be removed at once', () => {
  const s = setup();
  const { host, id, sara, saraId, saraToken } = trio(s);
  s.hub.disconnect(sara);
  s.hub.handle(host, { t: 'kick', id: saraId });
  assert.deepEqual(names(host), ['Nima:on', 'Ava:on']);
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, token: saraToken });
  assert.equal(back.last('error').code, 'removed');
});

test('lock blocks new joins but lets members with a token back in; only the host locks', () => {
  const s = setup();
  const { host, id, sara, ava, saraToken } = trio(s);
  s.hub.handle(ava, { t: 'lock', on: true });
  assert.equal(host.last('people').locked, false);
  s.hub.handle(host, { t: 'lock', on: true });
  assert.equal(sara.last('people').locked, true);
  assert.deepEqual(sara.last('did'), { t: 'did', name: 'Nima', a: 'lock', on: true });
  const stranger = s.client();
  s.hub.handle(stranger, { t: 'join', room: id, name: 'X', token: 'f'.repeat(32) });
  assert.equal(stranger.last('error').code, 'locked');
  s.hub.disconnect(sara);
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, token: saraToken });
  assert.equal(back.last('joined').locked, true);
  s.hub.handle(host, { t: 'lock', on: false });
  const later = s.client();
  s.hub.handle(later, { t: 'join', room: id, name: 'Y' });
  assert.ok(later.last('joined'));
});

/* ---------- review fixes ---------- */
test('an ended report more than 2 s before the known end is ignored; one within 2 s advances', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100]);
  s.advance(50_000);
  s.hub.handle(sara, { t: 'ended', id: ids[0], epoch: play(host).epoch });
  assert.equal(play(host).trackId, ids[0]);
  s.advance(48_500); // 98.5 s
  s.hub.handle(sara, { t: 'ended', id: ids[0], epoch: play(host).epoch });
  assert.equal(play(host).trackId, ids[1]);
});

test('file access: current members (online or in the grace) only; a request from an offline member keeps their seat', () => {
  const s = setup();
  const { id, room: r } = room(s);
  const sara = s.client();
  s.hub.handle(sara, { t: 'join', room: id, name: 'Sara' });
  const { token } = sara.last('joined');
  assert.ok(s.hub.member(r, token));
  assert.equal(s.hub.member(r, 'nope'), null);
  s.hub.disconnect(sara);
  s.advance(GRACE_MS - 1000);
  assert.ok(s.hub.member(r, token)); // a locked phone still streaming: the grace starts again
  s.advance(GRACE_MS - 1000);
  assert.equal(r.members.size, 2);
  s.advance(GRACE_MS);
  assert.equal(s.hub.member(r, token), null); // a former member: 403
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, token });
  assert.ok(s.hub.member(r, token)); // back in, access again
});

test('an upload nobody adds is deleted after 60 s; add for an unknown id is answered with add-failed', () => {
  const s = setup();
  const { host, id, room: r } = room(s);
  assert.ok(s.hub.reserve(r, 500));
  s.hub.stored(r, 'cccccccccccccccc', 500, 'audio/mpeg');
  s.advance(UNADDED_MS);
  assert.equal(r.files.size, 0);
  assert.equal(r.bytes, 0);
  assert.equal(s.hub.totalBytes, 0);
  assert.deepEqual(s.deleted, [`${id}/cccccccccccccccc`]);
  s.hub.handle(host, { t: 'add', id: 'cccccccccccccccc', title: 'late' });
  assert.equal(host.last('add-failed').id, 'cccccccccccccccc');
  s.hub.reserve(r, 10);
  s.hub.stored(r, 'dddddddddddddddd', 10, 'audio/mpeg');
  s.hub.handle(host, { t: 'add', id: 'dddddddddddddddd', title: 'x' });
  s.advance(UNADDED_MS);
  assert.ok(r.files.has('dddddddddddddddd')); // an added one stays
});

test('limits: 500 songs a room, covers up to 64 KB counted in the room bytes, and a disk budget across rooms', () => {
  const s = setup();
  const { host, room: r } = room(s);
  for (let i = 0; i < MAX_TRACKS; i++) r.tracks.push({ id: `t${i}`, durationMs: 0 });
  s.hub.stored(r, 'eeeeeeeeeeeeeeee', 1, 'audio/mpeg');
  s.hub.handle(host, { t: 'add', id: 'eeeeeeeeeeeeeeee', title: 'one too many' });
  assert.match(host.last('add-failed').text, /full/);
  r.tracks.length = 0;
  const small = `data:image/jpeg;base64,${'A'.repeat(1000)}`, big = `data:image/jpeg;base64,${'A'.repeat(70 * 1024)}`;
  s.hub.reserve(r, 1);
  s.hub.stored(r, 'ffffffffffffffff', 1, 'audio/mpeg');
  s.hub.handle(host, { t: 'add', id: 'ffffffffffffffff', title: 'a', cover: small });
  assert.equal(r.bytes, 1 + small.length);
  s.hub.stored(r, '1111111111111111', 1, 'audio/mpeg');
  s.hub.handle(host, { t: 'add', id: '1111111111111111', title: 'b', cover: big });
  assert.ok(!r.covers.has('1111111111111111'));
  s.hub.handle(host, { t: 'control', data: { a: 'remove', id: 'ffffffffffffffff' } });
  assert.equal(r.bytes, 0);
  const tiny = new RoomHub({ diskBudget: 100, setTimer: () => 0, clearTimer: () => {} });
  const [a, b] = [s.client(), s.client()];
  tiny.handle(a, { t: 'create', name: 'A' });
  tiny.handle(b, { t: 'create', name: 'B' });
  const ra = tiny.rooms.get(a.room), rb = tiny.rooms.get(b.room);
  assert.ok(tiny.reserve(ra, 60));
  assert.equal(tiny.reserve(rb, 60), false); // 120 > 100 across rooms
  assert.ok(tiny.reserve(rb, 40));
});

test('clear is the host\'s; move is anyone\'s, and under shuffle it reorders the play order and is logged', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100, 100]);
  ctl(s, sara, { a: 'clear' });
  assert.equal(host.last('sync').queue.items.length, 3);
  ctl(s, sara, { a: 'shuffle' });
  const mover = host.last('sync').queue.order[2];
  ctl(s, sara, { a: 'move', id: mover, t: 0 }); // to the top of the list
  const q = host.last('sync').queue;
  assert.equal(q.items[0].id, mover);
  assert.equal(q.order[0], mover);
  assert.deepEqual(host.last('did'), { t: 'did', name: 'Sara', a: 'move', title: `T${ids.indexOf(mover)}` });
  ctl(s, host, { a: 'clear' });
  assert.equal(host.last('sync').queue.items.length, 0);
});

test('sleep timer: in minutes, or at the end of the song (also on repeat one and the last song); shown to everyone', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [100, 100]);
  ctl(s, sara, { a: 'sleep', v: '15' });
  assert.deepEqual(host.last('sync').queue.sleep, { v: '15', at: s.now() + 15 * 60_000 });
  s.advance(15 * 60_000);
  assert.equal(play(host).paused, true);
  assert.equal(host.last('did').a, 'goodnight');
  assert.equal(host.last('sync').queue.sleep, null);
  s.advance(1000);
  ctl(s, sara, { a: 'sleep', v: 'end' }); // nothing playing: refused
  assert.match(sara.last('toast').text, /Nothing is playing/);
  ctl(s, host, { a: 'play', id: ids[0] });
  ctl(s, host, { a: 'repeat' });
  ctl(s, host, { a: 'repeat' }); // repeat one
  ctl(s, sara, { a: 'sleep', v: 'end' });
  s.advance(100_000 + END_GRACE_MS);
  assert.deepEqual([play(host).trackId, play(host).paused], [ids[0], true]);
  s.advance(1000);
  ctl(s, host, { a: 'repeat' }); // off
  ctl(s, host, { a: 'play', id: ids[1] }); // the last song
  ctl(s, host, { a: 'sleep', v: 'end' });
  s.advance(100_000 + END_GRACE_MS);
  assert.deepEqual([play(host).trackId, play(host).paused], [ids[1], true]);
});

test('durations reported by members: the longest plausible wins, and the end timer starts once it is known', () => {
  const s = setup();
  const { host, sara, ids } = withTracks(s, [0, 100]);
  s.hub.handle(sara, { t: 'duration', id: ids[0], d: 90 });
  assert.equal(play(host).durationMs, 90_000);
  s.hub.handle(host, { t: 'duration', id: ids[0], d: 3 }); // shorter: ignored
  assert.equal(play(host).durationMs, 90_000);
  s.hub.handle(host, { t: 'duration', id: ids[0], d: 99999 }); // clamped to 2 h
  assert.equal(play(host).durationMs, 7_200_000);
  const s2 = setup();
  const t2 = withTracks(s2, [0, 100]);
  s2.advance(10_000);
  s2.hub.handle(t2.sara, { t: 'duration', id: t2.ids[0], d: 30 });
  s2.advance(20_000 + END_GRACE_MS);
  assert.equal(play(t2.host).trackId, t2.ids[1]);
});

test('play after the queue ran out starts from the first song in the current order', () => {
  const s = setup();
  const { host, ids } = withTracks(s, [10, 10]);
  s.advance(10_000 + END_GRACE_MS);
  s.advance(10_000 + END_GRACE_MS);
  assert.equal(play(host).paused, true);
  ctl(s, host, { a: 'toggle' });
  assert.deepEqual([play(host).trackId, play(host).paused], [ids[0], false]);
  assert.deepEqual(states(host), ['current', 'upcoming']); // a new pass: nothing is played yet
});

test('shuffle: a new song lands after the current one and next reaches it', () => {
  const s = setup();
  const { host, room: r } = withTracks(s, [100]);
  ctl(s, host, { a: 'shuffle' });
  s.hub.stored(r, '2222222222222222', 1, 'audio/mpeg');
  s.hub.handle(host, { t: 'add', id: '2222222222222222', title: 'new' });
  const q = host.last('sync').queue;
  assert.ok(q.order.indexOf('2222222222222222') > q.order.indexOf(play(host).trackId));
  ctl(s, host, { a: 'next' });
  assert.equal(play(host).trackId, '2222222222222222');
});

test('removing the current song while paused moves on but stays paused at 0', () => {
  const s = setup();
  const { host, ids } = withTracks(s, [100, 100]);
  s.advance(20_000);
  ctl(s, host, { a: 'pause' });
  ctl(s, host, { a: 'remove', id: ids[0] });
  assert.deepEqual([play(host).trackId, play(host).paused, play(host).pausedPos], [ids[1], true, 0]);
});

test('a token whose seat was dropped after the grace still counts against MAX_LISTENERS', () => {
  const s = setup();
  const { id } = room(s);
  const a = s.client();
  s.hub.handle(a, { t: 'join', room: id, name: 'a' });
  const { token } = a.last('joined');
  s.hub.disconnect(a);
  s.advance(GRACE_MS);
  for (let i = 0; i < MAX_LISTENERS; i++) s.hub.handle(s.client(), { t: 'join', room: id, name: `l${i}` });
  const back = s.client();
  s.hub.handle(back, { t: 'join', room: id, token });
  assert.equal(back.last('error').code, 'full');
});

test('file requests from offline members keep an all-offline room alive', () => {
  const s = setup();
  const { host, id, room: r } = room(s);
  const { token } = host.last('created');
  s.hub.disconnect(host);
  for (let t = 0; t < IDLE_MS * 2; t += GRACE_MS - 1) { s.advance(GRACE_MS - 1); assert.ok(s.hub.member(r, token)); } // a locked phone still streaming
  assert.ok(s.hub.rooms.has(id));
  s.advance(IDLE_MS);
  assert.ok(!s.hub.rooms.has(id));
});
