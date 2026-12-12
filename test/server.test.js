import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { request } from 'node:http';
import WebSocket from 'ws';
import { iceServers } from '../server/ice.js';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
let proc;

before(async () => {
  proc = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => proc.stdout.once('data', res));
});
after(() => proc.kill());

const get = (path) => new Promise((res, rej) => {
  // Raw request so "../" is not normalised away by the client.
  request({ host: '127.0.0.1', port: PORT, path }, (r) => {
    let body = '';
    r.on('data', (c) => { body += c; });
    r.on('end', () => res({ status: r.statusCode, headers: r.headers, body }));
  }).on('error', rej).end();
});

test('serves the app with security headers', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /<title>Ba Ham<\/title>/);
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  assert.equal((await get('/js/host.js')).headers['content-type'], 'text/javascript; charset=utf-8');
});

test('serves the keep-awake media with video types', async () => {
  for (const [f, type] of [['/keepawake.mp4', 'video/mp4'], ['/keepawake.webm', 'video/webm']]) {
    const r = await get(f);
    assert.equal(r.status, 200, f);
    assert.equal(r.headers['content-type'], type, f);
  }
});

test('blocks path traversal', async () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json']) {
    const r = await get(p);
    assert.notEqual(r.status, 200, p);
    assert.doesNotMatch(r.body, /"name": "baham"/);
  }
});

test('/api/ice returns STUN', async () => {
  const r = JSON.parse((await get('/api/ice')).body);
  assert.ok(r.iceServers[0].urls.length);
});

test('TURN credentials follow coturn use-auth-secret', () => {
  const [, turn] = iceServers({ stun: ['stun:x'], turn: ['turn:t:3478'], secret: 's3cret', now: 1_000_000_000_000 });
  assert.equal(turn.username, `${1_000_000_000 + 12 * 3600}:baham`);
  assert.equal(turn.credential, createHmac('sha1', 's3cret').update(turn.username).digest('base64'));
  assert.equal(iceServers({ stun: ['stun:x'], turn: ['turn:t'], secret: '' }).length, 1);
});

test('end-to-end over WebSocket: create, join, relay, chat', async () => {
  const open = () => new Promise((res) => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`); ws.inbox = []; ws.on('message', (d) => ws.inbox.push(JSON.parse(d))); ws.on('open', () => res(ws)); });
  const wait = (ws, t) => new Promise((res) => { const iv = setInterval(() => { const m = ws.inbox.find((x) => x.t === t); if (m) { clearInterval(iv); res(m); } }, 5); });
  const host = await open();
  host.send(JSON.stringify({ t: 'create', name: 'Nima' }));
  const { room } = await wait(host, 'created');
  const l = await open();
  l.send(JSON.stringify({ t: 'join', room, name: 'Sara' }));
  const { peerId } = await wait(l, 'joined');
  await wait(host, 'peer-joined');
  host.send(JSON.stringify({ t: 'signal', to: peerId, data: { sdp: { type: 'offer', sdp: 'x' } } }));
  assert.equal((await wait(l, 'signal')).data.sdp.type, 'offer');
  l.send(JSON.stringify({ t: 'chat', text: 'سلام' }));
  assert.equal((await wait(host, 'chat')).text, 'سلام');
  l.close();
  await wait(host, 'peer-left');
  host.close();
});
