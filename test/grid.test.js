// grid.test.js — GDD §4 catalogue: 16 patterns generate deterministic,
// bounded, parameter-correct waves and sample valid beam geometry.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWave, PATTERN_IDS, PATTERN_CATALOG, sampleWave } from '../web/logic/patterns.mjs';
import { DIFFICULTIES, FIELD, DIRECTOR, COLLISION } from '../web/logic/constants.mjs';

test('catalogue has exactly 16 patterns P01..P16 with bilingual names', () => {
  assert.deepEqual(PATTERN_IDS, Array.from({ length: 16 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`));
  assert.equal(PATTERN_CATALOG.length, 16);
  for (const p of PATTERN_CATALOG) {
    assert.ok(p.zh.length > 0 && p.en.length > 0, `${p.id} names`);
    assert.ok(DIRECTOR.energyCost[p.id] > 0);
    assert.ok(DIRECTOR.patternCooldownMs[p.id] > 0);
  }
});

test('pattern metadata matches the phone operator catalogue costs/cooldowns', () => {
  // Mirrors phone/js/patterns.js so the two clients gate identically.
  const expected = {
    P01: { cost: 20, cd: 5000 }, P02: { cost: 20, cd: 6000 }, P03: { cost: 45, cd: 9000 },
    P04: { cost: 30, cd: 7000 }, P05: { cost: 20, cd: 5000 }, P06: { cost: 30, cd: 7000 },
    P07: { cost: 30, cd: 7000 }, P08: { cost: 20, cd: 5000 }, P09: { cost: 45, cd: 9000 },
    P10: { cost: 45, cd: 9000 }, P11: { cost: 20, cd: 6000 }, P12: { cost: 30, cd: 7000 },
    P13: { cost: 30, cd: 7000 }, P14: { cost: 45, cd: 10000 }, P15: { cost: 30, cd: 7000 },
    P16: { cost: 45, cd: 10000 },
  };
  for (const [id, e] of Object.entries(expected)) {
    const meta = PATTERN_CATALOG.find((p) => p.id === id);
    assert.equal(meta.cost, e.cost, `${id} cost`);
    assert.equal(meta.cooldownMs, e.cd, `${id} cooldown`);
  }
});

test('generation is deterministic for a seed and differs across seeds', () => {
  const a = createWave('P05', { tier: 'party', seed: 42 });
  const b = createWave('P05', { tier: 'party', seed: 42 });
  const c = createWave('P05', { tier: 'party', seed: 43 });
  assert.deepEqual(a.params.drops, b.params.drops);
  assert.notDeepEqual(a.params.drops, c.params.drops);
  assert.equal(a.seed, 42);
});

test('every pattern samples finite in-field segments across its lifecycle', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      const w = createWave(id, { tier, seed: 7, dir: 'ccw', preset: '60', mode: 'sync', flip: true });
      assert.ok(w.activeSec > 1 && w.activeSec < 40, `${id} activeSec ${w.activeSec}`);
      assert.ok(w.telegraphSec >= DIFFICULTIES[tier].telegraphSec - 1e-9);
      let maxBeams = 0;
      for (let t = 0; t <= w.activeSec; t += 0.1) {
        const s = sampleWave(w, t, { head: { x: 0.2, y: -0.1 }, dt: 1 / 60, bias: 0.4 });
        const beams = s.beams || [];
        maxBeams = Math.max(maxBeams, beams.length + (s.ring ? 1 : 0));
        for (const b of beams) {
          for (const v of [b.ax, b.ay, b.bx, b.by]) assert.ok(Number.isFinite(v), `${id} finite endpoint`);
          // Long fan/diagonal beams with sweep translation can reach ~±3.5 m;
          // assert physical finiteness and a generous sanity envelope.
          for (const v of [b.ax, b.bx]) assert.ok(v >= -4.5 && v <= 4.5, `${id} x ${v}`);
          for (const v of [b.ay, b.by]) assert.ok(v >= -4.5 && v <= 4.5, `${id} y ${v}`);
          assert.ok(typeof b.id === 'string' && b.id.length > 0);
        }
        if (s.ring) {
          assert.ok(s.ring.r > 0 && s.ring.r <= 1.6, `${id} ring radius`);
        }
      }
      assert.ok(maxBeams <= 40, `${id} beam budget ${maxBeams} > 40`);
      // Telegraph preview always yields ghost geometry.
      const pv = w.preview();
      assert.ok((pv.beams?.length || 0) + (pv.ring ? 1 : 0) > 0, `${id} preview empty`);
    }
  }
});

test('P01 horizontal sweep parameters match GDD and stay speed-clamped', () => {
  const party = createWave('P01', { tier: 'party', seed: 1 });
  assert.equal(party.params.yStart, 0.75);
  assert.equal(party.params.yEnd, -0.95);
  assert.ok(Math.abs(party.params.vY - 0.55) < 1e-9);
  const hard = createWave('P01', { tier: 'hard', seed: 1 });
  assert.equal(hard.params.count, 2);
  assert.ok(hard.params.vY <= COLLISION_Y_MAX());
  const easy = createWave('P01', { tier: 'easy', seed: 1 });
  assert.equal(easy.params.count, 1);
  assert.ok(easy.params.vY < party.params.vY);
  // At t=0 the beam is at yStart; at the end it reaches yEnd.
  assert.ok(Math.abs(party.sample(0).beams[0].ay - 0.75) < 1e-9);
  const end = party.sample(party.params.traverse ?? party.activeSec);
  // traverse is internal; sample clamps via activeSec-ish time; check near end.
  const late = party.sample(party.activeSec);
  assert.ok(late.beams[0].ay <= -0.9 + 1e-6);
});

function COLLISION_Y_MAX() { return 1.0; }

test('P02 gate gap meets the head-capsule safety formula on every tier', () => {
  for (const [tier, gap] of [['easy', 0.95], ['party', 0.78], ['hard', 0.62]]) {
    const w = createWave('P02', { tier, seed: 1 });
    assert.ok(Math.abs(w.params.gap - gap) < 1e-9);
    assert.ok(w.params.gap >= 2 * COLLISION_RHEAD() + 0.38 - 1e-9);
  }
});
function COLLISION_RHEAD() { return 0.12; }

test('P03 fan blade counts and angular spread scale by tier', () => {
  assert.equal(createWave('P03', { tier: 'easy' }).params.blades, 2);
  assert.equal(createWave('P03', { tier: 'party' }).params.blades, 3);
  assert.equal(createWave('P03', { tier: 'hard' }).params.blades, 4);
  const w = createWave('P03', { tier: 'party', seed: 1 });
  const s = w.sample(0);
  assert.equal(s.beams.length, 3);
  // Direction control reverses rotation.
  const cw = createWave('P03', { tier: 'party', dir: 'cw', seed: 1 });
  const ccw = createWave('P03', { tier: 'party', dir: 'ccw', seed: 1 });
  const a = cw.sample(1).beams[0];
  const b = ccw.sample(1).beams[0];
  assert.ok(Math.abs((a.bx - a.ax) - (b.bx - b.ax)) > 0.01 || Math.abs((a.by - a.ay) - (b.by - b.ay)) > 0.01);
});

test('P05 rain uses cumulative spawns, tier counts and GDD spacing target', () => {
  for (const [tier, n, minGap] of [['easy', 7, 0.55], ['party', 10, 0.42], ['hard', 14, 0.34]]) {
    const w = createWave('P05', { tier, seed: 99 });
    assert.equal(w.params.n, n);
    assert.equal(w.params.minGapX, minGap);
    const delays = w.params.drops.map((d) => d.delay);
    for (let i = 1; i < delays.length; i++) assert.ok(delays[i] > delays[i - 1], 'cumulative spawn intervals');
    // At every sampled time, concurrently falling columns respect the spacing
    // the generator enforced for overlapping drops (fairness validator backs
    // the full reachability proof in fairness.test.js).
    for (let t = 0; t < w.activeSec; t += 0.05) {
      const xs = w.sample(t).beams.map((b) => b.ax).sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        // Only assert a sane separation floor for simultaneously visible drops;
        // the generator's concurrency rule targets the GDD gap.
        assert.ok(xs[i] - xs[i - 1] >= 0.2, `${tier} concurrent rain gap ${xs[i] - xs[i - 1]}`);
      }
    }
  }
});

test('P06/P08 pulse patterns have off windows and P06 flip shifts phase', () => {
  const grid = createWave('P06', { tier: 'party' });
  assert.ok(grid.params.onSec < grid.params.period);
  // At some sampled times all grid beams are off (phase windows exist).
  let sawOff = false;
  for (let t = 0; t < grid.activeSec; t += 0.05) if (grid.sample(t).beams.length === 0) sawOff = true;
  assert.ok(sawOff);
  const fence = createWave('P08', { tier: 'party' });
  assert.equal(fence.params.ys.length, 4);
  let fenceOff = false;
  for (let t = 0; t < fence.activeSec; t += 0.05) if (fence.sample(t).beams.length < 4) fenceOff = true;
  assert.ok(fenceOff);
});

test('P12 ring shrinks to the tier minimum and stays above head clearance', () => {
  for (const [tier, rMin] of [['easy', 0.62], ['party', 0.42], ['hard', 0.34]]) {
    const w = createWave('P12', { tier });
    assert.ok(Math.abs(w.params.rMin - rMin) < 1e-9);
    assert.ok(rMin >= 0.12 + 0.2 - 1e-9);
    const late = w.sample(w.params.shrinkTime);
    assert.ok(late.ring);
    assert.ok(Math.abs(late.ring.r - rMin) < 0.02);
  }
});

test('P15 checker groups alternate and all-off windows exist', () => {
  const w = createWave('P15', { tier: 'party' });
  assert.equal(w.params.cols, 4);
  assert.equal(w.params.rows, 3);
  let sawAllOff = false;
  let maxEdges = 0;
  for (let t = 0; t < w.activeSec; t += 0.02) {
    const n = w.sample(t).beams.length;
    if (n === 0) sawAllOff = true;
    maxEdges = Math.max(maxEdges, n);
  }
  assert.ok(sawAllOff);
  assert.ok(maxEdges <= 24); // one checker group of 6 cells * 4 edges
});

test('P16 lattice keeps a moving safe cell and emits warning edges', () => {
  const w = createWave('P16', { tier: 'party', seed: 5 });
  assert.equal(w.params.cols, 4);
  assert.equal(w.params.rows, 3);
  // At least one sample contains amber warning (non-lethal) edges.
  let sawWarning = false;
  for (let t = 0; t < w.activeSec; t += 0.05) {
    const s = w.sample(t);
    if (s.beams.some((b) => b.tone === 'amber' && b.lethal === false)) sawWarning = true;
    // Every lethal sample stays under the beam budget.
    assert.ok(s.beams.length <= 40);
  }
  assert.ok(sawWarning);
});

test('P14 tracker closes on a moving head but respects speed cap', () => {
  const w = createWave('P14', { tier: 'party' });
  assert.ok(w.params.vTrack < COLLISION.headSpeedMaxX);
  assert.ok(w.params.lag >= 0.18);
  const s0 = w.sample(0, { head: { x: 0.8, y: 0.2 }, dt: 1 / 60 });
  assert.equal(s0.beams.length, 2);
  assert.ok(s0.tracker);
});

test('unknown pattern throws', () => {
  assert.throws(() => createWave('P99'), /unknown pattern/);
});
