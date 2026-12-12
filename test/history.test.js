import { test } from 'node:test';
import assert from 'node:assert/strict';
import { live, put, drop, find, ago, visible, MAX, TTL } from '../public/js/history.js';

const now = 1_000_000_000;
const e = (room, at, extra = {}) => ({ room, role: 'listener', name: 'Sara', at, ...extra });

test('put adds newest first, dedupes by room, updates last seen', () => {
  let l = put([], e('aaaaaa'), now - 1000);
  l = put(l, e('bbbbbb'), now - 500);
  l = put(l, e('aaaaaa', 0, { token: 't2' }), now);
  assert.deepEqual(l.map((x) => [x.room, x.at]), [['aaaaaa', now], ['bbbbbb', now - 500]]);
  assert.equal(l[0].token, 't2');
});

test('capped at 10', () => {
  let l = [];
  for (let i = 0; i < 15; i++) l = put(l, e(`r${i}`), now + i);
  assert.equal(l.length, MAX);
  assert.equal(l[0].room, 'r14');
  assert.equal(l.at(-1).room, 'r5');
});

test('entries older than 12 h and junk are dropped on read', () => {
  const l = live([e('old', now - TTL), e('new', now - TTL + 1), null, { room: 5, at: now }, { room: 'x' }, 'junk'], now);
  assert.deepEqual(l.map((x) => x.room), ['new']);
  assert.deepEqual(live('not a list', now), []);
  assert.equal(find([e('old', now - TTL)], 'old', now), null);
});

test('drop removes one room; find returns it while live', () => {
  const l = [e('aaaaaa', now), e('bbbbbb', now)];
  assert.equal(find(l, 'bbbbbb', now).room, 'bbbbbb');
  assert.deepEqual(drop(l, 'aaaaaa', now).map((x) => x.room), ['bbbbbb']);
});

test('ago', () => {
  assert.equal(ago(10_000), 'just now');
  assert.equal(ago(5 * 60_000), '5 min ago');
  assert.equal(ago(3 * 3600_000), '3 h ago');
});

test('entries of rooms you were removed from are kept but not shown', () => {
  const l = put(put([], e('aaaaaa'), now), { ...e('bbbbbb'), removed: true }, now);
  assert.deepEqual(visible(l, now).map((x) => x.room), ['aaaaaa']);
  assert.equal(find(l, 'bbbbbb', now).removed, true);
});
