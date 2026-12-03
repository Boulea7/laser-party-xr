// cooldown.js — pure cooldown/energy/slow-mo timing logic for the operator pad.
//
// All clocks are injectable so node --test can drive time deterministically.
// The UI owns one CooldownTimers instance; host state snapshots carry the
// authoritative remaining cooldowns (state.op.cd) and are reconciled onto it.

import { PATTERN_BY_ID, SLOWMO_COOLDOWN_MS, SLOWMO_DURATION_MS } from './patterns.js';

// Reconnect backoff schedule (GDD §2.6): 0.5 → 1 → 2 → 5 s, then stay at 5 s.
export const BACKOFF_SCHEDULE_MS = [500, 1000, 2000, 5000];

export function backoffDelayMs(attempt) {
  const i = Math.max(0, Math.min(Number(attempt) || 0, BACKOFF_SCHEDULE_MS.length - 1));
  return BACKOFF_SCHEDULE_MS[i];
}

// Add deterministic jitter (0–25%) so many phones do not reconnect in lockstep.
export function backoffWithJitter(attempt, rand = Math.random) {
  const base = backoffDelayMs(attempt);
  return Math.round(base * (1 + rand() * 0.25));
}

// Director energy regen (GDD §5.1: 10–14/s) clamped to [0,100].
export function rechargeEnergy(energy, dtMs, ratePerSec) {
  const next = Number(energy) + (Number(dtMs) / 1000) * Number(ratePerSec || 0);
  return clampNum(next, 0, 100);
}

export function clampNum(v, lo, hi) {
  return Math.min(hi, Math.max(lo, Number(v) || 0));
}

// Per-key countdown table. Keys are pattern ids (P01…) or control keys such as
// `ctrl:P06:flip` or `slowmo`.
export class CooldownTimers {
  constructor(now = () => Date.now()) {
    this._now = now;
    // key -> { endsAt: number, durationMs: number }
    this._timers = new Map();
  }

  // Start (or restart) a cooldown. durationMs defaults to the pattern's
  // catalogue cooldown when key is a pattern id.
  start(key, durationMs) {
    const dur = Number(durationMs) || PATTERN_BY_ID[key]?.cooldownMs || 6000;
    this._timers.set(key, { endsAt: this._now() + dur, durationMs: dur });
    return dur;
  }

  // Sync a remaining-ms value from a host snapshot (authoritative). A zero or
  // missing value clears the timer.
  syncRemaining(key, remainingMs) {
    const rem = Math.max(0, Number(remainingMs) || 0);
    if (rem <= 0) {
      this._timers.delete(key);
      return;
    }
    const existing = this._timers.get(key);
    const durationMs = existing?.durationMs || PATTERN_BY_ID[key]?.cooldownMs || rem;
    this._timers.set(key, { endsAt: this._now() + rem, durationMs: Math.max(durationMs, rem) });
  }

  remaining(key) {
    const t = this._timers.get(key);
    if (!t) return 0;
    const rem = t.endsAt - this._now();
    if (rem <= 0) {
      this._timers.delete(key);
      return 0;
    }
    return rem;
  }

  isReady(key) {
    return this.remaining(key) <= 0;
  }

  // Ring progress: 1 immediately after triggering (ring full), 0 when ready.
  ringProgress(key) {
    const t = this._timers.get(key);
    if (!t) return 0;
    const rem = this.remaining(key);
    if (rem <= 0) return 0;
    return clampNum(rem / t.durationMs, 0, 1);
  }

  // Fraction of cooldown elapsed (0 just started → 1 ready).
  elapsedFraction(key) {
    return 1 - this.ringProgress(key);
  }

  clear(key) {
    this._timers.delete(key);
  }

  reset() {
    this._timers.clear();
  }

  keys() {
    return [...this._timers.keys()];
  }
}

// Gate a pattern trigger. Returns { ok:true } or { ok:false, reason } where
// reason maps to an i18n key suffix: 'cooldown' | 'energy' | 'state' | 'role'.
export function gatePattern({
  role = 'viewer',
  phase = 'lobby',
  patternId,
  energy = 0,
  cooldownRemainingMs = 0,
} = {}) {
  if (role !== 'operator') return { ok: false, reason: 'role' };
  if (phase !== 'active') return { ok: false, reason: 'state' };
  if (cooldownRemainingMs > 0) return { ok: false, reason: 'cooldown' };
  const cost = PATTERN_BY_ID[patternId]?.cost ?? 30;
  if (Number(energy) < cost) return { ok: false, reason: 'energy', cost, energy };
  return { ok: true, cost };
}

// Gate a fine control (flip/dir/mode/boost) which has its own cooldown but no
// energy cost.
export function gateControl({ role = 'viewer', phase = 'lobby', remainingMs = 0 } = {}) {
  if (role !== 'operator') return { ok: false, reason: 'role' };
  if (phase !== 'active') return { ok: false, reason: 'state' };
  if (remainingMs > 0) return { ok: false, reason: 'cooldown' };
  return { ok: true };
}

// Slow-mo state machine view. The host snapshot is authoritative
// ({active,leftMs,charges,cdMs}); this helper decides whether the phone may
// offer the button and what ring/label to show.
export function slowmoView(slowmo = {}, { now = Date.now(), localCdEndsAt = 0 } = {}) {
  const active = Boolean(slowmo.active);
  const leftMs = Math.max(0, Number(slowmo.leftMs) || 0);
  const charges = Number.isFinite(slowmo.charges) ? slowmo.charges : 0;
  const hostCd = Math.max(0, Number(slowmo.cdMs) || 0);
  const localCd = Math.max(0, localCdEndsAt - now);
  const cdMs = Math.max(hostCd, localCd);
  const durationMs = Number(slowmo.durationMs) || SLOWMO_DURATION_MS;
  const cdDuration = SLOWMO_COOLDOWN_MS;
  const canFire = !active && charges > 0 && cdMs <= 0;
  return {
    active,
    leftMs,
    charges,
    cdMs,
    canFire,
    // Ring fractions: active ring depletes over duration; cooldown ring
    // depletes over the 12 s between uses.
    activeProgress: active ? clampNum(leftMs / durationMs, 0, 1) : 0,
    cdProgress: cdMs > 0 ? clampNum(cdMs / cdDuration, 0, 1) : 0,
  };
}

// Format milliseconds as seconds with one decimal for ring labels.
export function formatSeconds(ms) {
  return (Math.max(0, Number(ms) || 0) / 1000).toFixed(1);
}

// Format a survived duration (ms) as m:ss for the summary card (floor: the
// elapsed time, not a rounded-up second).
export function formatDurationMs(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
