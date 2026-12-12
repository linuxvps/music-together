import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtTime, countsAsPlayed } from '../public/js/format.js';

test('fmtTime formats m:ss and h:mm:ss with Latin digits', () => {
  assert.equal(fmtTime(65), '1:05');
  assert.equal(fmtTime(3725), '1:02:05');
  assert.equal(fmtTime(NaN), '0:00');
});

test('countsAsPlayed: 30 s or half the song', () => {
  assert.equal(countsAsPlayed(5, 180), false); // skip at 0:05 of 3:00
  assert.equal(countsAsPlayed(100, 180), true); // 1:40
  assert.equal(countsAsPlayed(29.9, 600), false);
  assert.equal(countsAsPlayed(30, 600), true);
  assert.equal(countsAsPlayed(10, 20), true); // half of a short song
  assert.equal(countsAsPlayed(9, 20), false);
  assert.equal(countsAsPlayed(10, NaN), false); // unknown length
});
