// pattern-continuity.test.js — regression for review findings R0#6 / R2#3
// (P07 moving-window triangle discontinuity teleported the window ~0.55 m at
// every corner) and R0#7 / R2#3 (P11 hard double beam was collinear because
// the second line was offset along the beam direction instead of the normal).
// Also locks the live operator controls (P06/P10/P11/P15) to immediate
// geometry changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWave, PATTERN_IDS } from '../web/logic/patterns.mjs';

const DT = 1 / 60; // fixed logic step (web/logic/round.mjs)

// At 60 Hz every persistent beam endpoint must move smoothly. The largest
// legitimate catalogue motion is the hard P10 pendulum tip (~0.068 m/step
// measured); the pre-fix P07 corner jump was ~0.55 m. 0.10 m is a tight
// no-teleport ceiling that still leaves margin for float/geometry slack.
const MAX_STEP_M = 0.1;

function snapshotMap(s) {
  const map = new Map();
  for (const b of s.beams || []) {
    map.set(b.id, { kind: 'beam', ax: b.ax, ay: b.ay, bx: b.bx, by: b.by });
  }
  if (s.ring) map.set(s.ring.id, { kind: 'ring', r: s.ring.r, cx: s.ring.cx, cy: s.ring.cy });
  return map;
}

test('all 16 patterns x 3 tiers move continuously at 60 Hz (no endpoint teleport)', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const id of PATTERN_IDS) {
      // Exercise every control path in the construction options too.
      const w = createWave(id, { tier, seed: 7, dir: 'ccw', preset: '60', mode: 'sync', flip: true });
      let prev = null;
      let worst = 0;
      let worstAt = '';
      const end = w.activeSec + 1.5;
      for (let t = 0; t <= end + 1e-9; t += DT) {
        const cur = snapshotMap(w.sample(t, { head: { x: 0.2, y: -0.1 }, dt: DT, bias: 0 }));
        if (prev) {
          for (const [kid, c] of cur) {
            const p = prev.get(kid);
            if (!p || c.kind !== p.kind) continue; // id appeared/disappeared (pulse window)
            if (c.kind === 'ring') {
              const d = Math.max(Math.abs(c.r - p.r), Math.hypot(c.cx - p.cx, c.cy - p.cy));
              if (d > worst) { worst = d; worstAt = `${id} ring t=${t.toFixed(3)}`; }
            } else {
              const d = Math.max(
                Math.hypot(c.ax - p.ax, c.ay - p.ay),
                Math.hypot(c.bx - p.bx, c.by - p.by),
              );
              if (d > worst) { worst = d; worstAt = `${id} ${kid} t=${t.toFixed(3)}`; }
            }
          }
        }
        prev = cur;
      }
      assert.ok(
        worst <= MAX_STEP_M,
        `${id} ${tier}: max 60 Hz step ${worst.toFixed(4)} m at ${worstAt} exceeds ${MAX_STEP_M}`,
      );
    }
  }
});

test('P07 window respects the speed bound across triangle corners for every bias', () => {
  for (const tier of ['easy', 'party', 'hard']) {
    for (const bias of [-1, 0, 1]) {
      const w = createWave('P07', { tier, seed: 3 });
      const A = w.params.travelAmp;
      const vEff = Math.max(0.15, w.params.vY * (1 + bias * w.params.speedBias));
      const bound = vEff * DT + 1e-9;

      // Four full cycles sampled at the engine's fixed 60 Hz step.
      const period = (4 * A) / vEff;
      for (let t = 0; t < 4 * period; t += DT) {
        const y0 = w.sample(t, { bias }).beams[0].ay;
        const y1 = w.sample(t + DT, { bias }).beams[0].ay;
        const step = Math.abs(y1 - y0);
        assert.ok(
          step <= bound + 1e-6,
          `P07 ${tier} bias=${bias} t=${t.toFixed(4)} step=${step.toFixed(4)} > bound=${bound.toFixed(4)}`,
        );
      }

      // Exact corner continuity: values just before/after a peak/trough must
      // agree to within the tiny epsilon travel. The old split formula jumped
      // by ~A (0.55 m) here.
      const corners = [2 * A / vEff, 4 * A / vEff, 2 * A / vEff + period, 4 * A / vEff + period];
      for (const tc of corners) {
        const yBefore = w.sample(tc - 1e-6, { bias }).beams[0].ay;
        const yAfter = w.sample(tc + 1e-6, { bias }).beams[0].ay;
        assert.ok(
          Math.abs(yAfter - yBefore) <= 2 * vEff * 1e-6 + 1e-9,
          `P07 ${tier} bias=${bias} corner t=${tc.toFixed(4)} jump=${Math.abs(yAfter - yBefore).toFixed(4)}`,
        );
      }
    }
  }
});

test('P11 hard tier has two parallel lines 0.85 m apart along the normal', () => {
  for (const tier of ['party', 'hard']) {
    const w = createWave('P11', { tier, seed: 1 });
    const count = tier === 'hard' ? 2 : 1;
    assert.equal(w.params.count, count);
    // Mid-travel translation s = 0 isolates the operator spacing offset.
    const tMid = w.params.travel / (2 * w.params.v);
    const s = w.sample(tMid);
    assert.equal(s.beams.length, count);
    if (count === 2) {
      const [b0, b1] = s.beams;
      const dx = b0.bx - b0.ax;
      const dy = b0.by - b0.ay;
      const len = Math.hypot(dx, dy);
      const d = { x: dx / len, y: dy / len }; // beam direction
      const n = { x: -d.y, y: d.x }; // normal
      const c0 = { x: (b0.ax + b0.bx) / 2, y: (b0.ay + b0.by) / 2 };
      const c1 = { x: (b1.ax + b1.bx) / 2, y: (b1.ay + b1.by) / 2 };
      const delta = { x: c1.x - c0.x, y: c1.y - c0.y };
      const alongNormal = Math.abs(delta.x * n.x + delta.y * n.y);
      const alongDir = Math.abs(delta.x * d.x + delta.y * d.y);
      assert.ok(Math.abs(alongNormal - 0.85) < 1e-9, `normal spacing is ${alongNormal}, want 0.85`);
      assert.ok(alongDir < 1e-9, `centers must not be offset along the beam direction (${alongDir})`);
    }
  }
});

test('live controls change P06/P10/P11/P15 geometry immediately', () => {
  // P11 angle preset re-derives the beam direction on every sample.
  const p11 = createWave('P11', { tier: 'party', seed: 1 });
  const tMid = p11.params.travel / (2 * p11.params.v);
  const angleDeg = (w, t) => {
    const b = w.sample(t).beams[0];
    return (Math.atan2(b.by - b.ay, b.bx - b.ax) * 180) / Math.PI;
  };
  assert.ok(Math.abs(angleDeg(p11, tMid) - 45) < 1e-9);
  p11.applyControl('angle', '30', tMid);
  assert.ok(Math.abs(angleDeg(p11, tMid) - 30) < 1e-9);
  p11.applyControl('angle', '60', tMid);
  assert.ok(Math.abs(angleDeg(p11, tMid) - 60) < 1e-9);
  // Invalid presets are ignored (the wave keeps the last valid angle).
  p11.applyControl('angle', '99', tMid);
  assert.ok(Math.abs(angleDeg(p11, tMid) - 60) < 1e-9);

  // P10 mode toggles the phase relationship of the two pendulums.
  const p10 = createWave('P10', { tier: 'party', seed: 1 });
  const dxOf = (b) => b.bx - b.ax;
  const interleave = p10.sample(0).beams;
  assert.ok(Math.abs(dxOf(interleave[0]) + dxOf(interleave[1])) < 1e-9,
    'interleave (phase pi): horizontal projections are opposite');
  p10.applyControl('mode', 'sync', 0);
  const sync = p10.sample(0).beams;
  assert.ok(Math.abs(dxOf(sync[0]) - dxOf(sync[1])) < 1e-9,
    'sync (phase 0): horizontal projections are equal');

  // P06 flip shifts the pulse phase by one on-window; at t=0.1 the default
  // grid has all 6 lines powered, after flip all are off.
  const p06 = createWave('P06', { tier: 'party', seed: 1 });
  const t06 = 0.1;
  assert.equal(p06.sample(t06).beams.length, 6);
  p06.applyControl('flip', undefined, t06);
  assert.equal(p06.sample(t06).beams.length, 0);

  // P15 flip switches the active checker group (disjoint edge id sets).
  const p15 = createWave('P15', { tier: 'party', seed: 1 });
  const before = new Set(p15.sample(0.1).beams.map((b) => b.id));
  assert.ok(before.size > 0);
  p15.applyControl('flip', undefined, 0.1);
  const after = new Set(p15.sample(0.1).beams.map((b) => b.id));
  assert.ok(after.size > 0);
  let overlap = 0;
  for (const id of after) if (before.has(id)) overlap += 1;
  assert.equal(overlap, 0, 'flip must move the grid to the other checker group');
});
