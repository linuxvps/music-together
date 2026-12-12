import { $, show, toast, setStatus, fmtTime, iso, store, session, openSheetById, setAmbient, paintRange } from './ui.js';
import { Signal } from './ws.js';
import { iceConfig, tuneSdp, serial, reportState } from './rtc.js';
import { readTags } from './id3.js';
import { library } from './store.js';
import { startVisualizer } from './visualizer.js';
import { setupSocial } from './social.js';

const EQ_FREQS = [60, 230, 910, 3600, 14000];
const EQ_LABELS = ['60', '230', '910', '3.6k', '14k'];
const PRESETS = { flat: [0, 0, 0, 0, 0], bass: [7, 4, 0, 0, 1], vocal: [-2, 0, 4, 3, 0], treble: [0, 0, 0, 4, 7] };
const PRESET_NAMES = { flat: 'Flat', bass: 'Bass boost', vocal: 'Vocals', treble: 'Bright' };
const SLEEP = [['', 'Off'], ['15', '15 min'], ['30', '30 min'], ['60', '1 hour'], ['end', 'End of this song']];
const REPEAT_LABEL = { off: 'Repeat: off', all: 'Repeat: all', one: 'Repeat: this song' };
const MAX_PEER_RETRIES = 3;
const SEARCH_MIN = 12; // queue search only appears for longer queues

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const shuffled = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const svg = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export async function startHost(name) {
  document.body.classList.add('host');
  $('room').classList.add('host');
  show('room');

  /* ---------- audio graph: <audio> → EQ → analyser → {listeners, speakers} ---------- */
  if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iOS: don't obey the silent switch
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const audio = new Audio();
  audio.preload = 'auto';
  const src = ctx.createMediaElementSource(audio);
  const eq = EQ_FREQS.map((f, i) => {
    const b = ctx.createBiquadFilter();
    b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
    b.frequency.value = f;
    b.Q.value = 1;
    return b;
  });
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  const dest = ctx.createMediaStreamDestination();
  const localGain = ctx.createGain();
  [src, ...eq, analyser].reduce((a, b) => (a.connect(b), b));
  analyser.connect(dest);
  analyser.connect(localGain).connect(ctx.destination);
  startVisualizer($('viz'), analyser);

  /* ---------- state ---------- */
  let tracks = [];
  let current = null;
  let shuffle = store.get('baham.shuffle', false);
  let repeat = store.get('baham.repeat', 'off');
  let shuffleOrder = [];
  let sleepTimer = null, sleepAtEnd = false;
  const byId = (id) => tracks.find((t) => t.id === id);

  /* ---------- signaling ---------- */
  let saved = session.get('baham.host') || {};
  let roomId = null, myId = null, online = false, invitedRoom = null;
  const peers = new Map(); // peerId -> {pc, name, run, tries}

  const sig = new Signal(
    () => { setStatus('Setting up your room…'); sig.send({ t: 'create', name, room: saved.room, hostKey: saved.hostKey }); },
    () => { online = false; setStatus("You're offline, reconnecting…", 'bad'); },
  );
  const social = setupSocial(sig, () => myId);

  sig.on('created', (m) => {
    if (saved.room && saved.room !== m.room) toast('Your old room had closed. Send the new link.', { ms: 5000 });
    roomId = m.room;
    myId = m.peerId;
    online = true;
    saved = { room: m.room, hostKey: m.hostKey, name };
    session.set('baham.host', saved);
    history.replaceState(history.state, '', '/?host');
    updateInvite();
    // Guided start: show the invite sheet once per fresh room (not again after a reload).
    if (invitedRoom !== m.room && session.get('baham.invited') !== m.room && !m.peers.length && !document.querySelector('.sheet.open')) {
      invitedRoom = m.room;
      session.set('baham.invited', m.room);
      openSheetById('inviteSheet', $('inviteBtn'));
    }
    const live = new Set(m.peers.map((p) => p.peerId));
    for (const id of peers.keys()) if (!live.has(id)) closePeer(id);
    for (const p of m.peers) if (!peers.has(p.peerId)) addPeer(p.peerId, p.name);
    renderPeople();
    const t = byId(current);
    if (t) broadcastTrack(t);
    broadcastPos();
  });
  sig.on('error', (m) => {
    if (m.code === 'bad-host-key') { session.del('baham.host'); saved = {}; sig.send({ t: 'create', name }); }
  });
  sig.on('closed', (m) => {
    if (m.reason === 'replaced') { setStatus('This room is open on another page', 'bad'); sig.close(); }
  });
  sig.on('peer-joined', (m) => { social.system(`${iso(m.name)} joined`); toast(`${iso(m.name)} joined`); addPeer(m.peerId, m.name); });
  sig.on('peer-left', (m) => {
    const p = peers.get(m.peerId);
    if (p) social.system(`${iso(p.name)} left`);
    closePeer(m.peerId);
  });
  sig.on('signal', ({ from, data }) => {
    const p = peers.get(from);
    if (data.restart) return addPeer(from, p?.name || '', 0);
    if (!p) return;
    if (data.sdp) p.run(() => p.pc.setRemoteDescription(data.sdp));
    if (data.cand) p.run(() => p.pc.addIceCandidate(data.cand));
  });

  async function addPeer(peerId, peerName, tries = peers.get(peerId)?.tries ?? 0) {
    closePeer(peerId, false);
    const p = { pc: null, name: peerName, run: serial(), tries };
    peers.set(peerId, p);
    renderPeople();
    p.pc = new RTCPeerConnection(await iceConfig());
    if (peers.get(peerId) !== p) return p.pc.close(); // left while we were fetching ICE config
    const pc = p.pc;
    reportState(pc, (m) => sig.send(m), 'host');
    for (const tr of dest.stream.getAudioTracks()) pc.addTrack(tr, dest.stream);
    pc.onicecandidate = (e) => e.candidate && sig.send({ t: 'signal', to: peerId, data: { cand: e.candidate.toJSON() } });
    pc.onconnectionstatechange = () => {
      renderPeople();
      if (pc.connectionState === 'connected') p.tries = 0;
      if (pc.connectionState === 'failed' && peers.get(peerId) === p) {
        if (p.tries < MAX_PEER_RETRIES) setTimeout(() => peers.get(peerId) === p && addPeer(peerId, peerName, p.tries + 1), 1500);
        else social.system(`Audio can't reach ${iso(peerName)}. Ask them to try Wi‑Fi.`);
      }
    };
    p.run(async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription({ type: 'offer', sdp: tuneSdp(offer.sdp) });
      sig.send({ t: 'signal', to: peerId, data: { sdp: pc.localDescription.toJSON() } });
    });
  }

  function closePeer(peerId, rerender = true) {
    const p = peers.get(peerId);
    if (!p) return;
    p.pc?.close();
    peers.delete(peerId);
    if (rerender) renderPeople();
  }

  /** Status pill (opens the invite sheet while alone) + people sheet. */
  function renderPeople() {
    const list = [...peers.values()];
    const live = list.filter((p) => p.pc?.connectionState === 'connected');
    if (!online) { /* keep the offline status */ }
    else if (!list.length) setStatus('Alone · tap to invite');
    else if (live.length) setStatus(live.length === 1 ? `Listening with ${iso(live[0].name)}` : `${live.length} people listening`, 'ok');
    else setStatus(`Connecting to ${iso(list[0].name)}…`);
    const pill = $('statusPill'), target = online && !list.length ? 'inviteSheet' : 'peopleSheet';
    pill.dataset.sheet = target;
    pill.setAttribute('aria-controls', target);
    pill.setAttribute('aria-label', target === 'inviteSheet' ? 'Invite someone' : "Who's here");
    pill.setAttribute('aria-expanded', $(target).classList.contains('open'));
    $('peopleList').replaceChildren(...(list.length ? list.map((p) => {
      const s = p.pc?.connectionState;
      const li = document.createElement('li');
      const st = s === 'connected' ? ['ok', 'Listening'] : s === 'failed' ? ['bad', "Can't hear you"] : ['', 'Connecting…'];
      li.innerHTML = `<span class="thumb">${svg('headphones')}</span><div class="qm"><div class="qt" dir="auto"></div><div class="qa"><span class="dot ${st[0]}"></span> ${st[1]}</div></div>`;
      li.querySelector('.qt').textContent = p.name;
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Nobody here yet. Send the invite link.' })]));
  }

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

  /* ---------- broadcasting now-playing ---------- */
  function broadcastTrack(t) {
    sig.send({ t: 'broadcast', kind: 'track', data: { title: t.title, artist: t.artist || '', album: t.album || '', cover: t.thumb || '', duration: audio.duration || t.duration || 0 } });
  }
  function broadcastPos() {
    sig.send({ t: 'broadcast', kind: 'pos', data: { pos: audio.currentTime || 0, dur: audio.duration || 0, playing: !audio.paused && !!current } });
  }
  setInterval(() => !audio.paused && broadcastPos(), 1000);

  async function makeThumb(t) {
    if (t.thumb !== undefined || !t.cover) return;
    t.thumb = '';
    try {
      const img = await createImageBitmap(t.cover);
      const s = 256, c = document.createElement('canvas');
      c.width = c.height = s;
      const k = Math.max(s / img.width, s / img.height);
      c.getContext('2d').drawImage(img, (s - img.width * k) / 2, (s - img.height * k) / 2, img.width * k, img.height * k);
      t.thumb = c.toDataURL('image/jpeg', 0.8);
    } catch { /* unreadable cover */ }
  }

  /* ---------- library ---------- */
  let warnedQuota = false;
  async function addFiles(files) {
    const audioFiles = [...files].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|flac|ogg|opus|wav)$/i.test(f.name));
    if (!audioFiles.length) return toast('No audio files found');
    const added = [];
    for (const file of audioFiles) {
      const tag = await readTags(file);
      const t = { id: newId(), file, title: tag.title || file.name, artist: tag.artist || '', album: tag.album || '',
        cover: tag.picture ? new Blob([tag.picture.data], { type: tag.picture.mime }) : null, duration: 0 };
      hydrate(t);
      tracks.push(t);
      added.push(t.id);
      if (!(await library.put(t)) && !warnedQuota) { warnedQuota = true; toast("Your phone is low on space. The queue won't survive a reload.", { ms: 5000 }); }
    }
    if (shuffle) for (const id of added) shuffleOrder.splice(shuffleOrder.indexOf(current) + 1 + Math.floor(Math.random() * (shuffleOrder.length - shuffleOrder.indexOf(current))), 0, id);
    saveOrder();
    render();
    probeDurations();
    toast(added.length === 1 ? 'Song added' : `${added.length} songs added`);
    if (!current) playTrack(shuffle ? shuffleOrder[0] : added[0]);
  }

  function hydrate(t) {
    t.coverUrl = t.cover ? URL.createObjectURL(t.cover) : '';
    return t;
  }

  function removeTrack(id) {
    const i = tracks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const t = tracks[i], si = shuffleOrder.indexOf(id), wasCurrent = id === current, wasPlaying = !audio.paused;
    if (wasCurrent) {
      const o = order();
      const nextId = o.slice(o.indexOf(current) + 1).find((x) => x !== id);
      if (nextId) playTrack(nextId, { autoplay: wasPlaying }); else stopAll();
    }
    tracks.splice(i, 1);
    if (si >= 0) shuffleOrder.splice(si, 1);
    library.remove([id]);
    saveOrder();
    render();
    toast('Removed', { action: 'Undo', onAction: () => {
      tracks.splice(Math.min(i, tracks.length), 0, t);
      if (si >= 0) shuffleOrder.splice(Math.min(si, shuffleOrder.length), 0, id);
      library.put(t);
      saveOrder();
      render();
      if (!current) playTrack(id, { autoplay: false });
    } });
  }

  function stopAll() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    current = null;
    store.set('baham.current', null);
    showNowPlaying(null);
    broadcastPos();
  }

  const saveOrder = () => library.saveOrder(tracks.map((t) => t.id));

  let probing = false;
  async function probeDurations() {
    if (probing) return;
    probing = true;
    const probe = new Audio();
    probe.preload = 'metadata';
    for (const t of tracks) {
      if (t.duration || !byId(t.id)) continue;
      const url = URL.createObjectURL(t.file);
      t.duration = await new Promise((res) => {
        probe.onloadedmetadata = () => res(probe.duration);
        probe.onerror = () => res(0);
        probe.src = url;
      });
      URL.revokeObjectURL(url);
      library.put(t);
      const d = document.querySelector(`li[data-id="${t.id}"] .qd`);
      if (d) d.textContent = fmtTime(t.duration);
    }
    probe.removeAttribute('src');
    probing = false;
  }

  /* ---------- playback ---------- */
  const order = () => (shuffle ? shuffleOrder : tracks.map((t) => t.id));

  function playTrack(id, { autoplay = true } = {}) {
    const t = byId(id);
    if (!t) return;
    current = id;
    store.set('baham.current', id);
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(t.file);
    if (autoplay) { ctx.resume(); audio.play().catch(() => {}); }
    showNowPlaying(t);
    makeThumb(t).then(() => { if (current === id) { broadcastTrack(t); setMediaSession(t); } });
    markCurrent();
  }

  function next(auto = false) {
    const o = order();
    if (!o.length) return;
    let i = o.indexOf(current) + 1;
    if (i >= o.length) {
      if (auto && repeat === 'off') { audio.pause(); audio.currentTime = 0; return; }
      if (shuffle) { shuffleOrder = shuffled(tracks.map((t) => t.id)); return playTrack(shuffleOrder[0]); }
      i = 0;
    }
    playTrack(o[i]);
  }

  function prev() {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    const o = order();
    if (!o.length) return;
    playTrack(o[(o.indexOf(current) - 1 + o.length) % o.length]);
  }

  function togglePlay() {
    if (!current) { const o = order(); if (o.length) playTrack(o[0]); else $('fileInput').click(); return; }
    ctx.resume();
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  /* keep the screen on while playing (only works on https / localhost) */
  let wakeLock = null;
  const wake = async (on) => {
    if (!('wakeLock' in navigator)) return;
    try { if (on && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.onrelease = () => { wakeLock = null; }; } else if (!on) await wakeLock?.release(); }
    catch { /* not allowed */ }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !audio.paused) wake(true); });

  function setPlayingUi(playing) {
    $('stage').classList.toggle('paused', !playing && !!current);
    $('stage').classList.toggle('idle', !current);
    $('playIcon').setAttribute('href', playing ? '#i-pause' : '#i-play');
    $('playBtn').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (navigator.mediaSession) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  audio.addEventListener('ended', () => {
    if (sleepAtEnd) { setSleep(''); toast('Good night 🌙'); broadcastPos(); return; }
    if (repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
    next(true);
  });
  audio.addEventListener('play', () => { setPlayingUi(true); wake(true); broadcastPos(); });
  audio.addEventListener('pause', () => { setPlayingUi(false); wake(false); broadcastPos(); });
  audio.addEventListener('seeked', broadcastPos);
  audio.addEventListener('loadedmetadata', () => {
    $('tDur').textContent = fmtTime(audio.duration);
    const t = byId(current);
    if (t) broadcastTrack(t);
  });
  let badStreak = 0; // stop skipping if every file in the queue is unplayable
  audio.addEventListener('playing', () => { badStreak = 0; });
  audio.addEventListener('error', () => {
    if (!current) return;
    if (++badStreak >= tracks.length) { badStreak = 0; audio.pause(); return toast('None of these files will play'); }
    toast("That one wouldn't play. Skipped to the next.");
    next(true);
  });

  let seeking = false;
  audio.addEventListener('timeupdate', () => {
    if (!seeking && audio.duration) { $('seek').value = (audio.currentTime / audio.duration) * 1000; paintRange($('seek')); }
    $('tCur').textContent = fmtTime(audio.currentTime);
    $('seek').setAttribute('aria-valuetext', `${fmtTime(audio.currentTime)} of ${fmtTime(audio.duration)}`);
    if (navigator.mediaSession?.setPositionState && audio.duration) {
      try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch { /* ignore */ }
    }
  });
  $('seek').addEventListener('input', () => { seeking = true; paintRange($('seek')); $('tCur').textContent = fmtTime(($('seek').value / 1000) * (audio.duration || 0)); });
  $('seek').addEventListener('change', () => { seeking = false; if (audio.duration) audio.currentTime = ($('seek').value / 1000) * audio.duration; });

  function showNowPlaying(t) {
    const hasTracks = tracks.length > 0;
    show('np', hasTracks || !!t);
    showEmpty(!hasTracks && !t);
    $('title').textContent = t ? t.title : 'Pick a song from the queue';
    $('artist').textContent = t ? [t.artist, t.album].filter(Boolean).join(' · ') : '';
    $('cover').src = t?.coverUrl || '';
    setAmbient(t?.coverUrl);
    document.title = t ? `${t.title} · Ba Ham` : 'Ba Ham';
    if (!t) { $('tCur').textContent = $('tDur').textContent = fmtTime(0); $('seek').value = 0; paintRange($('seek')); }
    setPlayingUi(!audio.paused && !!t);
  }

  function showEmpty(on) {
    show('panel', on);
    if (!on) return;
    $('panelIcon').setAttribute('href', '#i-music');
    $('panelArt').classList.remove('spin');
    $('panelTitle').textContent = 'Pick your first song';
    $('panelText').textContent = 'Add any songs from your phone. The moment one plays, they hear it too.';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'primary block';
    pick.innerHTML = `${svg('plus')}Pick songs`;
    pick.onclick = () => $('fileInput').click();
    const inv = document.createElement('button');
    inv.type = 'button';
    inv.className = 'secondary block';
    inv.dataset.invite = '';
    inv.innerHTML = `${svg('link', 'sm')}Invite`;
    $('panelActions').replaceChildren(pick, inv);
  }

  function setMediaSession(t) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album,
      artwork: t.thumb ? [{ src: t.thumb, sizes: '256x256', type: 'image/jpeg' }] : [] });
  }
  if ('mediaSession' in navigator) {
    const h = { play: togglePlay, pause: togglePlay, nexttrack: () => next(), previoustrack: prev,
      seekto: (d) => { audio.currentTime = d.seekTime; }, seekbackward: () => { audio.currentTime -= 10; }, seekforward: () => { audio.currentTime += 10; } };
    for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch { /* unsupported */ } }
  }

  $('playBtn').onclick = togglePlay;
  $('nextBtn').onclick = () => next();
  $('prevBtn').onclick = prev;

  function applyShuffle() {
    $('shuffleBtn').classList.toggle('on', shuffle);
    $('shuffleBtn').setAttribute('aria-pressed', shuffle);
    store.set('baham.shuffle', shuffle);
  }
  $('shuffleBtn').onclick = () => {
    shuffle = !shuffle;
    if (shuffle) shuffleOrder = [current, ...shuffled(tracks.map((t) => t.id).filter((id) => id !== current))].filter(Boolean);
    applyShuffle();
    toast(shuffle ? 'Shuffle on' : 'Shuffle off');
  };
  function applyRepeat() {
    $('repeatIcon').setAttribute('href', repeat === 'one' ? '#i-repeat1' : '#i-repeat');
    $('repeatBtn').classList.toggle('on', repeat !== 'off');
    $('repeatBtn').setAttribute('aria-pressed', repeat !== 'off');
    $('repeatBtn').setAttribute('aria-label', REPEAT_LABEL[repeat]);
    store.set('baham.repeat', repeat);
  }
  $('repeatBtn').onclick = () => {
    repeat = { off: 'all', all: 'one', one: 'off' }[repeat];
    applyRepeat();
    toast(REPEAT_LABEL[repeat]);
  };

  /* ---------- settings sheet: volume, EQ, sleep ---------- */
  let vol = store.get('baham.vol', 1), muted = false;
  function applyVol() {
    localGain.gain.value = muted ? 0 : vol;
    $('volume').value = vol;
    paintRange($('volume'));
    $('muteIcon').setAttribute('href', muted || vol === 0 ? '#i-mute' : '#i-vol');
    $('muteBtn').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }
  $('volume').oninput = () => { vol = Number($('volume').value); muted = false; store.set('baham.vol', vol); applyVol(); };
  $('muteBtn').onclick = () => { muted = !muted; applyVol(); };
  $('settingsBtn').onclick = (e) => openSheetById('settingsSheet', e.currentTarget);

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
  const eqInputs = EQ_FREQS.map((f, i) => {
    const lab = document.createElement('span');
    lab.textContent = `${EQ_LABELS[i]} Hz`;
    const r = document.createElement('input');
    Object.assign(r, { type: 'range', min: -12, max: 12, step: 1 });
    r.setAttribute('aria-label', `${EQ_LABELS[i]} Hz`);
    const val = document.createElement('span');
    val.className = 'num ltr';
    r.oninput = () => { eqState = { preset: 'custom', gains: eqInputs.map((x) => Number(x.value)) }; applyEq(); };
    $('eqBands').append(lab, r, val);
    r.valEl = val;
    return r;
  });
  function applyEq() {
    eqState.gains.forEach((g, i) => {
      eq[i].gain.value = g;
      eqInputs[i].value = g;
      paintRange(eqInputs[i]);
      eqInputs[i].valEl.textContent = `${g > 0 ? '+' : ''}${g} dB`;
      eqInputs[i].setAttribute('aria-valuetext', `${g} decibels`);
    });
    presetBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === eqState.preset));
    store.set('baham.eq', eqState);
  }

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
    sleepAtEnd = v === 'end';
    if (v && v !== 'end') sleepTimer = setTimeout(() => { audio.pause(); setSleep(''); toast('Good night 🌙'); }, Number(v) * 60_000);
    sleepBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));
  }
  setSleep('');

  /* ---------- queue UI ---------- */
  function markCurrent() {
    for (const li of $('queue').children) {
      const on = li.dataset.id === current;
      li.classList.toggle('on', on);
      li.querySelector('.qplay')?.setAttribute('aria-current', on ? 'true' : 'false');
    }
  }

  function render() {
    show('qTools', tracks.length >= SEARCH_MIN);
    const q = tracks.length >= SEARCH_MIN ? $('qSearch').value.trim().toLowerCase() : '';
    const items = tracks.filter((t) => !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q));
    $('queue').replaceChildren(...items.map((t) => {
      const li = document.createElement('li');
      li.dataset.id = t.id;
      li.innerHTML = `${q ? '' : `<button class="icon handle" type="button" aria-label="Move (Alt + arrow keys)">${svg('grip')}</button>`}
        ${t.coverUrl ? '<img class="thumb" alt="">' : `<span class="thumb">${svg('music', 'sm')}</span>`}
        <button class="qplay qm btn" type="button"><span class="qt" dir="auto"></span><span class="qa" dir="auto"></span></button>
        <span class="qd num">${t.duration ? fmtTime(t.duration) : ''}</span>
        <button class="icon rm" type="button">${svg('x', 'sm')}</button>`;
      if (t.coverUrl) li.querySelector('img').src = t.coverUrl;
      li.querySelector('.qt').textContent = t.title;
      li.querySelector('.qa').textContent = t.artist;
      li.querySelector('.rm').setAttribute('aria-label', `Remove ${t.title}`);
      return li;
    }));
    markCurrent();
    $('qCount').textContent = tracks.length ? `(${tracks.length})` : '';
    show('qEmpty', !tracks.length);
    if (!current) showNowPlaying(null);
    renderPeople();
  }

  $('queue').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li || e.target.closest('.handle')) return;
    if (e.target.closest('.rm')) return removeTrack(li.dataset.id);
    playTrack(li.dataset.id);
  });

  function moveTrack(id, delta) {
    const i = tracks.findIndex((t) => t.id === id), j = i + delta;
    if (i < 0 || j < 0 || j >= tracks.length) return;
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    saveOrder();
    render();
    $('queue').querySelector(`li[data-id="${id}"] .handle`)?.focus();
  }
  $('queue').addEventListener('keydown', (e) => {
    const h = e.target.closest('.handle');
    if (!h || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    moveTrack(h.closest('li').dataset.id, e.key === 'ArrowUp' ? -1 : 1);
  });

  // Drag to reorder with pointer events (works with touch, unlike HTML5 DnD).
  $('queue').addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.handle');
    if (!h) return;
    e.preventDefault();
    const li = h.closest('li'), list = $('queue'), scroller = list.closest('.body');
    li.classList.add('dragging');
    h.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const over = [...list.children].find((x) => x !== li && ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      if (over) { if (over !== li.nextSibling) list.insertBefore(li, over); } else list.append(li);
      const r = scroller.getBoundingClientRect();
      if (ev.clientY < r.top + 40) scroller.scrollTop -= 8; else if (ev.clientY > r.bottom - 40) scroller.scrollTop += 8;
    };
    const up = () => {
      li.classList.remove('dragging');
      h.removeEventListener('pointermove', move);
      tracks = [...list.children].map((x) => byId(x.dataset.id));
      saveOrder();
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up, { once: true });
    h.addEventListener('pointercancel', up, { once: true });
  });

  $('qSearch').oninput = render;
  $('qClear').onclick = () => {
    if (!confirm('Clear the whole queue?')) return;
    stopAll();
    tracks.forEach((t) => t.coverUrl && URL.revokeObjectURL(t.coverUrl));
    tracks = [];
    shuffleOrder = [];
    library.clear();
    render();
  };
  $('fileInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };

  // Drag & drop files from the desktop.
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; show('dropZone'); } });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; show('dropZone', false); } });
  addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
  addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    show('dropZone', false);
    addFiles(e.dataTransfer.files);
  });

  /* ---------- keyboard (never while a control has focus) ---------- */
  addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea,select,button,a,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.sheet.open')) return;
    // e.code, not e.key, so shortcuts also work on a Persian keyboard layout.
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowRight') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
    else if (e.code === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
    else if (e.code === 'KeyN') next();
    else if (e.code === 'KeyP') prev();
    else if (e.code === 'KeyM') { muted = !muted; applyVol(); }
  });

  /* ---------- restore ---------- */
  applyShuffle();
  applyRepeat();
  applyVol();
  applyEq();
  tracks = (await library.load()).map(hydrate);
  shuffleOrder = shuffled(tracks.map((t) => t.id));
  render();
  probeDurations();
  const last = store.get('baham.current');
  if (byId(last)) {
    shuffleOrder = [last, ...shuffleOrder.filter((id) => id !== last)];
    playTrack(last, { autoplay: false });
  } else showNowPlaying(null);
}
