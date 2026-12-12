import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomHub } from './rooms.js';
import { iceServers } from './ice.js';

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url)); // ends with a separator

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

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/ice') {
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ iceServers: iceServers() }));
  }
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

const hub = new RoomHub();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

wss.on('connection', (ws) => {
  const client = { send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    // Connection diagnostics only: no names, no chat text.
    if (msg?.t === 'diag') return console.log(`diag room=${client.room} ${client.role} ${String(msg.s).slice(0, 80)}`);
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
