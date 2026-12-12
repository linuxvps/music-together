import { $, show, toast, setStatus, fmtTime, iso, store, coverFor, paintRange, queueRow, setRowState, queueCount, renderUpNext, mirrorPeople } from './ui.js';
import { Signal } from './ws.js';
import { iceConfig, tuneSdp, serial, reportState } from './rtc.js';
import { startVisualizer } from './visualizer.js';
import { setupSocial } from './social.js';
import { sendFile, isAudio, MAX_FILE } from './files.js';
import * as keepAwake from './keepawake.js';

const MAX_RESTARTS = 3;
const REJOIN_MS = 120_000;

/** Must be called from a user gesture (the join button) so audio can start. */
export async function startListener(roomId, name, hostHint = '') {
  document.body.classList.add('listener');
  $('room').classList.add('listener');
  show('room');
  keepAwake.enable(); // still inside the join click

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
  let filesDc = null; // opened by the host; carries the songs we share
  let joinedOnce = false, rejoinUntil = 0, rejoinTimer = null; // a server restart can make us rejoin before the host recreated the room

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
  setupSocial(sig, () => myId);
  /** Playback commands go to the host, which validates and applies them. */
  const control = (data) => (hostOnline ? sig.send({ t: 'control', data }) : toast(`${iso(hostName)} is offline`));

  function newPc(hostId) {
    pc?.close();
    run = serial();
    const p = (pc = new RTCPeerConnection(cfg));
    filesDc = null;
    reportState(p, (m) => sig.send(m), 'listener');
    p.onicecandidate = (e) => e.candidate && sig.send({ t: 'signal', to: hostId, data: { cand: e.candidate.toJSON() } });
    p.ontrack = (e) => {
      audio.srcObject = e.streams[0];
      play();
      vizSrc?.disconnect();
      vizSrc = ctx.createMediaStreamSource(e.streams[0]);
      vizSrc.connect(analyser); // analyser only; the <audio> element does the playback
    };
    p.ondatachannel = (e) => { if (p === pc && e.channel.label === 'files') filesDc = e.channel; };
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

  /* Back from a lock or the background: the OS may have paused the audio or dropped the connection. */
  const broken = () => !pc || ['failed', 'disconnected', 'closed'].includes(pc.connectionState);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || dead) return;
    ctx.resume();
    if (!hasTrack || !hostOnline || (!audio.paused && !broken())) return;
    toast('Back — reconnecting audio…');
    play();
    // A pc that is still connecting is left alone, so a restart never races a rejoin that's already under way.
    setTimeout(() => { if (!dead && hostOnline && broken()) { audioOk = false; restarts = 0; retry(); } }, 3000);
  });

  sig.on('joined', (m) => {
    joinedOnce = true;
    rejoinUntil = 0;
    clearTimeout(rejoinTimer);
    myId = m.peerId;
    hostName = m.host;
    hostOnline = m.hostOnline;
    pc?.close();
    pc = null;
    audioOk = false;
    if (m.snapshot.track) showTrack(m.snapshot.track);
    if (m.snapshot.pos) setPos(m.snapshot.pos);
    if (m.snapshot.queue) renderQueue(m.snapshot.queue);
    status();
    refresh();
  });

  sig.on('error', (m) => {
    const kind = { 'no-room': 'noRoom', full: 'full' }[m.code];
    if (!kind) return;
    // Rejoining after a drop: the host may not have recreated the room yet. Retry every 3 s for 2 minutes.
    if (kind === 'noRoom' && joinedOnce && (rejoinUntil ||= Date.now() + REJOIN_MS) > Date.now()) {
      hostOnline = false;
      status();
      stage('away');
      clearTimeout(rejoinTimer);
      rejoinTimer = setTimeout(() => sig.send({ t: 'join', room: roomId, name }), 3000);
      return;
    }
    dead = true;
    keepAwake.disable();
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
    else if (kind === 'queue') renderQueue(data);
  });
  sig.on('count', (m) => renderPeople(m.n));
  sig.on('host-away', () => { hostOnline = false; audioOk = false; status(); refresh(); });
  sig.on('host-back', () => { hostOnline = true; toast(`${iso(hostName)} is back`); status(); refresh(); });
  sig.on('closed', () => {
    dead = true;
    keepAwake.disable();
    setStatus('Room ended', 'bad');
    stage('closed');
    pc?.close();
    sig.close();
  });

  function renderPeople(n) {
    const li = (txt) => Object.assign(document.createElement('li'), { textContent: txt });
    $('peopleList').replaceChildren(li(`Host: ${hostName}`), li(n === 1 ? 'Only you are listening' : `${n} people listening`));
    mirrorPeople();
  }

  /* ---------- now playing ---------- */
  function showTrack(t) {
    hasTrack = !!t?.title;
    $('title').textContent = t.title || '—';
    $('artist').textContent = [t.artist, t.album].filter(Boolean).join(' · ');
    coverFor(hasTrack ? { title: t.title, artist: t.artist, src: t.cover } : null);
    document.title = `${t.title} · Ba Ham`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album,
        artwork: t.cover ? [{ src: t.cover, sizes: '256x256', type: 'image/jpeg' }] : [] });
    }
    refresh();
  }

  function setPos(p) {
    pos = { ...p, at: performance.now() };
    $('listenState').textContent = p.playing ? 'Playing' : 'Paused';
    $('stage').classList.toggle('paused', !p.playing);
    $('stage').classList.toggle('idle', false);
    $('playIcon').setAttribute('href', p.playing ? '#i-pause' : '#i-play');
    $('playBtn').setAttribute('aria-label', p.playing ? 'Pause' : 'Play');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p.playing ? 'playing' : 'paused';
    status();
  }

  let seeking = false;
  setInterval(() => {
    const cur = Math.min(pos.dur || Infinity, pos.pos + (pos.playing ? (performance.now() - pos.at) / 1000 : 0));
    $('tDur').textContent = fmtTime(pos.dur);
    if (seeking) return;
    $('tCur').textContent = fmtTime(cur);
    $('seek').value = pos.dur ? (cur / pos.dur) * 1000 : 0;
    $('seek').setAttribute('aria-valuetext', `${fmtTime(cur)} of ${fmtTime(pos.dur)}`);
    paintRange($('seek'));
  }, 250);

  /* ---------- shared controls: transport, seek, queue taps ---------- */
  $('playBtn').onclick = () => control({ a: 'toggle' });
  $('nextBtn').onclick = () => control({ a: 'next' });
  $('prevBtn').onclick = () => control({ a: 'prev' });
  // Lock screen / notification controls. Play also restarts local audio the OS paused; only real changes reach the host.
  if ('mediaSession' in navigator) {
    const h = { play: () => { play(); if (!pos.playing) control({ a: 'toggle' }); }, pause: () => pos.playing && control({ a: 'toggle' }),
      nexttrack: () => control({ a: 'next' }), previoustrack: () => control({ a: 'prev' }) };
    for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch { /* unsupported */ } }
  }
  // Shuffle/repeat are the host's settings; listeners see their state only.
  $('shuffleBtn').disabled = $('repeatBtn').disabled = true;
  const seekTo = () => ($('seek').value / 1000) * (pos.dur || 0);
  $('seek').addEventListener('input', () => { seeking = true; paintRange($('seek')); $('tCur').textContent = fmtTime(seekTo()); });
  // Letting go without a change (or a cancelled drag) must not freeze the position display.
  for (const ev of ['pointerup', 'pointercancel', 'blur']) $('seek').addEventListener(ev, () => setTimeout(() => { seeking = false; }));
  $('seek').addEventListener('change', () => {
    seeking = false;
    if (!pos.dur) return;
    pos = { ...pos, pos: seekTo(), at: performance.now() };
    control({ a: 'seek', t: pos.pos });
  });
  for (const list of ['queue', 'upList']) $(list).addEventListener('click', (e) => {
    const id = e.target.closest('li')?.dataset.id;
    if (id) control({ a: 'play', id });
  });

  function renderQueue(q) {
    if (!Array.isArray(q?.items)) return;
    $('queue').replaceChildren(...q.items.map((t) => { const li = queueRow(t); setRowState(li, t.state); return li; }));
    $('qCount').textContent = queueCount(q.items.map((t) => t.state));
    renderUpNext(q.items);
    show('qEmpty', !q.items.length);
    for (const [id, on] of [['shuffleBtn', !!q.shuffle], ['repeatBtn', q.repeat === 'all' || q.repeat === 'one']]) {
      $(id).classList.toggle('on', on);
      $(id).setAttribute('aria-pressed', on);
    }
    $('repeatIcon').setAttribute('href', q.repeat === 'one' ? '#i-repeat1' : '#i-repeat');
  }

  /* ---------- add songs from this phone: sent to the host over the data channel, one at a time ---------- */
  let sending = Promise.resolve();
  $('fileInput').onchange = (e) => { sendSongs([...e.target.files]); e.target.value = ''; };
  function sendSongs(files) {
    if (!files.some(isAudio)) return toast('No audio files selected');
    for (const f of files) {
      if (!isAudio(f)) { toast(`${iso(f.name)} isn't an audio file`); continue; }
      if (f.size > MAX_FILE) { toast(`${iso(f.name)} is too big. The limit is 60 MB.`); continue; }
      const li = document.createElement('li');
      li.innerHTML = '<span class="xn" dir="auto"></span><progress max="1" value="0"></progress>';
      li.querySelector('.xn').textContent = f.name;
      const bar = li.querySelector('progress');
      bar.setAttribute('aria-label', `Sending ${f.name}`);
      $('xfers').append(li);
      sending = sending
        .then(() => {
          if (filesDc?.readyState !== 'open') throw new Error('not connected');
          return sendFile(filesDc, f, (x) => { bar.value = x; });
        })
        .then(() => li.remove(), () => {
          li.classList.add('bad');
          li.querySelector('.xn').textContent = `Couldn't send ${iso(f.name)}`;
          toast(`Couldn't send ${iso(f.name)}`);
          setTimeout(() => li.remove(), 6000);
        });
    }
  }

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
