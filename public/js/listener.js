import { $, show, setStatus, iso } from './ui.js';
import { Signal } from './ws.js';
import { setupSocial } from './social.js';
import { startPlayer } from './player.js';
import * as keepAwake from './keepawake.js';

const REJOIN_MS = 120_000;

/** Must be called from a user gesture (the join button) so audio can start. */
export function startListener(roomId, name, hostHint = '') {
  document.body.classList.add('listener');
  $('room').classList.add('listener');
  show('room');
  keepAwake.enable(); // still inside the join click

  let hostName = hostHint || 'The host', dead = false;
  let joinedOnce = false, rejoinUntil = 0, rejoinTimer = null; // a server restart can make us rejoin before the host recreated the room

  /** A full panel for the waiting/failure states; once joined, the player decides what shows. */
  function stage(kind) {
    const H = iso(hostName);
    const [icon, title, text, cls] = {
      connecting: ['loader', `Connecting you to ${H}…`, '', 'spin'],
      away: ['wifioff', 'The room is restarting', `Waiting for ${H} to open it again…`],
      noRoom: ['door', 'This room is closed', `Ask ${H} for a new link.`],
      full: ['users', 'Room is full', 'Up to 10 people can listen together.'],
      closed: ['heart', 'This room has ended', 'Thanks for listening together.'],
    }[kind];
    show('panel');
    show('np', false);
    $('panelIcon').setAttribute('href', `#i-${icon}`);
    $('panelArt').classList.toggle('spin', cls === 'spin');
    $('panelTitle').textContent = title;
    $('panelText').textContent = text;
    $('panelActions').replaceChildren();
  }
  stage('connecting');

  const sig = new Signal(
    () => { setStatus('Joining…'); sig.send({ t: 'join', room: roomId, name }); },
    () => { if (!dead) setStatus("You're offline, reconnecting…", 'bad'); },
  );
  const social = setupSocial(sig, () => player.me());
  const player = startPlayer(sig, { role: 'listener', social });

  sig.on('joined', (m) => {
    joinedOnce = true;
    rejoinUntil = 0;
    clearTimeout(rejoinTimer);
    hostName = m.host;
    player.welcome(m);
  });

  sig.on('error', (m) => {
    const kind = { 'no-room': 'noRoom', full: 'full' }[m.code];
    if (!kind) return;
    // Rejoining after a drop: the host may not have recreated the room yet. Retry every 3 s for 2 minutes.
    if (kind === 'noRoom' && joinedOnce && (rejoinUntil ||= Date.now() + REJOIN_MS) > Date.now()) {
      setStatus(`Waiting for ${iso(hostName)}…`);
      stage('away');
      clearTimeout(rejoinTimer);
      rejoinTimer = setTimeout(() => sig.send({ t: 'join', room: roomId, name }), 3000);
      return;
    }
    end(kind === 'full' ? 'Room is full' : 'Room is closed', kind);
  });
  sig.on('closed', () => end('Room ended', 'closed'));

  function end(text, kind) {
    dead = true;
    player.stop();
    keepAwake.disable();
    setStatus(text, 'bad');
    stage(kind);
    sig.close();
  }
}
