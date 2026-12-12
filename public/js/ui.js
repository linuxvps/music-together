export const $ = (id) => document.getElementById(id);
export const show = (el, on = true) => (typeof el === 'string' ? $(el) : el).classList.toggle('hide', !on);

const FA = '۰۱۲۳۴۵۶۷۸۹';
export const faNum = (n) => String(n).replace(/\d/g, (d) => FA[d]);
/** Unicode-isolates a user-supplied name inside a Persian sentence. */
export const iso = (s) => `⁨${s}⁩`;

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, '0') : m;
  return faNum((h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`);
}

let toastTimer;
/** toast('text') or toast('text', {action:'برگشت', onAction, ms}) */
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
const isPanel = (el) => el.classList.contains('panelize') && matchMedia('(min-width:1000px)').matches;

export function openSheetById(id, trigger = document.activeElement) {
  const el = $(id);
  if (isPanel(el)) { el.querySelector('input,button')?.focus(); return; }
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
export const isSheetOpen = (id) => openSheet?.id === id || isPanel($(id));

addEventListener('popstate', () => closeSheet(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-sheet]');
  if (t) return openSheetById(t.dataset.sheet, t);
  if (e.target.closest('[data-close]') || e.target.id === 'scrim') closeSheet();
});

/* ---------- ambient colour from the cover ---------- */
export function setAmbient(src) {
  const root = document.documentElement;
  if (!src) return root.style.removeProperty('--amb');
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 1, 1);
    let [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
    // Clamp so text on top keeps its contrast: saturation <= 60%, lightness <= 30%.
    const max = Math.max(r, gr, b) / 255, min = Math.min(r, gr, b) / 255, l = (max + min) / 2;
    const k = Math.min(1, 0.3 / Math.max(l, 0.01));
    [r, gr, b] = [r, gr, b].map((v) => Math.round(v * k));
    const avg = (r + gr + b) / 3;
    [r, gr, b] = [r, gr, b].map((v) => Math.round(avg + (v - avg) * 0.85));
    root.style.setProperty('--amb', `${r} ${gr} ${b}`);
  };
  img.src = src;
}

export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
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
