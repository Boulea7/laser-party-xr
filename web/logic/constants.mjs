// constants.mjs — shared tuning constants for Laser Party (GDD §3, §5, §6, §8).
//
// This module is pure ESM with no DOM/three imports so node --test suites and
// the browser app share exactly one source of truth.

// ---- Laser plane / dodge coordinate field (GDD §3.1) ---------------------
// 2D dodge coordinates are metres in the laser plane, origin at the neutral
// head projection (H0). x = plane-right, y = plane-up.
export const FIELD = Object.freeze({
  xMin: -1.70,
  xMax: 1.70,
  yMin: -1.05,
  yMax: 0.85,
  planeDistance: 2.0, // C = H0 + f * 2.0 m
});

// ---- Collision bodies (GDD §3.2 / §8.2) ----------------------------------
export const COLLISION = Object.freeze({
  rBeam: 0.030, // beam collision radius (visual core 0.012, glow ~0.05)
  rHead: 0.12, // head capsule radius
  lHead: 0.18, // head capsule axis length, extending downward from head centre
  rHand: 0.085, // palm sphere
  rPinch: 0.050, // pinch point sphere
  rCtrl: 0.090, // controller tip sphere
  nearBand: 0.12, // near-miss surface-distance band
  closeBand: 0.04, // close-call threshold inside the near band
  iframesMs: 1200, // invulnerability after a hit
  resumeGraceMs: 500, // stability window after unpause
  logicDt: 1 / 60, // fixed logic step (s)
  collisionSubsteps: 2, // sub-steps per logic step
  headSpeedMaxX: 1.4, // fairness validator assumption (m/s)
  headSpeedMaxY: 1.0,
  handSpeedMax: 2.0,
  // Default hand projections when no hand/controller pose exists (GDD §9.2).
  defaultHandL: { x: -0.42, y: -0.62 },
  defaultHandR: { x: 0.42, y: -0.62 },
});

// ---- Difficulty tiers (GDD §5.1) -----------------------------------------
// `tier` keys match the relay RoomConfig enum: easy | party | hard.
export const DIFFICULTIES = Object.freeze({
  easy: {
    id: 'easy',
    nameKey: 'menu.difficulty.chill',
    durationSec: 60,
    shieldsMax: 4,
    telegraphSec: 1.30,
    activateGraceSec: 0.15,
    speedMul: 0.75,
    densityMul: 0.75,
    minGap: 0.72,
    breathSec: 2.2, // wave-to-wave breathing gap
    directorIntervalSec: [4.5, 6.0], // auto director spawn interval range
    tierMult: 1.0,
    slowmoCharges: 3,
    slowmoCdMs: 12000,
    energyRegenPerSec: 14,
    energyMax: 100,
  },
  party: {
    id: 'party',
    nameKey: 'menu.difficulty.party',
    durationSec: 75,
    shieldsMax: 3,
    telegraphSec: 1.00,
    activateGraceSec: 0.10,
    speedMul: 1.0,
    densityMul: 1.0,
    minGap: 0.62,
    breathSec: 1.6,
    directorIntervalSec: [3.2, 4.5],
    tierMult: 1.5,
    slowmoCharges: 2,
    slowmoCdMs: 12000,
    energyRegenPerSec: 12,
    energyMax: 100,
  },
  hard: {
    id: 'hard',
    nameKey: 'menu.difficulty.frenzy',
    durationSec: 90,
    shieldsMax: 3,
    telegraphSec: 0.75,
    activateGraceSec: 0.08,
    speedMul: 1.25,
    densityMul: 1.25,
    minGap: 0.55,
    breathSec: 1.1,
    directorIntervalSec: [2.4, 3.4],
    tierMult: 2.0,
    slowmoCharges: 2,
    slowmoCdMs: 12000,
    energyRegenPerSec: 10,
    energyMax: 100,
  },
});

export const DEFAULT_DIFFICULTY = 'party';

// ---- In-round intensity phases (GDD §3.4) --------------------------------
// Fractions of total round time; multiplier I applied to speed/density.
export const INTENSITY_PHASES = Object.freeze([
  { id: 'warmup', from: 0.0, to: 0.2, mul: { easy: 0.85, party: 0.9, hard: 1.0 } },
  { id: 'build', from: 0.2, to: 0.6, mul: { easy: 1.0, party: 1.0, hard: 1.05 } },
  { id: 'peak', from: 0.6, to: 0.9, mul: { easy: 1.1, party: 1.1, hard: 1.2 } },
  { id: 'finale', from: 0.9, to: 1.01, mul: { easy: 1.15, party: 1.2, hard: 1.25 } },
]);

export function intensityAt(elapsedSec, durationSec, tier) {
  const frac = durationSec > 0 ? Math.min(1, elapsedSec / durationSec) : 0;
  for (const p of INTENSITY_PHASES) {
    if (frac >= p.from && frac < p.to) return p.mul[tier] ?? 1;
  }
  return INTENSITY_PHASES[INTENSITY_PHASES.length - 1].mul[tier] ?? 1;
}

// ---- Scoring (GDD §6) ----------------------------------------------------
export const SCORE = Object.freeze({
  waveClearedBase: 100,
  nearBase: 30,
  closeExtra: 40,
  flawlessBonus: 100,
  hitPenaltyBase: 100,
  survivalBase: 400,
  survivalPerShield: 150,
  milestoneCombos: [8, 16, 24, 32],
  slowmoComboChargeEvery: 10, // every 10 combo grants +1 slow-mo charge (cap 3)
  slowmoChargeCap: 3,
});

// Combo multiplier table (GDD §6.2): M = min(1 + 0.5*floor(C/4), 5).
export function multiplierForCombo(combo) {
  const c = Math.max(0, Math.floor(combo || 0));
  return Math.min(5, 1 + 0.5 * Math.floor(c / 4));
}

// ---- Slow-mo (GDD §7.4) --------------------------------------------------
export const SLOWMO = Object.freeze({
  timeScale: 0.5, // beam motion clock scale
  durationMs: 3000,
  cooldownMs: 12000,
});

// ---- Director / operator economy (GDD §7.2, phone/js/patterns.js) --------
export const DIRECTOR = Object.freeze({
  operatorGlobalIntervalMs: 2500, // min gap between operator-triggered waves
  sweepSendIntervalMs: 50, // 20 Hz intent cap (relay also enforces)
  reactionIntervalMs: 1200,
  cheerThrottleMs: 3000,
  chatMaxRunes: 64,
  energyCost: {
    P01: 20, P02: 20, P05: 20, P08: 20, P11: 20,
    P04: 30, P06: 30, P07: 30, P12: 30, P13: 30, P15: 30,
    P03: 45, P09: 45, P10: 45, P14: 45, P16: 45,
  },
  patternCooldownMs: {
    P01: 5000, P02: 6000, P03: 9000, P04: 7000, P05: 5000,
    P06: 7000, P07: 7000, P08: 5000, P09: 9000, P10: 9000,
    P11: 6000, P12: 7000, P13: 7000, P14: 10000, P15: 7000, P16: 10000,
  },
  controlCooldownMs: { dir: 6000, angle: 6000, flip: 6000, mode: 8000, boost: 10000 },
});

// ---- Visual tokens (GDD §10.1 / §3.1) ------------------------------------
export const COLORS = Object.freeze({
  ink: '#1F2937',
  inkSoft: '#6B7280',
  glass: 'rgba(255,255,255,0.72)',
  laserRed: '#FF5A52',
  laserAmber: '#FFB347',
  slowCyan: '#9FD8E8',
  accent: '#2F6BFF',
  ok: '#22C55E',
  gold: '#F5B544',
  runnerColors: ['#2F6BFF', '#FF5A52', '#22C55E', '#F5B544', '#A855F7', '#06B6D4', '#EC4899', '#F97316'],
});

// Laser state -> colour used by renderer and HUD.
export function laserColor(state, slowmo = false) {
  if (slowmo) return COLORS.slowCyan;
  if (state === 'telegraph') return COLORS.laserAmber;
  return COLORS.laserRed;
}

// ---- Room / protocol constants mirrored from relay/protocol.go -----------
export const ROOM = Object.freeze({
  codeAlphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  maxPhoneMembers: 11, // +1 host = 12
  hostReconnectGraceMs: 60_000,
  stateBroadcastHz: 12, // 10–15 Hz range
});

export const ROUND_ID_PREFIX = 'r';
