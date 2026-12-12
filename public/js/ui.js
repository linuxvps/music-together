export const $ = (id) => document.getElementById(id);
export const show = (el, on = true) => (typeof el === 'string' ? $(el) : el).classList.toggle('hide', !on);

/** Unicode-isolates a user-supplied name (often Persian) inside an English sentence. */
export const iso = (s) => `⁨${s}⁩`;

import { fmtTime, artColors, vivid, rgbToHsl } from './format.js';
export { fmtTime };

export const svg = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/* ---------- queue rows, shared by host and listener ---------- */
/** t: {id,title,artist,duration,by,coverUrl?}. The host also gets a drag handle and a remove button. */
export function queueRow(t, { handle = false, remove = false } = {}) {
  const li = document.createElement('li');
  li.dataset.id = t.id;
  li.innerHTML = `${handle ? `<button class="icon handle" type="button" aria-label="Move (Alt + arrow keys)">${svg('grip')}</button>` : ''}
    ${t.coverUrl ? '<img class="thumb" alt="">' : `<span class="thumb">${svg('music', 'sm')}</span>`}
    <button class="qplay qm btn" type="button"><span class="qt" dir="auto"></span><span class="qa" dir="auto"></span><span class="sr qs-label">, played</span></button>
    <span class="eqbars" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="qs">${svg('check', 'sm')}</span>
    <span class="qd num">${t.duration ? fmtTime(t.duration) : ''}</span>
    ${remove ? `<button class="icon rm" type="button">${svg('x', 'sm')}</button>` : ''}`;
  const art = (el) => { el.style.background = `linear-gradient(135deg,${artColors(`${t.title}|${t.artist || ''}`).join(',')})`; };
  if (t.coverUrl) {
    const img = li.querySelector('img');
    img.onerror = () => { const sp = Object.assign(document.createElement('span'), { className: 'thumb', innerHTML: svg('music', 'sm') }); art(sp); img.replaceWith(sp); };
    img.src = t.coverUrl;
  } else art(li.querySelector('.thumb'));
  li.querySelector('.qt').textContent = t.title;
  li.querySelector('.qa').textContent = [t.artist, t.by && `added by ${iso(t.by)}`].filter(Boolean).join(' · ');
  li.querySelector('.rm')?.setAttribute('aria-label', `Remove ${t.title}`);
  return li;
}
/** state: 'played' | 'current' | 'upcoming' */
export function setRowState(li, state) {
  li.classList.toggle('on', state === 'current');
  li.classList.toggle('played', state === 'played');
  li.querySelector('.qplay')?.setAttribute('aria-current', state === 'current' ? 'true' : 'false');
}
export const queueCount = (states) => states.length
  ? `${states.filter((s) => s === 'played').length} played · ${states.filter((s) => s === 'upcoming').length} up next` : '';

/** The Up next card: the next 3 upcoming songs of the shared queue. items: queue rows with a `state`. */
export function renderUpNext(items) {
  // ponytail: display order; with shuffle on, the host may play a different one next. Needs the host to broadcast its play order to fix.
  const up = items.filter((t) => t.state === 'upcoming');
  $('upList').replaceChildren(...up.slice(0, 3).map((t) => { const li = queueRow(t); setRowState(li, 'upcoming'); return li; }));
  $('upCount').textContent = up.length ? `${up.length} up next` : '';
  show('upEmpty', !up.length);
}

/** The People card mirrors the people sheet's list: 3 rows, then "+N more". */
export function mirrorPeople() {
  const all = [...$('peopleList').children], rows = all.slice(0, 3).map((li) => li.cloneNode(true));
  if (all.length > 3) rows.push(Object.assign(document.createElement('li'), { className: 'muted', textContent: `+${all.length - 3} more` }));
  $('peopleCard').replaceChildren(...rows);
}

export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/* iPhone/iPad: websites only see the Files app, never the Apple Music library. */
if (isIOS) document.querySelectorAll('.ios-hint').forEach((el) => show(el));

let toastTimer;
/** toast('text') or toast('text', {action:'Undo', onAction, ms}) */
export function toast(text, { action, onAction, ms = 3000 } = {}) {
  $('toastText').textContent = text;
  const act = $('toastAct');
  show(act, !!action);
  act.textContent = action || '';
  act.onclick = () => { $('toast').classList.remove('show'); onAction?.(); };
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), action ? Math.max(ms, 5000) : ms);
}

export function setStatus(text, level = 'warn') {
  $('statusText').textContent = text;
  $('statusDot').className = `dot ${level}`;
}

/* ---------- bottom sheets: one open at a time, Back/Esc close, focus returns ---------- */
let openSheet = null, opener = null;

export function openSheetById(id, trigger = document.activeElement) {
  const el = $(id);
  if (openSheet === el) return;
  if (openSheet) closeSheet(false);
  openSheet = el;
  opener = trigger;
  el.classList.add('open');
  $('scrim').classList.add('on');
  document.querySelectorAll(`[aria-controls="${id}"]`).forEach((b) => b.setAttribute('aria-expanded', 'true'));
  history.pushState({ sheet: id }, '');
  setTimeout(() => (el.querySelector('[autofocus]') || el.querySelector('h2'))?.focus?.(), 50);
  el.querySelector('h2')?.setAttribute('tabindex', '-1');
  sheetHooks[id]?.(true);
}

export function closeSheet(viaHistory = true) {
  if (!openSheet) return;
  const el = openSheet;
  openSheet = null;
  el.classList.remove('open');
  $('scrim').classList.remove('on');
  document.querySelectorAll(`[aria-controls="${el.id}"]`).forEach((b) => b.setAttribute('aria-expanded', 'false'));
  sheetHooks[el.id]?.(false);
  opener?.focus?.();
  if (viaHistory && history.state?.sheet) history.back();
}

export const sheetHooks = {};
export const isSheetOpen = (id) => openSheet?.id === id;

addEventListener('popstate', () => closeSheet(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-sheet]');
  if (t) return openSheetById(t.dataset.sheet, t);
  if (e.target.closest('[data-pick]')) return $('fileInput').click();
  if (e.target.closest('[data-close]') || e.target.id === 'scrim') closeSheet();
});

/* ---------- cover art + the page gradient colour ---------- */
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** First user-perceived character (keeps emoji ZWJ sequences, flags and combining marks whole). */
function firstGrapheme(title) {
  const t = String(title).trim();
  if (!t) return '♪';
  if (typeof Intl.Segmenter === 'function') return new Intl.Segmenter().segment(t)[Symbol.iterator]().next().value.segment;
  return String.fromCodePoint(t.codePointAt(0));
}

/** Generated art: a two-colour gradient with the title's first letter. */
function artUrl([a, b], title) {
  const c = document.createElement('canvas'), s = 512;
  c.width = c.height = s;
  const g = c.getContext('2d'), grad = g.createLinearGradient(0, 0, s, s);
  grad.addColorStop(0, a);
  grad.addColorStop(1, b);
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  g.fillStyle = 'rgb(255 255 255/.88)';
  g.font = '800 280px Vazirmatn, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(firstGrapheme(title).toUpperCase(), s / 2, s / 2 + 12);
  return c.toDataURL('image/png');
}

/** The dominant colourful hue of an image (hue buckets weighted by chroma); null for grey images. */
function dominant(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data, buckets = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < d.length; i += 4) {
      const rgb = [d[i], d[i + 1], d[i + 2]], [h, s, l] = rgbToHsl(rgb), w = s * (1 - Math.abs(2 * l - 1));
      if (w < 0.08) continue;
      const b = buckets[Math.floor(h / 30) % 12];
      rgb.forEach((v, k) => { b[k] += v * w; });
      b[3] += w;
    }
    const top = buckets.reduce((x, y) => (y[3] > x[3] ? y : x));
    if (top[3] > 0.5) return top.slice(0, 3).map((v) => Math.round(v / top[3]));
    // Grey cover: its average colour (vivid() keeps it neutral).
    const avg = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) avg[k] += d[i + k] / 256;
    return avg.map(Math.round);
  } catch { return null; }
}

let coverSeq = 0;
/** Shows a track's cover, or generated art when it has none (or it won't load), and tints the page to match.
 *  t: {title, artist, src} or null for no track. */
export function coverFor(t) {
  const img = $('cover'), root = document.documentElement, seq = ++coverSeq;
  if (!t) { img.removeAttribute('src'); return root.style.removeProperty('--amb'); }
  const colors = artColors(`${t.title}|${t.artist || ''}`);
  const tint = (rgb) => root.style.setProperty('--amb', rgb.join(' '));
  let real = false;
  // Generated art at once (so art and title never disagree), redrawn once the font is in, replaced by the real cover when it loads.
  img.src = artUrl(colors, t.title);
  tint(hexRgb(colors[0]));
  document.fonts?.load('800 280px Vazirmatn').then(() => { if (seq === coverSeq && !real) img.src = artUrl(colors, t.title); }, () => {});
  if (!t.src) return;
  const probe = new Image();
  probe.onload = () => { if (seq !== coverSeq) return; real = true; img.src = t.src; tint(vivid(dominant(probe) || hexRgb(colors[0]))); };
  probe.src = t.src; // unreadable image: the generated art stays
}

export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
export const session = {
  get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* ignore */ } },
};

/** Paints the filled part of a range input (webkit has no ::progress). */
export function paintRange(r) {
  const min = Number(r.min || 0), max = Number(r.max || 100);
  r.style.setProperty('--p', `${((r.value - min) / (max - min)) * 100}%`);
}
