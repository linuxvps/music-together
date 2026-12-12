import { $, show, store, session, iso, svg } from './ui.js';
import { recent, ago, REMOVED_MS } from './history.js';
// Static imports: start* must run synchronously inside the click handler so
// browsers (Safari especially) count it as a user gesture and allow audio.
import { startHost } from './host.js';
import { startListener } from './listener.js';

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
// The previous version kept whole songs on the device: remove them (and its per-room keys).
try { indexedDB?.deleteDatabase('baham'); } catch { /* unavailable */ }
try { for (const k of Object.keys(localStorage)) if (k.startsWith('baham.played.') || k === 'baham.current') localStorage.removeItem(k); } catch { /* private mode */ }

const params = new URLSearchParams(location.search);
const roomCode = (params.get('r') || '').toLowerCase();
// Host name from the invite link: display only, never trusted (the server sends the real one).
const hostHint = (params.get('n') || '').replace(/[\u0000-\u001f⁦-⁩‪-‮]/g, '').slice(0, 24);
const savedHost = session.get('baham.host');

/** Back into a room from a history entry: no join form. */
function rejoin(e) {
  show('landing', false);
  show('join', false);
  if (e.role === 'host') return startHost(e.name, e);
  history.replaceState(null, '', `/?r=${e.room}&n=${encodeURIComponent(e.hostName || '')}`);
  startListener(e.room, e.name, e.hostName, e.token);
}
let known = roomCode && recent.get(roomCode);
if (known?.removed && Date.now() - known.at > REMOVED_MS) known = null; // the link works as a fresh invite again

if (/^[a-z0-9]{6}$/.test(roomCode) && known && (known.token || known.hostKey)) {
  rejoin(known); // reopened link or reload: straight back in
} else if (/^[a-z0-9]{6}$/.test(roomCode)) {
  show('landing', false);
  show('join');
  if (hostHint) $('joinTitle').textContent = `${iso(hostHint)} invited you`;
  $('listenerName').value = store.get('baham.name', '');
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('listenerName').value.trim();
    store.set('baham.name', name);
    show('join', false);
    startListener(roomCode, name, hostHint);
  });
} else if (params.has('host') && savedHost?.name) {
  // Host reloaded the page: reclaim the same room. Audio resumes on the first tap.
  show('landing', false);
  startHost(savedHost.name);
} else {
  $('hostName').value = store.get('baham.name', '');
  $('createForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('hostName').value.trim();
    store.set('baham.name', name);
    show('landing', false);
    startHost(name);
  });
  renderRecent();
}

/** Landing: the rooms this device was in, newest first; one tap rejoins. */
function renderRecent() {
  const list = recent.list();
  show('recent', list.length > 0);
  $('recentList').replaceChildren(...list.map((e) => {
    const li = document.createElement('li');
    const label = e.role === 'host' ? 'Your room' : `${e.hostName || 'Someone'}'s room`, when = ago(Date.now() - e.at);
    li.innerHTML = `<span class="thumb">${svg(e.role === 'host' ? 'heart' : 'headphones')}</span>
      <button class="qplay qm btn" type="button"><span class="qt" dir="auto"></span><span class="qa"></span></button>
      <button class="icon rm" type="button">${svg('x', 'sm')}</button>`;
    li.querySelector('.qt').textContent = e.role === 'host' ? label : `${iso(e.hostName || 'Someone')}'s room`;
    li.querySelector('.qa').textContent = `${e.role === 'host' ? 'Host' : 'Listener'} · ${when}`;
    li.querySelector('.qplay').setAttribute('aria-label', `Rejoin ${e.role === 'host' ? 'your room' : label}, ${when}`);
    li.querySelector('.qplay').onclick = () => rejoin(e);
    li.querySelector('.rm').setAttribute('aria-label', `Remove ${label} from recent rooms`);
    li.querySelector('.rm').onclick = () => { recent.remove(e.room); renderRecent(); $('hostName').focus(); };
    return li;
  }));
}
