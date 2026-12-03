// round.test.js — GDD §2/§3.4/§8.3 round state machine: countdown, pause
// freezing + resume grace, iframes, shield depletion, time-out, director
// gating/economy, slow-mo and the phone-facing snapshot contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RoundEngine, normalizeRoundConfig } from '../web/logic/round.mjs';
import { COLLISION, SLOWMO, DIRECTOR } from '../web/logic/constants.mjs';

const STEP = 1000 / 60;

function makeEngine(overrides = {}) {
  const events = [];
  const eng = new RoundEngine({
    config: { difficulty: 'party', duration: 75, autoDirector: false, ...(overrides.config || {}) },
    player: { memberId: 'host-1', name: 'Host', color: '#2F6BFF' },
    onEvent: (e) => events.push(e),
    ...overrides,
  });
  return { eng, events };
}

function advance(eng, ms, step = STEP) {
  let remaining = ms;
  while (remaining > 0) {
    const d = Math.min(step, remaining);
    eng.tick(d);
    remaining -= d;
  }
}

function kinds(events) {
  return events.map((e) => e.kind);
}

test('normalizeRoundConfig clamps and defaults', () => {
  assert.equal(normalizeRoundConfig({}).difficulty, 'party');
  assert.equal(normalizeRoundConfig({ difficulty: 'nope' }).difficulty, 'party');
  assert.equal(normalizeRoundConfig({ duration: 5 }).durationSec, 20);
  assert.equal(normalizeRoundConfig({ duration: 9999 }).durationSec, 600);
  assert.equal(normalizeRoundConfig({ lang: 'en' }).lang, 'en');
  assert.equal(normalizeRoundConfig({ autoDirector: false }).autoDirector, false);
});

test('countdown emits 3/2/1 then GO and enters active', () => {
  const { eng, events } = makeEngine();
  advance(eng, 3050);
  const counts = events.filter((e) => e.kind === 'count').map((e) => e.n);
  assert.deepEqual(counts, [3, 2, 1]);
  assert.ok(kinds(events).includes('go'));
  assert.equal(eng.phase, 'active');
  assert.equal(eng.snapshot().phase, 'active');
});

test('pause freezes the clock and wave motion; resume grants stability window', () => {
  const { eng } = makeEngine();
  advance(eng, 3100); // active
  eng.requestPattern('P01', { source: 'auto' });
  // Run until the P01 wave is lethal.
  let guard = 0;
  while (!(eng.activeWave && eng.activeWave.rt.phase === 'active') && guard < 60 * 6) {
    advance(eng, STEP);
    guard++;
  }
  assert.ok(eng.activeWave, 'wave should be active');
  const beamT = eng.activeWave.rt.beamT;
  const tLeft = eng.tLeftMs;
  assert.equal(eng.pause(), true);
  assert.equal(eng.snapshot().phase, 'paused');
  advance(eng, 5000);
  assert.equal(eng.activeWave.rt.beamT, beamT);
  assert.equal(eng.tLeftMs, tLeft);
  assert.equal(eng.resume(), true);
  assert.ok(eng.resumeGraceMs > 400);
  advance(eng, 100);
  assert.ok(eng.resumeGraceMs < 500);
});

test('time-out ends the round as complete with survival bonus', () => {
  const { eng, events } = makeEngine({ config: { difficulty: 'party', duration: 20, autoDirector: false } });
  advance(eng, 3000 + 20000 + 100);
  assert.equal(eng.finished, true);
  assert.equal(eng.endReason, 'complete');
  const end = events.find((e) => e.kind === 'round-end');
  assert.ok(end);
  assert.equal(end.reason, 'complete');
  assert.ok(end.summary.results[0].score >= 1275); // (400 + 150*3) * 1.5
  assert.equal(eng.result.reason, 'complete');
});

test('shield depletion ends the round early as shields', () => {
  const { eng, events } = makeEngine();
  advance(eng, 3100); // past countdown
  // Stationary default head at (0,0); P08 pulse fence has beams near y=0.
  const req = eng.requestPattern('P08', { source: 'auto' });
  assert.equal(req.ok, true);
  advance(eng, 14000);
  assert.equal(eng.finished, true, 'round should end from shield depletion');
  assert.equal(eng.endReason, 'shields');
  assert.equal(eng.shields, 0);
  const hits = events.filter((e) => e.kind === 'hit');
  assert.equal(hits.length, 3);
  assert.equal(eng.scorer.hits, 3);
  const end = events.find((e) => e.kind === 'round-end');
  assert.equal(end.reason, 'shields');
  assert.equal(end.summary.results[0].hits, 3);
});

test('hit grants 1.2 s iframes during which further contacts are ignored', () => {
  const { eng } = makeEngine();
  advance(eng, 3100);
  eng.requestPattern('P08', { source: 'auto' });
  advance(eng, 2000); // into the first lethal window
  const hitsBefore = eng.scorer.hits;
  assert.ok(hitsBefore >= 1);
  assert.ok(eng.iframesMs > 0);
  // Force collision resolution repeatedly while invincible.
  const sample = eng.activeWave?.rt.lastSample;
  if (sample) {
    for (let i = 0; i < 30; i++) eng._resolveCollisions(sample, eng.activeWave.stats);
  }
  assert.equal(eng.scorer.hits, hitsBefore);
});

test('operator pattern gating enforces global interval, per-pattern cooldown and energy', () => {
  const { eng } = makeEngine();
  advance(eng, 3100);
  // Stub wave start so gating can be tested without long-running waves.
  eng._startWave = () => {};
  eng.queue.length = 0;

  const r1 = eng.requestPattern('P03', { source: 'op', memberId: 'p-op' });
  assert.equal(r1.ok, true);
  assert.equal(eng.energy, 55); // 100 - 45 (no regen elapsed)
  // Global operator interval blocks the immediate second trigger.
  const r2 = eng.requestPattern('P03', { source: 'op' });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'cooldown');
  advance(eng, DIRECTOR.operatorGlobalIntervalMs + 100);
  // P03 itself is still on its 9 s cooldown.
  const r3 = eng.requestPattern('P03', { source: 'op' });
  assert.equal(r3.reason, 'cooldown');
  // A different expensive pattern is affordable after regen.
  const r4 = eng.requestPattern('P14', { source: 'op' });
  assert.equal(r4.ok, true);
  // Energy gating: drain the budget deterministically and deny an expensive
  // trigger (cooldowns are bypassed by directly setting the wallet).
  eng.energy = 10;
  advance(eng, DIRECTOR.operatorGlobalIntervalMs + 100);
  const r5 = eng.requestPattern('P09', { source: 'op' });
  assert.equal(r5.ok, false);
  assert.equal(r5.reason, 'energy');
});

test('pattern requests before active phase are rejected as bad-state', () => {
  const { eng } = makeEngine();
  const r = eng.requestPattern('P01', { source: 'op' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'bad-state');
  assert.equal(eng.triggerSlowmo().reason, 'bad-state');
});

test('slow-mo charges, duration, cooldown and charge cap', () => {
  const { eng, events } = makeEngine();
  advance(eng, 3100);
  eng._startWave = () => {};
  const s1 = eng.triggerSlowmo();
  assert.equal(s1.ok, true);
  assert.equal(eng.slowmo.charges, 1); // party starts with 2
  assert.equal(eng.slowmo.active, true);
  assert.equal(eng.triggerSlowmo().reason, 'active');
  assert.ok(events.some((e) => e.kind === 'slowmo' && e.chargesLeft === 1));
  advance(eng, SLOWMO.durationMs + 100);
  assert.equal(eng.slowmo.active, false);
  assert.ok(eng.slowmo.cdMs > 0);
  assert.equal(eng.triggerSlowmo().reason, 'cooldown');
  advance(eng, SLOWMO.cooldownMs + 100);
  assert.equal(eng.triggerSlowmo().ok, true);
  assert.equal(eng.slowmo.charges, 0);
  // The second use is active immediately; wait out its window and cooldown,
  // then the empty charge wallet denies the next use.
  advance(eng, SLOWMO.durationMs + 100);
  advance(eng, SLOWMO.cooldownMs + 100);
  assert.equal(eng.triggerSlowmo().reason, 'energy');
});

test('snapshot matches the phone state contract', () => {
  const { eng } = makeEngine();
  advance(eng, 3100);
  eng.setPose({ head: { x: 0.2, y: -0.1 }, handL: { x: -0.3, y: -0.5 } });
  advance(eng, 100);
  const s = eng.snapshot();
  for (const key of ['roundId', 'phase', 'tLeftMs', 'tTotalMs', 'score', 'combo', 'mult', 'shields', 'shieldsMax', 'waveIndex', 'patternId', 'patternNameZh', 'patternNameEn', 'warn', 'slowmo', 'op', 'runnerId']) {
    assert.ok(key in s, `snapshot missing ${key}`);
  }
  assert.equal(s.phase, 'active');
  assert.equal(s.runnerId, 'host-1');
  assert.equal(s.shieldsMax, 3);
  assert.equal(s.slowmo.charges, 2);
  assert.equal(typeof s.op.energy, 'number');
  assert.equal(Object.keys(s.op.cd).length, 16);
  assert.ok('P01' in s.op.cd && 'P16' in s.op.cd);
  assert.equal(s.op.bias, 0);
  eng.setSweepBias(1.7);
  assert.equal(eng.snapshot().op.bias, 1); // clamped
});

test('sweep bias is passed into the active wave sample', () => {
  const { eng } = makeEngine();
  advance(eng, 3100);
  eng.requestPattern('P01', { source: 'auto' });
  let guard = 0;
  while (!(eng.activeWave && eng.activeWave.rt.phase === 'active') && guard < 60 * 6) {
    advance(eng, STEP);
    guard++;
  }
  eng.setSweepBias(1);
  advance(eng, 100);
  const biased = eng.activeWave.rt.lastSample.beams[0].ay;
  eng.setSweepBias(-1);
  advance(eng, 100);
  const opposite = eng.activeWave.rt.lastSample.beams[0].ay;
  assert.ok(biased > opposite, `bias should shift sweep: ${biased} vs ${opposite}`);
});

test('control intents apply cooldown and reach the matching wave', () => {
  const { eng } = makeEngine();
  advance(eng, 3100);
  eng.requestPattern('P03', { source: 'auto', control: { dir: 'cw' } });
  let guard = 0;
  while (!(eng.activeWave) && guard < 60) { advance(eng, STEP); guard++; }
  const r1 = eng.applyControl('dir', { patternId: 'P03', dir: 'ccw' });
  assert.equal(r1.ok, true);
  assert.equal(eng.controlCooldowns.dir, DIRECTOR.controlCooldownMs.dir);
  const r2 = eng.applyControl('dir', { patternId: 'P03', dir: 'cw' });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'cooldown');
  assert.equal(eng.activeWave.wave.control.dir, 'ccw');
});

test('event log is capped at 20 entries and every event carries roundId', () => {
  const { eng, events } = makeEngine();
  advance(eng, 3100);
  for (let i = 0; i < 40; i++) eng.emit({ kind: 'test-ping', i });
  assert.ok(eng.eventLog.length <= 20);
  assert.ok(events.every((e) => e.roundId === eng.roundId));
});

test('fixed step constant matches the collision substep budget', () => {
  assert.ok(Math.abs(COLLISION.logicDt - 1 / 60) < 1e-12);
  assert.equal(COLLISION.collisionSubsteps, 2);
});
