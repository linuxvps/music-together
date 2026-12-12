import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtTime, countsAsPlayed, audioType, MAX_FILE } from '../public/js/format.js';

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

import { artColors, vivid, rgbToHsl, hslToRgb, contrastWithWhite } from '../public/js/format.js';
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

test('artColors: deterministic, two different colours, >= 4.5:1 with white text', () => {
  assert.deepEqual(artColors('Shab|Googoosh'), artColors('Shab|Googoosh'));
  assert.notDeepEqual(artColors('Shab|Googoosh'), artColors('Khalij|Ebi'));
  const hues = new Set();
  for (let i = 0; i < 5000; i++) {
    const [a, b] = artColors(`song ${i}|`);
    assert.notEqual(a, b);
    for (const c of [a, b]) assert.ok(contrastWithWhite(rgbOf(c)) >= 4.5, `${c} too light`);
    hues.add(Math.round(rgbToHsl(rgbOf(a))[0]) % 360);
  }
  assert.ok(hues.size > 300, `seeds cover the hue circle (${hues.size})`);
  for (const seed of ['گل سنگم|', '', 'x'.repeat(300)]) assert.match(artColors(seed)[0], /^#[0-9a-f]{6}$/);
});

test('vivid: every hue >= 4.5:1 with white, saturated; grey stays neutral', () => {
  for (let h = 0; h < 360; h++) {
    for (const l of [0.2, 0.5, 0.9]) {
      const out = vivid(hslToRgb(h, 0.8, l));
      assert.ok(contrastWithWhite(out) >= 4.5, `hue ${h} l ${l}: ${out}`);
      assert.ok(rgbToHsl(out)[1] >= 0.39, `hue ${h}: not vivid`);
    }
  }
  for (const g of [[128, 128, 128], [250, 250, 250], [0, 0, 0], [130, 125, 128]]) {
    const out = vivid(g);
    assert.ok(contrastWithWhite(out) >= 4.5, `${g} -> ${out}`);
    assert.ok(rgbToHsl(out)[1] < 0.12, `${g} -> ${out} turned colourful`);
  }
});

test('audioType: the type, else the extension (any case), else not audio; MAX_FILE is 60 MB', () => {
  for (const [name, type, want] of [['x.mp3', 'audio/mpeg', 'audio/mpeg'], ['x.M4A', '', 'audio/mp4'], ['x.flac', '', 'audio/flac'], ['x.opus', '', 'audio/ogg'],
    ['x.WAV', '', 'audio/wav'], ['x.txt', '', ''], ['noext', '', ''], ['x.mp3', 'audio/x-custom', 'audio/x-custom'], ['x.jpg', 'image/jpeg', '']]) {
    assert.equal(audioType({ name, type }), want, `${name} ${type}`);
  }
  assert.equal(MAX_FILE, 60 * 1024 * 1024);
});
