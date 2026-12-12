import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendFile, receiveFiles, MAX_FILE } from '../public/js/files.js';

/** Two fake RTCDataChannel ends wired together (async delivery, like the real thing). */
function pair() {
  const end = () => Object.assign(new EventTarget(), { readyState: 'open', bufferedAmount: 0 });
  const a = end(), b = end();
  const wire = (from, to) => {
    from.send = (data) => {
      if (from.readyState !== 'open') throw new Error('closed');
      setImmediate(() => to.readyState === 'open' && to.dispatchEvent(Object.assign(new Event('message'), { data })));
    };
    from.close = () => { for (const x of [a, b]) { x.readyState = 'closed'; x.dispatchEvent(new Event('close')); } };
  };
  wire(a, b); wire(b, a);
  return [a, b];
}
const song = (n, name = 'Shab.mp3', type = 'audio/mpeg') => new File([new Uint8Array(n).map((_, i) => i % 251)], name, { type });

test('a song arrives byte-exact with its name and type', async () => {
  const [tx, rx] = pair();
  let got;
  receiveFiles(rx, (f) => { got = f; });
  const progress = [];
  await sendFile(tx, song(40_000), (p) => progress.push(p));
  assert.equal(got.name, 'Shab.mp3');
  assert.equal(got.type, 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), new Uint8Array(await song(40_000).arrayBuffer()));
  assert.equal(progress.at(-1), 1);
});

test('the host refuses non-audio and oversize headers', async () => {
  const [tx, rx] = pair();
  let calls = 0;
  receiveFiles(rx, () => { calls++; });
  await assert.rejects(sendFile(tx, song(10, 'cat.jpg', 'image/jpeg')), /refused/);
  const acks = [];
  tx.addEventListener('message', (e) => acks.push(JSON.parse(e.data)));
  tx.send(JSON.stringify({ t: 'file', id: 'big', name: 'x.mp3', size: MAX_FILE + 1, type: 'audio/mpeg' }));
  // More bytes than declared → dropped, no track.
  tx.send(JSON.stringify({ t: 'file', id: 'lie', name: 'y.mp3', size: 4, type: 'audio/mpeg' }));
  tx.send(new ArrayBuffer(8));
  tx.send(JSON.stringify({ t: 'end', id: 'lie' }));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(acks, [{ t: 'ack', id: 'big', ok: false }, { t: 'ack', id: 'lie', ok: false }]);
  assert.equal(calls, 0);
});

test('a dropped channel mid-file fails the sender and leaves no partial track', async () => {
  const [tx, rx] = pair();
  let calls = 0;
  receiveFiles(rx, () => { calls++; });
  const p = sendFile(tx, song(200_000), (x) => x > 0.3 && tx.readyState === 'open' && tx.close());
  await assert.rejects(p, /closed/);
  assert.equal(calls, 0);
});

test('the sender waits while the buffer is full', async () => {
  const [tx, rx] = pair();
  receiveFiles(rx, () => {});
  tx.bufferedAmount = 2 * 1024 * 1024;
  let progress = 0;
  const p = sendFile(tx, song(40_000), (x) => { progress = x; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(progress, 0);
  tx.bufferedAmount = 0;
  tx.dispatchEvent(new Event('bufferedamountlow'));
  await p;
  assert.equal(progress, 1);
});

test('a new header abandons the file in progress: its sender is told it failed', async () => {
  const [tx, rx] = pair();
  const names = [];
  receiveFiles(rx, (f) => { names.push(f.name); });
  const acks = [];
  tx.addEventListener('message', (e) => acks.push(JSON.parse(e.data)));
  tx.send(JSON.stringify({ t: 'file', id: 'old', name: 'a.mp3', size: 8, type: 'audio/mpeg' }));
  tx.send(new ArrayBuffer(4));
  await sendFile(tx, song(100, 'b.mp3'));
  assert.deepEqual(acks[0], { t: 'ack', id: 'old', ok: false });
  assert.deepEqual(names, ['b.mp3']);
});

test('no ack in time rejects, so a stuck host never stalls later songs', async () => {
  const [tx] = pair(); // nobody receives on the other end
  await assert.rejects(sendFile(tx, song(100), undefined, { timeout: 30 }), /timeout/);
  tx.bufferedAmount = 2 * 1024 * 1024; // and a buffer that never drains
  await assert.rejects(sendFile(tx, song(100), undefined, { timeout: 30 }), /timeout/);
});
