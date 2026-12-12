/** m:ss or h:mm:ss with Latin digits. Pure, so it is unit-tested in Node. */
export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, '0') : m;
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
}

/** A song you move off counts as played after 30 s or half of it (a skip at 0:05 of 3:00 doesn't, 1:40 does). */
export const countsAsPlayed = (pos, dur) => pos >= 30 || (dur > 0 && pos >= dur / 2);
