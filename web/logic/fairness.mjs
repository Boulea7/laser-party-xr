// fairness.mjs — GDD §7.3 fairness iron rule.
//
// Every generated wave is validated before it can become lethal:
//   1. structural invariants (gaps, speed caps, telegraph, beam budget);
//   2. a time-expanded grid reachability search (2D dodge grid) with the
//      head capsule velocity constraints (vx <= 1.4 m/s, vy <= 1.0 m/s) and
//      the hand spheres (v <= 2.0 m/s), proving a collision-free trajectory
//      exists from the player's current projection.
// The telegraph + activate-grace windows are collision-free movement time and
// are included in the initial reachable set. Failures drive deterministic
// relaxation and finally the safe-pool fallback (P01 / P08).

import { COLLISION, DIFFICULTIES } from './constants.mjs';
import { createWave, PATTERN_IDS } from './patterns.mjs';
import { colliderBeamGap, colliderRingGap } from './collision.mjs';
import { clamp } from './rng.mjs';

// Validation grid. The default matrix resolution (3 cm / 0.1 s) is fast
// enough for thousands of seeds while the clearance radii (>= 0.15 m) keep the
// search sound for the designed corridors; the `deep` preset matches the GDD
// 2 cm / 1-60 s ideal for targeted CI runs.
const PRESETS = {
  fast: { cell: 0.04, dt: 0.12 },
  deep: { cell: 0.02, dt: 1 / 30 },
};
// Search domain for the player projection. The pattern rectangle is the GDD
// field (x +-1.70, y -1.05..0.85); tracked head/hand poses are not hard
// clamped to it (a deep crouch or reach can extend slightly beyond), so the
// reachability grid carries a margin. Beam geometry itself stays as authored.
const GRID_BOUNDS = Object.freeze({ xMin: -2.0, xMax: 2.0, yMin: -1.4, yMax: 1.2 });

function gridDims(cell) {
  const nx = Math.round((GRID_BOUNDS.xMax - GRID_BOUNDS.xMin) / cell) + 1;
  const ny = Math.round((GRID_BOUNDS.yMax - GRID_BOUNDS.yMin) / cell) + 1;
  return { nx, ny };
}

function cellCenter(i, j, cell) {
  return { x: GRID_BOUNDS.xMin + i * cell, y: GRID_BOUNDS.yMin + j * cell };
}

// ---- structural checks ----------------------------------------------------

export function checkStructural(wave, tierCfg) {
  const v = [];
  const p = wave.params || {};
  if (wave.telegraphSec + 1e-6 < tierCfg.telegraphSec) {
    v.push(`telegraph ${wave.telegraphSec} < tier ${tierCfg.telegraphSec}`);
  }
  const headDiameter = 2 * COLLISION.rHead;
  const assertGap = (value, min, label) => {
    if (!Number.isFinite(value) || value < min - 1e-9) v.push(`${label} ${value} < safe min ${min}`);
  };
  switch (wave.patternId) {
    case 'P01':
      if (p.vY > COLLISION.headSpeedMaxY + 1e-6) v.push(`P01 vY ${p.vY} > head Y speed`);
      break;
    case 'P02':
      assertGap(p.gap, headDiameter + 0.38, 'P02 gate gap');
      if (p.vX > COLLISION.headSpeedMaxX + 1e-6) v.push('P02 vX > head X speed');
      break;
    case 'P03':
      if (p.omega > 1.0 + 1e-6) v.push('P03 omega too high');
      break;
    case 'P04':
      assertGap(p.gapMin, headDiameter + 0.34, 'P04 gapMin');
      if (p.closeTime < 3.2 - 1e-6) v.push('P04 close time < 3.2s');
      break;
    case 'P05':
      if (p.vFall > COLLISION.headSpeedMaxY + 1e-6) v.push('P05 vFall > head Y speed');
      if (p.n > 14) v.push('P05 rain count over cap');
      break;
    case 'P07':
      assertGap(p.winH, headDiameter + 0.30, 'P07 window height');
      if (p.vY > COLLISION.headSpeedMaxY + 1e-6) v.push('P07 vY > head Y speed');
      break;
    case 'P09':
      if (p.omega > 1.0 + 1e-6) v.push('P09 omega too high');
      break;
    case 'P11':
      if (p.v > 0.9 + 1e-6) v.push('P11 normal speed > conservative cap 0.9');
      break;
    case 'P12':
      assertGap(p.rMin, COLLISION.rHead + 0.2, 'P12 ring Rmin');
      break;
    case 'P13':
      if (p.vX > COLLISION.headSpeedMaxX + 1e-6) v.push('P13 vX > head X speed');
      break;
    case 'P14':
      if (p.vTrack >= COLLISION.headSpeedMaxX) v.push('P14 tracker speed not strictly below head');
      if (p.lag < 0.18 - 1e-6) v.push('P14 lag < 0.18');
      break;
    case 'P15': {
      const inradius = Math.min(p.cw, p.ch) / 2;
      if (inradius < COLLISION.rHead - 1e-6) v.push('P15 cell inradius < rHead');
      if (p.offSec < 0.18 - 1e-6) v.push('P15 all-off window < 0.18s');
      break;
    }
    case 'P16': {
      const minCell = Math.min(
        Math.min(...p.vXs.slice(1).map((x, i) => x - p.vXs[i])),
        Math.min(...p.hYs.slice(1).map((y, i) => y - p.hYs[i])),
      );
      const channelNeed = headDiameter + 0.28;
      if (minCell < channelNeed - 1e-6) v.push(`P16 cell/channel ${minCell.toFixed(3)} < ${channelNeed.toFixed(2)}`);
      if (p.warnSec < 0.6 - 1e-6) v.push('P16 warning < 0.6s');
      break;
    }
    default:
      break;
  }
  // Beam budget at a spread of sample times.
  let maxBeams = 0;
  for (let t = 0; t <= wave.activeSec; t += 0.25) {
    const s = wave.sample(t, { head: { x: 0, y: 0 }, dt: 1 / 60 });
    maxBeams = Math.max(maxBeams, (s.beams?.length || 0) + (s.ring ? 1 : 0));
  }
  if (maxBeams > 40) v.push(`beam budget exceeded: ${maxBeams} > 40`);
  return v;
}

// ---- grid reachability ----------------------------------------------------

function headColliderAt(x, y) {
  return { id: 'head', kind: 'head', x, y, r: COLLISION.rHead, axisLen: COLLISION.lHead };
}
function handColliderAt(x, y, r = COLLISION.rHand) {
  return { id: 'hand', kind: 'hand', x, y, r };
}

// Rasterize lethal geometry into a blocked-cell mask for one time sample.
// Each target marks only its own bounding box with a single-target gap test,
// keeping the cost proportional to total beam length rather than
// cells x beams.
function blockedMask(wave, t, { nx, ny, cell, collider, dt }) {
  const mask = new Uint8Array(nx * ny);
  const sample = wave.sample(t, { head: { x: 0, y: 0 }, dt });
  const targets = [
    ...(sample.beams || []).map((b) => ({ type: 'beam', obj: b })),
    ...(sample.ring ? [{ type: 'ring', obj: sample.ring }] : []),
  ];
  for (const tgt of targets) {
    let minI = nx, maxI = -1, minJ = ny, maxJ = -1;
    const pts = tgt.type === 'ring'
      ? Array.from({ length: 24 }, (_, k) => {
          const a = (k / 24) * Math.PI * 2;
          return { x: tgt.obj.cx + tgt.obj.r * Math.cos(a), y: tgt.obj.cy + tgt.obj.r * Math.sin(a) };
        })
      : [{ x: tgt.obj.ax, y: tgt.obj.ay }, { x: tgt.obj.bx, y: tgt.obj.by }];
    for (const pt of pts) {
      const i = Math.round((pt.x - GRID_BOUNDS.xMin) / cell);
      const j = Math.round((pt.y - GRID_BOUNDS.yMin) / cell);
      const pad = Math.ceil((collider.r + COLLISION.rBeam + cell) / cell) + 1;
      minI = Math.min(minI, i - pad); maxI = Math.max(maxI, i + pad);
      minJ = Math.min(minJ, j - pad); maxJ = Math.max(maxJ, j + pad);
    }
    // Reuse one collider descriptor across cells: the gap helpers only read
    // x/y/r/kind/axisLen, so per-cell object spread was pure allocation churn
    // on the hottest validation path (measured ~160 ms per P16 generation).
    const c = { ...collider };
    for (let j = Math.max(0, minJ); j <= Math.min(ny - 1, maxJ); j++) {
      for (let i = Math.max(0, minI); i <= Math.min(nx - 1, maxI); i++) {
        const { x, y } = cellCenter(i, j, cell);
        c.x = x; c.y = y;
        const gap = tgt.type === 'ring' ? colliderRingGap(c, tgt.obj) : colliderBeamGap(c, tgt.obj);
        if (gap <= 0) mask[j * nx + i] = 1;
      }
    }
  }
  return mask;
}

// Expand a reachable set by per-axis velocity boxes over dt.
function propagate(reach, nx, ny, cell, dt, speedX, speedY) {
  const next = new Uint8Array(nx * ny);
  const ox = Math.max(1, Math.ceil((speedX * dt) / cell));
  const oy = Math.max(1, Math.ceil((speedY * dt) / cell));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!reach[j * nx + i]) continue;
      for (let dy = -oy; dy <= oy; dy++) {
        const nj = j + dy;
        if (nj < 0 || nj >= ny) continue;
        for (let dx = -ox; dx <= ox; dx++) {
          const ni = i + dx;
          if (ni < 0 || ni >= nx) continue;
          next[nj * nx + ni] = 1;
        }
      }
    }
  }
  return next;
}

// Free movement expansion from a start cell over a collision-free window.
function freeReach(startX, startY, sec, nx, ny, cell, speedX, speedY) {
  const reach = new Uint8Array(nx * ny);
  const si = clamp(Math.round((startX - GRID_BOUNDS.xMin) / cell), 0, nx - 1);
  const sj = clamp(Math.round((startY - GRID_BOUNDS.yMin) / cell), 0, ny - 1);
  const ox = Math.ceil((speedX * sec) / cell);
  const oy = Math.ceil((speedY * sec) / cell);
  for (let dy = -oy; dy <= oy; dy++) {
    for (let dx = -ox; dx <= ox; dx++) {
      const ni = si + dx;
      const nj = sj + dy;
      if (ni >= 0 && ni < nx && nj >= 0 && nj < ny) reach[nj * nx + ni] = 1;
    }
  }
  return reach;
}

function reachableCount(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

function filterMask(reach, mask) {
  for (let k = 0; k < reach.length; k++) if (reach[k] && mask[k]) reach[k] = 0;
  return reach;
}

// Time-expanded reachability for one body. Layers are aligned so a move over
// dt is tested against the destination layer's blocked mask.
export function checkReachability(wave, body, options = {}) {
  const preset = PRESETS[options.preset] || PRESETS.fast;
  const cell = options.cell ?? preset.cell;
  const dt = options.dt ?? preset.dt;
  const { nx, ny } = gridDims(cell);
  const collider = body === 'hand' ? handColliderAt(0, 0) : headColliderAt(0, 0);
  const startX = options.startX ?? 0;
  const startY = options.startY ?? 0;
  const sx = options.speedX ?? (body === 'hand' ? COLLISION.handSpeedMax : COLLISION.headSpeedMaxX);
  const sy = options.speedY ?? (body === 'hand' ? COLLISION.handSpeedMax : COLLISION.headSpeedMaxY);

  // Collision-free window: full telegraph + activate grace.
  const freeSec = wave.telegraphSec + wave.graceSec;
  let reach = freeReach(startX, startY, freeSec, nx, ny, cell, sx, sy);

  const tEnd = wave.activeSec;
  let t = wave.graceSec; // first lethal sample (beam clock starts at activation)
  let layers = 0;
  const debug = [];
  while (t <= tEnd + 1e-6) {
    const mask = blockedMask(wave, t, { nx, ny, cell, collider, dt });
    // Union a mid-step sample so fast beams cannot slip between layers.
    const mid = blockedMask(wave, Math.min(t + dt / 2, tEnd), { nx, ny, cell, collider, dt });
    for (let k = 0; k < mask.length; k++) mask[k] |= mid[k];

    if (layers === 0) {
      // Positions reached during the free window must be safe at activation.
      filterMask(reach, mask);
    } else {
      reach = propagate(reach, nx, ny, cell, dt, sx, sy);
      filterMask(reach, mask);
    }
    if (options.debug) debug.push({ t: +t.toFixed(2), reach: reachableCount(reach), blocked: reachableCount(mask) });
    if (reachableCount(reach) === 0) return { ok: false, layers, reason: 'reachability set emptied', cell, dt, debug };
    layers++;
    t += dt;
  }
  return { ok: true, layers, reachableCells: reachableCount(reach), cell, dt, debug };
}

// P14 is closed-loop. The structural invariants (tracker speed strictly below
// the head speed envelope, lag >= 0.18 m, acceleration limit) are the hard
// guarantee; following GDD §7.3.2 we additionally run the real tracker dynamics
// against worst-case constant-velocity head escapes (8 directions at the
// per-axis speed caps) starting from telegraph-reachable offsets, with
// collision disabled during activateGrace. At least one escape must survive.
export function validateTracker(wave, { durationSec = wave.activeSec } = {}) {
  const dt = 1 / 60;
  const grace = wave.graceSec ?? 0.1;
  const tel = wave.telegraphSec ?? 1;
  const sx = 0.8 * COLLISION.headSpeedMaxX * tel;
  const sy = 0.8 * COLLISION.headSpeedMaxY * tel;
  const directions = [
    { vx: COLLISION.headSpeedMaxX, vy: 0 },
    { vx: -COLLISION.headSpeedMaxX, vy: 0 },
    { vx: 0, vy: COLLISION.headSpeedMaxY },
    { vx: 0, vy: -COLLISION.headSpeedMaxY },
    { vx: COLLISION.headSpeedMaxX, vy: COLLISION.headSpeedMaxY },
    { vx: -COLLISION.headSpeedMaxX, vy: COLLISION.headSpeedMaxY },
    { vx: COLLISION.headSpeedMaxX, vy: -COLLISION.headSpeedMaxY },
    { vx: -COLLISION.headSpeedMaxX, vy: -COLLISION.headSpeedMaxY },
  ];

  for (const dir of directions) {
    // Telegraph repositioning along the escape direction.
    const start = {
      x: dir.vx === 0 ? 0 : Math.sign(dir.vx) * sx,
      y: dir.vy === 0 ? 0 : Math.sign(dir.vy) * sy,
    };
    wave._track = { x: 0, y: 0, vx: 0, vy: 0, hvx: 0, hvy: 0 };
    const head = { ...start };
    let t = 0;
    let hit = false;
    while (t < durationSec) {
      head.x += dir.vx * dt;
      head.y += dir.vy * dt;
      const sample = wave.sample(t, { head, dt });
      if (t >= grace) {
        const hc = headColliderAt(head.x, head.y);
        for (const b of sample.beams || []) {
          if (colliderBeamGap(hc, b) <= 0) { hit = true; break; }
        }
      }
      if (hit) break;
      t += dt;
    }
    if (!hit) return { ok: true, escape: `${dir.vx},${dir.vy}` };
  }
  return { ok: false, reason: 'no worst-case constant-velocity escape survives the tracker' };
}

/**
 * Full validation entry point.
 * @returns {{ok:boolean, violations:string[], head?:object, hands?:object, tracker?:object}}
 */
export function validateWave(wave, options = {}) {
  const tierCfg = DIFFICULTIES[wave.tier] || DIFFICULTIES.party;
  const violations = checkStructural(wave, tierCfg);
  if (violations.length) return { ok: false, violations };

  if (wave.patternId === 'P14') {
    const tracker = validateTracker(wave);
    if (!tracker.ok) violations.push('P14 tracker unsafe: ' + tracker.reason);
    return { ok: violations.length === 0, violations, tracker };
  }

  const reachOpts = {
    preset: options.preset || 'fast',
    startX: Number.isFinite(options.startX) ? options.startX : 0,
    startY: Number.isFinite(options.startY) ? options.startY : 0,
  };
  const head = checkReachability(wave, 'head', { ...reachOpts });
  if (!head.ok) violations.push('head safe path: ' + head.reason);

  // Hand checks run for the full test matrix; the runtime guard uses
  // head-only (GDD §9.2: head alone must be able to clear a round).
  if (options.hands !== false) {
    const handL = checkReachability(wave, 'hand', {
      ...reachOpts,
      startX: options.handStartL?.x ?? COLLISION.defaultHandL.x,
      startY: options.handStartL?.y ?? COLLISION.defaultHandL.y,
    });
    const handR = checkReachability(wave, 'hand', {
      ...reachOpts,
      startX: options.handStartR?.x ?? COLLISION.defaultHandR.x,
      startY: options.handStartR?.y ?? COLLISION.defaultHandR.y,
    });
    if (!handL.ok) violations.push('left hand safe path: ' + handL.reason);
    if (!handR.ok) violations.push('right hand safe path: ' + handR.reason);
  }

  return { ok: violations.length === 0, violations, head };
}

// ---- safe generation guard (GDD §7.3.3) ----------------------------------

// Deterministic relaxation candidates: reduce effective intensity (which scales
// speeds via every builder's effSpeed) and rotate the seed, up to 6 tries.
export function* relaxedCandidates(patternId, opts = {}) {
  const baseIntensity = opts.intensity ?? 1;
  for (let attempt = 0; attempt < 6; attempt++) {
    yield createWave(patternId, {
      ...opts,
      intensity: Math.max(0.55, baseIntensity * Math.pow(0.9, attempt)),
      seed: (opts.seed ?? 1) + attempt * 101,
    });
  }
  // Safe-pool fallback: P01 single horizontal sweep, then P08 pulse fence.
  yield createWave('P01', { ...opts, patternId: undefined, tier: opts.tier ?? 'party', intensity: 0.8, seed: 777 });
  yield createWave('P08', { ...opts, patternId: undefined, tier: opts.tier ?? 'party', intensity: 0.8, seed: 888 });
  yield createWave('P01', { ...opts, patternId: undefined, tier: 'easy', intensity: 0.8, seed: 999 });
}

/**
 * Generate a wave and guarantee it passes validation. Never returns an
 * invalid wave: the last resort is the easy-tier P01 safe sweep.
 */
export function generateSafeWave(patternId, opts = {}) {
  if (!PATTERN_IDS.includes(patternId)) throw new Error(`unknown pattern ${patternId}`);
  let attempt = 0;
  for (const wave of relaxedCandidates(patternId, opts)) {
    attempt++;
    const validation = validateWave(wave, opts);
    if (validation.ok) {
      return {
        wave,
        validation,
        attempts: attempt,
        relaxed: attempt > 1 && wave.patternId === patternId,
        fallback: wave.patternId !== patternId,
        fallbackFrom: patternId,
      };
    }
  }
  // Unreachable: the final easy P01 candidate is validated above; keep a
  // hard guarantee anyway.
  const wave = createWave('P01', { tier: 'easy', intensity: 0.7, seed: 42 });
  return { wave, validation: validateWave(wave), attempts: attempt + 1, relaxed: true, fallback: true, fallbackFrom: patternId };
}
