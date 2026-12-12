import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtTime } from '../public/js/format.js';

test('fmtTime formats m:ss and h:mm:ss with Latin digits', () => {
  assert.equal(fmtTime(65), '1:05');
  assert.equal(fmtTime(3725), '1:02:05');
  assert.equal(fmtTime(NaN), '0:00');
});
