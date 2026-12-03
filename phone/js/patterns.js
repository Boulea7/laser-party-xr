// patterns.js — phone-side pattern catalogue metadata (GDD §4, §7.1–7.2).
//
// This is presentation/control metadata only: the authoritative pattern
// generation and fairness validation live in web/js/game/patterns.js and
// fairness.js (host). The phone needs ids, bilingual names, director energy
// cost, per-pattern cooldown and which fine controls a pattern exposes so the
// operator pad can gate buttons and render the right mini-controls.

export const PATTERN_IDS = [
  'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08',
  'P09', 'P10', 'P11', 'P12', 'P13', 'P14', 'P15', 'P16',
];

// Control kinds rendered as small option buttons on a pattern card:
//  dir      — rotation direction (P03/P09), payload dir: 'cw'|'ccw'
//  angle    — diagonal preset (P11), payload preset: '30'|'45'|'60'
//  flip     — phase flip (P06/P15), action 'flip'
//  mode     — pendulum phase mode (P10), payload preset: 'sync'|'interleave'
//  boost    — lattice beat boost (P16), action 'phase' with preset 'boost'
export const PATTERNS = [
  { id: 'P01', cost: 20, cooldownMs: 5000, sweepable: true, controls: [] },
  { id: 'P02', cost: 20, cooldownMs: 6000, sweepable: true, controls: [] },
  { id: 'P03', cost: 45, cooldownMs: 9000, sweepable: true, controls: ['dir'] },
  { id: 'P04', cost: 30, cooldownMs: 7000, sweepable: false, controls: [] },
  { id: 'P05', cost: 20, cooldownMs: 5000, sweepable: false, controls: [] },
  { id: 'P06', cost: 30, cooldownMs: 7000, sweepable: false, controls: ['flip'] },
  { id: 'P07', cost: 30, cooldownMs: 7000, sweepable: true, controls: [] },
  { id: 'P08', cost: 20, cooldownMs: 5000, sweepable: false, controls: [] },
  { id: 'P09', cost: 45, cooldownMs: 9000, sweepable: true, controls: ['dir'] },
  { id: 'P10', cost: 45, cooldownMs: 9000, sweepable: false, controls: ['mode'] },
  { id: 'P11', cost: 20, cooldownMs: 6000, sweepable: false, controls: ['angle'] },
  { id: 'P12', cost: 30, cooldownMs: 7000, sweepable: false, controls: [] },
  { id: 'P13', cost: 30, cooldownMs: 7000, sweepable: true, controls: [] },
  { id: 'P14', cost: 45, cooldownMs: 10000, sweepable: true, controls: [] },
  { id: 'P15', cost: 30, cooldownMs: 7000, sweepable: false, controls: ['flip'] },
  { id: 'P16', cost: 45, cooldownMs: 10000, sweepable: false, controls: ['boost'] },
];

export const PATTERN_BY_ID = Object.fromEntries(PATTERNS.map((p) => [p.id, p]));

// Fine-control own cooldowns (GDD §7.1: 6–10 s).
export const CONTROL_COOLDOWN_MS = {
  dir: 6000,
  angle: 6000,
  flip: 6000,
  mode: 8000,
  boost: 10000,
};

// Difficulty balance table mirrored from GDD §5.1 / §7.4 / §7.2.
export const DIFFICULTY = {
  easy: { key: 'menu.difficulty.chill', durationSec: 60, shields: 4, slowmoCharges: 3, energyRegenPerSec: 14 },
  party: { key: 'menu.difficulty.party', durationSec: 75, shields: 3, slowmoCharges: 2, energyRegenPerSec: 12 },
  hard: { key: 'menu.difficulty.frenzy', durationSec: 90, shields: 3, slowmoCharges: 2, energyRegenPerSec: 10 },
};

export const SLOWMO_DURATION_MS = 3000;
export const SLOWMO_COOLDOWN_MS = 12000;
export const REACTION_INTERVAL_MS = 1200;
export const CHAT_MAX_RUNES = 64;
export const SWEEP_SEND_INTERVAL_MS = 50; // 20 Hz cap (relay allows 20 op.intent/s)

// Default option selections per pattern control kind.
export const DEFAULT_OPTIONS = {
  dir: 'cw',
  angle: '45',
  mode: 'interleave',
};

export function patternCost(id) {
  return PATTERN_BY_ID[id]?.cost ?? 30;
}

export function patternCooldownMs(id) {
  return PATTERN_BY_ID[id]?.cooldownMs ?? 6000;
}
