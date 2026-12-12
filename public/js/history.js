/** Recent rooms, kept on this device only (localStorage, one key). Entries: {room, role, name, hostName, token|hostKey, at}.
 *  Pure list functions first (unit-tested in Node), then the storage glue. Never stores song data. */
export const KEY = 'baham.rooms';
export const MAX = 10;
export const TTL = 12 * 3600_000; // a room's max lifetime

/** Live entries only: well-formed, seen within TTL, one per room, newest first, at most MAX. */
export function live(list, now) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && typeof e.room === 'string' && Number.isFinite(e.at) && now - e.at < TTL)
    .sort((a, b) => b.at - a.at)
    .filter((e) => !seen.has(e.room) && seen.add(e.room))
    .slice(0, MAX);
}
export const put = (list, entry, now) => live([{ ...entry, at: now }, ...(Array.isArray(list) ? list : []).filter((e) => e?.room !== entry.room)], now);
export const drop = (list, room, now) => live((Array.isArray(list) ? list : []).filter((e) => e?.room !== room), now);
/** What Recent rooms shows: live entries, minus rooms you were removed from. */
export const visible = (list, now) => live(list, now).filter((e) => !e.removed);
/** A removed member's entry stays as a hidden marker for 2 minutes, so reloading the link shows "removed" again
 *  instead of the join form; after that the link works as a fresh invite. */
export const REMOVED_MS = 2 * 60_000;
export const find = (list, room, now) => live(list, now).find((e) => e.room === room) || null;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private mode */ } };
export const recent = {
  list: () => visible(read(), Date.now()),
  get: (room) => find(read(), room, Date.now()),
  save: (entry) => write(put(read(), entry, Date.now())),
  remove: (room) => write(drop(read(), room, Date.now())),
  removed: (entry) => write(put(read(), { ...entry, removed: true }, Date.now())),
};

/** "5 min ago" */
export function ago(ms) {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}
