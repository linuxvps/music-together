import { $, show, setStatus, iso } from './ui.js';
import { Signal } from './ws.js';
import { setupSocial } from './social.js';
import { startPlayer } from './player.js';
import { recent } from './history.js';
import * as keepAwake from './keepawake.js';
import { setupSettings } from './settings.js';

const REJOIN_MS = 120_000;

/** Call from a user gesture (the join button) so audio can start; a direct rejoin (from history) gets the tap-to-start overlay.
 *  token: this device's seat in the room, from Recent rooms. */
export function startListener(roomId, name, hostHint = '', token = '') {
  document.body.classList.add('listener');
  $('room').classList.add('listener');
  show('room');
  keepAwake.enable(); // still inside the join click

  let hostName = hostHint || 'The host', dead = false;
  let joinedOnce = false, rejoinUntil = 0, rejoinTimer = null; // a server restart can make us rejoin before the host recreated the room

  /** A full panel for the waiting/failure states; once joined, the player decides what shows. */
  function stage(kind) {
    const H = iso(hostName);
    const [icon, title, text, cls, action] = {
      connecting: ['loader', `Connecting you to ${H}…`, '', 'spin'],
      away: ['wifioff', 'The room is restarting', `Waiting for ${H} to open it again…`],
      noRoom: ['door', 'This room is closed', `Ask ${H} for a new link.`],
      full: ['users', 'Room is full', 'Up to 10 people can listen together.'],
      closed: ['heart', 'This room has ended', 'Thanks for listening together.'],
      removed: ['door', 'You were removed from the room', `${H} removed you from the room.`, '', ['Back to start', () => { location.href = '/'; }]],
      locked: ['door', 'This room is locked', `Ask ${H} to unlock it.`],
      replaced: ['headphones', 'This room is open on another page', 'Keep listening there, or reload this page to listen here.'],
    }[kind];
    show('panel');
    show('np', false);
    $('panelIcon').setAttribute('href', `#i-${icon}`);
    $('panelArt').classList.toggle('spin', cls === 'spin');
    $('panelTitle').textContent = title;
    $('panelText').textContent = text;
    const acts = [];
    if (action) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'primary block', textContent: action[0] });
      b.onclick = action[1];
      acts.push(b);
    }
    $('panelActions').replaceChildren(...acts);
  }
  stage('connecting');

  const sig = new Signal(
    () => { setStatus('Joining…'); sig.send({ t: 'join', room: roomId, name, token: player.token() || token }); },
    () => { if (!dead) setStatus("You're offline, reconnecting…", 'bad'); },
  );
  const social = setupSocial(sig, () => player.me());
  const player = startPlayer(sig, { role: 'listener', social });
  setupSettings(player);

  sig.on('joined', (m) => {
    joinedOnce = true;
    rejoinUntil = 0;
    clearTimeout(rejoinTimer);
    hostName = m.host;
    player.welcome(m);
    // Remember this seat, so reopening the link (or Recent rooms) comes straight back in.
    entry = { room: m.room, role: 'listener', name: m.people.find((p) => p.id === m.peerId)?.name || name, hostName: m.host, token: m.token };
    recent.save(entry);
  });
  let entry = null;
  const seen = () => entry && recent.save(entry); // "last seen"
  addEventListener('pagehide', seen);
  document.addEventListener('visibilitychange', () => document.hidden && seen());

  sig.on('error', (m) => {
    const kind = { 'no-room': 'noRoom', full: 'full', removed: 'removed', locked: 'locked' }[m.code];
    if (!kind) return;
    // Rejoining after a drop: the host may not have recreated the room yet. Retry every 3 s for 2 minutes.
    if (kind === 'noRoom' && joinedOnce && (rejoinUntil ||= Date.now() + REJOIN_MS) > Date.now()) {
      setStatus(`Waiting for ${iso(hostName)}…`);
      stage('away');
      clearTimeout(rejoinTimer);
      rejoinTimer = setTimeout(() => sig.send({ t: 'join', room: roomId, name, token: player.token() || token }), 3000);
      return;
    }
    end({ full: 'Room is full', removed: 'Removed', locked: 'Room is locked' }[kind] || 'Room is closed', kind);
  });
  sig.on('removed', () => end('Removed', 'removed'));
  sig.on('closed', (m) => end(m.reason === 'replaced' ? 'Open on another page' : 'Room ended', m.reason === 'replaced' ? 'replaced' : 'closed'));

  function end(text, kind) {
    if (kind === 'removed') { if (!recent.get(roomId)?.removed) recent.removed(entry || { room: roomId, role: 'listener', name, hostName, token }); }
    else if (!['replaced', 'full', 'locked'].includes(kind)) recent.remove(roomId);
    entry = null;
    dead = true;
    player.stop();
    keepAwake.disable();
    setStatus(text, 'bad');
    stage(kind);
    sig.close();
  }
}
