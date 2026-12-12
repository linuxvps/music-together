/* The shared player for every member. The server owns the queue and the playback clock; each device plays
   the current song itself from the server (HTTP Range) with a plain <audio> element, aligned to the server
   clock. That keeps playing on a locked phone, and one phone locking never stops the others. */
import { $, show, toast, setStatus, fmtTime, iso, store, coverFor, paintRange, svg, queueRow, setRowState, queueCount, renderUpNext, mirrorPeople, isIOS } from './ui.js';
import { readTags } from './id3.js';
import { startVisualizer } from './visualizer.js';
import { MAX_FILE, audioType } from './format.js';

const DRIFT = 0.35; // seconds off the server timeline before we seek
const SEARCH_MIN = 12; // queue search only appears for longer queues
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const REPEAT_LABEL = { off: 'Repeat: off', all: 'Repeat: all', one: 'Repeat: this song' };

/** Call inside the click that enters the room (a user gesture), so audio is unlocked. */
export function startPlayer(sig, { role, social }) {
  const host = role === 'host';
  const life = new AbortController(), L = { signal: life.signal }, timers = [];
  const every = (fn, ms) => timers.push(setInterval(fn, ms));
  if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iOS: don't obey the silent switch
  const audio = new Audio();
  audio.preload = 'auto';
  audio.play().catch(() => {}); // unlock while still inside the click
  const preload = new Audio(); // warms the next song (the server lets the browser cache songs for the room's lifetime)
  preload.preload = 'auto';
  preload.muted = true;

  // EQ, volume gain and visualizer through Web Audio, except on iOS: a suspended AudioContext would silence a locked phone.
  let ctx = null, eq = [], gain = null;
  if (!isIOS && (window.AudioContext || window.webkitAudioContext)) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    eq = [60, 230, 910, 3600, 14000].map((f, i, a) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === a.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1;
      return b;
    });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    gain = ctx.createGain();
    [ctx.createMediaElementSource(audio), ...eq, analyser, gain].reduce((x, y) => (x.connect(y), y)).connect(ctx.destination);
    startVisualizer($('viz'), analyser);
  } else show('viz', false);

  /* ---------- server state + clock ---------- */
  let room = null, token = '', me = null, inst = null, st = null, loaded = null, people = [];
  const covers = {};
  let offset = 0;
  const samples = [];
  const serverNow = () => Date.now() + offset;
  /** Where the room is in the current song, in seconds. */
  const target = () => { const p = st.play; return p.paused ? p.pausedPos : (serverNow() - p.startedAt) / 1000; };
  const urlOf = (id) => `/api/rooms/${room}/tracks/${id}?t=${token}`;
  const byId = (id) => st?.queue.items.find((t) => t.id === id);

  // Playback waits for the first 5 clock samples (or 1.5 s), so a joiner never starts at a guessed position.
  let clockOk = false, fresh = 0;
  const clockReady = () => { if (!clockOk) { clockOk = true; if (st) apply(); } };
  sig.on('pong', ({ c, s }) => {
    const now = Date.now();
    if (now - c > 3000) return; // a stale answer measures nothing
    samples.push(s - (c + now) / 2);
    if (samples.length > 9) samples.shift();
    offset = median(samples);
    if (++fresh >= 5) clockReady(); else if (clockOk && st) apply();
  });
  const syncClock = () => { for (let i = 0; i < 5; i++) setTimeout(() => sig.send({ t: 'ping', c: Date.now() }), i * 150); };
  every(syncClock, 30_000);

  /** created/joined: a fresh snapshot of the room. */
  function welcome(m) {
    if (inst && m.inst !== inst) {
      // The server restarted and wiped its files: the old songs are gone.
      toast('Room restarted — add songs again', { ms: 6000 });
      social.system('Room restarted — add songs again');
      for (const a of [audio, preload]) a.removeAttribute('src');
      loaded = preloaded = null;
    }
    inst = m.inst; room = m.room; token = m.token; me = m.peerId;
    Object.assign(covers, m.covers);
    if (!clockOk) { fresh = 0; setTimeout(clockReady, 1500); }
    syncClock();
    setPeople(m.people, true);
    setLocked(m.locked);
    sync(m);
  }

  sig.on('sync', sync);
  sig.on('cover', ({ id, cover }) => { covers[id] = cover; });
  function sync(m) {
    const prev = st?.play.trackId;
    st = { play: m.play, queue: m.queue };
    renderQueue();
    showTrack(m.play.trackId !== prev || !prev);
    apply();
    api.onSync?.(st, prev);
  }

  /* ---------- playing in step with the server ---------- */
  let blocked = false, lead = 0, corrected = 0, preloaded = null;
  function apply() {
    const p = st?.play;
    setPlayingUi();
    if (!clockOk) return;
    if (!p?.trackId || !room) {
      if (audio.getAttribute('src')) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
      loaded = null;
      return;
    }
    if (loaded !== p.trackId) { loaded = p.trackId; audio.src = urlOf(p.trackId); }
    const next = st.queue.next;
    if (!next || next === p.trackId) { preload.removeAttribute('src'); preloaded = null; }
    else if (preloaded !== next) { preloaded = next; preload.src = urlOf(next); }
    const t = target(), dur = audio.duration;
    const over = dur > 0 && t >= dur - 0.05; // the server hasn't advanced yet; never restart the song
    if (p.paused || over) { if (!audio.paused) audio.pause(); }
    else if (audio.paused && !blocked) play();
    if (audio.readyState < 1) return; // loadedmetadata calls us again
    if (over) { if (!audio.ended) reportEnded(); return; }
    if (Math.abs(audio.currentTime - t) > DRIFT) {
      audio.currentTime = p.paused ? t : t + lead;
      corrected = performance.now();
    }
  }
  every(() => st && apply(), 2000);

  function play() {
    ctx?.resume();
    audio.play().then(() => { blocked = false; show('tapToStart', false); }, (e) => {
      if (e.name !== 'NotAllowedError') return; // e.g. aborted by a new song
      blocked = true;
      show('tapToStart');
      $('tapToStart').querySelector('button').focus();
    });
  }
  $('tapToStart').onclick = () => { blocked = false; show('tapToStart', false); play(); if (st) apply(); };

  let reported = '';
  function reportEnded() {
    const p = st?.play;
    if (!p?.trackId || reported === `${p.trackId}:${p.epoch}`) return;
    reported = `${p.trackId}:${p.epoch}`;
    sig.send({ t: 'ended', id: p.trackId, epoch: p.epoch });
  }
  audio.addEventListener('ended', () => { if (st?.play.trackId === loaded) reportEnded(); });
  audio.addEventListener('loadedmetadata', () => {
    if (!st) return;
    const t = byId(loaded);
    if (t && Number.isFinite(audio.duration) && audio.duration > (t.duration || 0) + 0.5) sig.send({ t: 'duration', id: t.id, d: audio.duration });
    apply();
  });
  // A seek takes a moment to land; learn how long, and aim that far ahead next time.
  // ponytail: only the seek latency is learned, not buffering stalls after it; the 2 s tick corrects those.
  audio.addEventListener('seeked', () => {
    if (!corrected || st?.play.paused || performance.now() - corrected > 5000) return;
    corrected = 0;
    lead = Math.min(1.5, Math.max(0, lead + target() - audio.currentTime));
  });
  audio.addEventListener('error', () => { if (loaded && audio.getAttribute('src')) toast("That song won't play on this device"); });
  audio.addEventListener('timeupdate', () => {
    if (navigator.mediaSession?.setPositionState && audio.duration) {
      try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch { /* ignore */ }
    }
  });

  // Back from a lock or the background: measure the clock again and catch up.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !st) return;
    syncClock();
    if (!st.play.paused && audio.paused && !blocked) toast('Back — catching up…');
    apply();
  }, L);

  /* ---------- now playing ---------- */
  function setPlayingUi() {
    const p = st?.play, has = !!p?.trackId, on = has && !p.paused;
    $('stage').classList.toggle('paused', has && p.paused);
    $('stage').classList.toggle('idle', !has);
    $('playIcon').setAttribute('href', on ? '#i-pause' : '#i-play');
    $('playBtn').setAttribute('aria-label', on ? 'Pause' : 'Play');
    $('listenState').textContent = has ? (on ? 'Playing' : 'Paused') : '';
    if (navigator.mediaSession) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
    status();
  }

  function showTrack(changed) {
    const t = byId(st.play.trackId), any = st.queue.items.length > 0;
    show('np', any || !!t);
    showEmpty(!any && !t);
    $('title').textContent = t ? t.title : 'Pick a song from the queue';
    $('artist').textContent = t ? [t.artist, t.album].filter(Boolean).join(' · ') : '';
    $('tDur').textContent = fmtTime(t?.duration || 0);
    if (!changed) return;
    coverFor(t && { title: t.title, artist: t.artist, src: covers[t.id] });
    document.title = t ? `${t.title} · Ba Ham` : 'Ba Ham';
    if (!t) { $('tCur').textContent = fmtTime(0); $('seek').value = 0; paintRange($('seek')); }
    if ('mediaSession' in navigator && t) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album,
        artwork: covers[t.id] ? [{ src: covers[t.id], sizes: '256x256', type: 'image/jpeg' }] : [] });
    }
  }

  function showEmpty(on) {
    show('panel', on);
    if (!on) return;
    $('panelIcon').setAttribute('href', '#i-music');
    $('panelArt').classList.remove('spin');
    $('panelTitle').textContent = 'Pick your first song';
    $('panelText').textContent = 'Add songs from your phone. Everyone in the room hears them together.';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'primary block';
    pick.innerHTML = `${svg('plus')}Pick songs`;
    pick.dataset.pick = '';
    const acts = [pick];
    if (host) {
      const inv = document.createElement('button');
      inv.type = 'button';
      inv.className = 'secondary block';
      inv.dataset.invite = '';
      inv.innerHTML = `${svg('link', 'sm')}Invite`;
      acts.push(inv);
    }
    $('panelActions').replaceChildren(...acts);
  }

  let seeking = false;
  every(() => {
    if (!st?.play.trackId) return;
    const dur = byId(st.play.trackId)?.duration || audio.duration || 0;
    const cur = Math.max(0, Math.min(dur || Infinity, target()));
    $('tDur').textContent = fmtTime(dur);
    if (seeking) return;
    $('tCur').textContent = fmtTime(cur);
    $('seek').value = dur ? (cur / dur) * 1000 : 0;
    $('seek').setAttribute('aria-valuetext', `${fmtTime(cur)} of ${fmtTime(dur)}`);
    paintRange($('seek'));
  }, 250);

  /* ---------- people + status ---------- */
  sig.on('people', (m) => { setPeople(m.list); setLocked(m.locked); });
  const gone = new Set(), kicked = new Set();
  function setPeople(list = [], quiet = false) {
    if (!quiet) {
      const before = new Set(people.map((p) => p.id)), now = new Set(list.map((p) => p.id));
      // A member who left (after the server's reconnect grace) and returns with their seat is "back", not new.
      for (const p of list) if (!before.has(p.id) && p.id !== me) { const w = `${iso(p.name)} ${gone.has(p.id) ? 'is back' : 'joined'}`; social.system(w); toast(w); }
      for (const p of people) if (!now.has(p.id) && p.id !== me && !kicked.has(p.id)) { social.system(`${iso(p.name)} left`); gone.add(p.id); }
    }
    people = list;
    renderPeople();
    status();
  }
  /** People with presence: "online", or "offline · 3 min" while their seat waits for them. The host can remove others. */
  function renderPeople() {
    $('peopleList').replaceChildren(...people.map((p) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="thumb">${svg('headphones')}</span><div class="qm"><div class="qt" dir="auto"></div><div class="qa"></div></div>`;
      li.querySelector('.qt').textContent = p.name;
      const presence = p.online === false ? `offline · ${Math.max(1, Math.round((serverNow() - p.since) / 60_000))} min` : 'online';
      li.querySelector('.qa').textContent = [p.host && 'Host', p.id === me && 'You', presence].filter(Boolean).join(' · ');
      li.classList.toggle('offline', p.online === false);
      if (host && !p.host && p.id !== me) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'icon rm', innerHTML: svg('x', 'sm') });
        b.dataset.kick = p.id;
        b.setAttribute('aria-label', `Remove ${p.name}`);
        li.append(b);
      }
      return li;
    }));
    mirrorPeople();
  }
  every(() => people.some((p) => p.online === false) && renderPeople(), 30_000);

  function status() {
    if (!room) return;
    const others = people.filter((p) => p.id !== me && p.online !== false), playing = st?.play.trackId && !st.play.paused;
    if (!others.length) setStatus(host ? 'Alone · tap to invite' : 'Only you are here', host ? 'warn' : 'ok');
    else {
      const who = others.length === 1 ? iso(others[0].name) : `${others.length} people`;
      setStatus(playing || !st?.play.trackId ? `Listening with ${who}` : `With ${who} · paused`, 'ok');
    }
    if (!host) return;
    const pill = $('statusPill'), sheet = people.some((p) => p.id !== me) ? 'peopleSheet' : 'inviteSheet';
    pill.dataset.sheet = sheet;
    pill.setAttribute('aria-controls', sheet);
    pill.setAttribute('aria-label', sheet === 'inviteSheet' ? 'Invite someone' : "Who's here");
    pill.setAttribute('aria-expanded', $(sheet).classList.contains('open'));
  }

  /* ---------- what people did, as chat lines ---------- */
  const adds = new Map(); // coalesces "Sara added 2 songs" from songs that arrive one by one
  let addsTimer;
  sig.on('did', ({ name, a, title, t, on, mode, id, v }) => {
    if (a === 'add') {
      adds.set(name, (adds.get(name) || 0) + 1);
      clearTimeout(addsTimer);
      addsTimer = setTimeout(() => {
        for (const [w, n] of adds) { const line = `${iso(w)} added ${n === 1 ? 'a song' : `${n} songs`}`; social.system(line); toast(line); }
        adds.clear();
      }, 1500);
      return;
    }
    if (a === 'goodnight') { social.system('Sleep timer: paused. Good night 🌙'); return toast('Good night 🌙'); }
    if (a === 'sleep') return social.system(`${iso(name)} ${v === 'end' ? 'set the music to stop after this song' : v ? `set a sleep timer: ${v} min` : 'turned the sleep timer off'}`);
    if (a === 'kick') { kicked.add(id); return social.system(`${iso(name)} removed ${iso(title)}`); }
    if (a === 'lock') { const l = `${iso(name)} ${on ? 'locked' : 'unlocked'} the room`; social.system(l); return toast(l); }
    const what = { pause: 'paused', resume: 'resumed', next: 'skipped', prev: 'went back', play: `picked ${iso(title)}`, seek: `jumped to ${fmtTime(t)}`,
      shuffle: `turned shuffle ${on ? 'on' : 'off'}`, repeat: REPEAT_LABEL[mode]?.toLowerCase(), remove: `removed ${iso(title)}`, clear: 'cleared the queue', move: `moved ${iso(title)}` }[a];
    if (what) social.system(`${iso(name)} ${what}`);
  });

  /* ---------- host: remove a member (with a confirmation), lock the room ---------- */
  function setLocked(on) {
    $('lockBtn').setAttribute('aria-pressed', !!on);
    $('lockBtn').textContent = on ? 'Room locked · tap to unlock' : 'Lock room';
  }
  if (host) {
    $('lockBtn').onclick = () => sig.send({ t: 'lock', on: $('lockBtn').getAttribute('aria-pressed') !== 'true' }) || toast("You're offline, reconnecting…");
    document.addEventListener('click', (e) => {
      const id = e.target.closest('[data-kick]')?.dataset.kick, p = people.find((x) => x.id === id);
      if (!p) return;
      const d = $('kickDialog');
      $('kickTitle').textContent = `Remove ${p.name}?`;
      d.onclose = () => { if (d.returnValue === 'remove') sig.send({ t: 'kick', id }); };
      d.returnValue = '';
      d.showModal();
    }, L);
  }

  /* ---------- controls: every member's change goes to the server, everyone follows ---------- */
  const control = (data) => sig.send({ t: 'control', data }) || toast("You're offline, reconnecting…");
  $('playBtn').onclick = () => {
    if (blocked) { blocked = false; return play(); } // this device was only waiting for a tap
    if (st?.play.paused !== false) play(); // starting: play now, inside the tap (iOS)
    control({ a: 'toggle' });
  };
  $('nextBtn').onclick = () => control({ a: 'next' });
  $('prevBtn').onclick = () => control({ a: 'prev' });
  $('shuffleBtn').onclick = () => control({ a: 'shuffle' });
  $('repeatBtn').onclick = () => control({ a: 'repeat' });
  const seekTo = () => ($('seek').value / 1000) * (byId(st?.play.trackId)?.duration || audio.duration || 0);
  $('seek').addEventListener('input', () => { seeking = true; paintRange($('seek')); $('tCur').textContent = fmtTime(seekTo()); });
  // Letting go without a change (or a cancelled drag) must not freeze the position display.
  for (const ev of ['pointerup', 'pointercancel', 'blur']) $('seek').addEventListener(ev, () => setTimeout(() => { seeking = false; }));
  $('seek').addEventListener('change', () => { seeking = false; if (st?.play.trackId) control({ a: 'seek', t: seekTo() }); });

  if ('mediaSession' in navigator) {
    const h = { play: () => { play(); control({ a: 'resume' }); }, pause: () => { if (!sig.send({ t: 'control', data: { a: 'pause' } })) audio.pause(); }, // offline (locked phone): at least stop here
      nexttrack: () => control({ a: 'next' }), previoustrack: () => control({ a: 'prev' }),
      seekto: (d) => control({ a: 'seek', t: d.seekTime }),
      seekbackward: () => st && control({ a: 'seek', t: target() - 10 }), seekforward: () => st && control({ a: 'seek', t: target() + 10 }) };
    for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch { /* unsupported */ } }
  }

  /* ---------- queue ---------- */
  function renderQueue() {
    const q = st.queue, items = q.items.map((t) => ({ ...t, coverUrl: covers[t.id] || '' }));
    const searchable = host && items.length >= SEARCH_MIN;
    show('qTools', searchable);
    const s = searchable ? $('qSearch').value.trim().toLowerCase() : '';
    const shown = items.filter((t) => !s || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(s));
    $('queue').replaceChildren(...shown.map((t) => { const li = queueRow(t, { handle: !s, remove: true }); setRowState(li, t.state); return li; }));
    $('qCount').textContent = queueCount(items.map((t) => t.state));
    // Up next in play order (shuffle included), starting after the current song.
    const i = q.order.indexOf(st.play.trackId), o = [...q.order.slice(i + 1), ...q.order.slice(0, i + 1)];
    renderUpNext(o.map((id) => items.find((t) => t.id === id)).filter(Boolean));
    show('qEmpty', !items.length);
    for (const [id, on] of [['shuffleBtn', q.shuffle], ['repeatBtn', q.repeat !== 'off']]) {
      $(id).classList.toggle('on', on);
      $(id).setAttribute('aria-pressed', on);
    }
    $('repeatIcon').setAttribute('href', q.repeat === 'one' ? '#i-repeat1' : '#i-repeat');
    $('repeatBtn').setAttribute('aria-label', REPEAT_LABEL[q.repeat]);
  }

  for (const list of ['queue', 'upList']) $(list).addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li?.dataset.id || e.target.closest('.handle')) return;
    if (e.target.closest('.rm')) return control({ a: 'remove', id: li.dataset.id });
    control({ a: 'play', id: li.dataset.id });
  });

  if (host) {
    $('qSearch').oninput = () => st && renderQueue();
    $('qClear').onclick = () => { if (confirm('Clear the whole queue for everyone?')) control({ a: 'clear' }); };
  }
  {
    const move = (id, to) => control({ a: 'move', id, t: to });
    $('queue').addEventListener('keydown', (e) => {
      const h = e.target.closest('.handle');
      if (!h || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const id = h.closest('li').dataset.id, i = st.queue.items.findIndex((t) => t.id === id);
      move(id, i + (e.key === 'ArrowUp' ? -1 : 1));
    });
    // Drag to reorder with pointer events (works with touch, unlike HTML5 DnD).
    $('queue').addEventListener('pointerdown', (e) => {
      const h = e.target.closest('.handle');
      if (!h) return;
      e.preventDefault();
      const li = h.closest('li'), list = $('queue'), scroller = list.closest('.body');
      li.classList.add('dragging');
      h.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        const over = [...list.children].find((x) => x !== li && ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
        if (over) { if (over !== li.nextSibling) list.insertBefore(li, over); } else list.append(li);
        const r = scroller.getBoundingClientRect();
        if (ev.clientY < r.top + 40) scroller.scrollTop -= 8; else if (ev.clientY > r.bottom - 40) scroller.scrollTop += 8;
      };
      const up = () => {
        li.classList.remove('dragging');
        h.removeEventListener('pointermove', onMove);
        const to = [...list.children].indexOf(li); // -1: a sync re-rendered the list mid-drag
        if (li.isConnected && to >= 0) move(li.dataset.id, to);
      };
      h.addEventListener('pointermove', onMove);
      h.addEventListener('pointerup', up, { once: true });
      h.addEventListener('pointercancel', up, { once: true });
    });
  }

  /* ---------- adding songs: uploaded to the room for its lifetime, then added to everyone's queue ---------- */
  let chain = Promise.resolve();
  $('fileInput').onchange = (e) => { upload([...e.target.files]); e.target.value = ''; };
  function upload(files) {
    if (!files.some(audioType)) return toast('No audio files found');
    for (const f of files) {
      const type = audioType(f);
      if (!type) { toast(`${iso(f.name)} isn't an audio file`); continue; }
      if (f.size > MAX_FILE) { toast(`${iso(f.name)} is too big. The limit is 60 MB.`); continue; }
      const li = document.createElement('li');
      li.innerHTML = '<span class="xn" dir="auto"></span><progress max="1" value="0"></progress>';
      li.querySelector('.xn').textContent = f.name;
      const bar = li.querySelector('progress');
      bar.setAttribute('aria-label', `Uploading ${f.name}`);
      $('xfers').append(li);
      chain = chain.then(() => send(f, type, (x) => { bar.value = x; })).then(() => li.remove(), (err) => {
        li.classList.add('bad');
        li.querySelector('.xn').textContent = `Couldn't add ${iso(f.name)}: ${err.message}`;
        toast(`Couldn't add ${iso(f.name)}: ${err.message}`, { ms: 5000 });
        setTimeout(() => li.remove(), 6000);
      });
    }
  }
  async function send(f, type, onProgress) {
    if (!room) throw new Error('not connected yet');
    const tag = await readTags(f);
    const [cover, duration] = await Promise.all([thumb(tag.picture), probeDuration(f)]);
    const { id } = await put(f, type, onProgress);
    if (!sig.send({ t: 'add', id, title: tag.title || f.name, artist: tag.artist || '', album: tag.album || '', duration, cover })) throw new Error("you're offline");
  }
  const UPLOAD_ERR = { 403: "you're no longer in this room", 404: 'the room has ended', 413: 'it is over 60 MB', 415: "it isn't an audio file", 507: 'the room has no space left for songs' };
  const put = (f, type, onProgress) => new Promise((res, rej) => {
    const x = new XMLHttpRequest(); // fetch has no upload progress
    x.open('PUT', `/api/rooms/${room}/tracks?t=${token}`);
    x.setRequestHeader('Content-Type', type);
    x.timeout = 120_000;
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      let id = null;
      try { id = JSON.parse(x.responseText).id; } catch { /* not JSON */ }
      if (x.status === 201 && typeof id === 'string') res({ id });
      else rej(new Error(UPLOAD_ERR[x.status] || 'the upload failed'));
    };
    x.onerror = () => rej(new Error('the connection dropped'));
    x.ontimeout = () => rej(new Error('the upload took too long'));
    x.onabort = () => rej(new Error('the upload was stopped'));
    x.send(f);
  });
  sig.on('add-failed', ({ text }) => toast(`Couldn't add the song: ${text}`, { ms: 5000 }));
  sig.on('toast', ({ text }) => toast(text));
  function probeDuration(f) {
    return new Promise((res) => {
      const a = new Audio(), url = URL.createObjectURL(f);
      const done = (d) => { URL.revokeObjectURL(url); a.removeAttribute('src'); res(Number.isFinite(d) ? d : 0); };
      a.preload = 'metadata';
      a.onloadedmetadata = () => done(a.duration);
      a.onerror = () => done(0);
      setTimeout(() => done(0), 8000);
      a.src = url;
    });
  }
  /** A small JPEG of the embedded cover, sent to the room with the song ('' if none or unreadable). */
  async function thumb(pic) {
    if (!pic) return '';
    try {
      const img = await createImageBitmap(new Blob([pic.data], { type: pic.mime }));
      const s = 256, c = document.createElement('canvas');
      c.width = c.height = s;
      const k = Math.max(s / img.width, s / img.height);
      c.getContext('2d').drawImage(img, (s - img.width * k) / 2, (s - img.height * k) / 2, img.width * k, img.height * k);
      const url = c.toDataURL('image/jpeg', 0.8);
      return url.length < 60_000 ? url : c.toDataURL('image/jpeg', 0.5); // the server keeps covers up to 64 KB
    } catch { return ''; }
  }

  // Drag & drop files from the desktop.
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; show('dropZone'); } }, L);
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; show('dropZone', false); } }, L);
  addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault(), L);
  addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    show('dropZone', false);
    upload([...e.dataTransfer.files]);
  }, L);

  /* ---------- this device's volume (hidden where the browser ignores it, e.g. iOS) ---------- */
  const probe = new Audio();
  probe.volume = 0.5;
  if (probe.volume === 1) show('lVolRow', false);
  let vol = store.get('baham.lvol', 1), muted = false;
  function applyVol() {
    if (gain) { gain.gain.value = muted ? 0 : vol; } else { audio.volume = vol; audio.muted = muted; }
    $('lVolume').value = vol;
    paintRange($('lVolume'));
    $('lMuteIcon').setAttribute('href', muted || vol === 0 ? '#i-mute' : '#i-vol');
    $('lMute').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }
  $('lVolume').oninput = () => { vol = Number($('lVolume').value); muted = false; store.set('baham.lvol', vol); applyVol(); };
  $('lMute').onclick = () => { muted = !muted; applyVol(); };
  applyVol();

  /* ---------- keyboard (never while a control has focus) ---------- */
  addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea,select,button,a,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.sheet.open') || !st) return;
    // e.code, not e.key, so shortcuts also work on a Persian keyboard layout.
    if (e.code === 'Space') { e.preventDefault(); $('playBtn').click(); }
    else if (e.code === 'ArrowRight') control({ a: 'seek', t: target() + 5 });
    else if (e.code === 'ArrowLeft') control({ a: 'seek', t: Math.max(0, target() - 5) });
    else if (e.code === 'KeyN') control({ a: 'next' });
    else if (e.code === 'KeyP') control({ a: 'prev' });
    else if (e.code === 'KeyM') { muted = !muted; applyVol(); }
  }, L);

  /** Stops this device's playback for good (room closed). */
  function stop() {
    st = null;
    room = null;
    life.abort();
    timers.forEach(clearInterval);
    for (const a of [audio, preload]) { a.pause(); a.removeAttribute('src'); a.load(); }
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
      for (const k of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'seekbackward', 'seekforward']) { try { navigator.mediaSession.setActionHandler(k, null); } catch { /* unsupported */ } }
    }
  }

  const api = { welcome, stop, control, eq, me: () => me, token: () => token, current: () => st?.play.trackId ?? null, onSync: null };
  return api;
}
