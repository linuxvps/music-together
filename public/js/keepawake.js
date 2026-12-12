/* Keeps the screen on while the user is in a room, so the phone doesn't auto-lock and suspend the page.
   Wake Lock where the browser allows it (secure contexts only); otherwise, e.g. on plain HTTP, the NoSleep.js
   technique: a hidden, muted, looping inline video. Media and technique: nosleep.js 0.12.0 (MIT, © Rich Tibbett). */
import { $, show, store, isIOS } from './ui.js';

const KEY = 'baham.keepAwake';
const pref = () => store.get(KEY, true);
let room = false, lock = null, video = null;

function makeVideo() {
  const v = document.createElement('video');
  v.className = 'keepawake';
  v.muted = v.loop = v.playsInline = v.disableRemotePlayback = true;
  for (const a of ['muted', 'loop', 'playsinline', 'aria-hidden']) v.setAttribute(a, a === 'aria-hidden' ? 'true' : '');
  v.tabIndex = -1;
  for (const [src, type] of [['/keepawake.webm', 'video/webm'], ['/keepawake.mp4', 'video/mp4']]) v.append(Object.assign(document.createElement('source'), { src, type }));
  // As nosleep.js does: a long clip is kept within its first half second.
  v.addEventListener('loadedmetadata', () => { if (v.duration > 1) v.addEventListener('timeupdate', () => { if (v.currentTime > 0.5) v.currentTime = Math.random(); }); });
  document.body.append(v);
  return v;
}

async function acquire() {
  if (!room || !pref() || document.hidden || (lock && !lock.released)) return;
  if (navigator.wakeLock) {
    try {
      lock = await navigator.wakeLock.request('screen');
      if (!room || !pref()) release(); else video?.pause();
      return;
    } catch { /* not allowed: fall back to the video */ }
  }
  video ||= makeVideo();
  // Must run inside a user gesture on some phones; if it's refused, try again on the next tap.
  video.play().catch(() => addEventListener('pointerdown', acquire, { once: true, capture: true }));
}

function release() {
  lock?.release().catch(() => {});
  lock = null;
  video?.pause();
}

/** Call from the click that enters the room (a user gesture). */
export function enable() {
  room = true;
  acquire();
  if (isIOS && !store.get('baham.iosLockTip')) { store.set('baham.iosLockTip', true); show('iosLockTip'); }
}
export function disable() { room = false; release(); }
export const isOn = () => !!(lock && !lock.released) || !!(video && !video.paused);

// The browser drops the lock (and pauses the video) while the page is hidden: take it again on return.
document.addEventListener('visibilitychange', () => { if (!document.hidden) acquire(); });

const toggle = $('keepAwake');
toggle.checked = pref();
toggle.onchange = () => { store.set(KEY, toggle.checked); if (toggle.checked) acquire(); else release(); };
$('iosLockTip').querySelector('button').onclick = () => show('iosLockTip', false);
