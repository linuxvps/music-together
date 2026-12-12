/**
 * Minimal ID3v2.2/2.3/2.4 reader: title, artist, album, cover picture.
 * Anything else (m4a, flac, broken tags) falls back to the file name.
 */
const FRAMES = {
  TIT2: 'title', TPE1: 'artist', TALB: 'album', APIC: 'picture',
  TT2: 'title', TP1: 'artist', TAL: 'album', PIC: 'picture',
};

const synchsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

function decodeText(enc, bytes) {
  const label = ['latin1', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'latin1';
  return new TextDecoder(label).decode(bytes).replace(/\0+$/, '').split('\0')[0].trim();
}

/** Index after the NUL terminator for the given text encoding. */
function skipString(b, o, enc) {
  if (enc === 1 || enc === 2) {
    while (o + 1 < b.length && (b[o] || b[o + 1])) o += 2;
    return o + 2;
  }
  while (o < b.length && b[o]) o++;
  return o + 1;
}

/** Returns the full tag length (header included) or 0 when there is no ID3v2 tag. */
export function id3Length(head) {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  return 10 + synchsafe(head, 6) + (head[5] & 0x10 ? 10 : 0);
}

export function parseId3(b) {
  const out = {};
  if (!id3Length(b)) return out;
  const ver = b[3];
  const flags = b[5];
  const end = Math.min(b.length, 10 + synchsafe(b, 6));
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  let o = 10;
  if (flags & 0x40 && ver > 2) o += ver === 4 ? synchsafe(b, o) : be32(b, o) + 4; // extended header

  while (o + hdrLen <= end) {
    const id = String.fromCharCode(...b.subarray(o, o + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = ver === 2 ? (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5]
      : ver === 4 ? synchsafe(b, o + 4) : be32(b, o + 4);
    const start = o + hdrLen;
    o = start + size;
    if (size <= 0 || o > end) break;
    const key = FRAMES[id];
    if (!key || out[key]) continue;
    const f = b.subarray(start, start + size);
    const enc = f[0];
    if (key === 'picture') {
      let p = 1, mime;
      if (ver === 2) { // PIC: 3-char format
        const fmt = String.fromCharCode(f[1], f[2], f[3]).toLowerCase();
        mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
        p = 4;
      } else {
        const z = f.indexOf(0, 1);
        mime = new TextDecoder('latin1').decode(f.subarray(1, z)) || 'image/jpeg';
        if (!mime.includes('/')) mime = `image/${mime.toLowerCase() === 'png' ? 'png' : 'jpeg'}`;
        p = z + 1;
      }
      p += 1; // picture type
      p = skipString(f, p, enc); // description
      if (p < f.length) out.picture = { mime, data: f.slice(p) };
    } else {
      const t = decodeText(enc, f.subarray(1));
      if (t) out[key] = t;
    }
  }
  return out;
}

/** "Artist - Title.mp3" → {artist, title}; otherwise just the name. */
export function fromFileName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(.+?)\s+[-–]\s+(.+)$/);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { title: base };
}

/** Reads tags from a File/Blob in the browser. */
export async function readTags(file) {
  const fallback = fromFileName(file.name || '');
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    const len = id3Length(head);
    if (!len) return fallback;
    const tag = parseId3(new Uint8Array(await file.slice(0, Math.min(len, 8 * 1024 * 1024)).arrayBuffer()));
    return { ...fallback, ...tag };
  } catch {
    return fallback;
  }
}
