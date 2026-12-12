/**
 * Keeps the host's queue on the device (IndexedDB), so a reload doesn't lose it.
 * Each track's file is written once; the order is a small separate record.
 */
const DB = 'baham', VER = 1;
let dbp;

function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('tracks', { keyPath: 'id' });
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}

export const library = {
  async load() {
    try {
      const [order, all] = await Promise.all([
        tx('meta', 'readonly', (s) => s.get('order')),
        tx('tracks', 'readonly', (s) => s.getAll()),
      ]);
      const byId = new Map(all.map((t) => [t.id, t]));
      return (order || []).map((id) => byId.get(id)).filter(Boolean);
    } catch { return []; }
  },
  /** Returns false when the device refused (quota). */
  async put(track) {
    const { id, file, title, artist, album, cover, duration, by } = track;
    try { await tx('tracks', 'readwrite', (s) => s.put({ id, file, title, artist, album, cover, duration, by })); return true; }
    catch { return false; }
  },
  async remove(ids) {
    try { await tx('tracks', 'readwrite', (s) => ids.forEach((id) => s.delete(id))); } catch { /* ignore */ }
  },
  async saveOrder(ids) {
    try { await tx('meta', 'readwrite', (s) => s.put(ids, 'order')); } catch { /* ignore */ }
  },
  async clear() {
    try { await Promise.all([tx('tracks', 'readwrite', (s) => s.clear()), tx('meta', 'readwrite', (s) => s.clear())]); } catch { /* ignore */ }
  },
};
