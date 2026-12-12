import { $, show, store, session, iso } from './ui.js';
// Static imports: start* must run synchronously inside the click handler so
// browsers (Safari especially) count it as a user gesture and allow audio.
import { startHost } from './host.js';
import { startListener } from './listener.js';

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

const params = new URLSearchParams(location.search);
const roomCode = (params.get('r') || '').toLowerCase();
// Host name from the invite link: display only, never trusted (the server sends the real one).
const hostHint = (params.get('n') || '').replace(/[\u0000-\u001f⁦-⁩‪-‮]/g, '').slice(0, 24);
const savedHost = session.get('baham.host');

if (/^[a-z0-9]{6}$/.test(roomCode)) {
  show('landing', false);
  show('join');
  if (hostHint) $('joinTitle').textContent = `${iso(hostHint)} دعوتت کرده 💌`;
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
}
