// round.mjs — authoritative round state machine for the Host web client.
//
// Pure-ish orchestration: it owns the fixed 60 Hz logic clock, the countdown /
// active / paused / ended phases, wave scheduling (auto director + operator
// queue), collision resolution with grace/iframes, scoring/combos, slow-mo and
// director economy. It never touches DOM/three/WebSocket: the app layer feeds
// poses and forwards emitted events as relay envelopes.
//
// Time conventions: all public durations are milliseconds; the fixed step is
// COLLISION.logicDt seconds. Beam motion uses a scaled clock under slow-mo;
// the round timer and all cooldowns use real time (GDD §7.4).

import {
  DIFFICULTIES, COLLISION, SLOWMO, DIRECTOR, SCORE, intensityAt,
} from './constants.mjs';
import { createWave, PATTERN_IDS } from './patterns.mjs';
import { generateSafeWave } from './fairness.mjs';
import { collisionStep, buildColliders } from './collision.mjs';
import { Scorer, DirectorScore } from './scoring.mjs';
import { Rng, clamp } from './rng.mjs';
import { PATTERN_NAMES } from './strings.mjs';

function patternZh(id) { return PATTERN_NAMES[id]?.zh || id; }
function patternEn(id) { return PATTERN_NAMES[id]?.en || id; }

let ROUND_SEQ = 0;

export function normalizeRoundConfig(config = {}) {
  const difficulty = DIFFICULTIES[config.difficulty] ? config.difficulty : 'party';
  let durationSec = Number(config.duration) || Number(config.durationSec) || DIFFICULTIES[difficulty].durationSec;
  durationSec = clamp(Math.round(durationSec), 20, 600);
  return {
    difficulty,
    durationSec,
    seated: Boolean(config.seated),
    autoDirector: config.autoDirector !== false, // default on for solo testing
    progressive: Boolean(config.progressive),
    allPatterns: config.allPatterns !== false, // party default opens all
    turnsPerPlayer: clamp(Number(config.turnsPerPlayer) || 1, 1, 3),
    lang: config.lang === 'en' ? 'en' : 'zh',
  };
}

export class RoundEngine {
  constructor(opts = {}) {
    this.roundId = opts.roundId || `r${Date.now().toString(36)}${(++ROUND_SEQ).toString(36)}`;
    this.player = opts.player || { memberId: 'host', name: 'Host', color: '#2F6BFF' };
    this.config = normalizeRoundConfig(opts.config);
    this.tier = this.config.difficulty;
    this.tierCfg = DIFFICULTIES[this.tier];
    // QA/debug override (e.g. ?qa=1 short screenshot rounds).
    this.durationMs = opts.durationMs || this.config.durationSec * 1000;
    this.seed = opts.seed ?? (Date.now() >>> 0);
    this.rng = new Rng(this.seed);
    this.settings = { headSensitivity: 1, reducedMotion: false, ...(opts.settings || {}) };

    this.onEvent = opts.onEvent || (() => {});
    this.onHaptic = opts.onHaptic || (() => {});

    const progressiveMul = this.config.progressive && opts.turnIndex
      ? Math.min(1.18, 1 + 0.06 * (opts.turnIndex - 1))
      : 1;
    this.progressiveMul = progressiveMul;
    this.scorer = new Scorer({ tierMult: this.tierCfg.tierMult * progressiveMul });
    this.operator = opts.operator || null; // { memberId, name } or null
    this.director = opts.directorScore
      || new DirectorScore({ memberId: this.operator?.memberId || '', name: this.operator?.name || '' });

    // ---- phase / clocks ----
    this.phase = 'countdown'; // countdown | active | ended (paused is a flag)
    this.paused = false;
    this.countdownMs = 3000;
    this._lastCountN = 4;
    this.tLeftMs = this.durationMs;
    this.elapsedMs = 0;
    this.shields = this.tierCfg.shieldsMax;
    this.shieldsMax = this.tierCfg.shieldsMax;
    this.iframesMs = 0;
    this.resumeGraceMs = 0;
    this.finished = false;
    this.endReason = null;
    this.result = null;

    // ---- slow-mo / director economy ----
    this.slowmo = { active: false, leftMs: 0, charges: this.tierCfg.slowmoCharges, cdMs: 0 };
    this.energy = this.tierCfg.energyMax;
    this.cooldowns = Object.fromEntries(PATTERN_IDS.map((id) => [id, 0]));
    this.controlCooldowns = { dir: 0, angle: 0, flip: 0, mode: 0, boost: 0 };
    this.opGlobalCdMs = 0;
    this.sweepBias = 0;
    this.patternOptions = {}; // patternId -> live control presets

    // ---- waves / scheduling ----
    this.waveIndex = 0;
    this.activeWave = null; // runtime wrapper { wave, rt, stats }
    this.lastPattern = { id: '', zh: '', en: '' };
    this.queue = []; // { patternId, options, source, memberId }
    this.schedulerMs = 600; // first warning 0.6 s after GO (GDD §8.3)
    this.eventLog = [];
    this.hitTimes = [];

    // ---- poses / collision ----
    this.pose = {
      head: { x: 0, y: 0 },
      handL: null, handR: null,
      pinchL: false, pinchR: false,
      ctrlL: false, ctrlR: false,
    };
    this._colliders = buildColliders(this.pose);
    this._prevColliders = this._colliders;

    this._accumMs = 0;
    this._stepMs = COLLISION.logicDt * 1000;
  }

  // ---- event plumbing -----------------------------------------------------

  emit(ev) {
    const event = { roundId: this.roundId, ...ev };
    this.eventLog.push(event);
    if (this.eventLog.length > 20) this.eventLog.shift();
    try { this.onEvent(event); } catch (err) { console.error('round event listener error', err); }
    return event;
  }

  // ---- pose input (dodge coordinates, already projected) ------------------

  setPose(pose = {}) {
    if (pose.head) this.pose.head = { x: Number(pose.head.x) || 0, y: Number(pose.head.y) || 0 };
    if (pose.handL) this.pose.handL = { x: Number(pose.handL.x), y: Number(pose.handL.y) };
    if (pose.handR) this.pose.handR = { x: Number(pose.handR.x), y: Number(pose.handR.y) };
    for (const k of ['pinchL', 'pinchR', 'ctrlL', 'ctrlR']) {
      if (k in pose) this.pose[k] = Boolean(pose[k]);
    }
  }

  // ---- pause --------------------------------------------------------------

  pause() {
    if (this.finished || this.paused) return false;
    if (this.phase !== 'active' && this.phase !== 'countdown') return false;
    this.paused = true;
    this.emit({ kind: 'paused' });
    return true;
  }

  resume() {
    if (!this.paused) return false;
    this.paused = false;
    this.resumeGraceMs = COLLISION.resumeGraceMs; // 0.5 s stable window
    this.emit({ kind: 'resumed' });
    return true;
  }

  // ---- director intents (authoritative gating) ----------------------------

  _adaptivePack() {
    // GDD §5.2 invisible dynamic difficulty inside the tier parameter pack.
    const now = this.elapsedMs;
    const recent = this.hitTimes.filter((t) => now - t < 12000);
    let relax = false;
    for (let i = 1; i < recent.length; i++) {
      if (recent[i] - recent[i - 1] < 6000) { relax = true; break; }
    }
    const push = !relax && this.scorer.combo >= 8 && now - (this.hitTimes.at(-1) ?? -99999) > 20000;
    return { relax, push };
  }

  _nextWaveParams() {
    const frac = this.elapsedMs / this.durationMs;
    let intensity = intensityAt(this.elapsedMs / 1000, this.durationMs / 1000, this.tier);
    let tier = this.tier;
    const { relax, push } = this._adaptivePack();
    if (relax) {
      // Ease toward the chill parameter pack without announcing it.
      tier = this.tier === 'hard' ? 'party' : 'easy';
      intensity *= 0.92;
    } else if (push) {
      intensity *= 1.08;
    }
    intensity = clamp(intensity * this.progressiveMul, 0.6, 1.35);
    return { tier, intensity, frac };
  }

  /**
   * Accept an operator pattern trigger. Returns { ok, reason?, fairnessFallback? }.
   * The App maps a non-ok result to op.ack; a fairness fallback still enqueues
   * the safe wave and asks the phone to show the guard notice.
   */
  requestPattern(patternId, options = {}) {
    if (this.finished) return { ok: false, reason: 'bad-state' };
    if (this.paused || this.phase !== 'active') return { ok: false, reason: 'bad-state' };
    if (!PATTERN_IDS.includes(patternId)) return { ok: false, reason: 'bad-request' };

    if (options.source !== 'auto') {
      if (this.opGlobalCdMs > 0) return { ok: false, reason: 'cooldown' };
      if (this.cooldowns[patternId] > 0) return { ok: false, reason: 'cooldown' };
      const cost = DIRECTOR.energyCost[patternId] ?? 30;
      if (this.energy < cost) return { ok: false, reason: 'energy' };
      this.energy -= cost;
      this.cooldowns[patternId] = DIRECTOR.patternCooldownMs[patternId] ?? 6000;
      this.opGlobalCdMs = DIRECTOR.operatorGlobalIntervalMs;
      this.director.trigger();
    }

    // Merge stored control presets with per-request overrides.
    const control = { ...(this.patternOptions[patternId] || {}), ...(options.control || {}) };
    this.patternOptions[patternId] = control;

    const { tier, intensity } = this._nextWaveParams();
    const guard = generateSafeWave(patternId, {
      tier,
      intensity,
      seed: options.seed ?? this.rng.int(1, 1e9),
      ...control,
      hands: false,
      // The reachability proof must start from the runner's live projection
      // (the operator may trigger while the player is at an extreme pose).
      startX: this.pose.head.x,
      startY: this.pose.head.y,
    });
    this.queue.push({
      patternId: guard.wave.patternId, // may be the safe-pool fallback id
      requestedId: patternId,
      wave: guard.wave,
      source: options.source || 'op',
      memberId: options.memberId || this.operator?.memberId || '',
      fairnessFallback: guard.fallback || guard.relaxed,
    });
    if (this.queue.length > 4) this.queue.shift();
    this.schedulerMs = Math.min(this.schedulerMs, 0);
    return { ok: true, fairnessFallback: Boolean(guard.fallback || guard.relaxed), waveId: guard.wave.patternId };
  }

  // Sweep pad / tilt stream (normalized bias -1..1, 20 Hz).
  setSweepBias(bias) {
    this.sweepBias = clamp(Number(bias) || 0, -1, 1);
  }

  // Fine controls (dir/angle/flip/mode/boost) with their own cooldowns.
  // kind: 'dir' | 'angle' | 'flip' | 'mode' | 'boost'; payload carries
  // patternId and the selected value (dir/preset).
  applyControl(kind, payload = {}) {
    if (this.finished || this.paused || this.phase !== 'active') return { ok: false, reason: 'bad-state' };
    const cdKey = ['dir', 'angle', 'flip', 'mode', 'boost'].includes(kind) ? kind : null;
    if (!cdKey) return { ok: false, reason: 'bad-request' };
    if (this.controlCooldowns[cdKey] > 0) return { ok: false, reason: 'cooldown' };
    const cd = DIRECTOR.controlCooldownMs[cdKey];
    if (cd) this.controlCooldowns[cdKey] = cd;

    const patternId = payload.patternId;
    if (patternId) {
      const stored = this.patternOptions[patternId] || {};
      if (kind === 'dir') stored.dir = payload.dir || 'cw';
      else if (kind === 'angle') stored.preset = String(payload.preset || '45');
      else if (kind === 'mode') stored.mode = payload.mode || payload.preset || 'interleave';
      else if (kind === 'flip') stored.flip = !stored.flip;
      else if (kind === 'boost') stored.boost = true;
      this.patternOptions[patternId] = stored;

      const targets = [];
      if (this.activeWave && (this.activeWave.wave.patternId === patternId || this.activeWave.wave.requestedId === patternId)) {
        targets.push(this.activeWave.wave);
      }
      for (const q of this.queue) {
        if (q.patternId === patternId || q.requestedId === patternId) targets.push(q.wave);
      }
      const t = this.activeWave?.rt?.beamT ?? 0;
      for (const w of targets) {
        if (kind === 'flip') w.applyControl('flip', undefined, t);
        else if (kind === 'boost') w.applyControl('boost', 'boost', t);
        else if (kind === 'dir') w.applyControl('dir', stored.dir, t);
        else if (kind === 'angle') w.applyControl('angle', stored.preset, t);
        else if (kind === 'mode') w.applyControl('mode', stored.mode, t);
      }
    }
    return { ok: true };
  }

  triggerSlowmo() {
    if (this.finished || this.paused || this.phase !== 'active') return { ok: false, reason: 'bad-state' };
    if (this.slowmo.active) return { ok: false, reason: 'active' };
    if (this.slowmo.charges <= 0) return { ok: false, reason: 'energy' };
    if (this.slowmo.cdMs > 0) return { ok: false, reason: 'cooldown' };
    this.slowmo.charges -= 1;
    this.slowmo.active = true;
    this.slowmo.leftMs = SLOWMO.durationMs;
    this.slowmo.cdMs = SLOWMO.cooldownMs;
    this.emit({ kind: 'slowmo', chargesLeft: this.slowmo.charges, durationMs: SLOWMO.durationMs });
    return { ok: true };
  }

  // ---- main clock ---------------------------------------------------------

  // Feed real frame delta (ms); runs fixed 1/60 s steps.
  tick(frameDtMs) {
    if (this.paused || this.finished) {
      // Still age nothing; the app may call view() for rendering.
      return;
    }
    const dtMs = clamp(Number(frameDtMs) || 0, 0, 100);
    this._accumMs += dtMs;
    let guard = 0;
    while (this._accumMs >= this._stepMs && guard < 8) {
      this._step(this._stepMs / 1000);
      this._accumMs -= this._stepMs;
      guard++;
      if (this.finished || this.paused) { this._accumMs = 0; break; }
    }
    if (guard >= 8) this._accumMs = 0; // avoid spiral of death
  }

  _step(dt) {
    const stepMs = dt * 1000;

    if (this.phase === 'countdown') {
      this.countdownMs -= stepMs;
      const n = Math.ceil(this.countdownMs / 1000);
      if (n !== this._lastCountN && n >= 1 && n <= 3) {
        this._lastCountN = n;
        this.emit({ kind: 'count', n });
      }
      if (this.countdownMs <= 0) {
        this.phase = 'active';
        this._lastCountN = 0;
        this.emit({ kind: 'go' });
        this.schedulerMs = 600;
      }
      return;
    }

    if (this.phase !== 'active') return;

    // Real-time round clock.
    this.elapsedMs += stepMs;
    this.tLeftMs -= stepMs;
    if (this.tLeftMs <= 0) {
      this.tLeftMs = 0;
      this.finish('complete');
      return;
    }

    // Timers that run on real time.
    if (this.iframesMs > 0) this.iframesMs = Math.max(0, this.iframesMs - stepMs);
    if (this.resumeGraceMs > 0) this.resumeGraceMs = Math.max(0, this.resumeGraceMs - stepMs);
    if (this.slowmo.cdMs > 0) this.slowmo.cdMs = Math.max(0, this.slowmo.cdMs - stepMs);
    if (this.slowmo.active) {
      this.slowmo.leftMs -= stepMs;
      if (this.slowmo.leftMs <= 0) { this.slowmo.active = false; this.slowmo.leftMs = 0; }
    }
    this.energy = Math.min(this.tierCfg.energyMax, this.energy + this.tierCfg.energyRegenPerSec * dt);
    for (const id of PATTERN_IDS) if (this.cooldowns[id] > 0) this.cooldowns[id] = Math.max(0, this.cooldowns[id] - stepMs);
    for (const k of Object.keys(this.controlCooldowns)) {
      if (this.controlCooldowns[k] > 0) this.controlCooldowns[k] = Math.max(0, this.controlCooldowns[k] - stepMs);
    }
    if (this.opGlobalCdMs > 0) this.opGlobalCdMs = Math.max(0, this.opGlobalCdMs - stepMs);

    this._schedule(dt, stepMs);
    this._updateWave(dt);
  }

  _schedule(dt, stepMs) {
    if (this.activeWave) return; // one wave at a time (queue waits)
    this.schedulerMs -= stepMs;
    if (this.schedulerMs > 0) return;

    if (this.queue.length > 0) {
      const req = this.queue.shift();
      this._startWave(req);
      return;
    }
    if (this.config.autoDirector) {
      // Auto director picks from the full catalogue with a seeded RNG and
      // respects the same fairness guard.
      const patternId = PATTERN_IDS[this.rng.int(0, PATTERN_IDS.length - 1)];
      const { tier, intensity } = this._nextWaveParams();
      const guard = generateSafeWave(patternId, {
        tier, intensity, seed: this.rng.int(1, 1e9), hands: false,
        startX: this.pose.head.x, startY: this.pose.head.y,
      });
      this._startWave({
        patternId: guard.wave.patternId,
        requestedId: patternId,
        wave: guard.wave,
        source: 'auto',
        memberId: '',
        fairnessFallback: guard.fallback,
      });
      return;
    }
    // No director and no queued operator wave: keep a short breathing gap and
    // retry (the host can still trigger via... only phones trigger; solo desktop
    // defaults autoDirector on, so this branch is rare).
    this.schedulerMs = 500;
  }

  _startWave(req) {
    this.waveIndex += 1;
    const wave = req.wave || createWave(req.patternId, { tier: this.tier, seed: this.rng.int(1, 1e9) });
    // Sweep bias is a per-wave operator modulation; do not carry the previous
    // wave's tilt/slider offset into the new pattern. The phone re-syncs its
    // knob from the snapshot/reset on the wave event.
    this.sweepBias = 0;
    this.activeWave = {
      wave,
      req,
      rt: { phase: 'telegraph', telT: 0, graceT: 0, beamT: 0, lastSample: wave.preview() },
      stats: { hits: 0, nears: 0, close: 0, nearSeen: new Set(), closeSeen: new Set() },
    };
    const name = wave.patternId;
    this.lastPattern = { id: name, zh: patternZh(name), en: patternEn(name) };
    this.emit({
      kind: 'warn',
      waveIndex: this.waveIndex,
      patternId: name,
      nameZh: patternZh(name),
      nameEn: patternEn(name),
      telegraphMs: Math.round(wave.telegraphSec * 1000),
    });
  }

  _updateWave(dt) {
    const runtime = this.activeWave;
    if (!runtime) { this._prevColliders = this._colliders; return; }
    const { wave, rt, stats } = runtime;
    const dtBeam = dt * (this.slowmo.active ? SLOWMO.timeScale : 1);

    if (rt.phase === 'telegraph') {
      rt.telT += dt;
      rt.lastSample = wave.preview();
      this._syncColliders();
      if (rt.telT >= wave.telegraphSec) {
        rt.phase = 'grace';
        rt.graceT = 0;
      }
      return;
    }

    if (rt.phase === 'grace') {
      rt.graceT += dt;
      rt.beamT += dtBeam;
      rt.lastSample = wave.sample(rt.beamT, { bias: this.sweepBias, head: this.pose.head, dt: dtBeam });
      this._syncColliders();
      if (rt.graceT >= wave.graceSec) {
        rt.phase = 'active';
        this.emit({ kind: 'wave', waveIndex: this.waveIndex, patternId: wave.patternId });
      }
      return;
    }

    // active
    rt.beamT += dtBeam;
    const sample = wave.sample(rt.beamT, { bias: this.sweepBias, head: this.pose.head, dt: dtBeam });
    rt.lastSample = sample;
    this._resolveCollisions(sample, stats);
    this._syncColliders();

    if (rt.beamT >= wave.activeSec && !this.finished) {
      this._completeWave();
    }
  }

  _syncColliders() {
    this._prevColliders = this._colliders;
    this._colliders = buildColliders(this.pose);
  }

  _resolveCollisions(sample, stats) {
    const collisionOn = this.iframesMs <= 0 && this.resumeGraceMs <= 0;
    const result = collisionStep(this._prevColliders, this._colliders, sample, {
      substeps: COLLISION.collisionSubsteps,
    });

    // Near-miss bookkeeping from the minimum gaps (once per beam/collider/wave).
    for (const [key, gap] of result.minGaps) {
      if (gap > 0 && gap <= COLLISION.nearBand) {
        if (stats.nearSeen.has(key)) continue;
        stats.nearSeen.add(key);
        const close = gap <= COLLISION.closeBand;
        if (close) stats.closeSeen.add(key);
        stats.nears += 1;
        if (close) stats.close += 1;
        const res = this.scorer.registerNear({ close });
        this.director.near();
        this.emit({
          kind: close ? 'close' : 'near',
          waveIndex: this.waveIndex,
          collider: key.split('|')[0],
          points: res.points,
          gapMm: Math.round(gap * 1000),
          combo: res.combo,
          mult: res.mult,
        });
        this._handleComboProgress(res);
      }
    }

    if (!collisionOn) return;

    for (const contact of result.contacts) {
      if (contact.type !== 'hit') continue;
      if (this.iframesMs > 0) continue;
      this._handleHit(contact, stats);
      if (this.finished) return;
    }
  }

  _handleHit(contact, stats) {
    stats.hits += 1;
    this.hitTimes.push(this.elapsedMs);
    this.shields -= 1;
    this.iframesMs = COLLISION.iframesMs;
    const { penalty } = this.scorer.registerHit();
    this.director.hit();
    this.onHaptic?.({ type: 'hit', collider: contact.colliderId });
    this.emit({
      kind: 'hit',
      waveIndex: this.waveIndex,
      collider: contact.colliderId,
      shieldsLeft: Math.max(0, this.shields),
      score: this.scorer.score,
      penalty,
    });
    if (this.shields <= 0) {
      this.finish('shields');
    }
  }

  _handleComboProgress(res) {
    if (res.milestone) {
      this.emit({ kind: 'combo', combo: res.combo, mult: res.mult, milestone: res.milestone });
      this.onHaptic?.({ type: 'milestone' });
    }
    if (res.chargeGrant && this.slowmo.charges < SCORE.slowmoChargeCap) {
      this.slowmo.charges += 1;
      this.emit({ kind: 'combo', combo: res.combo, mult: res.mult, charge: true });
    }
  }

  _completeWave() {
    const runtime = this.activeWave;
    if (!runtime) return;
    const { wave, stats, req } = runtime;
    const flawless = stats.hits === 0 && stats.nears > 0;
    const res = this.scorer.registerWaveCleared({ flawless });
    this.director.waveCleared();
    this.emit({
      kind: 'wave-clear',
      waveIndex: this.waveIndex,
      patternId: wave.patternId,
      points: res.points + res.flawlessPoints,
      basePoints: res.points,
      flawlessPoints: res.flawlessPoints,
      flawless,
      nears: stats.nears,
      hits: stats.hits,
      combo: res.combo,
      mult: res.mult,
    });
    this._handleComboProgress(res);
    this.activeWave = null;
    this.schedulerMs = this.tierCfg.breathSec * 1000;
    void req;
  }

  // ---- end / summary ------------------------------------------------------

  finish(reason) {
    if (this.finished) return;
    this.finished = true;
    this.endReason = reason;
    this.phase = 'ended';
    this.paused = false;
    if (reason === 'complete') {
      this.scorer.registerSurvival({ shieldsLeft: Math.max(0, this.shields) });
      this.director.roundComplete();
    }
    const s = this.scorer.summary();
    this.result = {
      memberId: this.player.memberId,
      name: this.player.name,
      color: this.player.color,
      score: s.score,
      maxCombo: s.maxCombo,
      near: s.near,
      close: s.close,
      hits: s.hits,
      waves: s.waves,
      survivedMs: Math.round(this.elapsedMs),
      rank: 0,
      newRecord: false,
      reason,
    };
    const summary = {
      roundId: this.roundId,
      reason,
      results: [this.result],
      operator: this.operator
        ? { memberId: this.director.memberId || this.operator.memberId, name: this.director.name || this.operator.name, score: this.director.score }
        : null,
      directorScore: this.director.score,
    };
    this.emit({ kind: 'round-end', reason, summary });
  }

  // Discard the round (host pause → back to lobby after confirmation). Marks
  // the engine stopped but emits NO round-end/summary and produces no result,
  // so the partial score never reaches the party ledger or phones.
  abort() {
    if (this.finished) return;
    this.finished = true;
    this.endReason = 'aborted';
    this.phase = 'ended';
    this.paused = false;
    this.activeWave = null;
  }

  // ---- snapshots / render view -------------------------------------------

  snapshot() {
    const w = this.activeWave?.wave;
    const rt = this.activeWave?.rt;
    const phase = this.paused ? 'paused' : this.phase;
    return {
      roundId: this.roundId,
      phase,
      tLeftMs: Math.max(0, Math.round(this.tLeftMs)),
      tTotalMs: this.durationMs,
      score: this.scorer.score,
      combo: this.scorer.combo,
      mult: this.scorer.mult,
      shields: Math.max(0, this.shields),
      shieldsMax: this.shieldsMax,
      waveIndex: this.waveIndex,
      patternId: w?.patternId || this.lastPattern.id,
      patternNameZh: w ? patternZh(w.patternId) : this.lastPattern.zh,
      patternNameEn: w ? patternEn(w.patternId) : this.lastPattern.en,
      warn: rt?.phase === 'telegraph',
      countdown: this.phase === 'countdown' ? Math.max(1, this._lastCountN === 4 ? 3 : this._lastCountN) : 0,
      slowmo: {
        active: this.slowmo.active,
        leftMs: Math.round(this.slowmo.leftMs),
        charges: this.slowmo.charges,
        cdMs: Math.round(this.slowmo.cdMs),
      },
      op: {
        energy: Math.round(this.energy),
        cd: { ...this.cooldowns },
        bias: this.sweepBias,
      },
      queueDepth: this.queue.length,
      queueIds: this.queue.map((q) => q.patternId),
      runnerId: this.player.memberId,
      runnerName: this.player.name,
      runnerColor: this.player.color,
    };
  }

  // Scene render data for the current wave (beams already sampled this step).
  view() {
    const runtime = this.activeWave;
    if (!runtime) return { phase: this.phase, paused: this.paused, wave: null, slowmoActive: this.slowmo.active };
    const { wave, rt } = runtime;
    return {
      phase: this.phase,
      paused: this.paused,
      slowmoActive: this.slowmo.active,
      resumeGrace: this.resumeGraceMs > 0,
      iframes: this.iframesMs > 0,
      wave: {
        patternId: wave.patternId,
        rtPhase: rt.phase, // telegraph | grace | active
        phaseT: rt.phase === 'telegraph' ? rt.telT : rt.phase === 'grace' ? rt.graceT : rt.beamT,
        telegraphSec: wave.telegraphSec,
        graceSec: wave.graceSec,
        sample: rt.lastSample,
      },
      pose: this.pose,
    };
  }
}
