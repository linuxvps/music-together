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

  let hostName = hostHint || 'میزبان';
  let pc = null, run = serial(), myId = null, restarts = 0, hostOnline = false, hasTrack = false, audioOk = false, dead = false;
  let pos = { pos: 0, dur: 0, playing: false, at: performance.now() };

  /* ---------- stage: one full panel per waiting/failure state ---------- */
  function stage(kind) {
    const H = iso(hostName);
    const S = {
      connecting: ['loader', `داریم وصلت می‌کنیم به ${H}…`, '', 'spin'],
      notHere: ['headphones', `${H} هنوز نیومده`, 'همین‌جا بمون؛ وقتی بیاد خودش شروع می‌شه.'],
      choosing: ['music', `${H} داره آهنگ انتخاب می‌کنه 🎶`, 'یه لحظه صبر کن…'],
      away: ['wifioff', `${H} یه لحظه قطع شد`, 'منتظریم برگرده…'],
      failed: ['wifioff', 'صدا نمی‌رسه 😕', 'احتمالاً شبکه‌ات اجازه نمی‌ده. با Wi‑Fi یا اینترنت دیگه امتحان کن.', '', ['دوباره امتحان کن', () => { restarts = 0; retry(); }]],
      noRoom: ['door', 'این اتاق دیگه باز نیست', `از ${H} یه لینک تازه بگیر.`],
      full: ['users', 'اتاق پره 😕', 'حداکثر ۱۰ نفر می‌تونن با هم گوش بدن.'],
      closed: ['heart', `${H} اتاق رو بست`, 'ممنون که با هم بودین 💞'],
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
    () => { setStatus('در حال ورود…'); sig.send({ t: 'join', room: roomId, name }); },
    () => { if (!dead) setStatus('اینترنتت قطع شد، داریم دوباره وصل می‌شیم…', 'bad'); },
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
        if (restarts++ < MAX_RESTARTS) { setStatus('صدا یه کم گیر کرده، داریم درستش می‌کنیم…', 'bad'); setTimeout(() => p === pc && retry(), 1500); }
        else { setStatus('صدا نمی‌رسه', 'bad'); stage('failed'); }
      }
    };
    return p;
  }
  const retry = () => { setStatus('دوباره داریم امتحان می‌کنیم…'); refresh(); sig.send({ t: 'signal', data: { restart: true } }); };

  function status() {
    if (!hostOnline) return setStatus(`منتظر ${iso(hostName)}…`);
    if (!audioOk) return setStatus(`داریم صدا رو از ${iso(hostName)} می‌گیریم…`);
    setStatus(pos.playing ? `با ${iso(hostName)} داری گوش می‌دی 💞` : `با ${iso(hostName)} · آهنگ نگه داشته شده`, 'ok');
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
    setStatus(kind === 'full' ? 'اتاق پره' : 'اتاق بسته‌ست', 'bad');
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
  sig.on('host-back', () => { hostOnline = true; toast(`${iso(hostName)} برگشت 🎉`); status(); refresh(); });
  sig.on('closed', () => {
    dead = true;
    setStatus('اتاق بسته شد', 'bad');
    stage('closed');
    pc?.close();
    sig.close();
  });

  function renderPeople(n) {
    const li = (txt) => Object.assign(document.createElement('li'), { textContent: txt });
    $('peopleList').replaceChildren(li(`میزبان: ${hostName}`), li(n === 1 ? 'فقط تو داری گوش می‌دی' : `${n} نفر دارن گوش می‌دن`));
  }

  /* ---------- now playing ---------- */
  function showTrack(t) {
    hasTrack = !!t?.title;
    $('title').textContent = t.title || '—';
    $('artist').textContent = [t.artist, t.album].filter(Boolean).join(' · ');
    $('cover').src = t.cover || '';
    setAmbient(t.cover);
    document.title = `${t.title} · با هم`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album,
        artwork: t.cover ? [{ src: t.cover, sizes: '256x256', type: 'image/jpeg' }] : [] });
    }
    refresh();
  }

  function setPos(p) {
    pos = { ...p, at: performance.now() };
    $('listenState').textContent = p.playing ? 'در حال پخش' : `${hostName} آهنگ رو نگه داشته`;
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
    $('lMute').setAttribute('aria-label', muted ? 'صدادار' : 'بی‌صدا');
  }
  $('lVolume').oninput = () => { vol = Number($('lVolume').value); muted = false; store.set('baham.lvol', vol); applyVol(); };
  $('lMute').onclick = () => { muted = !muted; applyVol(); };
  applyVol();
}
