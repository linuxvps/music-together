// Browser E2E: npm run e2e [outdir]. Env: CHROME_PATH, PLAYWRIGHT_CORE (module path or specifier).
import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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
const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.once('data', r));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const trackPcs = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
async function page(w = 390, h = 844, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...extra });
  await ctx.addInitScript(trackPcs);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return p;
}
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) process.exitCode = 1; };
const shot = (p, n) => p.screenshot({ path: join(OUT, `${n}.png`) });
// Arabic-script UI text left anywhere (text, aria-label, placeholder, title), after removing user-supplied names/songs/chat.
const arabicLeft = (p, allowed = []) => p.evaluate((allowed) => {
  let t = [document.title, document.body.textContent, ...[...document.querySelectorAll('[aria-label],[placeholder],[title],[aria-valuetext]')].flatMap((e) => ['aria-label', 'placeholder', 'title', 'aria-valuetext'].map((a) => e.getAttribute(a) || ''))].join('\n');
  for (const a of allowed) t = t.split(a).join('');
  return (t.match(/[^\n]*[؀-ۿ][^\n]*/g) || []).map((x) => x.trim().slice(0, 60));
}, allowed);
const ALLOWED = ['نیما', 'سارا', 'سلام عشقم 💞'];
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
  await shot(host, '02-host-empty');
  await host.setInputFiles('#fileInput', songs);
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  check((await host.textContent('#title')) === 'Shab', 'title from filename');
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
  const stats = await lis.evaluate(async () => { const s = await window.__pcs.at(-1).getStats(); let r = {}; s.forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'audio') r = { bytes: x.bytesReceived, energy: x.totalAudioEnergy }; }); return r; });
  check(stats.bytes > 5000 && stats.energy > 0, `real audio arrives: ${stats.bytes} bytes, energy ${stats.energy?.toFixed(3)}`);
  await shot(lis, '06-listener-playing');
  await shot(host, '07-host-live');

  await lis.click('#peek');
  await lis.waitForTimeout(400);
  await lis.fill('#chatInput', 'سلام عشقم 💞');
  await lis.press('#chatInput', 'Enter');
  await shot(lis, '06b-listener-chat');
  await lis.keyboard.press('Escape');
  await host.waitForFunction(() => document.querySelector('[data-unread]:not(.hide)'));
  check(true, 'host gets unread badge');
  await host.click('.tab[data-sheet="chatSheet"]');
  await host.waitForTimeout(400);
  await shot(host, '08-host-chat');
  await host.keyboard.press('Escape');
  await host.click('.tab[data-sheet="queueSheet"]');
  await host.waitForTimeout(400);
  await shot(host, '09-host-queue');
  await host.click('#queue li:nth-child(2) .rm');
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 2);
  await host.click('#toastAct');
  await host.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  check(true, 'remove + undo works');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);
  await host.click('#settingsBtn');
  await host.waitForTimeout(400);
  await shot(host, '10-settings');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(400);

  await host.click('#playBtn');
  await lis.waitForFunction(() => /paused the song/.test(document.getElementById('listenState').textContent));
  check(true, 'pause shows on listener');
  await host.focus('#shuffleBtn');
  await host.keyboard.press('Space');
  check((await host.getAttribute('#shuffleBtn', 'aria-pressed')) === 'true', 'Space on focused button presses it (no hijack)');
  for (const [p, n] of [[host, 'host'], [lis, 'listener']]) { const left = await arabicLeft(p, ALLOWED); check(!left.length, `no Persian UI text on ${n} ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }

  const bad = await page();
  await bad.goto(`${URL}/?r=zzzzzz&n=x`);
  await bad.fill('#listenerName', 'a');
  await bad.click('#joinForm button');
  await bad.waitForFunction(() => /This room is closed/.test(document.getElementById('panelTitle').textContent));
  check(true, 'no-room state panel');
  await shot(bad, '11-listener-noroom');
  { const left = await arabicLeft(bad); check(!left.length, `no Persian UI text on the no-room page ${left.length ? JSON.stringify(left.slice(0, 5)) : ''}`); }

  // Small touch phone: every transport control fits above the bottom bar, no page scroll.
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
  const fit = await ph.evaluate(() => {
    const barTop = document.querySelector('.bottombar').getBoundingClientRect().top;
    const bad = ['playBtn', 'prevBtn', 'nextBtn', 'shuffleBtn', 'repeatBtn'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !(r.width && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= barTop); });
    const re = document.querySelector('.reactions').getBoundingClientRect();
    return { bad, reactionsOk: re.bottom <= barTop, scroll: document.scrollingElement.scrollHeight, inner: innerHeight, playing: !document.getElementById('stage').classList.contains('paused') };
  });
  check(fit.playing && !fit.bad.length && fit.reactionsOk && fit.scroll <= fit.inner + 1, `360x640 host: transport + reactions above the bottom bar, no page scroll ${JSON.stringify(fit)}`);
  await shot(ph, '13-phone-360x640');
  await ph.reload();
  await ph.waitForFunction(() => document.getElementById('inviteLink').value.includes('?r='));
  await ph.waitForTimeout(600);
  check(!(await ph.evaluate(() => document.getElementById('inviteSheet').classList.contains('open'))), 'invite sheet does not reopen after a host reload');

  const desk = await page(1280, 800);
  await desk.goto(URL);
  await desk.fill('#hostName', 'Nima');
  await desk.click('#createForm button');
  await desk.setInputFiles('#fileInput', songs);
  await desk.waitForFunction(() => document.querySelectorAll('#queue li').length === 3);
  await desk.waitForTimeout(500);
  await shot(desk, '12-desktop-host');
  check(errors.length === 0, `no page errors ${errors.length ? JSON.stringify(errors.slice(0, 5)) : ''}`);
} catch (e) { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; }
finally { await browser.close(); server.kill(); }
