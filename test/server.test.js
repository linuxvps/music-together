import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const DATA = mkdtempSync(join(tmpdir(), 'baham-'));
const IDLE = 400;
let proc;

before(async () => {
  // Leftovers from a "previous run": the room-shaped folder must go, anything else must stay.
  mkdirSync(join(DATA, 'abcdef'));
  writeFileSync(join(DATA, 'abcdef', '0123456789abcdef'), 'old song');
  writeFileSync(join(DATA, 'keep.txt'), 'not ours');
  proc = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, ROOM_IDLE_MS: String(IDLE) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => proc.stdout.once('data', res));
});
after(() => proc.kill());

/** Raw request, so "../" is not normalised away by the client. */
const req = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((res, rej) => {
  const r = request({ host: '127.0.0.1', port: PORT, path, method, headers }, (s) => {
    const chunks = [];
    s.on('data', (c) => chunks.push(c));
    s.on('end', () => { const buf = Buffer.concat(chunks); res({ status: s.statusCode, headers: s.headers, body: buf.toString('latin1'), buf }); });
  });
  r.on('error', rej);
  r.end(body);
});
const get = (path, headers) => req(path, { headers });
const put = (room, token, body, type = 'audio/mpeg') => req(`/api/rooms/${room}/tracks?t=${token}`, { method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': body.length }, body });

const open = () => new Promise((res) => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`); ws.inbox = []; ws.on('message', (d) => ws.inbox.push(JSON.parse(d))); ws.on('open', () => res(ws)); });
const wait = (ws, t, pred = () => true) => new Promise((res) => { const iv = setInterval(() => { const m = ws.inbox.find((x) => x.t === t && pred(x)); if (m) { clearInterval(iv); res(m); } }, 5); });
async function makeRoom() {
  const host = await open();
  host.send(JSON.stringify({ t: 'create', name: 'Nima' }));
  return { ...(await wait(host, 'created')), host };
}
const song = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

test('startup wipes leftover room folders only', () => {
  assert.ok(!existsSync(join(DATA, 'abcdef')));
  assert.ok(existsSync(join(DATA, 'keep.txt')));
});

test('serves the app with security headers', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /<title>Ba Ham<\/title>/);
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  assert.equal((await get('/js/player.js')).headers['content-type'], 'text/javascript; charset=utf-8');
});

test('serves the keep-awake media with video types', async () => {
  for (const [f, type] of [['/keepawake.mp4', 'video/mp4'], ['/keepawake.webm', 'video/webm']]) {
    const r = await get(f);
    assert.equal(r.status, 200, f);
    assert.equal(r.headers['content-type'], type, f);
  }
});

test('blocks path traversal, for the app and for songs', async () => {
  const { host, room, token } = await makeRoom();
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json',
    `/api/rooms/${room}/tracks/..%2f..%2fpackage.json?t=${token}`, `/api/rooms/${room}/tracks/%2e%2e?t=${token}`,
    `/api/rooms/..%2f${room}/tracks/x?t=${token}`, `/api/rooms/${room}/tracks/../../package.json?t=${token}`]) {
    const r = await get(p);
    assert.notEqual(r.status, 200, p);
    assert.doesNotMatch(r.body, /"name": "baham"/);
  }
  host.close();
});

test('upload: members only, audio only, 60 MB a file', async () => {
  const { host, room, token } = await makeRoom();
  assert.equal((await put(room, 'nope', song)).status, 403);
  assert.equal((await put('zzzzzz', token, song)).status, 404);
  assert.equal((await put(room, token, song, 'image/jpeg')).status, 415);
  // Declared over 60 MB: refused before a byte is stored.
  const big = await req(`/api/rooms/${room}/tracks?t=${token}`, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': 60 * 1024 * 1024 + 1 } });
  assert.equal(big.status, 413);
  const ok = await put(room, token, song);
  assert.equal(ok.status, 201);
  assert.match(JSON.parse(ok.body).id, /^[0-9a-f]{16}$/);
  host.close();
});

test('the room quota is 1 GB', async () => {
  const { host, room, token } = await makeRoom();
  const MB60 = 60 * 1024 * 1024;
  // 17 open uploads of 60 MB book 1020 MB; one more 5 MB song would pass 1 GB.
  const sockets = [];
  for (let i = 0; i < 17; i++) {
    sockets.push(new Promise((res) => {
      const r = request({ host: '127.0.0.1', port: PORT, path: `/api/rooms/${room}/tracks?t=${token}`, method: 'PUT', headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': MB60 } });
      r.on('error', () => {});
      r.write(Buffer.alloc(1)); // keeps the upload (and its booking) open
      res(r);
    }));
  }
  const open17 = await Promise.all(sockets);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await put(room, token, Buffer.alloc(5 * 1024 * 1024))).status, 507);
  open17.forEach((r) => r.destroy());
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await put(room, token, song)).status, 201); // aborted uploads gave their booking back
  host.close();
});

test('download: token needed, full 200, Range 206, bad range 416', async () => {
  const { host, room, token } = await makeRoom();
  const { id } = JSON.parse((await put(room, token, song)).body);
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}`)).status, 403);
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}?t=bad`)).status, 403);
  assert.equal((await get(`/api/rooms/${room}/tracks/ffffffffffffffff?t=${token}`)).status, 404);
  const full = await get(`/api/rooms/${room}/tracks/${id}?t=${token}`);
  assert.equal(full.status, 200);
  assert.equal(full.headers['content-type'], 'audio/mpeg');
  assert.equal(full.headers['accept-ranges'], 'bytes');
  assert.ok(full.buf.equals(song));
  const r = await get(`/api/rooms/${room}/tracks/${id}?t=${token}`, { Range: 'bytes=0-1' });
  assert.equal(r.status, 206);
  assert.equal(r.headers['content-range'], `bytes 0-1/${song.length}`);
  assert.ok(r.buf.equals(song.subarray(0, 2)));
  const tail = await get(`/api/rooms/${room}/tracks/${id}?t=${token}`, { Range: 'bytes=-10' });
  assert.ok(tail.buf.equals(song.subarray(-10)));
  const rest = await get(`/api/rooms/${room}/tracks/${id}?t=${token}`, { Range: 'bytes=4990-' });
  assert.equal(rest.headers['content-range'], `bytes 4990-4999/${song.length}`);
  for (const bad of ['bytes=9999-', 'bytes=5-2', 'bytes=x', 'bytes=0-1,4-5']) {
    const b = await get(`/api/rooms/${room}/tracks/${id}?t=${token}`, { Range: bad });
    assert.equal(b.status, 416, bad);
    assert.equal(b.headers['content-range'], `bytes */${song.length}`);
  }
  // A listener's own token works too.
  const l = await open();
  l.send(JSON.stringify({ t: 'join', room, name: 'Sara' }));
  const j = await wait(l, 'joined');
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}?t=${j.token}`)).status, 200);
  l.close();
  host.close();
});

test('end-to-end over WebSocket: upload, add, everyone syncs, chat', async () => {
  const { host, room, token } = await makeRoom();
  const l = await open();
  l.send(JSON.stringify({ t: 'join', room, name: 'Sara' }));
  const j = await wait(l, 'joined');
  const { id } = JSON.parse((await put(room, j.token, song)).body);
  l.send(JSON.stringify({ t: 'add', id, title: 'Shab', duration: 180 }));
  const s = await wait(host, 'sync', (m) => m.play.trackId === id);
  assert.equal(s.queue.items[0].by, 'Sara');
  host.send(JSON.stringify({ t: 'control', data: { a: 'pause' } }));
  assert.equal((await wait(l, 'sync', (m) => m.play.paused)).play.trackId, id);
  l.send(JSON.stringify({ t: 'ping', c: 1 }));
  assert.ok((await wait(l, 'pong')).s > 0);
  l.send(JSON.stringify({ t: 'chat', text: 'سلام' }));
  assert.equal((await wait(host, 'chat')).text, 'سلام');
  host.close();
  l.close();
  assert.ok(token);
});

test('when the last member leaves, the room and its files are deleted after the idle time', async () => {
  const { host, room, token } = await makeRoom();
  const { id } = JSON.parse((await put(room, token, song)).body);
  assert.ok(existsSync(join(DATA, room, id)));
  host.close();
  await new Promise((r) => setTimeout(r, IDLE + 400));
  assert.ok(!existsSync(join(DATA, room)));
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}?t=${token}`)).status, 404);
  assert.equal((await put(room, token, song)).status, 404);
  assert.ok(!readdirSync(DATA).includes(room));
});

test('a removed member\'s token can no longer upload or download', async () => {
  const { host, room, token } = await makeRoom();
  const l = await open();
  l.send(JSON.stringify({ t: 'join', room, name: 'Sara' }));
  const j = await wait(l, 'joined');
  const { id } = JSON.parse((await put(room, token, song)).body);
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}?t=${j.token}`)).status, 200);
  host.send(JSON.stringify({ t: 'kick', id: j.peerId }));
  await wait(l, 'removed');
  assert.equal((await get(`/api/rooms/${room}/tracks/${id}?t=${j.token}`)).status, 403);
  assert.equal((await put(room, j.token, song)).status, 403);
  l.close();
  host.close();
});
