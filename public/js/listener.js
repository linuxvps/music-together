import { $, show, toast, setStatus, fmtTime, iso, store, setAmbient, paintRange } from './ui.js';
import { Signal } from './ws.js';
import { iceConfig, tuneSdp, serial, reportState } from './rtc.js';
import { startVisualizer } from './visualizer.js';
import { setupSocial } from './social.js';

const MAX_RESTARTS = 3;

/** Must be called from a user gesture (the join button) so audio can start. */
export async function startListener(roomId, name, hostHint = '') {
  document.body.classList.add('listener');
  $('room').classList.add('listener');
  show('room');

  // Unlock audio while we're still inside the click handler.
  const audio = new Audio();
  audio.autoplay = true;
  audio.play().catch(() => {});
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  startVisualizer($('viz'), analyser);
  let vizSrc = null;

  let hostName = hostHint || 'The host';
  let pc = null, run = serial(), myId = null, restarts = 0, hostOnline = false, hasTrack = false, audioOk = false, dead = false;
  let pos = { pos: 0, dur: 0, playing: false, at: performance.now() };

  /* ---------- stage: one full panel per waiting/failure state ---------- */
  function stage(kind) {
    const H = iso(hostName);
    const S = {
      connecting: ['loader', `Connecting you to ${H}…`, '', 'spin'],
      notHere: ['headphones', `${H} isn't here yet`, 'Stay on this page. It starts by itself when they arrive.'],
      choosing: ['music', `${H} is picking a song`, 'Just a moment…'],
      away: ['wifioff', `${H} dropped for a moment`, 'Waiting for them to come back…'],
      failed: ['wifioff', "Can't hear anything", 'Your network may be blocking the audio. Try Wi‑Fi or another connection.', '', ['Try again', () => { restarts = 0; retry(); }]],
      noRoom: ['door', 'This room is closed', `Ask ${H} for a new link.`],
      full: ['users', 'Room is full', 'Up to 10 people can listen together.'],
      closed: ['heart', `${H} ended the room`, 'Thanks for listening together.'],
    }[kind];
    const showPanel = !!S;
    show('panel', showPanel);
    show('np', !showPanel);
    if (!S) return;
    const [icon, title, text, cls, action] = S;
    $('panelIcon').setAttribute('href', `#i-${icon}`);
    $('panelArt').classList.toggle('spin', cls === 'spin');
    $('panelTitle').textContent = title;
    $('panelText').textContent = text;
    const acts = [];
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'primary block';
      b.textContent = action[0];
      b.onclick = action[1];
      acts.push(b);
    }
    $('panelActions').replaceChildren(...acts);
  }
  /** Picks the right stage from the current facts. */
  function refresh() {
    if (dead) return;
    if (!myId) stage('connecting');
    else if (!hostOnline) stage(hasTrack ? 'away' : 'notHere');
    else if (!hasTrack) stage('choosing');
    else stage(null);
  }
  stage('connecting');

  const cfg = await iceConfig();
  const sig = new Signal(
    () => { setStatus('Joining…'); sig.send({ t: 'join', room: roomId, name }); },
    () => { if (!dead) setStatus("You're offline, reconnecting…", 'bad'); },
  );
  const social = setupSocial(sig, () => myId);

  function newPc(hostId) {
    pc?.close();
    run = serial();
    const p = (pc = new RTCPeerConnection(cfg));
    reportState(p, (m) => sig.send(m), 'listener');
    p.onicecandidate = (e) => e.candidate && sig.send({ t: 'signal', to: hostId, data: { cand: e.candidate.toJSON() } });
    p.ontrack = (e) => {
      audio.srcObject = e.streams[0];
      play();
      vizSrc?.disconnect();
      vizSrc = ctx.createMediaStreamSource(e.streams[0]);
      vizSrc.connect(analyser); // analyser only; the <audio> element does the playback
    };
    p.onconnectionstatechange = () => {
      if (p !== pc) return;
      const s = p.connectionState;
      if (s === 'connected') { restarts = 0; audioOk = true; status(); refresh(); }
      else if (s === 'failed') {
        audioOk = false;
        if (restarts++ < MAX_RESTARTS) { setStatus('Audio got stuck, fixing it…', 'bad'); setTimeout(() => p === pc && retry(), 1500); }
        else { setStatus("Can't hear anything", 'bad'); stage('failed'); }
      }
    };
    return p;
  }
  const retry = () => { setStatus('Trying again…'); refresh(); sig.send({ t: 'signal', data: { restart: true } }); };

  function status() {
    if (!hostOnline) return setStatus(`Waiting for ${iso(hostName)}…`);
    if (!audioOk) return setStatus(`Connecting to ${iso(hostName)}…`);
    setStatus(pos.playing ? `Listening with ${iso(hostName)}` : `With ${iso(hostName)} · paused`, 'ok');
  }

  function play() {
    ctx.resume();
    audio.play().then(() => show('tapToStart', false)).catch(() => { show('tapToStart'); $('tapToStart').querySelector('button').focus(); });
  }
  $('tapToStart').onclick = () => { play(); show('tapToStart', false); };

  sig.on('joined', (m) => {
    myId = m.peerId;
    hostName = m.host;
    hostOnline = m.hostOnline;
    pc?.close();
    pc = null;
    audioOk = false;
    if (m.snapshot.track) showTrack(m.snapshot.track);
    if (m.snapshot.pos) setPos(m.snapshot.pos);
    status();
    refresh();
  });

  sig.on('error', (m) => {
    const kind = { 'no-room': 'noRoom', full: 'full' }[m.code];
    if (!kind) return;
    dead = true;
    setStatus(kind === 'full' ? 'Room is full' : 'Room is closed', 'bad');
    stage(kind);
    sig.close();
  });

  sig.on('signal', ({ from, data }) => {
    if (data.sdp?.type === 'offer') {
      const p = newPc(from);
      run(async () => {
        await p.setRemoteDescription(data.sdp);
        const ans = await p.createAnswer();
        await p.setLocalDescription({ type: 'answer', sdp: tuneSdp(ans.sdp) });
        sig.send({ t: 'signal', to: from, data: { sdp: p.localDescription.toJSON() } });
      });
    } else if (data.cand && pc) {
      const p = pc;
      run(() => p.addIceCandidate(data.cand));
    }
  });

  sig.on('state', ({ kind, data }) => {
    if (kind === 'track') showTrack(data);
    else if (kind === 'pos') setPos(data);
  });
  sig.on('count', (m) => renderPeople(m.n));
  sig.on('host-away', () => { hostOnline = false; audioOk = false; status(); refresh(); });
  sig.on('host-back', () => { hostOnline = true; toast(`${iso(hostName)} is back`); status(); refresh(); });
  sig.on('closed', () => {
    dead = true;
    setStatus('Room ended', 'bad');
    stage('closed');
    pc?.close();
    sig.close();
  });

  function renderPeople(n) {
    const li = (txt) => Object.assign(document.createElement('li'), { textContent: txt });
    $('peopleList').replaceChildren(li(`Host: ${hostName}`), li(n === 1 ? 'Only you are listening' : `${n} people listening`));
  }

  /* ---------- now playing ---------- */
  function showTrack(t) {
    hasTrack = !!t?.title;
    $('title').textContent = t.title || '—';
    $('artist').textContent = [t.artist, t.album].filter(Boolean).join(' · ');
    $('cover').src = t.cover || '';
    setAmbient(t.cover);
    document.title = `${t.title} · Ba Ham`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album,
        artwork: t.cover ? [{ src: t.cover, sizes: '256x256', type: 'image/jpeg' }] : [] });
    }
    refresh();
  }

  function setPos(p) {
    pos = { ...p, at: performance.now() };
    $('listenState').textContent = p.playing ? 'Playing' : `${iso(hostName)} paused the song`;
    $('stage').classList.toggle('paused', !p.playing);
    $('stage').classList.toggle('idle', false);
    status();
  }

  setInterval(() => {
    const cur = Math.min(pos.dur || Infinity, pos.pos + (pos.playing ? (performance.now() - pos.at) / 1000 : 0));
    $('lCur').textContent = fmtTime(cur);
    $('lDur').textContent = fmtTime(pos.dur);
    $('lBar').style.width = `${pos.dur ? (cur / pos.dur) * 100 : 0}%`;
  }, 250);

  /* ---------- volume (hidden where the browser ignores it, e.g. iOS) ---------- */
  const probe = new Audio();
  probe.volume = 0.5;
  if (probe.volume === 1) show('lVolRow', false);
  let vol = store.get('baham.lvol', 1), muted = false;
  function applyVol() {
    audio.volume = vol;
    audio.muted = muted;
    $('lVolume').value = vol;
    paintRange($('lVolume'));
    $('lMuteIcon').setAttribute('href', muted || vol === 0 ? '#i-mute' : '#i-vol');
    $('lMute').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }
  $('lVolume').oninput = () => { vol = Number($('lVolume').value); muted = false; store.set('baham.lvol', vol); applyVol(); };
  $('lMute').onclick = () => { muted = !muted; applyVol(); };
  applyVol();
}
