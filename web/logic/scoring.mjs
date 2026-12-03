// scoring.mjs — pure score/combo state machine (GDD §6).
//
// Event scoring order matters (GDD §6.6 worked example): a combo-gaining
// event first increments C, then points use multiplierForCombo(newC). Each
// event's points are Math.round'ed. Hit penalties use tierMult only and the
// total score never drops below zero.

import { SCORE, multiplierForCombo } from './constants.mjs';

export class Scorer {
  constructor({ tierMult = 1.5 } = {}) {
    this.tierMult = tierMult;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.near = 0;
    this.close = 0;
    this.hits = 0;
    this.waves = 0;
    this.milestonesHit = new Set();
    this.chargeGrants = 0;
  }

  get mult() {
    return multiplierForCombo(this.combo);
  }

  // Round an event score the way the GDD example does (157.5 -> 158).
  _award(base) {
    const points = Math.round(base * this.tierMult * this.mult);
    this.score += points;
    return points;
  }

  _bumpCombo(delta) {
    this.combo += delta;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const milestone = SCORE.milestoneCombos.includes(this.combo) ? this.combo : 0;
    if (milestone) this.milestonesHit.add(milestone);
    // Slow-mo charge every 10 combo (cap enforced by the engine's charges).
    let chargeGrant = false;
    if (this.combo > 0 && this.combo % SCORE.slowmoComboChargeEvery === 0) {
      this.chargeGrants += 1;
      chargeGrant = true;
    }
    return { milestone, chargeGrant };
  }

  // A near miss; close calls add the extra base and +2 combo.
  registerNear({ close = false } = {}) {
    this.near += 1;
    if (close) this.close += 1;
    const { milestone, chargeGrant } = this._bumpCombo(close ? 2 : 1);
    const base = SCORE.nearBase + (close ? SCORE.closeExtra : 0);
    const points = this._award(base);
    return { points, combo: this.combo, mult: this.mult, milestone, chargeGrant, close };
  }

  // A wave lifecycle ended without the round ending. `flawless` means no hit
  // during the wave and at least one near miss.
  registerWaveCleared({ flawless = false } = {}) {
    this.waves += 1;
    const { milestone, chargeGrant } = this._bumpCombo(1);
    const points = this._award(SCORE.waveClearedBase);
    let flawlessPoints = 0;
    if (flawless) {
      flawlessPoints = this._award(SCORE.flawlessBonus);
    }
    return {
      points,
      flawlessPoints,
      totalPoints: points + flawlessPoints,
      combo: this.combo,
      mult: this.mult,
      milestone,
      chargeGrant,
      flawless,
    };
  }

  // A hit: penalty, combo reset, counts. Returns the (non-negative) penalty.
  registerHit() {
    this.hits += 1;
    const penalty = Math.round(SCORE.hitPenaltyBase * this.tierMult);
    this.score = Math.max(0, this.score - penalty);
    this.combo = 0;
    return { penalty, score: this.score };
  }

  // Survival bonus at time-out (no multiplier table M; tierMult only).
  registerSurvival({ shieldsLeft = 0 } = {}) {
    const points = Math.round((SCORE.survivalBase + SCORE.survivalPerShield * Math.max(0, shieldsLeft)) * this.tierMult);
    this.score += points;
    return { points, score: this.score };
  }

  // Snapshot for the summary card.
  summary() {
    return {
      score: this.score,
      maxCombo: this.maxCombo,
      near: this.near,
      close: this.close,
      hits: this.hits,
      waves: this.waves,
    };
  }
}

// Director (phone operator) honor score (GDD §6.5).
export class DirectorScore {
  constructor({ memberId = '', name = '' } = {}) {
    this.memberId = memberId;
    this.name = name;
    this.score = 0;
    this.triggers = 0;
    this.wavesCleared = 0;
    this.nearCaused = 0;
    this.hitsCaused = 0;
  }
  trigger() { this.triggers += 1; this.score += 20; }
  waveCleared() { this.wavesCleared += 1; this.score += 10; }
  near() { this.nearCaused += 1; this.score += 15; }
  hit() { this.hitsCaused += 1; this.score += 60; }
  roundComplete() { this.score += 100; }
}
