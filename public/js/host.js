import { $, show, toast, setStatus, session, openSheetById } from './ui.js';
import { Signal } from './ws.js';
import { setupSocial } from './social.js';
import { startPlayer } from './player.js';
import { recent } from './history.js';
import * as keepAwake from './keepawake.js';
import { setupSettings } from './settings.js';

/** The room's creator: playback is shared by everyone (player.js); the host adds the invite.
 *  from: {room, hostKey} of a room to reclaim (a Recent rooms entry); otherwise this tab's last room, if any. */
export function startHost(name, from = null) {
  document.body.classList.add('host');
  $('room').classList.add('host');
  show('room');
  keepAwake.enable(); // still inside the create click

  let saved = from ? { room: from.room, hostKey: from.hostKey, name } : session.get('baham.host') || {};
  let roomId = null, invitedRoom = null;
  const sig = new Signal(
    () => { setStatus('Setting up your room…'); sig.send({ t: 'create', name, room: saved.room, hostKey: saved.hostKey }); },
    () => setStatus("You're offline, reconnecting…", 'bad'),
  );
  const social = setupSocial(sig, () => player.me());
  const player = startPlayer(sig, { role: 'host', social });

  sig.on('created', (m) => {
    if (saved.room && saved.room !== m.room) { toast('Your old room had closed. Send the new link.', { ms: 5000 }); recent.remove(saved.room); }
    roomId = m.room;
    saved = { room: m.room, hostKey: m.hostKey, name };
    session.set('baham.host', saved);
    recent.save({ room: m.room, role: 'host', name, hostName: name, hostKey: m.hostKey });
    history.replaceState(history.state, '', '/?host');
    updateInvite();
    player.welcome(m);
    // Guided start: show the invite sheet once per fresh room (not again after a reload).
    if (invitedRoom !== m.room && session.get('baham.invited') !== m.room && m.people.length <= 1 && !document.querySelector('.sheet.open')) {
      invitedRoom = m.room;
      session.set('baham.invited', m.room);
      openSheetById('inviteSheet', $('inviteBtn'));
    }
  });
  sig.on('error', (m) => {
    if (m.code === 'bad-host-key') { session.del('baham.host'); recent.remove(saved.room); saved = {}; sig.send({ t: 'create', name }); }
  });
  sig.on('closed', (m) => {
    setStatus(m.reason === 'replaced' ? 'This room is open on another page' : 'Room ended', 'bad');
    if (m.reason !== 'replaced') { session.del('baham.host'); recent.remove(roomId); roomId = null; }
    player.stop();
    keepAwake.disable();
    sig.close();
  });

  const seen = () => roomId && recent.save({ room: roomId, role: 'host', name, hostName: name, hostKey: saved.hostKey }); // "last seen"
  addEventListener('pagehide', seen);
  document.addEventListener('visibilitychange', () => document.hidden && seen());

  /* ---------- invite ---------- */
  function inviteUrl() { return `${location.origin}/?r=${roomId}&n=${encodeURIComponent(name)}`; }
  function updateInvite() {
    const url = inviteUrl(), text = `Come listen to music with me 🎧\n${url}`;
    $('inviteLink').value = url;
    $('tgShare').href = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent('Come listen to music with me 🎧')}`;
    $('waShare').href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  }
  const openInvite = (e) => roomId ? openSheetById('inviteSheet', e?.currentTarget) : toast('One moment, the room is still being set up');
  $('inviteBtn').onclick = openInvite;
  document.addEventListener('click', (e) => { if (e.target.closest('[data-invite]')) openInvite(e); });
  $('copyBtn').onclick = async () => {
    try { await navigator.clipboard.writeText($('inviteLink').value); }
    catch { $('inviteLink').select(); document.execCommand('copy'); } // http: no Clipboard API
    toast('Link copied. Send it!');
  };
  show('nativeShare', !!navigator.share);
  $('nativeShare').onclick = () => navigator.share({ title: 'Ba Ham', text: 'Come listen to music with me 🎧', url: inviteUrl() }).catch(() => {});

  setupSettings(player);
}
