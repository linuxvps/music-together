// Browser E2E: npm run e2e [outdir]. Env: CHROME_PATH, PLAYWRIGHT_CORE (module path or specifier).
import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { vivid } from '../../public/js/format.js';
import { join } from 'node:path';
const PW = process.env.PLAYWRIGHT_CORE || 'C:/Users/nima/node_modules/playwright-core/index.mjs';
const { chromium } = await import(isAbsolute(PW) ? pathToFileURL(PW).href : PW);
const ROOT = fileURLToPath(new globalThis.URL('../../', import.meta.url));
const OUT = process.argv[2] || tmpdir(), PORT = 18556, URL = `http://localhost:${PORT}`;
function wav(path, secs = 30, rate = 44100) {
  const n = secs * rate, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 9000 * (1 + Math.sin(i / 3000))); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); }
  writeFileSync(path, b);
}
const songs = ['Googoosh - Shab.wav', 'Ebi - Khalij.wav', 'Sine Test.wav'].map((n) => join(OUT, n));
songs.forEach((s) => wav(s));
async function startServer() {
  const srv = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => srv.stdout.once('data', r));
  return srv;
}
let server = await startServer();
// A song whose ID3 tag carries a cover picture (APIC), followed by plain WAV audio.
function id3Song(path, picture, mime = 'image/png') {
  const frame = Buffer.concat([Buffer.from([0]), Buffer.from(`${mime}\0`, 'latin1'), Buffer.from([3, 0]), picture]);
  const fh = Buffer.alloc(10); fh.write('APIC', 0); fh.writeUInt32BE(frame.length, 4);
  const size = frame.length + 10, hdr = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
  wav(path, 5);
  writeFileSync(path, Buffer.concat([hdr, fh, frame, readFileSync(path)]));
}
// A solid-colour 16x16 PNG.
function png([r, g, b]) {
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (buf) => { let c = ~0; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type, 'latin1'), data]), o = Buffer.alloc(4); o.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([o, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: 16 }, () => Buffer.from([0, ...Array.from({ length: 16 }, () => [r, g, b]).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const trackPcs = () => {
  const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype;
  const A = window.Audio; window.__audios = []; window.Audio = function (...a) { const x = new A(...a); window.__audios.push(x); return x; }; window.Audio.prototype = A.prototype;
  delete Navigator.prototype.wakeLock; // the site runs on plain HTTP, where there is no Wake Lock: exercise the video fallback
};
async function page(w = 390, h = 844, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...extra });
  await ctx.addInitScript(trackPcs);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return p;
}
const within = (p, fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) process.exitCode = 1; };
const shot = (p, n) => p.screenshot({ path: join(OUT, `${n}.png`) });
// Arabic-script UI text left anywhere (text, aria-label, placeholder, title), after removing user-supplied names/songs/chat.
const arabicLeft = (p, allowed = []) => p.evaluate((allowed) => {
  let t = [document.title, document.body.textContent, ...[...document.querySelectorAll('[aria-label],[placeholder],[title],[aria-valuetext]')].flatMap((e) => ['aria-label', 'placeholder', 'title', 'aria-valuetext'].map((a) => e.getAttribute(a) || ''))].join('\n');
  for (const a of allowed) t = t.split(a).join('');
  return (t.match(/[^\n]*[؀-ۿ][^\n]*/g) || []).map((x) => x.trim().slice(0, 60));
}, allowed);
const ALLOWED = ['نیما', 'سارا', 'سلام عشقم 💞'];
const seeAll = (id) => `#cards button[data-sheet="${id}"]`;
// Layout audit: no horizontal scroll, nothing interactive off the sides of the first screen, transport/title/seek never overlap,
// and on phones the play button is inside the first screen.
// "true" = 125 % zoom. CSS `zoom` on <html> also scales vh units, so it can't model a zoomed phone; browser zoom
// shrinks the CSS viewport instead, which is what we emulate: 360x640 at 125 % = a 288x512 CSS-px viewport.
const VIEWPORTS = [[360, 640], [390, 664], [360, 640, true], [740, 360], [1280, 800]];
async function layoutAudit(p, role) {
  for (const [w, h, big] of VIEWPORTS) {
    await p.setViewportSize(big ? { width: Math.round(w / 1.25), height: Math.round(h / 1.25) } : { width: w, height: h });
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForTimeout(400);
    const r = await p.evaluate(() => {
      const vis = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
      const offX = [...document.querySelectorAll('#room button, #room input, #room a, #room [data-sheet]')].filter(vis)
        .filter((el) => { const b = el.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0 && (b.left < -0.5 || b.right > innerWidth + 0.5); })
        .map((el) => el.id || el.className);
      const boxes = ['prevBtn', 'playBtn', 'nextBtn', 'shuffleBtn', 'repeatBtn', 'title', 'seek'].map((id) => [id, document.getElementById(id).getBoundingClientRect()]);
      const overlaps = [];
      boxes.forEach(([n1, a], i) => boxes.slice(i + 1).forEach(([n2, b]) => {
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) overlaps.push(`${n1}/${n2}`);
      }));
      const pb = document.getElementById('playBtn').getBoundingClientRect();
      return { hScroll: document.scrollingElement.scrollWidth > innerWidth, offX, overlaps, playInFirst: pb.width > 0 && pb.top >= 0 && pb.bottom <= innerHeight };
    });
    const phone = w < 1000;
    check(!r.hScroll && !r.offX.length && !r.overlaps.length && (!phone || r.playInFirst), `layout audit ${role} ${w}x${h}${big ? ' zoom 125%' : ''}: ${JSON.stringify(r)}`);
    await shot(p, `audit-${role}-${w}x${h}${big ? '-125' : ''}`);
  }
  await p.evaluate(() => scrollTo(0, 0));
  await p.setViewportSize({ width: 360, height: 640 });
}
const inboundAudio = async () => { const s = await window.__pcs.at(-1).getStats(); let r = {}; s.forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'audio') r = { bytes: x.bytesReceived, energy: x.totalAudioEnergy }; }); return r; };
// Keep-awake is active: the hidden video plays muted (or a wake lock is held).
const awake = () => import('/js/keepawake.js').then((k) => { const v = document.querySelector('video.keepawake'); return k.isOn() && (!v || (!v.paused && v.muted && v.getAttribute('aria-hidden') === 'true')); });
const setHidden = (h) => { for (const [k, v] of [['hidden', h], ['visibilityState', h ? 'hidden' : 'visible']]) Object.defineProperty(document, k, { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
const generatedArt = (p) => p.evaluate(() => document.getElementById('cover').src.startsWith('data:image/png') && !!document.documentElement.style.getPropertyValue('--amb'));
try {
  const host = await page();
  await host.goto(URL);
  await shot(host, '01-landing');
  await host.fill('#hostName', 'نیما');
  await host.click('#createForm button');
  await host.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  const link = await host.inputValue('#inviteLink');
  check(/n=/.test(link), `invite link carries host name: ${link}`);
  await host.waitForTimeout(400);
  check(await host.evaluate(() => document.getElementById('inviteSheet').classList.contains('open')), 'invite sheet opens automatically on a fresh room');
  await shot(host, '03-invite-sheet');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  check(await host.isVisible('#panel') && /Pick your first song/.test(await host.textContent('#panelTitle')) && /Pick songs/.test(await host.textContent('#panelActions .primary')), 'host empty state: Pick your first song / Pick songs');
  check(await host.isVisible('#upEmpty [data-pick]'), 'empty queue: the Up next card offers "Add songs"');
  await shot(host, '02-host-empty');
  const chooser = host.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null);
  await host.click('#upEmpty [data-pick]');
  const fc = await chooser;
  check(!!fc, 'empty queue: "Add songs" opens a file chooser');
  if (fc) await fc.setFiles(songs); else await host.setInputFiles('#fileInput', songs);
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  check((await host.textContent('#title')) === 'Shab', 'title from filename');
  check(await within(host, () => document.getElementById('cover').src.startsWith('data:image/png') && !!document.documentElement.style.getPropertyValue('--amb'), null, 2000), 'no embedded cover: generated art and a page tint');
  check(/Alone · tap to invite/.test(await host.textContent('#statusText')), 'alone: status pill says waiting');
  await host.click('#statusPill');
  await host.waitForTimeout(400);
  check(await host.evaluate(() => document.getElementById('inviteSheet').classList.contains('open')), 'alone: status pill opens the invite sheet');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  await host.waitForTimeout(600);
  await shot(host, '04-host-playing-alone');

  const lis = await page();
  await lis.goto(link);
  check(/نیما.*invited you/.test(await lis.textContent('#joinTitle')), 'join page: "‹name› invited you"');
  await shot(lis, '05-join');
  await lis.fill('#listenerName', 'سارا');
  await lis.click('#joinForm button');
  await lis.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, { timeout: 15000 });
  check(true, 'listener connected');
  await host.waitForFunction(() => /سارا/.test(document.getElementById('statusText').textContent));
  check(await host.evaluate(() => document.getElementById('statusPill').dataset.sheet === 'peopleSheet'), 'status pill opens people once she joins');
  await lis.waitForTimeout(2500);
  const stats = await lis.evaluate(inboundAudio);
  check(stats.bytes > 5000 && stats.energy > 0, `real audio arrives: ${stats.bytes} bytes, energy ${stats.energy?.toFixed(3)}`);
  await shot(lis, '06-listener-playing');
  await shot(host, '07-host-live');

  // Keep the screen on: (a) both roles start keep-awake from the create/join click.
  check(await within(host, awake, null, 3000) && await within(lis, awake, null, 3000), 'keep-awake: host and listener each have a muted keep-awake video playing (HTTP, no Wake Lock)');
  // (c) A lock on the listener: the page hides, the OS pauses the audio and the connection drops; on return it all comes back.
  const pc0 = await lis.evaluate(() => window.__pcs.length);
  await lis.evaluate(`(${setHidden})(true); window.__audios[0].pause(); window.__pcs.at(-1).close();`);
  await lis.waitForTimeout(500);
  await lis.evaluate(`(${setHidden})(false)`);
  check(/Back — reconnecting audio/.test(await lis.textContent('#toastText')), 'listener back from a lock: toast "Back — reconnecting audio…"');
  check(await within(lis, (n) => !window.__audios[0].paused && window.__pcs.length > n && window.__pcs.at(-1).connectionState === 'connected'
    && /Listening with|paused/.test(document.getElementById('statusText').textContent), pc0, 5000), 'listener back from a lock: audio plays and a new connection is up within 5 s');
  for (let i = 0; i < 30 && !((await lis.evaluate(inboundAudio)).bytes > 0); i++) await lis.waitForTimeout(100); // stats appear shortly after connect
  const b1 = (await lis.evaluate(inboundAudio)).bytes;
  await lis.waitForTimeout(1000);
  const b2 = (await lis.evaluate(inboundAudio)).bytes;
  check(b1 > 0 && b2 > b1, `listener back from a lock: real audio bytes increasing (${b1} → ${b2})`);
  check(await lis.evaluate(() => window.__pcs.slice(0, -1).every((pc) => pc.connectionState === 'closed')), 'listener back from a lock: no duplicate peer connections');
  check(await within(lis, awake, null, 3000), 'listener back from a lock: keep-awake active again');

  // Co-DJ: the listener controls the host's playback and shares a song from her phone.
  // Song 1 back to 0:03 first, so skipping it is never "played" however slow the join was.
  await host.evaluate(() => { const s = document.getElementById('seek'); s.value = 100; s.dispatchEvent(new Event('change')); });
  const title0 = await host.textContent('#title');
  await lis.click('#nextBtn');
  const changed = (t) => document.getElementById('title').textContent !== t;
  check(await within(host, changed, title0, 3000) && await within(lis, changed, title0, 3000), 'listener Next: host and listener titles change within 3 s');
  check(await within(host, () => /skipped/.test(document.getElementById('chatLog').textContent), null, 2000), 'host chat shows "‹name› skipped"');
  // Seek near the end so the track finishes: it must show as played everywhere.
  await lis.waitForFunction(() => document.getElementById('tDur').textContent !== '0:00');
  await lis.evaluate(() => { const s = document.getElementById('seek'); s.value = 985; s.dispatchEvent(new Event('change')); });
  const playedRow = () => { const li = document.querySelector('#queue li.played'); return !!li && getComputedStyle(li.querySelector('.qs')).display !== 'none'; };
  check(await within(host, playedRow, null, 6000) && await within(lis, playedRow, null, 3000), 'after a track ends, its row has the played class and check icon (host + listener)');
  check(/1 played · 1 up next/.test(await host.textContent('#qCount')), `queue header counts: ${await host.textContent('#qCount')}`);
  const shared = join(OUT, 'Shared Song.wav');
  wav(shared, 3);
  await lis.setInputFiles('#fileInput', shared);
  const byListener = () => [...document.querySelectorAll('#queue li')].some((li) => /Shared Song/.test(li.textContent) && /added by.*سارا/.test(li.textContent));
  check(await within(host, byListener, null, 10000) && await within(lis, byListener, null, 3000), 'listener adds a wav: host and listener queues show it "added by" her');
  check(await within(host, () => /added a song/.test(document.getElementById('chatLog').textContent), null, 4000), 'host chat shows "‹name› added a song"');
  check(await generatedArt(lis), 'listener: generated art from title + artist, page tinted');
  await lis.click(seeAll('queueSheet'));
  await lis.waitForTimeout(400);
  await shot(lis, '06c-listener-queue');
  // (a) Tapping a queue row plays that song on the host.
  await lis.click('#queue li:has-text("Shab") .qplay');
  check(await within(host, () => document.getElementById('title').textContent === 'Shab', null, 3000)
    && await within(host, () => /picked/.test(document.getElementById('chatLog').textContent), null, 2000), 'listener taps a queue row: host plays it, chat says "picked"');
  await lis.keyboard.press('Escape');
  await lis.waitForTimeout(400);
  // (b) Pause / resume / previous from the listener.
  const hostLine = (re) => within(host, (src) => new RegExp(src).test(document.getElementById('chatLog').textContent), re, 3000);
  const hostPlay = (label) => within(host, (l) => document.getElementById('playBtn').getAttribute('aria-label') === l, label, 3000);
  await lis.click('#playBtn');
  check(await hostPlay('Play') && await hostLine('paused'), 'listener Pause pauses the host, chat says "paused"');
  await lis.click('#playBtn');
  check(await hostPlay('Pause') && await hostLine('resumed'), 'listener Play resumes the host, chat says "resumed"');
  await lis.click('#prevBtn');
  check(await hostLine('went back'), 'listener Previous: chat says "went back"');

  // Chat from the card: the other side sees it in its own card preview.
  await lis.fill('#cardChatInput', 'سلام عشقم 💞');
  await lis.press('#cardChatInput', 'Enter');
  check(await within(host, () => /سلام عشقم/.test(document.getElementById('chatPeek').textContent), null, 3000), 'chat card: a message sent from the card shows in the other card preview');
  await lis.click(seeAll('chatSheet'));
  await lis.waitForTimeout(400);
  await shot(lis, '06b-listener-chat');
  await lis.keyboard.press('Escape');
  await host.waitForFunction(() => document.querySelector('[data-unread]:not(.hide)'));
  check(true, 'host gets unread badge');
  await host.click(seeAll('chatSheet'));
  await host.waitForTimeout(400);
  await shot(host, '08-host-chat');
  await host.keyboard.press('Escape');
  await host.click(seeAll('queueSheet'));
  await host.waitForTimeout(400);
  await shot(host, '09-host-queue');
  await host.click('#queue li:nth-child(2) .rm');
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  await host.click('#toastAct');
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 4);
  check(true, 'remove + undo works');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  await host.click('#settingsBtn');
  await host.waitForTimeout(400);
  await shot(host, '10-settings');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);

  await host.click('#playBtn');
  await lis.waitForFunction(() => /^Paused$/.test(document.getElementById('listenState').textContent));
  check(true, 'pause shows on listener');
  await host.focus('#shuffleBtn');
  await host.keyboard.press('Space');
  check((await host.getAttribute('#shuffleBtn', 'aria-pressed')) === 'true', 'Space on focused button presses it (no hijack)');
  // (e) The listener's Up next card matches the host's.
  const upNext = () => ({ rows: [...document.querySelectorAll('#upList .qt')].map((e) => e.textContent), count: document.getElementById('upCount').textContent });
  const hostUp = await host.evaluate(upNext);
  check(hostUp.rows.length > 0 && await within(lis, (h) => JSON.stringify({ rows: [...document.querySelectorAll('#upList .qt')].map((e) => e.textContent), count: document.getElementById('upCount').textContent }) === h, JSON.stringify(hostUp), 3000),
    `listener Up next card matches the host ${JSON.stringify(hostUp)}`);
  // (d) Tapping an Up next row plays it, on the host and from the listener.
  for (const [p, who] of [[host, 'host'], [lis, 'listener']]) {
    const want = await host.textContent('#upList li:first-child .qt');
    await p.waitForFunction((t) => document.querySelector('#upList li:first-child .qt')?.textContent === t && document.getElementById('title').textContent !== t, want);
    await p.click('#upList li:first-child .qplay');
    check(await within(host, (t) => document.getElementById('title').textContent === t, want, 3000) && await within(lis, (t) => document.getElementById('title').textContent === t, want, 3000), `${who} taps an Up next row: "${want}" plays`);
  }
  // (f) The People card names the other person.
  check(/سارا/.test(await host.textContent('#peopleCard')) && /نیما/.test(await lis.textContent('#peopleCard')), 'People card: host sees the listener, listener sees the host');
  // (h) A message from the host shows as unread in the listener's top bar while the Chat card is off screen.
  await lis.evaluate(() => scrollTo(0, 0));
  await lis.waitForTimeout(300);
  await host.fill('#cardChatInput', 'hi from the host');
  await host.press('#cardChatInput', 'Enter');
  check(await within(lis, () => !document.querySelector('#chatTopBtn .badge').classList.contains('hide'), null, 3000), 'listener: unread badge on the top-bar chat button');
  await lis.click('#chatTopBtn');
  check(await within(lis, () => document.querySelector('#chatTopBtn .badge').classList.contains('hide'), null, 3000), 'top-bar chat button scrolls to the Chat card, which clears unread');
  for (const [p, n] of [[host, 'host'], [lis, 'listener']]) { const left = await arabicLeft(p, ALLOWED); check(!left.length, `no Persian UI text on ${n} ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }

  // (b) Keep screen on, turned off: released, and the choice survives a reload.
  await host.click('#keepAwake');
  check(await host.evaluate(() => import('/js/keepawake.js').then((k) => !k.isOn() && document.querySelector('video.keepawake')?.paused !== false)), 'keep-awake toggle off: released');
  // (c) Played state survives a host reload.
  await host.reload();
  await host.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await host.waitForTimeout(500);
  check(await host.evaluate(() => import('/js/keepawake.js').then((k) => !document.getElementById('keepAwake').checked && !k.isOn())), 'keep-awake toggle off: still off after a reload');
  await host.click('#keepAwake');
  check(await within(host, awake, null, 3000), 'keep-awake toggle on again: active');
  check(await within(host, () => !!document.querySelector('#queue li.played'), null, 8000), 'played rows survive a host reload');
  await lis.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, { timeout: 15000 });

  // Server restart (a deploy): rooms are in memory. The listener rejoins first and must wait, not die; the host then recreates the same room.
  await host.context().setOffline(true);
  server.kill();
  await new Promise((r) => server.once('exit', r));
  server = await startServer();
  check(await within(lis, () => /dropped for a moment/.test(document.getElementById('panelTitle').textContent) && !document.getElementById('panel').classList.contains('hide'), null, 15000),
    'server restart: listener rejoining an empty server waits ("dropped for a moment"), not "closed"');
  await host.context().setOffline(false);
  const titleNow = await host.textContent('#title');
  check(await within(lis, (t) => document.getElementById('title').textContent === t && /Listening with|paused/.test(document.getElementById('statusText').textContent)
    && !document.getElementById('np').classList.contains('hide') && window.__pcs.at(-1)?.connectionState === 'connected' && document.querySelectorAll('#queue li').length > 0, titleNow, 40000),
    'server restart: listener reconnects to the same room with track, queue and audio restored');
  check((await host.inputValue('#inviteLink')) === link, 'server restart: the invite link stays the same');

  const bad = await page();
  await bad.goto(`${URL}/?r=zzzzzz&n=x`);
  await bad.fill('#listenerName', 'a');
  await bad.click('#joinForm button');
  await bad.waitForFunction(() => /This room is closed/.test(document.getElementById('panelTitle').textContent));
  check(true, 'no-room state panel');
  await shot(bad, '11-listener-noroom');
  { const left = await arabicLeft(bad); check(!left.length, `no Persian UI text on the no-room page ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }

  // Small touch phone: the layout audit below, plus the cards under the player.
  const ph = await page(360, 640, { isMobile: true, hasTouch: true });
  await ph.goto(URL);
  { const left = await arabicLeft(ph); check(!left.length, `no Persian UI text on the landing page ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }
  await ph.fill('#hostName', 'Nima');
  await ph.click('#createForm button');
  await ph.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await ph.waitForTimeout(400);
  await ph.keyboard.press('Escape');
  await ph.setInputFiles('#fileInput', songs);
  await ph.waitForFunction(() => document.querySelectorAll('#queue li').length === 3 && !document.querySelector('#stage').classList.contains('idle'));
  await ph.waitForTimeout(600);
  check(await ph.evaluate(() => !document.getElementById('stage').classList.contains('paused')), '360x640 host is playing');
  await shot(ph, '13-phone-360x640');
  // Cards under the player: visible by scrolling, no tab needed; each "see all" opens its sheet.
  const cards = await ph.evaluate(() => ({
    n: [...document.querySelectorAll('#cards .card')].filter((c) => c.offsetHeight > 0).length,
    below: document.getElementById('cards').getBoundingClientRect().top >= document.getElementById('playBtn').getBoundingClientRect().bottom,
    up: document.querySelectorAll('#upList li').length, count: document.getElementById('upCount').textContent }));
  check(cards.n === 3 && cards.below && cards.up === 2 && /2 up next/.test(cards.count), `360x640 host: Up next, Chat and People cards below the player ${JSON.stringify(cards)}`);
  let opens = true;
  for (const id of ['queueSheet', 'chatSheet', 'peopleSheet']) {
    await ph.click(seeAll(id));
    await ph.waitForTimeout(400);
    opens &&= await ph.evaluate((id) => document.getElementById(id).classList.contains('open'), id);
    await ph.keyboard.press('Escape');
    await ph.waitForTimeout(400);
  }
  check(opens, 'each card "see all" opens its sheet');
  await ph.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await shot(ph, '13b-phone-cards');
  await layoutAudit(ph, 'host');
  // The same layout audit for a listener.
  const pl = await page(360, 640, { isMobile: true, hasTouch: true });
  await pl.goto(await ph.inputValue('#inviteLink'));
  await pl.fill('#listenerName', 'Sara');
  await pl.click('#joinForm button');
  await pl.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent) && !document.getElementById('np').classList.contains('hide'), null, { timeout: 15000 });
  await pl.waitForTimeout(600);
  // (e) A late joiner sees the whole queue at once.
  check(await within(pl, (n) => document.querySelectorAll('#queue li').length === n, await ph.evaluate(() => document.querySelectorAll('#queue li').length), 3000), 'late joiner sees the same queue length as the host');
  await shot(pl, '14-phone-listener-360x640');
  await layoutAudit(pl, 'listener');
  // (d) Run out the queue (repeat off), then share a song: it starts playing.
  await pl.click(seeAll('queueSheet'));
  await pl.waitForTimeout(400);
  check(await pl.evaluate(() => document.getElementById('queueSheet').classList.contains('open')), 'listener opens the queue sheet from the card');
  await pl.click('#queue li:has-text("Sine Test") .qplay');
  await pl.keyboard.press('Escape');
  await ph.waitForFunction(() => document.getElementById('title').textContent === 'Sine Test' && document.getElementById('tDur').textContent !== '0:00');
  await pl.waitForFunction(() => document.getElementById('title').textContent === 'Sine Test' && document.getElementById('tDur').textContent !== '0:00');
  await pl.evaluate(() => { const s = document.getElementById('seek'); s.value = 985; s.dispatchEvent(new Event('change')); });
  const ranOut = await within(ph, () => document.getElementById('playBtn').getAttribute('aria-label') === 'Play' && [...document.querySelectorAll('#queue li.played')].some((li) => /Sine Test/.test(li.textContent)), null, 6000);
  await pl.setInputFiles('#fileInput', shared);
  check(ranOut && await within(ph, () => document.getElementById('title').textContent === 'Shared Song', null, 10000), 'queue ran out (last song marked played), a shared song then starts playing');
  await ph.reload();
  await ph.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await ph.waitForTimeout(600);
  check(!(await ph.evaluate(() => document.getElementById('inviteSheet').classList.contains('open'))), 'invite sheet does not reopen after a host reload');

  // A bigger room: one host, five listeners. Each gets real audio and the host lowers each upload's bitrate.
  const mh = await page();
  await mh.goto(URL);
  await mh.fill('#hostName', 'Many');
  await mh.click('#createForm button');
  await mh.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await mh.waitForTimeout(400);
  await mh.keyboard.press('Escape');
  await mh.setInputFiles('#fileInput', songs);
  const mlink = await mh.inputValue('#inviteLink'), NAMES = ['Ava', 'Ben', 'Cyrus', 'Dara', 'Elham'];
  const crowd = await Promise.all(NAMES.map(async (n) => { const p = await page(360, 640); await p.goto(mlink); await p.fill('#listenerName', n); await p.click('#joinForm button'); return p; }));
  const joined = await Promise.all(crowd.map((p) => within(p, () => /Listening with|paused/.test(document.getElementById('statusText').textContent) && window.__pcs.at(-1)?.connectionState === 'connected', null, 30000)));
  check(joined.every(Boolean), `5 listeners all connect ${JSON.stringify(joined)}`);
  await mh.waitForTimeout(3000);
  const heard = await Promise.all(crowd.map((p) => p.evaluate(inboundAudio)));
  check(heard.every((a) => a.bytes > 5000 && a.energy > 0), `each of the 5 receives real audio ${JSON.stringify(heard)}`);
  check(await within(mh, (ns) => ns.every((n) => document.getElementById('peopleList').textContent.includes(n)), NAMES, 5000), 'host people list names all 5');
  const rates = await mh.evaluate(() => window.__pcs.filter((pc) => pc.connectionState === 'connected').map((pc) => pc.getSenders().find((x) => x.track)?.getParameters().encodings?.[0]?.maxBitrate));
  check(rates.length === 5 && rates.every((b) => b === 96000), `5 listeners: each host sender capped at 96 kbps ${JSON.stringify(rates)}`);
  for (const p of [...crowd, mh]) await p.context().close();

  const desk = await page(1280, 800);
  await desk.goto(URL);
  await desk.fill('#hostName', 'Nima');
  await desk.click('#createForm button');
  await desk.setInputFiles('#fileInput', songs);
  await desk.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  await desk.waitForTimeout(500);
  await shot(desk, '12-desktop-host');
  const BLUE = [30, 144, 255];
  const coverSong = join(OUT, 'Cover Song.wav'), brokenSong = join(OUT, 'Broken Cover.wav');
  id3Song(coverSong, png(BLUE));
  id3Song(brokenSong, Buffer.from('definitely not an image'), 'image/jpeg');
  await desk.setInputFiles('#fileInput', [coverSong, brokenSong]);
  await desk.waitForFunction(() => document.querySelectorAll('#queue li').length === 5);
  await desk.keyboard.press('Escape'); // the fresh room's invite sheet
  await desk.waitForTimeout(400);
  await desk.click(seeAll('queueSheet'));
  await desk.waitForTimeout(400);
  await desk.click('#queue li:has-text("Cover Song") .qplay');
  const amb = vivid(BLUE).join(' ');
  check(await within(desk, (a) => document.getElementById('title').textContent === 'Cover Song' && document.getElementById('cover').src.startsWith('blob:')
    && document.documentElement.style.getPropertyValue('--amb') === a, amb, 4000), `embedded cover: #cover is the blob, page tint follows it (${amb})`);
  await shot(desk, '12b-desktop-cover');
  await desk.click('#queue li:has-text("Broken Cover") .qplay');
  await desk.waitForTimeout(1000);
  check(await desk.evaluate(() => document.getElementById('title').textContent === 'Broken Cover' && document.getElementById('cover').src.startsWith('data:image/png')), 'corrupt embedded cover: generated art instead');
  // The server restart above makes reconnect attempts fail on purpose.
  const real = errors.filter((e) => !/WebSocket connection|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED/.test(e));
  check(real.length === 0, `no page errors ${real.length ? JSON.stringify(real.slice(0, 5)) : ''}`);
} catch (e) { console.log('FAIL', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1; }
finally { await browser.close(); server.kill(); }
