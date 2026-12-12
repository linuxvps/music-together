import { createServer } from 'node:http';
import { readFile, rm, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomHub, ROOM_ID, MAX_FILE } from './rooms.js';

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url)); // ends with a separator
const DATA_DIR = resolve(process.env.DATA_DIR || 'data');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; style-src 'self'; font-src 'self'; script-src 'self'",
};

// Startup wipe: rooms live in memory, so files left by a previous run belong to nobody.
// Only room-shaped folders are removed, so a mistyped DATA_DIR can never wipe anything else.
mkdirSync(DATA_DIR, { recursive: true });
for (const d of readdirSync(DATA_DIR)) if (ROOM_ID.test(d)) rmSync(join(DATA_DIR, d), { recursive: true, force: true });

const hub = new RoomHub({
  idleMs: Number(process.env.ROOM_IDLE_MS) || undefined, // tests only; default 10 min
  diskBudget: Number(process.env.DISK_BUDGET) || undefined, // bytes across all rooms; default 10 GB
  onDelete: (room, file) => rm(join(DATA_DIR, room, file || ''), { recursive: true, force: true }).catch(() => {}),
});

const reply = (res, status, body = '', headers = {}) => {
  res.writeHead(status, { ...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
};

/** PUT /api/rooms/:room/tracks?t= (upload, returns {id}) and GET /api/rooms/:room/tracks/:id?t= (Range-capable). */
async function tracks(req, res, roomId, fileId, token) {
  // A refused upload leaves its body unread: close the connection so it isn't parsed as the next request.
  if (req.method === 'PUT') res.shouldKeepAlive = false;
  const room = hub.rooms.get(roomId);
  if (!room) return reply(res, 404, 'This room has ended');
  if (!hub.member(room, token)) return reply(res, 403, 'Not a member of this room');
  if (req.method === 'PUT' && fileId === undefined) return upload(req, res, room);
  if ((req.method === 'GET' || req.method === 'HEAD') && fileId !== undefined) return download(req, res, room, fileId);
  reply(res, 405);
}

async function upload(req, res, room) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!/^audio\/[\w.+-]+$/.test(type)) return reply(res, 415, 'Only audio files can be added');
  const len = Number(req.headers['content-length']);
  if (!Number.isInteger(len) || len <= 0) return reply(res, 411, 'Length required');
  if (len > MAX_FILE) return reply(res, 413, 'Too big. The limit is 60 MB.');
  if (!hub.reserve(room, len)) return reply(res, 507, 'No room for more songs right now');
  const id = randomBytes(8).toString('hex'), dir = join(DATA_DIR, room.id), path = join(dir, id);
  try {
    mkdirSync(dir, { recursive: true });
    await pipeline(req, createWriteStream(path));
    if ((await stat(path)).size !== len) throw new Error('short upload');
    if (hub.rooms.get(room.id) !== room) throw new Error('room gone');
  } catch {
    if (hub.rooms.get(room.id) === room) hub.release(room, len); // a deleted room already gave its bytes back
    await rm(path, { force: true }).catch(() => {});
    if (!res.headersSent && !res.destroyed) reply(res, hub.rooms.get(room.id) === room ? 400 : 404, 'Upload failed');
    return;
  }
  hub.stored(room, id, len, type);
  reply(res, 201, JSON.stringify({ id }), { 'Content-Type': 'application/json' });
}

function download(req, res, room, fileId) {
  const f = room.files.get(fileId); // server-generated ids only, so the path below can't escape the room folder
  if (!f) return reply(res, 404, 'No such song');
  const size = f.bytes;
  let start = 0, end = size - 1, status = 200;
  const headers = { 'Content-Type': f.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=43200' };
  if (req.headers.range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range.trim());
    if (m && m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); }
    else if (m && m[2]) start = Math.max(0, size - Number(m[2]));
    if (!m || (!m[1] && !m[2]) || start > end || start >= size) {
      return reply(res, 416, '', { 'Content-Range': `bytes */${size}` });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(status, { ...HEADERS, ...headers, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  createReadStream(join(DATA_DIR, room.id, fileId), { start, end }).on('error', () => res.destroy()).pipe(res);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const api = /^\/api\/rooms\/([^/]+)\/tracks(?:\/([^/]+))?$/.exec(url.pathname);
  if (api) return tracks(req, res, api[1], api[2], url.searchParams.get('t'));
  if (url.pathname === '/healthz') return res.end('ok');
  let path;
  try { path = normalize(join(PUBLIC, decodeURIComponent(url.pathname))); } catch { path = ''; }
  if (!path.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  if (url.pathname.endsWith('/')) path = join(path, 'index.html');
  try {
    const body = await readFile(path);
    const ext = extname(path);
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || path.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600' });
    res.end(body);
  } catch {
    res.writeHead(404, HEADERS);
    res.end('not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

wss.on('connection', (ws) => {
  const client = { send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    hub.handle(client, msg);
    if (msg?.t === 'create' || msg?.t === 'join') console.log(`${msg.t} room=${client.room ?? msg.room} id=${client.id}`);
  });
  ws.on('close', () => { if (client.room) console.log(`leave room=${client.room} ${client.role} id=${client.id}`); hub.disconnect(client); });
});

// Drop dead sockets (phones that lost network without closing).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 20_000).unref();

server.listen(PORT, process.env.HOST, () => console.log(`Ba Ham on http://localhost:${PORT}`));
