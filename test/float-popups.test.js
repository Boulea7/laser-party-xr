// float-popups.test.js — queue policy for the HUD score popups:
// max 3 rows, same-kind merging with counts/points, unified timing constants.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FloatQueue, formatFloatRow, extractPoints, stripPoints,
  FLOAT_MAX_ROWS, FLOAT_MERGE_MS, FLOAT_LIFE_MS, FLOAT_FADE_MS,
} from '../web/js/game/floatQueue.mjs';

test('points extraction handles ASCII and full-width plus signs', () => {
  assert.equal(extractPoints('擦弹 +90'), 90);
  assert.equal(extractPoints('极限擦弹！+105'), 105);
  assert.equal(extractPoints('擦弹 ＋68'), 68);
  assert.equal(extractPoints('9 连击！倍率 ×2.0'), 0);
  assert.equal(stripPoints('擦弹 +90'), '擦弹');
  assert.equal(stripPoints('极限擦弹！+105'), '极限擦弹！');
});

test('aggregated label uses the requested "擦弹 ×3 +270" shape', () => {
  assert.equal(formatFloatRow('擦弹', 1, 90), '擦弹 +90');
  assert.equal(formatFloatRow('擦弹', 3, 270), '擦弹 ×3 +270');
  // Terminal punctuation carries its own side bearing: no extra space before ×.
  assert.equal(formatFloatRow('极限擦弹！', 2, 210), '极限擦弹！×2 +210');
  assert.equal(formatFloatRow('极限擦弹？', 2, 210), '极限擦弹？×2 +210');
  assert.equal(formatFloatRow('CLOSE CALL!', 2, 210), 'CLOSE CALL!×2 +210');
  // Punctuation in the middle / a trailing digit still uses the normal space.
  assert.equal(formatFloatRow('9 连击！倍率 ×2.0', 2, 0), '9 连击！倍率 ×2.0 ×2');
  assert.equal(formatFloatRow('Combo! x2', 2, 0), 'Combo! x2 ×2');
});

test('same-kind bursts inside the merge window aggregate counts and points', () => {
  const q = new FloatQueue();
  const t0 = 1000;
  const a = q.push({ key: 'near', text: '擦弹 +90' }, t0);
  assert.equal(a.action, 'add');
  assert.equal(a.text, '擦弹 +90');

  const b = q.push({ key: 'near', text: '擦弹 +68' }, t0 + 200);
  assert.equal(b.action, 'merge');
  assert.equal(b.text, '擦弹 ×2 +158');

  const c = q.push({ key: 'near', text: '擦弹 +12' }, t0 + 600);
  assert.equal(c.action, 'merge');
  assert.equal(c.text, '擦弹 ×3 +170');
  assert.equal(q.rows.length, 1);
});

test('merge window is sliding but bounded by the unified row lifetime', () => {
  const q = new FloatQueue();
  const t0 = 0;
  q.push({ key: 'near', text: '擦弹 +90' }, t0);
  // Last merge at 700ms; a follow-up at 1000ms is within the sliding window
  // and before the 1150ms hold deadline -> merges.
  q.push({ key: 'near', text: '擦弹 +10' }, 700);
  const late = q.push({ key: 'near', text: '擦弹 +10' }, 1000);
  assert.equal(late.action, 'merge');
  // After the hold lifetime the row is due to fade; a new event starts a row.
  const afterLife = q.push({ key: 'near', text: '擦弹 +90' }, FLOAT_LIFE_MS + 50);
  assert.equal(afterLife.action, 'add');
  assert.equal(afterLife.row.count, 1);
});

test('different kinds stay separate rows', () => {
  const q = new FloatQueue();
  q.push({ key: 'near', text: '擦弹 +90' }, 0);
  q.push({ key: 'close', text: '极限擦弹！+105' }, 10);
  q.push({ key: 'combo', text: '9 连击！倍率 ×2.0' }, 20);
  assert.equal(q.rows.length, 3);
  assert.deepEqual(q.rows.map((r) => r.key), ['near', 'close', 'combo']);
});

test('hard cap is three rows: the oldest distinct row is evicted', () => {
  const q = new FloatQueue();
  const r1 = q.push({ key: 'near', text: '擦弹 +90' }, 0);
  q.push({ key: 'close', text: '极限擦弹！+105' }, 10);
  q.push({ key: 'combo', text: '9 连击！倍率 ×2.0' }, 20);
  const fourth = q.push({ key: 'score', text: '清波 +300' }, 30);
  assert.equal(fourth.action, 'add');
  assert.equal(fourth.evicted.length, 1);
  assert.equal(fourth.evicted[0].key, 'near');
  assert.equal(q.rows.length, FLOAT_MAX_ROWS);
  assert.deepEqual(q.rows.map((r) => r.key), ['close', 'combo', 'score']);
  // The evicted record is the same object the UI would tear down.
  assert.equal(r1.row, fourth.evicted[0]);
});

test('rows due after the unified hold are reported once and can be removed', () => {
  const q = new FloatQueue();
  const added = q.push({ key: 'near', text: '擦弹 +90' }, 0);
  assert.equal(q.dueRows(FLOAT_LIFE_MS - 1).length, 0);
  const due = q.dueRows(FLOAT_LIFE_MS);
  assert.equal(due.length, 1);
  q.markOut(due[0]);
  assert.equal(q.dueRows(FLOAT_LIFE_MS + 100).length, 0);
  assert.equal(q.remove(added.row), added.row);
  assert.equal(q.rows.length, 0);
});

test('timing constants are sane for the comfort budget', () => {
  assert.ok(FLOAT_MAX_ROWS === 3);
  assert.ok(FLOAT_MERGE_MS >= 500 && FLOAT_MERGE_MS <= 1000);
  assert.ok(FLOAT_LIFE_MS > FLOAT_MERGE_MS);
  assert.ok(FLOAT_FADE_MS >= 200 && FLOAT_FADE_MS <= 400);
});
