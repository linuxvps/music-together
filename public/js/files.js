/**
 * Song transfer over an RTCDataChannel (ordered, reliable). No DOM, so it runs under node:test.
 * Sender: {"t":"file",id,name,size,type} → 16 KiB ArrayBuffer chunks → {"t":"end",id}.
 * Receiver answers {"t":"ack",id,ok} so the sender knows whether the host took it.
 */
export const MAX_FILE = 60 * 1024 * 1024;
const CHUNK = 16 * 1024, HIGH = 1024 * 1024;

export const isAudio = (f) => String(f.type || '').startsWith('audio/') || /\.(mp3|m4a|aac|flac|ogg|opus|wav)$/i.test(f.name || '');

const parse = (d) => { try { return JSON.parse(d); } catch { return null; } };

/**
 * Resolves when the receiver acked the file; rejects on refusal, if the channel closes first,
 * or if nothing moves for `timeout` ms (no buffer drain while sending, no ack after `end`).
 */
export function sendFile(dc, file, onProgress = () => {}, { timeout = 30_000 } = {}) {
  const id = Math.random().toString(36).slice(2, 10);
  return new Promise((resolve, reject) => {
    let done = false, wake = null, timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error('timeout')), timeout); };
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      dc.removeEventListener('message', onMsg);
      dc.removeEventListener('close', onClose);
      if (wake) { dc.removeEventListener('bufferedamountlow', wake); wake(); }
      err ? reject(err) : resolve();
    };
    arm();
    const onMsg = (e) => {
      const m = typeof e.data === 'string' && parse(e.data);
      if (m?.t === 'ack' && m.id === id) finish(m.ok ? null : new Error('refused'));
    };
    const onClose = () => finish(new Error('closed'));
    dc.addEventListener('message', onMsg);
    dc.addEventListener('close', onClose);
    dc.bufferedAmountLowThreshold = HIGH / 4;
    (async () => {
      const buf = await file.arrayBuffer();
      if (dc.readyState !== 'open') throw new Error('closed');
      dc.send(JSON.stringify({ t: 'file', id, name: file.name, size: buf.byteLength, type: file.type }));
      for (let off = 0; off < buf.byteLength && !done; off += CHUNK) {
        if (dc.bufferedAmount > HIGH) {
          await new Promise((r) => { wake = r; dc.addEventListener('bufferedamountlow', r, { once: true }); });
          wake = null;
          if (done) return;
        }
        dc.send(buf.slice(off, off + CHUNK));
        arm();
        onProgress(Math.min(1, (off + CHUNK) / buf.byteLength));
      }
      if (!done) { dc.send(JSON.stringify({ t: 'end', id })); arm(); }
    })().catch(finish);
  });
}

/** onFile(file) may return a promise; its result (truthy/falsy) becomes the ack. Partial files are dropped. */
export function receiveFiles(dc, onFile) {
  dc.binaryType = 'arraybuffer';
  let cur = null;
  const ack = (id, ok) => { try { dc.send(JSON.stringify({ t: 'ack', id, ok })); } catch { /* channel gone */ } };
  dc.addEventListener('message', async (e) => {
    if (typeof e.data !== 'string') {
      if (!cur) return;
      cur.got += e.data.byteLength;
      if (cur.got > cur.size) { ack(cur.id, false); cur = null; } else cur.chunks.push(e.data);
      return;
    }
    const m = parse(e.data);
    if (m?.t === 'file') {
      const size = Number(m.size), name = String(m.name ?? '').slice(0, 200), type = String(m.type ?? '');
      if (cur) ack(cur.id, false); // a new header abandons the file in progress
      cur = null;
      if (!(size > 0 && size <= MAX_FILE) || !isAudio({ name, type })) return ack(m.id, false);
      cur = { id: m.id, name, type, size, got: 0, chunks: [] };
    } else if (m?.t === 'end' && cur && m.id === cur.id) {
      const f = cur;
      cur = null;
      if (f.got !== f.size) return ack(f.id, false);
      let ok = false;
      try { ok = (await onFile(new File(f.chunks, f.name, { type: f.type }))) !== false; } catch { /* rejected by the app */ }
      ack(f.id, ok);
    }
  });
  dc.addEventListener('close', () => { cur = null; });
}
