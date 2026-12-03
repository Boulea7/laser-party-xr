// scoring.test.js — GDD §6 scoring, combo multiplier table and the worked
// 473-point example from §6.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Scorer, DirectorScore } from '../web/logic/scoring.mjs';
import { multiplierForCombo, SCORE } from '../web/logic/constants.mjs';

test('multiplier table matches GDD §6.2 boundaries', () => {
  const cases = [
    [0, 1], [3, 1], [4, 1.5], [7, 1.5], [8, 2], [11, 2],
    [12, 2.5], [15, 2.5], [16, 3], [19, 3], [20, 3.5], [23, 3.5],
    [24, 4], [27, 4], [28, 4.5], [31, 4.5], [32, 5], [100, 5],
  ];
  for (const [c, m] of cases) assert.equal(multiplierForCombo(c), m, `C=${c}`);
});

test('GDD §6.6 worked example totals 473 on party tier', () => {
  const sc = new Scorer({ tierMult: 1.5 });
  // P01 cleared: C 0 -> 1, M=1: 100*1.5*1 = 150.
  const p01 = sc.registerWaveCleared();
  assert.equal(p01.points, 150);
  assert.equal(sc.combo, 1);
  // Two near misses in P02: C 1->2->3, M stays 1: 45 each.
  const n1 = sc.registerNear();
  const n2 = sc.registerNear();
  assert.equal(n1.points, 45);
  assert.equal(n2.points, 45);
  assert.equal(sc.combo, 3);
  // P02 cleared: C 3 -> 4, M=1.5: 100*1.5*1.5 = 225.
  const p02 = sc.registerWaveCleared();
  assert.equal(p02.points, 225);
  assert.equal(sc.combo, 4);
  // One close call: +2 combo -> C=6, M=1.5: (30+40)*1.5*1.5 = 157.5 -> 158.
  const close = sc.registerNear({ close: true });
  assert.equal(close.points, 158);
  assert.equal(sc.combo, 6);
  assert.equal(sc.close, 1);
  // Hit: -100*1.5 = -150, combo reset.
  const hit = sc.registerHit();
  assert.equal(hit.penalty, 150);
  assert.equal(sc.combo, 0);
  assert.equal(sc.hits, 1);
  assert.equal(sc.score, 473);
});

test('hit penalty floors score at zero and resets combo', () => {
  const sc = new Scorer({ tierMult: 2 });
  sc.score = 40;
  const hit = sc.registerHit(); // -200
  assert.equal(hit.score, 0);
  assert.equal(sc.score, 0);
  assert.equal(sc.combo, 0);
});

test('close call grants +2 combo and counts both near and close', () => {
  const sc = new Scorer({ tierMult: 1 });
  const r = sc.registerNear({ close: true });
  assert.equal(sc.combo, 2);
  assert.equal(sc.near, 1);
  assert.equal(sc.close, 1);
  // base 70 * tier 1 * M(C=2)=1 -> 70.
  assert.equal(r.points, 70);
});

test('flawless wave adds the bonus and requires a near miss', () => {
  const sc = new Scorer({ tierMult: 1 });
  sc.registerNear(); // C=1
  const normal = sc.registerWaveCleared({ flawless: false });
  assert.equal(normal.flawlessPoints, 0);
  const sc2 = new Scorer({ tierMult: 1 });
  sc2.registerNear();
  const fl = sc2.registerWaveCleared({ flawless: true });
  // clear: C 1->2 M=1 -> 100; flawless bonus 100.
  assert.equal(fl.points, 100);
  assert.equal(fl.flawlessPoints, 100);
  assert.equal(fl.totalPoints, 200);
});

test('survival bonus scales with remaining shields and tier', () => {
  const sc = new Scorer({ tierMult: 1.5 });
  const r = sc.registerSurvival({ shieldsLeft: 3 });
  // (400 + 150*3) * 1.5 = 850 * 1.5 = 1275.
  assert.equal(r.points, 1275);
  const scEasy = new Scorer({ tierMult: 1 });
  assert.equal(scEasy.registerSurvival({ shieldsLeft: 4 }).points, 1000);
});

test('combo milestones fire at 8/16/24/32 and charge grants every 10', () => {
  const sc = new Scorer({ tierMult: 1 });
  const milestones = [];
  const charges = [];
  for (let i = 0; i < 32; i++) {
    const r = sc.registerNear();
    if (r.milestone) milestones.push(r.milestone);
    if (r.chargeGrant) charges.push(sc.combo);
  }
  assert.deepEqual(milestones, SCORE.milestoneCombos);
  assert.deepEqual(charges, [10, 20, 30]);
  assert.equal(sc.maxCombo, 32);
});

test('director honor score follows GDD §6.5', () => {
  const d = new DirectorScore({ memberId: 'p-abcd', name: 'Op' });
  d.trigger(); d.trigger(); // +40
  d.waveCleared(); // +10
  d.near(); d.near(); d.near(); // +45
  d.hit(); // +60
  d.roundComplete(); // +100
  assert.equal(d.score, 255);
  assert.equal(d.triggers, 2);
  assert.equal(d.wavesCleared, 1);
  assert.equal(d.nearCaused, 3);
  assert.equal(d.hitsCaused, 1);
});

test('summary snapshot carries all card fields', () => {
  const sc = new Scorer({ tierMult: 2 });
  sc.registerWaveCleared();
  sc.registerNear({ close: true });
  sc.registerHit();
  const s = sc.summary();
  assert.equal(s.maxCombo, 3); // wave +1 then close +2
  assert.equal(s.near, 1);
  assert.equal(s.close, 1);
  assert.equal(s.hits, 1);
  assert.equal(s.waves, 1);
  assert.ok(s.score > 0);
});
