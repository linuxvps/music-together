/** m:ss or h:mm:ss with Latin digits. Pure, so it is unit-tested in Node. */
export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, '0') : m;
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
}
