import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseId3, fromFileName, id3Length } from '../public/js/id3.js';

const ss = (n) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

function tag(ver, frames) {
  const body = frames.flatMap(([id, data]) => [...Buffer.from(id), ...(ver === 4 ? ss(data.length) : be(data.length)), 0, 0, ...data]);
  return Uint8Array.from([...Buffer.from('ID3'), ver, 0, 0, ...ss(body.length + 16), ...body, ...new Array(16).fill(0)]);
}
const utf8 = (s) => [3, ...Buffer.from(s, 'utf8')];
const utf16 = (s) => [1, 0xff, 0xfe, ...Buffer.from(s, 'utf16le')];

test('reads ID3v2.4 UTF-8 Persian text and a cover', () => {
  const pic = [3, ...Buffer.from('image/png'), 0, 3, ...Buffer.from('cover'), 0, 0x89, 0x50, 0x4e, 0x47];
  const t = parseId3(tag(4, [['TIT2', utf8('گل سنگم')], ['TPE1', utf8('بنان')], ['TALB', utf8('آلبوم')], ['APIC', pic]]));
  assert.equal(t.title, 'گل سنگم');
  assert.equal(t.artist, 'بنان');
  assert.equal(t.album, 'آلبوم');
  assert.equal(t.picture.mime, 'image/png');
  assert.deepEqual([...t.picture.data], [0x89, 0x50, 0x4e, 0x47]);
});

test('reads ID3v2.3 UTF-16 text with BOM', () => {
  const t = parseId3(tag(3, [['TIT2', utf16('Shab')], ['TPE1', utf16('Googoosh')]]));
  assert.equal(t.title, 'Shab');
  assert.equal(t.artist, 'Googoosh');
});

test('no tag → empty, and length is 0', () => {
  const b = new Uint8Array(20);
  assert.deepEqual(parseId3(b), {});
  assert.equal(id3Length(b), 0);
});

test('truncated / garbage frames do not throw', () => {
  const b = tag(3, [['TIT2', utf8('ok')]]);
  b[14] = 0x7f; // absurd frame size
  assert.doesNotThrow(() => parseId3(b));
});

test('file name fallback splits "Artist - Title"', () => {
  assert.deepEqual(fromFileName('Ebi - Khalij_e_Fars.mp3'), { artist: 'Ebi', title: 'Khalij e Fars' });
  assert.deepEqual(fromFileName('track01.m4a'), { title: 'track01' });
});
