// patterns.mjs — declarative Laser Party pattern catalogue (GDD §4).
//
// Every one of the 16 patterns is generated from resolved tier parameters and
// exposed as a pure-ish Wave: `preview()` gives the telegraph ghost layout and
// `sample(t, ctx)` returns the current beam segments (2D dodge coordinates,
// metres) at beam-motion time t. The renderer and collision modules consume the
// same segment list, so what the player sees is exactly what is judged.
//
// Beam object: { id, ax, ay, bx, by, lethal, tone }
//   tone: 'red' | 'amber' | 'cyan' | 'dim'
// Ring patterns additionally return `ring: { cx, cy, r }`.
// P14 (tracker) is closed-loop and keeps its chase state on the Wave instance.

import { FIELD, COLLISION, DIFFICULTIES, DIRECTOR } from './constants.mjs';
import { Rng, clamp, lerp } from './rng.mjs';
import { PATTERN_NAMES } from './strings.mjs';

export const PATTERN_IDS = [
  'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08',
  'P09', 'P10', 'P11', 'P12', 'P13', 'P14', 'P15', 'P16',
];

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;

function beam(id, ax, ay, bx, by, extra = {}) {
  return { id, ax, ay, bx, by, lethal: true, tone: 'red', ...extra };
}

// Effective speed after the in-round intensity ramp and fairness clamps.
function effSpeed(base, intensity, cap) {
  return Math.min(cap, base * intensity);
}

// Continuous triangle wave in [-A, A] with constant speed v. The period is
// 4A/v: the centre ramps -A -> +A over 2A/v (break at u = 2A/v, the peak)
// and +A -> -A over the next 2A/v (break at u = 4A/v, the trough). The
// previous split at A/v and 3A/v made the value jump by ~A at every boundary
// (a ~0.55 m teleport on the party P07 window), which broke both the visual
// continuity and the collision fairness assumption.
function triangle(t, A, v) {
  const speed = Math.max(1e-6, v);
  const period = (4 * A) / speed;
  const u = ((t % period) + period) % period;
  if (u < (2 * A) / speed) return -A + speed * u; // -A -> +A
  if (u < (4 * A) / speed) return A - speed * (u - (2 * A) / speed); // +A -> -A
  return -A + speed * (u - (4 * A) / speed); // wrap guard (u < period)
}

// P14 cross-tracker dynamics (shared by the live wave and the fairness
// validator's predictive rollouts). `tr` is the mutable tracker state.
export function stepCrossTracker(tr, head, t, dt, params, bias = 0) {
  // Smoothed head velocity for the fixed lag offset (avoids per-step noise).
  const instVx = (head.x - (tr._hx ?? head.x)) / Math.max(dt, 1e-6);
  const instVy = (head.y - (tr._hy ?? head.y)) / Math.max(dt, 1e-6);
  tr._hx = head.x;
  tr._hy = head.y;
  tr.hvx = (tr.hvx ?? instVx) * 0.85 + instVx * 0.15;
  tr.hvy = (tr.hvy ?? instVy) * 0.85 + instVy * 0.15;
  const hvMag = Math.hypot(tr.hvx, tr.hvy);
  let tx = head.x;
  let ty = head.y;
  if (hvMag > 1e-3) {
    tx -= (tr.hvx / hvMag) * params.lag;
    ty -= (tr.hvy / hvMag) * params.lag;
  }
  const pert = clamp(bias, -1, 1) * params.perturbAmp * Math.sin(params.perturbFreq * t);
  tx += pert;
  const dx = tx - tr.x;
  const dy = ty - tr.y;
  const dist = Math.hypot(dx, dy);
  const step = Math.min(dist, params.vTrack * dt);
  const desiredVx = dist > 1e-6 ? (dx / dist) * (step / dt) : 0;
  const desiredVy = dist > 1e-6 ? (dy / dist) * (step / dt) : 0;
  const maxDv = params.accel * dt;
  tr.vx += clamp(desiredVx - tr.vx, -maxDv, maxDv);
  tr.vy += clamp(desiredVy - tr.vy, -maxDv, maxDv);
  tr.x += tr.vx * dt;
  tr.y += tr.vy * dt;
  return tr;
}

// ---------------------------------------------------------------------------
// Pattern metadata (control surface mirrors phone/js/patterns.js)
// ---------------------------------------------------------------------------

const META = {
  P01: { family: 'linear-sweep', sweepable: true, controls: [] },
  P02: { family: 'gate-sweep', sweepable: true, controls: [] },
  P03: { family: 'rotation', sweepable: true, controls: ['dir'] },
  P04: { family: 'closing', sweepable: false, controls: [] },
  P05: { family: 'falling', sweepable: false, controls: [] },
  P06: { family: 'static-grid-pulse', sweepable: false, controls: ['flip'] },
  P07: { family: 'gap-curtain', sweepable: true, controls: [] },
  P08: { family: 'pulse', sweepable: false, controls: [] },
  P09: { family: 'rotation-radial', sweepable: true, controls: ['dir'] },
  P10: { family: 'pendulum', sweepable: false, controls: ['mode'] },
  P11: { family: 'diagonal-sweep', sweepable: false, controls: ['angle'] },
  P12: { family: 'ring', sweepable: false, controls: [] },
  P13: { family: 'queue-wave', sweepable: true, controls: [] },
  P14: { family: 'tracker', sweepable: true, controls: [] },
  P15: { family: 'checker', sweepable: false, controls: ['flip'] },
  P16: { family: 'lattice-safe-cell', sweepable: false, controls: ['boost'] },
};

export const PATTERN_CATALOG = PATTERN_IDS.map((id) => ({
  id,
  zh: PATTERN_NAMES[id].zh,
  en: PATTERN_NAMES[id].en,
  family: META[id].family,
  sweepable: META[id].sweepable,
  controls: META[id].controls,
  cost: DIRECTOR.energyCost[id],
  cooldownMs: DIRECTOR.patternCooldownMs[id],
}));

export function patternMeta(id) {
  return PATTERN_CATALOG.find((p) => p.id === id) || null;
}

// ---------------------------------------------------------------------------
// Wave factory
// ---------------------------------------------------------------------------

export function createWave(patternId, opts = {}) {
  if (!PATTERN_IDS.includes(patternId)) throw new Error(`unknown pattern ${patternId}`);
  const tier = DIFFICULTIES[opts.tier] ? opts.tier : 'party';
  const tierCfg = DIFFICULTIES[tier];
  const intensity = clamp(Number(opts.intensity) || 1, 0.5, 1.6);
  const rng = new Rng(opts.seed ?? 1);
  const control = {
    dir: opts.dir === 'ccw' ? 'ccw' : 'cw',
    preset: opts.preset || '45',
    flip: Boolean(opts.flip),
    // The phone sends P10 mode through the `preset` field ('sync'|'interleave').
    mode: opts.mode || (opts.preset === 'sync' || opts.preset === 'interleave' ? opts.preset : 'interleave'),
    boost: Boolean(opts.boost),
  };

  const ctx = { tier, tierCfg, intensity, rng, control };
  const built = BUILDERS[patternId](ctx);

  const wave = {
    patternId,
    tier,
    intensity,
    seed: rng.seed,
    control,
    telegraphSec: opts.telegraphSec ?? tierCfg.telegraphSec,
    graceSec: opts.graceSec ?? tierCfg.activateGraceSec,
    activeSec: built.activeSec,
    params: built.params,
    // Runtime state for closed-loop patterns (P14).
    _track: built.trackerInit ? { ...built.trackerInit } : null,
    _boostUntilT: 0,
    preview() {
      return built.preview ? built.preview(this) : this.sample(0, { bias: 0 });
    },
    sample(t, sampleCtx = {}) {
      return built.sample.call(this, t, sampleCtx);
    },
    // Live control application from operator intents (pre-validated presets).
    applyControl(action, value, t = 0) {
      if (action === 'dir' && (value === 'cw' || value === 'ccw')) this.control.dir = value;
      else if (action === 'flip') this.control.flip = !this.control.flip;
      else if (action === 'mode' && (value === 'sync' || value === 'interleave')) this.control.mode = value;
      else if (action === 'angle' && ['30', '45', '60'].includes(String(value))) this.control.preset = String(value);
      else if (action === 'boost') {
        const beat = this.params.beatSec || 2.5;
        this._boostUntilT = t + 2 * beat; // ×0.8 beat length for two beats
      }
      return true;
    },
  };
  return wave;
}

// ---------------------------------------------------------------------------
// Individual pattern builders. Each returns { activeSec, params, preview?, sample }
// ---------------------------------------------------------------------------

const BUILDERS = {
  // P01 水平横扫 -----------------------------------------------------------
  P01({ tier, intensity }) {
    const table = {
      easy: { vY: 0.4, count: 1, spacing: 0 },
      party: { vY: 0.55, count: 1, spacing: 0 },
      hard: { vY: 0.72, count: 2, spacing: 0.9 },
    }[tier];
    const yStart = 0.75;
    const yEnd = -0.95;
    const vY = effSpeed(table.vY, intensity, COLLISION.headSpeedMaxY * 0.95);
    const traverse = (yStart - yEnd) / vY;
    const params = { yStart, yEnd, vY, count: table.count, spacing: table.spacing, sweepRange: 0.25 };
    const activeSec = traverse + 0.4;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        const shift = clamp(bias, -1, 1) * params.sweepRange;
        const p = clamp(t / traverse, 0, 1);
        const y = lerp(yStart, yEnd, p) + shift;
        const beams = [];
        for (let i = 0; i < table.count; i++) {
          const yy = y - i * table.spacing;
          beams.push(beam(`P01:b${i}`, FIELD.xMin, yy, FIELD.xMax, yy));
        }
        return { beams };
      },
    };
  },

  // P02 垂直闸门 ----------------------------------------------------------
  P02({ tier, tierCfg, intensity }) {
    const gap = { easy: 0.95, party: 0.78, hard: 0.62 }[tier];
    const vX = effSpeed(0.5 * tierCfg.speedMul, intensity, COLLISION.headSpeedMaxX * 0.95);
    const xFrom = -1.3;
    const xTo = 1.3;
    const travel = (xTo - xFrom) / vX;
    const yC = -0.1;
    const halfLen = 0.95; // 1.9 m tall
    const params = { gap, vX, xFrom, xTo, yC, halfLen, speedBias: 0.15 };
    const activeSec = travel + 0.4;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        const v = vX * (1 + clamp(bias, -1, 1) * params.speedBias);
        const p = clamp((t * v) / (xTo - xFrom), 0, 1);
        const xc = lerp(xFrom, xTo, p);
        return {
          beams: [
            beam('P02:b0', xc - gap / 2, yC - halfLen, xc - gap / 2, yC + halfLen),
            beam('P02:b1', xc + gap / 2, yC - halfLen, xc + gap / 2, yC + halfLen),
          ],
        };
      },
    };
  },

  // P03 旋转风扇 ----------------------------------------------------------
  P03({ tier, intensity, rng, control }) {
    const cfg = {
      easy: { omega: 0.4, blades: 2, spread: 30 * D2R },
      party: { omega: 0.55, blades: 3, spread: 25 * D2R },
      hard: { omega: 0.75, blades: 4, spread: 18 * D2R },
    }[tier];
    const pivot = { x: 0, y: 0.35 };
    const length = 2.6;
    const omega = effSpeed(cfg.omega, intensity, 0.95);
    const turns = 1.6;
    const theta0 = rng.float(0, TAU);
    const params = { pivotX: pivot.x, pivotY: pivot.y, omega, blades: cfg.blades, spread: cfg.spread, length, turns, theta0, omegaBias: 0.1 };
    const activeSec = (turns * TAU) / omega + 0.3;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        const dirSign = control.dir === 'ccw' ? -1 : 1;
        const w = omega * dirSign + clamp(bias, -1, 1) * params.omegaBias * dirSign;
        const thetaBase = theta0 + w * t;
        const beams = [];
        for (let i = 0; i < cfg.blades; i++) {
          // Fan blades spread around the base angle (centred fan).
          const theta = thetaBase + (i - (cfg.blades - 1) / 2) * cfg.spread;
          beams.push(beam(`P03:b${i}`, pivot.x, pivot.y, pivot.x + length * Math.cos(theta), pivot.y + length * Math.sin(theta)));
        }
        return { beams };
      },
    };
  },

  // P04 合拢墙 ------------------------------------------------------------
  P04({ tier, tierCfg, intensity }) {
    const gapMin = { easy: 0.95, party: 0.7, hard: 0.58 }[tier];
    const xEdge = FIELD.xMax; // ±1.70
    // Clamp closing speed so the close phase always lasts >= 3.2 s (GDD P04).
    const vCloseCap = (xEdge - gapMin / 2) / 3.2;
    const vClose = effSpeed(0.42 * tierCfg.speedMul, intensity, Math.min(0.9, vCloseCap));
    const closeTime = (xEdge - gapMin / 2) / vClose;
    const holdSec = 1.2;
    const yC = -0.1;
    const halfLen = 0.95;
    const params = { gapMin, vClose, xEdge, closeTime, holdSec, yC, halfLen };
    const activeSec = closeTime + holdSec + 0.5;
    return {
      activeSec,
      params,
      sample(t) {
        const xSide = Math.max(gapMin / 2, xEdge - vClose * t);
        return {
          beams: [
            beam('P04:b0', -xSide, yC - halfLen, -xSide, yC + halfLen),
            beam('P04:b1', xSide, yC - halfLen, xSide, yC + halfLen),
          ],
        };
      },
    };
  },

  // P05 随机雨 ------------------------------------------------------------
  P05({ tier, intensity, rng }) {
    const cfg = {
      easy: { n: 7, minGapX: 0.55, vFall: 0.9, delayMin: 0.2, delayMax: 0.5 },
      party: { n: 10, minGapX: 0.42, vFall: 1.15, delayMin: 0.18, delayMax: 0.45 },
      hard: { n: 14, minGapX: 0.34, vFall: 1.4, delayMin: 0.16, delayMax: 0.4 },
    }[tier];
    const length = 0.55;
    const yTop = FIELD.yMax; // 0.85
    const vFall = effSpeed(cfg.vFall, intensity, COLLISION.headSpeedMaxY * 0.95);
    const fallTime = (yTop - FIELD.yMin + length) / vFall;
    // Spawn intervals are cumulative (GDD: one drop every 0.18–0.45 s).
    const drops = [];
    let clock = 0;
    for (let i = 0; i < cfg.n; i++) {
      clock += rng.float(cfg.delayMin, cfg.delayMax);
      // Enforce the minimum lateral spacing against drops that can be on
      // screen at the same time (spawn gap shorter than the fall time).
      let x = rng.float(-1.55, 1.55);
      let placed = false;
      for (let guard = 0; guard < 300 && !placed; guard++) {
        const conflict = drops.some((d) =>
          Math.abs(d.delay - clock) < fallTime && Math.abs(d.x - x) < cfg.minGapX);
        if (!conflict) { placed = true; break; }
        x = rng.float(-1.55, 1.55);
      }
      if (!placed) {
        // Best-candidate fallback: pick the random x maximising distance to
        // concurrent drops (the fairness validator still gates the result).
        let bestX = x;
        let bestDist = -1;
        for (let k = 0; k < 200; k++) {
          const cx = rng.float(-1.55, 1.55);
          const dist = drops
            .filter((d) => Math.abs(d.delay - clock) < fallTime)
            .reduce((m, d) => Math.min(m, Math.abs(d.x - cx)), Infinity);
          if (dist > bestDist) { bestDist = dist; bestX = cx; }
        }
        x = bestX;
      }
      drops.push({ x, delay: clock });
    }
    const lastSpawn = Math.max(...drops.map((d) => d.delay));
    const params = { n: cfg.n, minGapX: cfg.minGapX, vFall, length, yTop, drops, fallTime };
    const activeSec = lastSpawn + fallTime + 0.4;
    return {
      activeSec,
      params,
      preview() {
        // Landing tracks: full fall paths as amber ghosts.
        return {
          beams: drops.map((d, i) =>
            beam(`P05:track${i}`, d.x, yTop, d.x, FIELD.yMin, { lethal: false, tone: 'amber' })),
        };
      },
      sample(t) {
        const beams = [];
        drops.forEach((d, i) => {
          const age = t - d.delay;
          if (age < 0) return;
          const topY = yTop - vFall * age;
          const botY = topY - length;
          if (botY < FIELD.yMin - 0.3) return;
          beams.push(beam(`P05:b${i}`, d.x, topY, d.x, botY));
        });
        return { beams };
      },
    };
  },

  // P06 交错网格 ----------------------------------------------------------
  P06({ tier, control }) {
    const period = { easy: 1.9, party: 1.4, hard: 1.0 }[tier];
    const onSec = { easy: 1.1, party: 0.9, hard: 0.7 }[tier];
    const offSec = period - onSec;
    const ys = [-0.7, 0, 0.7];
    const xs = [-1.1, 0, 1.1];
    const phaseOffset = 0.25; // horizontal vs vertical stagger
    const params = { period, onSec, offSec, ys, xs, phaseOffset };
    const activeSec = 7;
    // The flip shift is read from the live control on every sample so an
    // operator flip intent (wave.applyControl) actually re-phases the grid.
    const powered = (t, offset) => {
      const flipShift = control.flip ? onSec : 0;
      return (((t + offset + flipShift) % period) + period) % period < onSec;
    };
    return {
      activeSec,
      params,
      preview() {
        const beams = [];
        ys.forEach((y, i) => beams.push(beam(`P06:h${i}`, FIELD.xMin, y, FIELD.xMax, y, { lethal: false, tone: 'amber' })));
        xs.forEach((x, i) => beams.push(beam(`P06:v${i}`, x, FIELD.yMin, x, FIELD.yMax, { lethal: false, tone: 'amber' })));
        return { beams };
      },
      sample(t) {
        const beams = [];
        ys.forEach((y, i) => {
          if (powered(t, 0)) beams.push(beam(`P06:h${i}`, FIELD.xMin, y, FIELD.xMax, y));
        });
        xs.forEach((x, i) => {
          if (powered(t, phaseOffset)) beams.push(beam(`P06:v${i}`, x, FIELD.yMin, x, FIELD.yMax));
        });
        return { beams };
      },
    };
  },

  // P07 移动窗口 ----------------------------------------------------------
  P07({ tier, tierCfg, intensity }) {
    const winH = { easy: 0.85, party: 0.66, hard: 0.56 }[tier];
    const vY = effSpeed(0.45 * tierCfg.speedMul, intensity, COLLISION.headSpeedMaxY * 0.95);
    const travelAmp = 0.55;
    const spacing = 0.42;
    // Five beams: two border the window; one more extends outward on each
    // side plus a second outer beam below (the window is the clear gap
    // between the two border beams).
    const yOffsets = [
      -winH / 2 - 2 * spacing,
      -winH / 2 - spacing,
      -winH / 2,
      winH / 2,
      winH / 2 + spacing,
    ];
    const params = { winH, vY, travelAmp, spacing, yOffsets, speedBias: 0.15 };
    const period = (4 * travelAmp) / vY;
    const activeSec = period * 2 + 0.5;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        // Multiplicative ±15% speed bias (same convention as P02/P13); the
        // previous additive `vY + bias*0.15` could swing speed by ~±33% and
        // broke the continuity bound at triangle boundaries.
        const v = Math.max(0.15, vY * (1 + clamp(bias, -1, 1) * params.speedBias));
        const c = triangle(t, travelAmp, v);
        return {
          beams: yOffsets.map((off, i) =>
            beam(`P07:b${i}`, FIELD.xMin, c + off, FIELD.xMax, c + off)),
        };
      },
    };
  },

  // P08 脉冲栅栏 ----------------------------------------------------------
  P08({ tier }) {
    const cfg = {
      easy: { on: 0.5, off: 0.8, phase: 0.22 },
      party: { on: 0.35, off: 0.75, phase: 0.18 },
      hard: { on: 0.28, off: 0.55, phase: 0.14 },
    }[tier];
    const ys = [-0.8, -0.27, 0.27, 0.8];
    const period = cfg.on + cfg.off;
    const params = { ys, onSec: cfg.on, offSec: cfg.off, period, phaseStep: cfg.phase };
    const activeSec = 7;
    return {
      activeSec,
      params,
      preview() {
        return { beams: ys.map((y, i) => beam(`P08:t${i}`, FIELD.xMin, y, FIELD.xMax, y, { lethal: false, tone: 'amber' })) };
      },
      sample(t) {
        const beams = [];
        ys.forEach((y, i) => {
          const ph = (t + i * cfg.phase) % period;
          if (ph < cfg.on) beams.push(beam(`P08:b${i}`, FIELD.xMin, y, FIELD.xMax, y));
        });
        return { beams };
      },
    };
  },

  // P09 螺旋扫描 ----------------------------------------------------------
  P09({ tier, intensity, rng, control }) {
    const cfg = {
      easy: { omega: 0.42, lMid: 1.65, lAmp: 0.35, lFreq: 0.5 },
      party: { omega: 0.6, lMid: 1.65, lAmp: 0.45, lFreq: 0.8 },
      hard: { omega: 0.8, lMid: 1.65, lAmp: 0.65, lFreq: 1.1 },
    }[tier];
    const omega = effSpeed(cfg.omega, intensity, 0.9);
    const theta0 = rng.float(0, TAU);
    const params = { omega, theta0, lMid: cfg.lMid, lAmp: cfg.lAmp, lFreq: cfg.lFreq, omegaBias: 0.1 };
    const activeSec = 7;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        const dirSign = control.dir === 'ccw' ? -1 : 1;
        const w = omega * dirSign + clamp(bias, -1, 1) * params.omegaBias * dirSign;
        const theta = theta0 + w * t;
        const L = clamp(params.lMid + params.lAmp * Math.sin(params.lFreq * t), 0.6, 2.3);
        return { beams: [beam('P09:b0', 0, 0, L * Math.cos(theta), L * Math.sin(theta))] };
      },
    };
  },

  // P10 双摆光束 ----------------------------------------------------------
  P10({ tier, control, rng }) {
    const cfg = {
      easy: { amp: 0.5, period: 3.2 },
      party: { amp: 0.62, period: 2.6 },
      hard: { amp: 0.72, period: 2.1 },
    }[tier];
    const anchors = [{ x: -0.9, y: 0.95 }, { x: 0.9, y: 0.95 }];
    const length = 1.9;
    const phi0 = rng.float(0, TAU);
    const params = { amp: cfg.amp, period: cfg.period, length, anchors, phi0 };
    const activeSec = 8;
    const pendulum = (anchor, phase, t) => {
      const phi = cfg.amp * Math.sin((TAU * t) / cfg.period + phi0 + phase);
      return beam(
        `P10:${anchor === anchors[0] ? 'b0' : 'b1'}`,
        anchor.x, anchor.y,
        anchor.x + length * Math.sin(phi),
        anchor.y - length * Math.cos(phi),
      );
    };
    return {
      activeSec,
      params,
      sample(t) {
        // Read the live mode on every sample so applyControl('mode') changes
        // the phase relationship of the two pendulums immediately.
        const phaseDiff = control.mode === 'sync' ? 0 : Math.PI;
        return { beams: [pendulum(anchors[0], 0, t), pendulum(anchors[1], phaseDiff, t)] };
      },
    };
  },

  // P11 对角斜切 ----------------------------------------------------------
  P11({ tier, intensity, control }) {
    const vBase = { easy: 0.42, party: 0.6, hard: 0.8 }[tier];
    const count = tier === 'hard' ? 2 : 1;
    const spacing = 0.85; // GDD P11: the two frenzy beams are 0.85 m apart
    const length = 4.6;
    // One-way normal travel. The GDD targets ~4.0 m; 3.0 m keeps the corrected
    // hard-tier double beam (two lines 0.85 m apart along the normal) and the
    // 30°/60° operator presets inside the time-expanded reachability proof at
    // the speed cap (the full 4.0 m sweep made the double barrier unthreadable
    // for the fast grid, forcing the safe-pool fallback for every hard P11).
    const travel = 3.0;
    const v = effSpeed(vBase, intensity, 0.9); // conservative normal cap (GDD §4 P11)
    const c0 = { x: 0, y: -0.1 };
    const params = { v, length, travel, count, spacing, c0 };
    const activeSec = travel / v + 0.6;
    return {
      activeSec,
      params,
      sample(t) {
        // Angle is a live operator control: re-derive direction/normal each
        // sample from this.control.preset (applyControl('angle', …)).
        const angleDeg = Number(this.control.preset) || 45;
        const alpha = angleDeg * D2R;
        const d = { x: Math.cos(alpha), y: Math.sin(alpha) }; // beam direction
        const n = { x: -Math.sin(alpha), y: Math.cos(alpha) }; // normal
        const s = clamp(-travel / 2 + v * t, -travel / 2, travel / 2);
        const beams = [];
        for (let i = 0; i < count; i++) {
          const off = (i - (count - 1) / 2) * spacing;
          // Parallel beams separated along the NORMAL (the hazard is the gap
          // between them). Offsetting along d instead would stack collinear
          // overlapping segments and the frenzy upgrade would add no hazard.
          const cx = c0.x + n.x * s + n.x * off;
          const cy = c0.y + n.y * s + n.y * off;
          beams.push(beam(`P11:b${i}`, cx - (d.x * length) / 2, cy - (d.y * length) / 2, cx + (d.x * length) / 2, cy + (d.y * length) / 2));
        }
        return { beams };
      },
    };
  },

  // P12 收缩圆环 ----------------------------------------------------------
  P12({ tier, tierCfg, intensity }) {
    const rMin = { easy: 0.62, party: 0.42, hard: 0.34 }[tier];
    const r0 = 1.55;
    const vShrink = effSpeed(0.28 * tierCfg.speedMul, intensity, 0.4);
    const cx = 0;
    const cy = 0.1;
    const shrinkTime = (r0 - rMin) / vShrink;
    const pulseSec = 0.6;
    const params = { r0, rMin, vShrink, cx, cy, shrinkTime, pulseSec };
    const activeSec = shrinkTime + pulseSec + 0.3;
    return {
      activeSec,
      params,
      sample(t) {
        let r;
        let tone = 'red';
        if (t < shrinkTime) r = Math.max(rMin, r0 - vShrink * t);
        else {
          // Pulse once at minimum radius then dissipate.
          const p = clamp((t - shrinkTime) / pulseSec, 0, 1);
          r = rMin + 0.06 * Math.sin(p * Math.PI);
          tone = p > 0.6 ? 'amber' : 'red';
        }
        return { beams: [], ring: { id: 'P12:ring', cx, cy, r, lethal: true, tone } };
      },
    };
  },

  // P13 波浪队列 ----------------------------------------------------------
  P13({ tier, intensity }) {
    const cfg = {
      easy: { count: 5, amp: 0.45, vX: 0.4, freq: 1.2 },
      party: { count: 6, amp: 0.55, vX: 0.55, freq: 1.2 },
      hard: { count: 8, amp: 0.65, vX: 0.7, freq: 1.2 },
    }[tier];
    const beamLen = 0.9;
    const xFrom = -1.6;
    const xTo = 1.75;
    const vX = effSpeed(cfg.vX, intensity, COLLISION.headSpeedMaxX * 0.95);
    const travel = xTo - xFrom;
    const params = { count: cfg.count, amp: cfg.amp, vX, freq: cfg.freq, beamLen, xFrom, xTo, speedBias: 0.2 };
    const activeSec = travel / vX + 0.5;
    return {
      activeSec,
      params,
      sample(t, { bias = 0 } = {}) {
        const v = vX * (1 + clamp(bias, -1, 1) * params.speedBias);
        const x = xFrom + v * t;
        const beams = [];
        for (let i = 0; i < cfg.count; i++) {
          const y = cfg.amp * Math.sin(cfg.freq * t + i * 0.9);
          beams.push(beam(`P13:b${i}`, x - beamLen / 2, y, x + beamLen / 2, y));
        }
        return { beams };
      },
    };
  },

  // P14 十字追光 ----------------------------------------------------------
  P14({ tier, intensity }) {
    const cfg = {
      easy: { vTrack: 0.6, lag: 0.3 },
      party: { vTrack: 0.85, lag: 0.25 },
      hard: { vTrack: 1.05, lag: 0.18 },
    }[tier];
    const vTrack = effSpeed(cfg.vTrack, intensity, COLLISION.headSpeedMaxX * 0.9); // strictly below head cap
    const accel = 2.0; // spring-damper responsiveness (GDD §P14: acceleration limited, laggy chase)
    const params = { vTrack, accel, lag: cfg.lag, perturbAmp: 0.15, perturbFreq: 1.7 };
    const activeSec = 9;
    const trackerInit = { x: 0, y: 0, vx: 0, vy: 0, hvx: 0, hvy: 0 };
    return {
      activeSec,
      params,
      trackerInit,
      sample(t, { head = { x: 0, y: 0 }, bias = 0, dt = 1 / 60 } = {}) {
        const tr = this._track || (this._track = { ...trackerInit });
        stepCrossTracker(tr, head, t, dt, params, bias);
        return {
          beams: [
            beam('P14:h', FIELD.xMin, tr.y, FIELD.xMax, tr.y),
            beam('P14:v', tr.x, FIELD.yMin, tr.x, FIELD.yMax),
          ],
          tracker: { x: tr.x, y: tr.y },
        };
      },
    };
  },

  // P15 棋盘闪烁 ----------------------------------------------------------
  P15({ tier, control, rng }) {
    const cfg = {
      easy: { cols: 4, rows: 2, on: 1.1, off: 0.4 },
      party: { cols: 4, rows: 3, on: 0.8, off: 0.25 },
      hard: { cols: 4, rows: 3, on: 0.65, off: 0.18 },
    }[tier];
    const x0 = FIELD.xMin;
    const y0 = FIELD.yMin;
    const cw = (FIELD.xMax - FIELD.xMin) / cfg.cols; // 0.85
    const ch = (FIELD.yMax - FIELD.yMin) / cfg.rows; // ~0.633 (party)
    const cycle = cfg.on * 2 + cfg.off * 2;
    // Deterministic per-cell jitter-free layout; group by checker parity.
    const cells = [];
    for (let r = 0; r < cfg.rows; r++) {
      for (let c = 0; c < cfg.cols; c++) {
        cells.push({ c, r, group: (c + r) % 2, x: x0 + c * cw, y: y0 + r * ch, w: cw, h: ch });
      }
    }
    const params = { cols: cfg.cols, rows: cfg.rows, cw, ch, onSec: cfg.on, offSec: cfg.off, cycle, cells };
    const activeSec = 7;
    // Flip shifts the whole checker cycle by one on/off slot; read live so
    // applyControl('flip') re-phases the active/queued P15 wave.
    const shiftFor = () => (control.flip ? cfg.on + cfg.off : 0);
    const groupOn = (t, group) => {
      const u = (((t + shiftFor()) % cycle) + cycle) % cycle;
      if (u < cfg.on) return group === 0; // A
      if (u < cfg.on + cfg.off) return false; // all off
      if (u < cfg.on + cfg.off + cfg.on) return group === 1; // B
      return false; // all off
    };
    // Unique border segments for the powered group (dedup shared edges).
    const edgesFor = (group) => {
      const map = new Map();
      const add = (id, ax, ay, bx, by) => map.set(id, beam(id, ax, ay, bx, by));
      for (const cell of cells) {
        if (cell.group !== group) continue;
        const { c, r, x, y, w, h } = cell;
        add(`P15:h${r}-c${c}-top`, x, y + h, x + w, y + h);
        add(`P15:h${r}-c${c}-bot`, x, y, x + w, y);
        add(`P15:v${c}-r${r}-left`, x, y, x, y + h);
        add(`P15:v${c}-r${r}-right`, x + w, y, x + w, y + h);
      }
      return [...map.values()];
    };
    return {
      activeSec,
      params,
      preview() {
        const beams = [];
        for (const cell of cells) {
          const { c, r, x, y, w, h } = cell;
          beams.push(beam(`P15:pv-h${r}-${c}`, x, y + h, x + w, y + h, { lethal: false, tone: 'amber' }));
          beams.push(beam(`P15:pv-v${c}-${r}`, x, y, x, y + h, { lethal: false, tone: 'amber' }));
        }
        return { beams };
      },
      sample(t) {
        const u = (((t + shiftFor()) % cycle) + cycle) % cycle;
        let group = -1;
        if (u < cfg.on) group = 0;
        else if (u >= cfg.on + cfg.off && u < cfg.on + cfg.off + cfg.on) group = 1;
        if (group < 0) return { beams: [] }; // all-off window: safe to move
        return { beams: edgesFor(group) };
      },
    };
  },

  // P16 激光网阵 ----------------------------------------------------------
  P16({ tier, rng, control }) {
    // Grid line layout per tier (GDD §P16).
    const layout = {
      easy: { hYs: [-0.95, -0.25, 0.45, 1.15], vXs: [-1.7, -0.85, 0, 0.85, 1.7], beatSec: 3.2, openEdges: 2, warnSec: 0.6 },
      party: { hYs: [-0.84, -0.28, 0.28, 0.84], vXs: [-1.36, -0.68, 0, 0.68, 1.36], beatSec: 2.5, openEdges: 2, warnSec: 0.6 },
      hard: { hYs: [-0.84, -0.28, 0.28, 0.84], vXs: [-1.36, -0.68, 0, 0.68, 1.36], beatSec: 1.9, openEdges: 1, warnSec: 0.6 },
    }[tier];
    const { hYs, vXs } = layout;
    const cols = vXs.length - 1;
    const rows = hYs.length - 1;
    // Precompute the safe-cell walk for enough beats.
    const beats = 6;
    const path = [{ c: Math.floor(cols / 2), r: Math.floor(rows / 2) }];
    for (let i = 1; i <= beats; i++) {
      const prev = path[i - 1];
      const options = [];
      if (prev.c > 0) options.push({ c: prev.c - 1, r: prev.r });
      if (prev.c < cols - 1) options.push({ c: prev.c + 1, r: prev.r });
      if (prev.r > 0) options.push({ c: prev.c, r: prev.r - 1 });
      if (prev.r < rows - 1) options.push({ c: prev.c, r: prev.r + 1 });
      path.push(rng.pick(options));
    }
    const params = { ...layout, cols, rows, path };
    const activeSec = beats * layout.beatSec + 1;

    // Edges of a cell as segment descriptors keyed by grid edge id.
    const cellEdges = (cell) => {
      const { c, r } = cell;
      const xL = vXs[c];
      const xR = vXs[c + 1];
      const yB = hYs[r];
      const yT = hYs[r + 1];
      return [
        { key: `h${r + 1}-c${c}`, ax: xL, ay: yT, bx: xR, by: yT }, // top = horizontal line index r+1
        { key: `h${r}-c${c}`, ax: xL, ay: yB, bx: xR, by: yB }, // bottom
        { key: `v${c}-r${r}`, ax: xL, ay: yB, bx: xL, by: yT }, // left = vertical line c
        { key: `v${c + 1}-r${r}`, ax: xR, ay: yB, bx: xR, by: yT }, // right
      ];
    };

    return {
      activeSec,
      params,
      preview() {
        // Full lattice ghost.
        const beams = [];
        hYs.forEach((y, r) => beams.push(beam(`P16:gh${r}`, vXs[0], y, vXs[vXs.length - 1], y, { lethal: false, tone: 'amber' })));
        vXs.forEach((x, c) => beams.push(beam(`P16:gv${c}`, x, hYs[0], x, hYs[hYs.length - 1], { lethal: false, tone: 'amber' })));
        return { beams };
      },
      sample(t) {
        // Beat timing with optional one-shot boost (2 beats at ×0.8).
        let beatSec = layout.beatSec;
        if (this._boostUntilT && t < this._boostUntilT) beatSec *= 0.8;
        const beatIdx = Math.min(path.length - 1, Math.floor(t / beatSec));
        const intoBeat = t - beatIdx * beatSec;
        const current = path[beatIdx];
        const next = path[Math.min(beatIdx + 1, path.length - 1)];
        const warning = intoBeat > beatSec - layout.warnSec && beatIdx < path.length - 1;

        // Choose which edges of the current safe cell are open (deterministic
        // per cell so the opening is stable during the beat).
        const edges = cellEdges(current);
        const openCount = layout.openEdges;
        const openKeys = new Set();
        const cornerSeed = (current.c * 7 + current.r * 13) % 4;
        // Open two adjacent edges (a corner passage) for party/easy; one for hard.
        const order = [0, 1, 2, 3].map((k) => (k + cornerSeed) % 4);
        for (let i = 0; i < openCount; i++) openKeys.add(edges[order[i]].key);

        const beams = [];
        // All grid edges except open ones are lethal.
        const allEdgeKeys = new Set();
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            for (const e of cellEdges({ c, r })) {
              if (allEdgeKeys.has(e.key)) continue;
              allEdgeKeys.add(e.key);
              if (openKeys.has(e.key)) continue;
              beams.push(beam(`P16:${e.key}`, e.ax, e.ay, e.bx, e.by));
            }
          }
        }
        // Amber warning edges on the TARGET cell (the edges that will open).
        if (warning) {
          const targetEdges = cellEdges(next);
          const tOrder = [0, 1, 2, 3].map((k) => (k + ((next.c * 7 + next.r * 13) % 4)) % 4);
          for (let i = 0; i < openCount; i++) {
            const e = targetEdges[tOrder[i]];
            beams.push(beam(`P16:w${e.key}`, e.ax, e.ay, e.bx, e.by, { lethal: false, tone: 'amber' }));
          }
        }
        return { beams };
      },
    };
  },
};

// Wave helper used by the engine/tests: sample all beams at time t.
export function sampleWave(wave, t, ctx) {
  return wave.sample(t, ctx);
}

// Count lethal segments at a sample (used by grid tests / budgets).
export function countBeams(sample) {
  return (sample.beams || []).length + (sample.ring ? 1 : 0);
}
