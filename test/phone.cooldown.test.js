// Tests for the operator cooldown/energy/slow-mo timing logic
// (phone/js/cooldown.js) and reconnect backoff.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CooldownTimers, gatePattern, gateControl, slowmoView,
  backoffDelayMs, backoffWithJitter, rechargeEnergy, formatSeconds,
  formatDurationMs, clampNum,
} from '../phone/js/cooldown.js';

// Deterministic clock.
function fakeClock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms) { now += ms; return now; },
    set(v) { now = v; },
  };
}

test('CooldownTimers tracks remaining time and ring progress', () => {
  const clock = fakeClock();
  const cd = new CooldownTimers(clock.now);
  cd.start('P01', 5000);
  assert.equal(cd.isReady('P01'), false);
  assert.equal(cd.remaining('P01'), 5000);
  assert.ok(Math.abs(cd.ringProgress('P01') - 1) < 1e-9);

  clock.advance(1500);
  assert.equal(cd.remaining('P01'), 3500);
  assert.ok(Math.abs(cd.ringProgress('P01') - 0.7) < 1e-9);
  assert.ok(Math.abs(cd.elapsedFraction('P01') - 0.3) < 1e-9);

  clock.advance(3500);
  assert.equal(cd.remaining('P01'), 0);
  assert.equal(cd.isReady('P01'), true);
  assert.equal(cd.ringProgress('P01'), 0);
});

test('CooldownTimers uses catalogue duration for pattern ids', () => {
  const clock = fakeClock();
  const cd = new CooldownTimers(clock.now);
  const dur = cd.start('P16'); // complex pattern: 10 s in patterns.js
  assert.equal(dur, 10000);
  assert.equal(cd.remaining('P16'), 10000);
});

test('CooldownTimers.syncRemaining reconciles host snapshots and clears', () => {
  const clock = fakeClock();
  const cd = new CooldownTimers(clock.now);
  cd.start('P03', 9000);
  clock.advance(1000);
  // Host snapshot says 4200 ms remain (authoritative).
  cd.syncRemaining('P03', 4200);
  assert.equal(cd.remaining('P03'), 4200);
  clock.advance(500);
  assert.equal(cd.remaining('P03'), 3700);
  cd.syncRemaining('P03', 0);
  assert.equal(cd.isReady('P03'), true);
  // Unknown key with zero is a no-op.
  cd.syncRemaining('P09', 0);
  assert.equal(cd.keys().includes('P09'), false);
});

test('CooldownTimers.reset clears all keys', () => {
  const cd = new CooldownTimers(() => 0);
  cd.start('P01', 1000);
  cd.start('ctrl:P06:flip', 6000);
  assert.equal(cd.keys().length, 2);
  cd.reset();
  assert.equal(cd.keys().length, 0);
});

test('gatePattern enforces role, phase, cooldown and energy', () => {
  assert.deepEqual(
    gatePattern({ role: 'operator', phase: 'active', patternId: 'P01', energy: 100, cooldownRemainingMs: 0 }),
    { ok: true, cost: 20 },
  );
  assert.equal(gatePattern({ role: 'viewer', phase: 'active', patternId: 'P01', energy: 100 }).ok, false);
  assert.equal(gatePattern({ role: 'operator', phase: 'lobby', patternId: 'P01', energy: 100 }).reason, 'state');
  assert.equal(gatePattern({ role: 'operator', phase: 'active', patternId: 'P01', energy: 100, cooldownRemainingMs: 1000 }).reason, 'cooldown');
  const lowEnergy = gatePattern({ role: 'operator', phase: 'active', patternId: 'P03', energy: 40 });
  assert.equal(lowEnergy.ok, false);
  assert.equal(lowEnergy.reason, 'energy');
  assert.equal(lowEnergy.cost, 45);
  // Complex pattern costs 45; medium 30; simple 20.
  assert.equal(gatePattern({ role: 'operator', phase: 'active', patternId: 'P04', energy: 30 }).ok, true);
  assert.equal(gatePattern({ role: 'operator', phase: 'active', patternId: 'P05', energy: 20 }).ok, true);
});

test('gateControl has no energy cost but respects cooldown/phase', () => {
  assert.equal(gateControl({ role: 'operator', phase: 'active', remainingMs: 0 }).ok, true);
  assert.equal(gateControl({ role: 'operator', phase: 'active', remainingMs: 500 }).reason, 'cooldown');
  assert.equal(gateControl({ role: 'operator', phase: 'countdown', remainingMs: 0 }).reason, 'state');
  assert.equal(gateControl({ role: 'viewer', phase: 'active', remainingMs: 0 }).reason, 'role');
});

test('slowmoView derives fire state and ring fractions', () => {
  const now = 5000;
  const ready = slowmoView({ active: false, charges: 2, cdMs: 0 }, { now });
  assert.equal(ready.canFire, true);
  assert.equal(ready.cdMs, 0);
  assert.equal(ready.activeProgress, 0);

  const active = slowmoView({ active: true, leftMs: 1500, charges: 1, durationMs: 3000 }, { now });
  assert.equal(active.active, true);
  assert.equal(active.canFire, false);
  assert.ok(Math.abs(active.activeProgress - 0.5) < 1e-9);

  const cooling = slowmoView({ active: false, charges: 2, cdMs: 6000 }, { now });
  assert.equal(cooling.canFire, false);
  assert.ok(Math.abs(cooling.cdProgress - 0.5) < 1e-9);

  // Local optimistic cooldown can extend the host-reported one.
  const local = slowmoView({ active: false, charges: 2, cdMs: 0 }, { now, localCdEndsAt: now + 3000 });
  assert.equal(local.cdMs, 3000);
  assert.equal(local.canFire, false);

  // No charges means cannot fire even when off cooldown.
  const empty = slowmoView({ active: false, charges: 0, cdMs: 0 }, { now });
  assert.equal(empty.canFire, false);
});

test('reconnect backoff follows 0.5/1/2/5 s and caps', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(backoffDelayMs), [500, 1000, 2000, 5000, 5000, 5000]);
  const jittered = backoffWithJitter(0, () => 0);
  assert.equal(jittered, 500);
  const jitteredMax = backoffWithJitter(0, () => 1);
  assert.equal(jitteredMax, 625); // +25%
});

test('energy recharge clamps to [0,100]', () => {
  assert.equal(rechargeEnergy(50, 1000, 12), 62);
  assert.equal(rechargeEnergy(95, 10000, 12), 100);
  assert.equal(rechargeEnergy(10, 0, 12), 10);
  assert.equal(clampNum(-5, 0, 100), 0);
});

test('formatters produce phone-ready strings', () => {
  assert.equal(formatSeconds(0), '0.0');
  assert.equal(formatSeconds(3200), '3.2');
  assert.equal(formatDurationMs(75000), '1:15');
  assert.equal(formatDurationMs(60000), '1:00');
  assert.equal(formatDurationMs(5900), '0:05');
  assert.equal(formatDurationMs(0), '0:00');
});
