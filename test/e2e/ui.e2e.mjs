// Browser E2E: npm run e2e [outdir]. Env: CHROME_PATH, PLAYWRIGHT_CORE (module path or specifier).
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { vivid } from '../../public/js/format.js';
const PW = process.env.PLAYWRIGHT_CORE || 'C:/Users/nima/node_modules/playwright-core/index.mjs';
const { chromium } = await import(isAbsolute(PW) ? pathToFileURL(PW).href : PW);
const ROOT = fileURLToPath(new globalThis.URL('../../', import.meta.url));
const OUT = process.argv[2] || tmpdir(), PORT = 18556, URL = `http://localhost:${PORT}`;
const DATA = mkdtempSync(join(tmpdir(), 'baham-e2e-'));
function wav(path, secs = 40, rate = 44100) {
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
  const srv = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'inherit'] });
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
let restarted = false; // errors after the server restart are tagged, so only they may be the expected 403s
const instrument = () => {
  window.__pcs = []; // nothing may open a WebRTC connection any more
  const O = window.RTCPeerConnection; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; };
  const A = window.Audio; window.__audios = []; window.Audio = function (...a) { const x = new A(...a); window.__audios.push(x); return x; }; window.Audio.prototype = A.prototype;
  const W = window.WebSocket; window.__wss = [];
  window.WebSocket = function (url, ...a) { const ws = new W(window.__wsBlock ? 'ws://127.0.0.1:9/' : url, ...a); window.__wss.push(ws); return ws; }; window.WebSocket.prototype = W.prototype;
  delete Navigator.prototype.wakeLock; // the site runs on plain HTTP, where there is no Wake Lock: exercise the video fallback
};
async function page(w = 390, h = 844, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...extra });
  await ctx.addInitScript(instrument);
  return watch(await ctx.newPage());
}
function watch(p) {
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(`${restarted ? 'R:' : ''}${m.text()}`));
  return p;
}
const sysLines = (p) => p.evaluate(() => [...document.querySelectorAll('#chatLog li.sys')].map((li) => li.textContent));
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
// Each page's playback position, normalised to one wall clock (all pages share this machine's Date.now()).
const clock = (p) => p.evaluate(() => { const a = window.__audios[0]; return { t: a.currentTime - Date.now() / 1000, cur: a.currentTime, playing: !a.paused && a.readyState > 2, src: a.src.split('?')[0] }; });
/** Waits until every page plays the same song within `tol` seconds of the others. Returns the spread (or a reason). */
async function inSync(pages, tol = 0.5, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    const c = await Promise.all(pages.map(clock));
    const ts = c.map((x) => x.t);
    last = { spread: +(Math.max(...ts) - Math.min(...ts)).toFixed(3), playing: c.map((x) => x.playing), same: new Set(c.map((x) => x.src)).size === 1, at: c.map((x) => +x.cur.toFixed(2)) };
    if (last.same && last.playing.every(Boolean) && last.spread < tol) return { ok: true, ...last };
    await pages[0].waitForTimeout(250);
  }
  return { ok: false, ...last };
}
const titleIs = (p, t, ms = 3000) => within(p, (t) => document.getElementById('title').textContent === t, t, ms);
const chatHas = (p, re, ms = 3000) => within(p, (src) => new RegExp(src).test(document.getElementById('chatLog').textContent), re, ms);
const awake = () => import('/js/keepawake.js').then((k) => { const v = document.querySelector('video.keepawake'); return k.isOn() && (!v || (!v.paused && v.muted && v.getAttribute('aria-hidden') === 'true')); });
const setHidden = (h) => { for (const [k, v] of [['hidden', h], ['visibilityState', h ? 'hidden' : 'visible']]) Object.defineProperty(document, k, { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
const generatedArt = (p) => p.evaluate(() => document.getElementById('cover').src.startsWith('data:image/png') && !!document.documentElement.style.getPropertyValue('--amb'));
const join_ = async (p, link, name) => { await p.goto(link); await p.fill('#listenerName', name); await p.click('#joinForm button'); };
const seekTo = (p, v) => p.evaluate((v) => { const s = document.getElementById('seek'); s.value = v; s.dispatchEvent(new Event('change')); }, v);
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
  check(await within(host, () => document.querySelectorAll('#queue li').length === 3, null, 20000), 'host uploads 3 songs: all three are in the queue');
  check((await host.textContent('#title')) === 'Shab', 'title from filename');
  check(readdirSync(DATA).length === 1 && readdirSync(join(DATA, readdirSync(DATA)[0])).length === 3, 'the songs are stored on the server, in the room folder');
  check(await within(host, () => document.getElementById('cover').src.startsWith('data:image/png') && !!document.documentElement.style.getPropertyValue('--amb'), null, 2000), 'no embedded cover: generated art and a page tint');
  check(/Alone · tap to invite/.test(await host.textContent('#statusText')), 'alone: status pill says waiting');
  await host.click('#statusPill');
  await host.waitForTimeout(400);
  check(await host.evaluate(() => document.getElementById('inviteSheet').classList.contains('open')), 'alone: status pill opens the invite sheet');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  check(await within(host, () => !window.__audios[0].paused && window.__audios[0].currentTime > 0.3, null, 5000), 'host plays the song itself, from the server');
  await shot(host, '04-host-playing-alone');

  let lis = await page();
  await lis.goto(link);
  check(/نیما.*invited you/.test(await lis.textContent('#joinTitle')), 'join page: "‹name› invited you"');
  await shot(lis, '05-join');
  await lis.fill('#listenerName', 'سارا');
  await lis.click('#joinForm button');
  await lis.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, { timeout: 15000 });
  check(true, 'listener connected');
  await host.waitForFunction(() => /سارا/.test(document.getElementById('statusText').textContent));
  check(await host.evaluate(() => document.getElementById('statusPill').dataset.sheet === 'peopleSheet'), 'status pill opens people once she joins');
  check(await chatHas(host, 'joined'), 'host chat: "‹name› joined"');
  const s1 = await inSync([host, lis]);
  check(s1.ok, `late joiner plays the same song in sync with the host ${JSON.stringify(s1)}`);
  // Range: the audio element can seek anywhere in the song.
  check(await lis.evaluate(() => { const a = window.__audios[0]; return a.seekable.length > 0 && a.seekable.start(0) === 0 && a.seekable.end(0) >= a.duration - 0.1; }), 'Range is used: the audio element\'s seekable range covers the whole song');
  check(await lis.evaluate(() => window.__pcs.length === 0) && await host.evaluate(() => window.__pcs.length === 0), 'no WebRTC peer connections anywhere');
  await shot(lis, '06-listener-playing');
  await shot(host, '07-host-live');

  // Keep the screen on: both roles start keep-awake from the create/join click.
  check(await within(host, awake, null, 3000) && await within(lis, awake, null, 3000), 'keep-awake: host and listener each have a muted keep-awake video playing (HTTP, no Wake Lock)');

  // A third member: all three in step.
  const lis2 = await page(360, 640);
  await join_(lis2, link, 'Ava');
  await lis2.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, { timeout: 15000 });
  const s3 = await inSync([host, lis, lis2]);
  check(s3.ok, `three members are in sync, every audio.currentTime within 0.5 s ${JSON.stringify(s3)}`);

  // A lock on the listener: the OS pauses her audio while the page is hidden; on return it catches up.
  // (Timers keep running in a headless "hidden" page, so the OS pause is simulated right before the page shows again.)
  await lis.evaluate(`(${setHidden})(true)`);
  await lis.waitForTimeout(1500);
  await lis.evaluate(`window.__audios[0].pause(); (${setHidden})(false)`);
  check(/Back — catching up/.test(await lis.textContent('#toastText')), 'listener back from a lock: toast "Back — catching up…"');
  const back = await inSync([host, lis], 0.5, 6000);
  check(back.ok, `listener back from a lock: playing again, in sync ${JSON.stringify(back)}`);
  check(await within(lis, awake, null, 3000), 'listener back from a lock: keep-awake active again');

  // Next by a listener: everyone switches within 1 s, and stays in sync. Song 1 back to 0:03 first, so skipping it is never "played".
  await seekTo(host, 75);
  await host.waitForTimeout(500);
  const title0 = await host.textContent('#title');
  const t0 = Date.now();
  await lis.click('#nextBtn');
  const switched = await Promise.all([host, lis, lis2].map((p) => within(p, (t) => document.getElementById('title').textContent !== t && !window.__audios[0].src.includes('undefined'), title0, 1000)));
  check(switched.every(Boolean), `a listener's Next moves all three to the next song within 1 s (${Date.now() - t0} ms)`);
  const s4 = await inSync([host, lis, lis2], 0.5, 6000);
  check(s4.ok && await lis.evaluate(() => window.__audios[0].currentTime < 8), `after Next all three play the next song from the start, in sync ${JSON.stringify(s4)}`);
  check(await chatHas(host, 'skipped') && await chatHas(lis2, 'skipped'), 'chat shows "‹name› skipped" to everyone');
  check(await host.evaluate(() => !document.querySelector('#queue li.played')), 'a skip at 0:03 does not mark the song played');

  // Track end: seek near the end; the server advances once, and the finished song is played everywhere.
  const title1 = await host.textContent('#title');
  await seekTo(lis, 980);
  const playedRow = () => { const li = document.querySelector('#queue li.played'); return !!li && getComputedStyle(li.querySelector('.qs')).display !== 'none'; };
  check(await within(host, playedRow, null, 8000) && await within(lis, playedRow, null, 3000), 'after a song ends, its row has the played class and check icon (host + listener)');
  check(await within(host, (t) => document.getElementById('title').textContent !== t, title1, 3000), 'the room moved on to the next song by itself');
  check(/1 played · 1 up next/.test(await host.textContent('#qCount')), `queue header counts: ${await host.textContent('#qCount')}`);

  // A listener adds a song: it is uploaded, then it's in everyone's queue "added by" her.
  const shared = join(OUT, 'Shared Song.wav');
  wav(shared, 20);
  await lis.setInputFiles('#fileInput', shared);
  const byListener = () => [...document.querySelectorAll('#queue li')].some((li) => /Shared Song/.test(li.textContent) && /added by.*سارا/.test(li.textContent));
  check(await within(host, byListener, null, 10000) && await within(lis2, byListener, null, 3000), 'listener uploads a wav: host and others show it "added by" her');
  check(await chatHas(host, 'added a song', 4000), 'host chat shows "‹name› added a song"');
  check(await lis.evaluate(() => !document.querySelector('#xfers li')), 'upload progress row is gone after a successful upload');
  check(await generatedArt(lis), 'listener: generated art from title + artist, page tinted');
  await lis.click(seeAll('queueSheet'));
  await lis.waitForTimeout(400);
  await shot(lis, '06c-listener-queue');
  // A listener taps a queue row: everyone plays it.
  await lis.click('#queue li:has-text("Shab") .qplay');
  check(await titleIs(host, 'Shab') && await titleIs(lis2, 'Shab') && await chatHas(host, 'picked'), 'listener taps a queue row: everyone plays it, chat says "picked"');
  await lis.keyboard.press('Escape');
  await lis.waitForTimeout(400);
  // Pause / resume / previous from the listener.
  const paused = (p, yes) => within(p, (y) => window.__audios[0].paused === y && document.getElementById('playBtn').getAttribute('aria-label') === (y ? 'Play' : 'Pause'), yes, 3000);
  await lis.click('#playBtn');
  check(await paused(host, true) && await paused(lis2, true) && await chatHas(host, 'paused'), 'listener Pause pauses everyone, chat says "paused"');
  check(await within(lis2, () => /^Paused$/.test(document.getElementById('listenState').textContent), null, 2000), 'pause shows on another listener');
  await lis.click('#playBtn');
  check(await paused(host, false) && await paused(lis2, false) && await chatHas(host, 'resumed'), 'listener Play resumes everyone, chat says "resumed"');
  await lis.click('#prevBtn');
  check(await chatHas(host, 'went back'), 'listener Previous: chat says "went back"');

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
  // Remove (host): the song leaves everyone's queue, and its file leaves the server.
  const roomDir = join(DATA, readdirSync(DATA)[0]);
  await host.click('#queue li:has-text("Sine Test") .rm');
  check(await within(lis, () => document.querySelectorAll('#queue li').length === 3, null, 3000) && readdirSync(roomDir).length === 3, 'host removes a song: gone from everyone\'s queue and from the server');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  await host.click('#settingsBtn');
  await host.waitForTimeout(400);
  check(await host.isVisible('#eqSetting'), 'settings: EQ shown off iOS (Web Audio applies it on this phone)');
  await shot(host, '10-settings');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);

  await host.focus('#shuffleBtn');
  await host.keyboard.press('Space');
  check(await within(lis, () => document.getElementById('shuffleBtn').getAttribute('aria-pressed') === 'true', null, 3000), 'Space on the focused shuffle button turns shuffle on for everyone (no hijack)');
  // The listener's Up next card matches the host's.
  const upNext = () => JSON.stringify({ rows: [...document.querySelectorAll('#upList .qt')].map((e) => e.textContent), count: document.getElementById('upCount').textContent });
  const hostUp = await host.evaluate(upNext);
  check(JSON.parse(hostUp).rows.length > 0 && await within(lis, (h) => JSON.stringify({ rows: [...document.querySelectorAll('#upList .qt')].map((e) => e.textContent), count: document.getElementById('upCount').textContent }) === h, hostUp, 3000),
    `listener Up next card matches the host ${hostUp}`);
  // Tapping an Up next row plays it, on the host and from the listener.
  for (const [p, who] of [[host, 'host'], [lis, 'listener']]) {
    const want = await host.textContent('#upList li:first-child .qt');
    await p.waitForFunction((t) => document.querySelector('#upList li:first-child .qt')?.textContent === t && document.getElementById('title').textContent !== t, want);
    await p.click('#upList li:first-child .qplay');
    check(await titleIs(host, want) && await titleIs(lis, want), `${who} taps an Up next row: "${want}" plays`);
  }
  check(/سارا/.test(await host.textContent('#peopleCard')) && /نیما/.test(await lis.textContent('#peopleCard')), 'People card: host sees the listener, listener sees the host');
  check(await lis.evaluate(() => getComputedStyle(document.getElementById('lockBtn')).display === 'none') && await host.evaluate(() => getComputedStyle(document.getElementById('lockBtn')).display !== 'none'), 'Lock room: shown to the host, hidden for a listener');
  // A message from the host shows as unread in the listener's top bar while the Chat card is off screen.
  await lis.evaluate(() => scrollTo(0, 0));
  await lis.waitForTimeout(300);
  await host.fill('#cardChatInput', 'hi from the host');
  await host.press('#cardChatInput', 'Enter');
  check(await within(lis, () => !document.querySelector('#chatTopBtn .badge').classList.contains('hide'), null, 3000), 'listener: unread badge on the top-bar chat button');
  await lis.click('#chatTopBtn');
  check(await within(lis, () => document.querySelector('#chatTopBtn .badge').classList.contains('hide'), null, 3000), 'top-bar chat button scrolls to the Chat card, which clears unread');
  for (const [p, n] of [[host, 'host'], [lis, 'listener']]) { const left = await arabicLeft(p, ALLOWED); check(!left.length, `no Persian UI text on ${n} ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }

  // Rejoin: (a) a listener reloads and is straight back in, in sync, with no join form and no left/joined lines.
  const lines0 = (await sysLines(host)).length;
  await lis.reload();
  check(await within(lis, () => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, 10000) && await lis.isHidden('#join'), 'rejoin: a listener who reloads is back in the room without the join form');
  const r1 = await inSync([host, lis], 0.5, 8000);
  check(r1.ok, `rejoin: after the reload she plays in sync ${JSON.stringify(r1)}`);
  // (b) Her connection is cut for 5 s: the seat is kept and reclaimed, nobody sees "left"/"joined".
  await lis.evaluate(() => { window.__wsBlock = true; window.__wss.at(-1).close(); });
  await lis.waitForTimeout(5000);
  check(await host.evaluate(() => /سارا/.test(document.getElementById('peopleList').textContent)), 'rejoin: while she is offline, the host still lists her');
  await lis.evaluate(() => { window.__wsBlock = false; });
  check(await within(lis, () => window.__wss.at(-1).readyState === 1 && /Listening with|paused/.test(document.getElementById('statusText').textContent), null, 15000), 'rejoin: her connection comes back by itself');
  await host.waitForTimeout(500);
  const newLines = (await sysLines(host)).slice(lines0);
  check(!newLines.some((l) => /left|joined|is back/.test(l)), `rejoin: no left/joined lines on the host for a reload or a 5 s drop ${JSON.stringify(newLines)}`);
  check(await host.evaluate(() => [...document.querySelectorAll('#peopleList .qt')].filter((e) => e.textContent === 'سارا').length === 1), 'rejoin: her seat was reclaimed (listed once)');
  // (c) Closed tab, then the landing page: Recent rooms lists the room; one tap rejoins.
  const lisCtx = lis.context();
  await lis.close();
  lis = watch(await lisCtx.newPage());
  await lis.goto(URL);
  check(await lis.isVisible('#recent') && /نیما.*'s room/.test(await lis.textContent('#recentList')) && /Listener · just now/.test(await lis.textContent('#recentList')), 'landing: Recent rooms lists the room with host name, role and time');
  check(/^Rejoin .*نیما.*'s room, just now$/.test(await lis.getAttribute('#recentList .qplay', 'aria-label')), 'landing: the Recent row is a button named "Rejoin <name>\'s room, just now"');
  await shot(lis, '01b-landing-recent');
  await lis.click('#recentList .qplay');
  check(await within(lis, () => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, 10000), 'landing: one tap on a Recent room rejoins');
  const r2 = await inSync([host, lis], 0.5, 8000);
  check(r2.ok, `landing: rejoined from Recent rooms, in sync ${JSON.stringify(r2)}`);

  // Keep screen on, turned off: released, and the choice survives a reload.
  await host.click('#keepAwake');
  check(await host.evaluate(() => import('/js/keepawake.js').then((k) => !k.isOn() && document.querySelector('video.keepawake')?.paused !== false)), 'keep-awake toggle off: released');
  await host.reload();
  await host.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await host.waitForTimeout(500);
  check(await host.evaluate(() => import('/js/keepawake.js').then((k) => !document.getElementById('keepAwake').checked && !k.isOn())), 'keep-awake toggle off: still off after a reload');
  await host.click('#keepAwake');
  check(await within(host, awake, null, 3000), 'keep-awake toggle on again: active');
  check(await within(host, () => !!document.querySelector('#queue li.played'), null, 5000), 'after a host reload the queue and played rows come from the server');
  const s5 = await inSync([host, lis, lis2], 0.5, 8000);
  check(s5.ok, `a reloaded host re-syncs with the others ${JSON.stringify(s5)}`);

  // Close the host page entirely: the others keep playing, and the server still moves to the next song.
  const hostSession = await host.evaluate(() => sessionStorage.getItem('baham.host'));
  const hostCtx = host.context();
  await host.close();
  await lis.waitForTimeout(1500);
  const alone = await inSync([lis, lis2], 0.5, 5000);
  check(alone.ok, `host page closed: the two listeners keep playing, in sync ${JSON.stringify(alone)}`);
  check(await lis.evaluate(() => /نیما/.test(document.getElementById('peopleList').textContent)) && !(await chatHas(lis, 'نیما.? left', 500)), 'host page closed: the host keeps their seat during the reconnect grace (no "left" line)');
  const before = await lis.textContent('#title');
  await seekTo(lis2, 985);
  check(await within(lis, (t) => document.getElementById('title').textContent !== t, before, 8000) && await within(lis2, (t) => document.getElementById('title').textContent !== t, before, 3000),
    'host page closed: the server advances to the next song for the listeners');
  const alone2 = await inSync([lis, lis2], 0.5, 6000);
  check(alone2.ok, `host page closed: the next song plays in sync ${JSON.stringify(alone2)}`);
  // Reopen the host page (same tab session): it reclaims the room and joins the timeline.
  const host2 = await hostCtx.newPage();
  host2.on('pageerror', (e) => errors.push(e.message));
  await host2.goto(URL);
  await host2.evaluate((s) => sessionStorage.setItem('baham.host', s), hostSession);
  await host2.goto(`${URL}/?host`);
  await host2.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  check((await host2.inputValue('#inviteLink')) === link, 'reopened host: same room, same link');
  const s6 = await inSync([host2, lis, lis2], 0.5, 8000);
  check(s6.ok, `reopened host re-syncs to the current position ${JSON.stringify(s6)}`);

  // A late joiner is in sync too.
  const late = await page(360, 640);
  await join_(late, link, 'Ben');
  await late.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, { timeout: 15000 });
  const s7 = await inSync([host2, lis, late], 0.5, 8000);
  check(s7.ok, `a late joiner starts at the room's position, in sync ${JSON.stringify(s7)}`);
  await late.context().close();
  await lis2.context().close();

  // Server restart (a deploy): rooms are in memory and files are wiped. The listener waits; the host recreates the same room.
  await host2.context().setOffline(true);
  restarted = true;
  server.kill();
  await new Promise((r) => server.once('exit', r));
  server = await startServer();
  check(!existsSync(roomDir), 'server restart: the old room files are wiped on startup');
  check(await within(lis, () => /restarting/.test(document.getElementById('panelTitle').textContent) && !document.getElementById('panel').classList.contains('hide'), null, 15000),
    'server restart: listener rejoining an empty server waits ("The room is restarting"), not "closed"');
  await host2.context().setOffline(false);
  check(await within(lis, () => /Room restarted — add songs again/.test(document.getElementById('chatLog').textContent) && document.querySelectorAll('#queue li').length === 0
    && /Pick your first song/.test(document.getElementById('panelTitle').textContent), null, 40000), 'server restart: listener is back in the same room, told "Room restarted — add songs again", queue empty');
  check(await chatHas(host2, 'Room restarted', 5000), 'server restart: the host is told too');
  check((await host2.inputValue('#inviteLink')) === link, 'server restart: the invite link stays the same');

  const bad = await page();
  await bad.goto(`${URL}/?r=zzzzzz&n=x`);
  await bad.fill('#listenerName', 'a');
  await bad.click('#joinForm button');
  await bad.waitForFunction(() => /This room is closed/.test(document.getElementById('panelTitle').textContent));
  check(true, 'no-room state panel');
  // (d) Recent rooms: an expired entry is hidden, and a closed room's entry is removed when tapped.
  const hist = await page();
  await hist.goto(URL);
  await hist.evaluate(() => localStorage.setItem('baham.rooms', JSON.stringify([
    { room: 'zzzzzz', role: 'listener', name: 'a', hostName: 'Gone', token: 'f'.repeat(32), at: Date.now() - 60_000 },
    { room: 'yyyyyy', role: 'listener', name: 'a', hostName: 'Old', token: 'f'.repeat(32), at: Date.now() - 13 * 3600_000 }])));
  await hist.reload();
  check(/Gone/.test(await hist.textContent('#recentList')) && !/Old/.test(await hist.textContent('#recentList')), 'Recent rooms: an entry older than 12 h is hidden');
  await hist.click('#recentList .qplay');
  check(await within(hist, () => /This room is closed/.test(document.getElementById('panelTitle').textContent), null, 8000)
    && await hist.evaluate(() => !JSON.parse(localStorage.getItem('baham.rooms')).some((e) => e.room === 'zzzzzz')), 'Recent rooms: a closed room shows "This room is closed" and its entry is removed');
  await hist.goto(URL);
  check(await hist.isHidden('#recent'), 'Recent rooms: nothing left, the section is hidden');
  // Remove (x) deletes an entry.
  await hist.evaluate(() => localStorage.setItem('baham.rooms', JSON.stringify([{ room: 'xxxxxx', role: 'host', name: 'a', hostName: 'a', hostKey: 'f'.repeat(32), at: Date.now() }])));
  await hist.reload();
  check(/Your room/.test(await hist.textContent('#recentList')) && /^Remove Your room from recent rooms$/.test(await hist.getAttribute('#recentList .rm', 'aria-label')), 'Recent rooms: the host row says "Your room" and has a named remove button');
  await hist.click('#recentList .rm');
  check(await hist.isHidden('#recent') && await hist.evaluate(() => JSON.parse(localStorage.getItem('baham.rooms')).length === 0), 'Recent rooms: x removes the entry from the list and from storage');
  await hist.context().close();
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
  await ph.waitForFunction(() => document.querySelectorAll('#queue li').length === 3 && !document.querySelector('#stage').classList.contains('idle'), null, { timeout: 20000 });
  await ph.waitForTimeout(600);
  check(await ph.evaluate(() => !document.getElementById('stage').classList.contains('paused')), '360x640 host is playing');
  await shot(ph, '13-phone-360x640');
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
  const pl = await page(360, 640, { isMobile: true, hasTouch: true });
  await join_(pl, await ph.inputValue('#inviteLink'), 'Sara');
  await pl.waitForFunction(() => /Listening with|paused/.test(document.getElementById('statusText').textContent) && !document.getElementById('np').classList.contains('hide'), null, { timeout: 15000 });
  await pl.waitForTimeout(600);
  check(await within(pl, (n) => document.querySelectorAll('#queue li').length === n, await ph.evaluate(() => document.querySelectorAll('#queue li').length), 3000), 'late joiner sees the same queue length as the host');
  await shot(pl, '14-phone-listener-360x640');
  await layoutAudit(pl, 'listener');
  // Run out the queue (repeat off), then share a song: it starts playing for everyone.
  await pl.click(seeAll('queueSheet'));
  await pl.waitForTimeout(400);
  check(await pl.evaluate(() => document.getElementById('queueSheet').classList.contains('open')), 'listener opens the queue sheet from the card');
  await pl.click('#queue li:has-text("Sine Test") .qplay');
  await pl.keyboard.press('Escape');
  await titleIs(ph, 'Sine Test');
  await titleIs(pl, 'Sine Test');
  await seekTo(pl, 985);
  const ranOut = await within(ph, () => document.getElementById('playBtn').getAttribute('aria-label') === 'Play' && [...document.querySelectorAll('#queue li.played')].some((li) => /Sine Test/.test(li.textContent)), null, 8000);
  await pl.setInputFiles('#fileInput', shared);
  check(ranOut && await titleIs(ph, 'Shared Song', 10000) && await titleIs(pl, 'Shared Song', 3000), 'queue ran out (last song marked played), a shared song then starts playing for everyone');
  await ph.reload();
  await ph.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await ph.waitForTimeout(600);
  check(!(await ph.evaluate(() => document.getElementById('inviteSheet').classList.contains('open'))), 'invite sheet does not reopen after a host reload');
  // The host closes the tab and comes back later from the landing page: "Your room" reclaims the same room as host.
  const phLink = await ph.inputValue('#inviteLink'), phCtx = ph.context();
  await ph.close();
  const ph2 = watch(await phCtx.newPage());
  await ph2.goto(URL);
  check(/Your room/.test(await ph2.textContent('#recentList')), 'host landing: Recent rooms shows "Your room"');
  await ph2.click('#recentList .qplay');
  await ph2.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  check((await ph2.inputValue('#inviteLink')) === phLink && await within(ph2, () => document.querySelectorAll('#queue li').length === 4, null, 5000), 'host rejoins from Recent rooms: same link, same queue');
  // Presence: (d) a listener's connection drops; the host's People list shows her offline, then online again.
  const saraState = (ms, re, not) => within(ph2, ([re, not]) => { const t = [...document.querySelectorAll('#peopleList li')].find((li) => /Sara/.test(li.textContent))?.querySelector('.qa').textContent || ''; return new RegExp(re).test(t) && !(not && new RegExp(not).test(t)); }, [re, not], ms);
  await pl.evaluate(() => { window.__wsBlock = true; window.__wss.at(-1).close(); });
  check(await saraState(5000, 'offline · 1 min'), 'presence: a dropped listener shows "offline · 1 min" on the host');
  await pl.evaluate(() => { window.__wsBlock = false; });
  check(await saraState(15000, 'online', 'offline'), 'presence: back online, "online" again');
  // (a) The host removes her, after a confirmation.
  await ph2.click('#statusPill');
  await ph2.waitForTimeout(400);
  check(await ph2.getAttribute('#peopleList [data-kick]', 'aria-label') === 'Remove Sara' && await pl.evaluate(() => !document.querySelector('#peopleList [data-kick]')), 'People: the host has a "Remove Sara" button; listeners have none');
  await ph2.click('#peopleList [data-kick]');
  check(await ph2.evaluate(() => document.getElementById('kickDialog').open && /Remove Sara\?/.test(document.getElementById('kickTitle').textContent)
    && /rejoin with the link unless you lock the room/.test(document.getElementById('kickDialog').textContent)), 'remove asks "Remove Sara?" and explains the link still works unless locked');
  await shot(ph2, '15-remove-confirm');
  await ph2.click('#kickDialog button[value="cancel"]');
  check(await ph2.evaluate(() => !document.getElementById('kickDialog').open) && /Sara/.test(await ph2.textContent('#peopleList')), 'Cancel keeps her');
  await ph2.click('#peopleList [data-kick]');
  await ph2.click('#kickDialog button[value="remove"]');
  check(await within(pl, () => /You were removed from the room/.test(document.getElementById('panelTitle').textContent) && /Back to start/.test(document.getElementById('panelActions').textContent)
    && window.__audios[0].paused, null, 5000), 'removed: her page shows "You were removed from the room" with "Back to start", and her audio stops');
  check(await within(pl, () => import('/js/keepawake.js').then((k) => !k.isOn()), null, 3000), 'removed: her keep-awake is released');
  check(await within(ph2, () => !/Sara/.test(document.getElementById('peopleList').textContent) && /removed .*Sara/.test(document.getElementById('chatLog').textContent)
    && !/Sara.? left/.test(document.getElementById('chatLog').textContent), null, 3000), 'removed: the host\'s People list drops her and chat says "‹host› removed Sara" (no "left" line)');
  await shot(pl, '16-removed');
  // (b) She reloads: still out. Her old token can't get back in, and Recent rooms no longer lists the room.
  await pl.reload();
  check(await within(pl, () => /You were removed from the room/.test(document.getElementById('panelTitle').textContent), null, 8000), 'removed: after a reload she is still out (not reconnected)');
  await pl.goto(URL);
  check(await pl.isHidden('#recent'), 'removed: the room is gone from her Recent rooms');
  // (c) Lock: a new person can't join; after unlocking they can.
  await ph2.click('#lockBtn');
  check(await within(ph2, () => document.getElementById('lockBtn').getAttribute('aria-pressed') === 'true' && /locked the room/.test(document.getElementById('chatLog').textContent), null, 3000), 'lock: the toggle is pressed and chat says "locked the room"');
  const newbie = await page(360, 640);
  await join_(newbie, phLink, 'Newbie');
  check(await within(newbie, () => /This room is locked/.test(document.getElementById('panelTitle').textContent), null, 8000), 'lock: a new person opening the link sees "This room is locked"');
  await shot(newbie, '17-locked');
  await ph2.click('#lockBtn');
  check(await within(ph2, () => document.getElementById('lockBtn').getAttribute('aria-pressed') === 'false', null, 3000), 'unlock: the toggle is released');
  await join_(newbie, phLink, 'Newbie');
  check(await within(newbie, () => /Listening with|paused/.test(document.getElementById('statusText').textContent), null, 10000), 'unlock: the new person can join');
  await newbie.context().close();
  await ph2.keyboard.press('Escape');

  // A bigger room: one host, five listeners, all playing the same song in step.
  const mh = await page();
  await mh.goto(URL);
  await mh.fill('#hostName', 'Many');
  await mh.click('#createForm button');
  await mh.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await mh.waitForTimeout(400);
  await mh.keyboard.press('Escape');
  await mh.setInputFiles('#fileInput', songs);
  const mlink = await mh.inputValue('#inviteLink'), NAMES = ['Ava', 'Ben', 'Cyrus', 'Dara', 'Elham'];
  const crowd = await Promise.all(NAMES.map(async (n) => { const p = await page(360, 640); await join_(p, mlink, n); return p; }));
  const many = await inSync([mh, ...crowd], 0.5, 20000);
  check(many.ok, `host + 5 listeners all play in sync ${JSON.stringify(many)}`);
  check(await within(mh, (ns) => ns.every((n) => document.getElementById('peopleList').textContent.includes(n)), NAMES, 5000), 'host people list names all 5');
  for (const p of [...crowd, mh]) await p.context().close();

  const desk = await page(1280, 800);
  await desk.goto(URL);
  await desk.fill('#hostName', 'Nima');
  await desk.click('#createForm button');
  await desk.setInputFiles('#fileInput', songs);
  await desk.waitForFunction(() => document.querySelectorAll('#queue li').length === 3, null, { timeout: 20000 });
  await desk.waitForTimeout(500);
  await shot(desk, '12-desktop-host');
  const BLUE = [30, 144, 255];
  const coverSong = join(OUT, 'Cover Song.wav'), brokenSong = join(OUT, 'Broken Cover.wav');
  id3Song(coverSong, png(BLUE));
  id3Song(brokenSong, Buffer.from('definitely not an image'), 'image/jpeg');
  await desk.setInputFiles('#fileInput', [coverSong, brokenSong]);
  await desk.waitForFunction(() => document.querySelectorAll('#queue li').length === 5, null, { timeout: 10000 });
  await desk.keyboard.press('Escape'); // the fresh room's invite sheet
  await desk.waitForTimeout(400);
  await desk.click(seeAll('queueSheet'));
  await desk.waitForTimeout(400);
  await desk.click('#queue li:has-text("Cover Song") .qplay');
  const amb = vivid(BLUE).join(' ');
  check(await within(desk, (a) => document.getElementById('title').textContent === 'Cover Song' && document.getElementById('cover').src.startsWith('data:image/jpeg')
    && document.documentElement.style.getPropertyValue('--amb') === a, amb, 4000), `embedded cover: #cover is the uploaded thumbnail, page tint follows it (${amb})`);
  await shot(desk, '12b-desktop-cover');
  await desk.click('#queue li:has-text("Broken Cover") .qplay');
  await desk.waitForTimeout(1000);
  check(await desk.evaluate(() => document.getElementById('title').textContent === 'Broken Cover' && document.getElementById('cover').src.startsWith('data:image/png')), 'corrupt embedded cover: generated art instead');
  // The server restart above makes reconnect attempts fail on purpose, and songs still loading from the old room
  // instance get 403 (same room id, new tokens) until the page has rejoined.
  const real = errors.filter((e) => !/WebSocket connection|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED/.test(e) && !/^R:.*(status of 403|ERR_CONNECTION_RESET)/.test(e));
  check(real.length === 0, `no page errors ${real.length ? JSON.stringify(real.slice(0, 5)) : ''}`);
} catch (e) { console.log('FAIL', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1; }
finally { await browser.close(); server.kill(); }
