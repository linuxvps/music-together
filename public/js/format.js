/** m:ss or h:mm:ss with Latin digits. Pure, so it is unit-tested in Node. */
export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, '0') : m;
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
}

export const MAX_FILE = 60 * 1024 * 1024; // per song, checked on both sides
export const EXT_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' };
/** The audio MIME type to upload with ('' = not audio). iPhones often give files no type, so the extension decides. */
export const audioType = (f) => (String(f.type || '').startsWith('audio/') ? f.type : EXT_TYPES[/\.(\w+)$/.exec(f.name || '')?.[1]?.toLowerCase()] || '');

/** A song you move off counts as played after 30 s or half of it (a skip at 0:05 of 3:00 doesn't, 1:40 does). */
export const countsAsPlayed = (pos, dur) => pos >= 30 || (dur > 0 && pos >= dur / 2);

/* ---------- colours for cover art and the page gradient ---------- */
export const hslToRgb = (h, s, l) => {
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
};
export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** WCAG contrast ratio of a colour against white. */
export function contrastWithWhite(rgb) {
  const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** hsl → rgb, darkened until white text on it reaches 4.5:1 (yellow, lime and cyan need it). */
export function readable(h, s, l) {
  let rgb = hslToRgb(h, s, l);
  while (contrastWithWhite(rgb) < 4.5 && l > 0) rgb = hslToRgb(h, s, (l = Math.max(0, l - 0.01)));
  return rgb;
}

/** Two distinct colours with ≥ 4.5:1 contrast for white text, from any string; same seed, same colours. */
export function artColors(seed) {
  let x = 2166136261; // FNV-1a
  for (const ch of String(seed)) x = Math.imul(x ^ ch.codePointAt(0), 16777619) >>> 0;
  const h1 = x % 360, h2 = (h1 + 35 + ((x >>> 9) % 50)) % 360;
  return [hex(readable(h1, 0.65, 0.45)), hex(readable(h2, 0.7, 0.28))];
}

/** A cover's colour for the page gradient: vivid (saturation ≥ 40 %, lightness ≤ 45 %), white text stays ≥ 4.5:1.
 *  Near-grey covers stay neutral instead of turning red. */
export function vivid(rgb) {
  const [h, s, l] = rgbToHsl(rgb);
  return readable(h, s < 0.12 ? s : Math.max(s, 0.4), Math.min(Math.max(l, 0.3), 0.45));
}
