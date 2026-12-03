// fairness.test.js — GDD §7.3 fairness iron rule: structural invariants,
// grid reachability, dead-pattern rejection and the safe-wave guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWave, PATTERN_IDS } from '../web/logic/patterns.mjs';
import {
  validateWave,
  checkStructural,
  checkReachability,
  generateSafeWave,
  relaxedCandidates,
} from '../web/logic/fairness.mjs';
import { DIFFICULTIES } from '../web/logic/constants.mjs';

// A synthetic dead wave: P02 gate with a 0.10 m gap (below the head capsule
// safety formula). It must be rejected by the structural gate.
function deadGateWave() {
  const w = createWave('P02', { tier: 'party', seed: 1 });
  w.params.gap = 0.1;
  // Force the sampler to use the mutated gap by rebuilding a minimal wave.
  w.sample = (t) => ({
    beams: [
      { id: 'dead:b0', ax: -0.05, ay: -1, bx: -0.05, by: 1, lethal: true, tone: 'red' },
      { id: 'dead:b1', ax: 0.05, ay: -1, bx: 0.05, by: 1, lethal: true, tone: 'red' },
    ],
  });
  return w;
}

test('constructed dead gate (gap=0.10) is rejected', () => {
  const w = deadGateWave();
  const v = validateWave(w, { hands: false });
  assert.equal(v.ok, false);
  assert.ok(v.violations.some((x) => /P02 gate gap/.test(x)), JSON.stringify(v.violations));
});

test('structural gate rejects insufficient telegraph', () => {
  const w = createWave('P01', { tier: 'party' });
  w.telegraphSec = 0.2;
  const violations = checkStructural(w, DIFFICULTIES.party);
  assert.ok(violations.some((x) => /telegraph/.test(x)));
});

test('all 16 patterns x 3 tiers pass head reachability on canonical seeds', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      const w = createWave(id, { tier, seed: 1234 });
      const v = validateWave(w, { preset: 'fast', hands: false });
      assert.ok(v.ok, `${tier} ${id}: ${v.violations.join('; ')}`);
    }
  }
});

test('full validation including hand reachability passes for one seed per combo', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      const w = createWave(id, { tier, seed: 777 });
      const v = validateWave(w, { preset: 'fast' });
      assert.ok(v.ok, `full ${tier} ${id}: ${v.violations.join('; ')}`);
    }
  }
});

test('seed matrix: 40 seeds per combo generate structurally fair waves', () => {
  // Fast deterministic matrix (the heavy 1000-seed deep grid runs via
  // scripts/fairness-matrix.mjs and is reported in CI/manual runs).
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      for (let s = 0; s < 40; s++) {
        const w = createWave(id, { tier, seed: 1000 + s * 31 + id.charCodeAt(1) });
        const violations = checkStructural(w, DIFFICULTIES[tier]);
        assert.equal(violations.length, 0, `${tier} ${id} seed ${s}: ${violations.join('; ')}`);
      }
    }
  }
});

test('generateSafeWave always returns a validated wave and never falls back for canonical catalogue seeds', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      const g = generateSafeWave(id, { tier, seed: 2024, hands: false });
      assert.ok(g.wave, `${id} no wave`);
      assert.ok(g.validation.ok, `${tier} ${id}: ${g.validation.violations.join('; ')}`);
      // The authored parameters already satisfy the guard, so the canonical
      // seed should not need relaxation or the safe-pool fallback.
      assert.equal(g.fallback, false, `${tier} ${id} unexpectedly fell back`);
    }
  }
});

test('relaxed candidate chain ends with validated safe-pool waves', () => {
  const candidates = [...relaxedCandidates('P03', { tier: 'hard', seed: 5 })];
  assert.ok(candidates.length >= 8);
  const last = candidates[candidates.length - 1];
  assert.equal(last.patternId, 'P01');
  const v = validateWave(last, { preset: 'fast', hands: false });
  assert.ok(v.ok, v.violations.join('; '));
});

test('safe-pool fallback waves P01 and P08 validate on every tier', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of ['P01', 'P08']) {
      const w = createWave(id, { tier, intensity: 0.8, seed: 777 });
      const v = validateWave(w, { preset: 'fast', hands: false });
      assert.ok(v.ok, `${id} ${tier}: ${v.violations.join('; ')}`);
    }
  }
});

test('reachability search returns layer counts and a path for P01', () => {
  const w = createWave('P01', { tier: 'party', seed: 1 });
  const r = checkReachability(w, 'head', { preset: 'fast' });
  assert.ok(r.ok, r.reason);
  assert.ok(r.layers > 5);
  assert.ok(r.reachableCells > 0);
});

test('P14 tracker worst-case escape proof succeeds on every tier', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    const w = createWave('P14', { tier, seed: 1 });
    const v = validateWave(w, { hands: false });
    assert.ok(v.ok, `${tier} P14: ${v.violations.join('; ')}`);
  }
});
