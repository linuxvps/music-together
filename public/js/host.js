import { $, show, toast, setStatus, store, session, openSheetById, paintRange } from './ui.js';
import { Signal } from './ws.js';
import { setupSocial } from './social.js';
import { startPlayer } from './player.js';
import * as keepAwake from './keepawake.js';

const EQ_LABELS = ['60', '230', '910', '3.6k', '14k'];
const PRESETS = { flat: [0, 0, 0, 0, 0], bass: [7, 4, 0, 0, 1], vocal: [-2, 0, 4, 3, 0], treble: [0, 0, 0, 4, 7] };
const PRESET_NAMES = { flat: 'Flat', bass: 'Bass boost', vocal: 'Vocals', treble: 'Bright' };
const SLEEP = [['', 'Off'], ['15', '15 min'], ['30', '30 min'], ['60', '1 hour'], ['end', 'End of this song']];

/** The room's creator: playback is shared by everyone (player.js); the host only adds invite and settings. */
export function startHost(name) {
  document.body.classList.add('host');
  $('room').classList.add('host');
  show('room');
  keepAwake.enable(); // still inside the create click

  let saved = session.get('baham.host') || {};
  let roomId = null, invitedRoom = null;
  const sig = new Signal(
    () => { setStatus('Setting up your room…'); sig.send({ t: 'create', name, room: saved.room, hostKey: saved.hostKey }); },
    () => setStatus("You're offline, reconnecting…", 'bad'),
  );
  const social = setupSocial(sig, () => player.me());
  const player = startPlayer(sig, { role: 'host', social });

  sig.on('created', (m) => {
    if (saved.room && saved.room !== m.room) toast('Your old room had closed. Send the new link.', { ms: 5000 });
    roomId = m.room;
    saved = { room: m.room, hostKey: m.hostKey, name };
    session.set('baham.host', saved);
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
    if (m.code === 'bad-host-key') { session.del('baham.host'); saved = {}; sig.send({ t: 'create', name }); }
  });
  sig.on('closed', (m) => {
    setStatus(m.reason === 'replaced' ? 'This room is open on another page' : 'Room ended', 'bad');
    if (m.reason !== 'replaced') session.del('baham.host');
    player.stop();
    keepAwake.disable();
    sig.close();
  });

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

  /* ---------- settings sheet: EQ (this phone only; not on iOS) and the sleep timer ---------- */
  $('settingsBtn').onclick = (e) => openSheetById('settingsSheet', e.currentTarget);
  const { eq } = player;
  show('eqSetting', eq.length > 0);
  let eqState = store.get('baham.eq', { preset: 'flat', gains: PRESETS.flat });
  const presetBtns = Object.entries(PRESET_NAMES).map(([k, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => { eqState = { preset: k, gains: [...PRESETS[k]] }; applyEq(); };
    b.dataset.k = k;
    $('eqPresets').append(b);
    return b;
  });
  const eqInputs = EQ_LABELS.map((label) => {
    const lab = document.createElement('span');
    lab.textContent = `${label} Hz`;
    const r = document.createElement('input');
    Object.assign(r, { type: 'range', min: -12, max: 12, step: 1 });
    r.setAttribute('aria-label', `${label} Hz`);
    const val = document.createElement('span');
    val.className = 'num ltr';
    r.oninput = () => { eqState = { preset: 'custom', gains: eqInputs.map((x) => Number(x.value)) }; applyEq(); };
    $('eqBands').append(lab, r, val);
    r.valEl = val;
    return r;
  });
  function applyEq() {
    eqState.gains.forEach((g, i) => {
      if (eq[i]) eq[i].gain.value = g;
      eqInputs[i].value = g;
      paintRange(eqInputs[i]);
      eqInputs[i].valEl.textContent = `${g > 0 ? '+' : ''}${g} dB`;
      eqInputs[i].setAttribute('aria-valuetext', `${g} decibels`);
    });
    presetBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === eqState.preset));
    store.set('baham.eq', eqState);
  }
  applyEq();

  // The sleep timer pauses the room (playback is shared now).
  let sleepTimer = null, sleepTrack = null;
  const goodNight = () => { setSleep(''); player.control({ a: 'pause' }); toast('Good night 🌙'); };
  // ponytail: "end of this song" pauses once the next song has started, so a moment of it plays; a server-side stop needs a new control.
  player.onSync = (st) => { if (sleepTrack && st.play.trackId !== sleepTrack) goodNight(); };
  const sleepBtns = SLEEP.map(([v, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.v = v;
    b.onclick = () => {
      setSleep(v);
      if (v === 'end') toast('Stops at the end of this song');
      else if (v) toast(`Stops in ${label}`);
    };
    $('sleepSeg').append(b);
    return b;
  });
  function setSleep(v) {
    clearTimeout(sleepTimer);
    sleepTrack = v === 'end' ? player.current() : null;
    if (v && v !== 'end') sleepTimer = setTimeout(goodNight, Number(v) * 60_000);
    sleepBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));
  }
  setSleep('');
}
