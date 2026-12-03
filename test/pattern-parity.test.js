// pattern-parity.test.js — the phone operator catalogue (phone/js/patterns.js)
// is presentation/gating metadata that must stay identical to the host's
// authoritative tables (web/logic/constants.mjs DIRECTOR) and the web pattern
// catalogue (web/logic/patterns.mjs PATTERN_CATALOG). Review R2#15 reported
// a P13 cooldown mismatch (phone 7000 vs host 6000); direct inspection showed
// both tables already at 7000, and this test locks the parity so the claimed
// drift cannot reappear.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS as PHONE_PATTERNS, CONTROL_COOLDOWN_MS } from '../phone/js/patterns.js';
import { DIRECTOR } from '../web/logic/constants.mjs';
import { PATTERN_CATALOG, PATTERN_IDS } from '../web/logic/patterns.mjs';

test('phone pattern costs/cooldowns match DIRECTOR and the web catalogue', () => {
  assert.equal(PHONE_PATTERNS.length, 16);
  assert.deepEqual(PHONE_PATTERNS.map((p) => p.id), PATTERN_IDS);
  for (const phone of PHONE_PATTERNS) {
    const id = phone.id;
    assert.ok(PATTERN_IDS.includes(id), `unknown phone pattern ${id}`);
    assert.equal(phone.cost, DIRECTOR.energyCost[id], `${id}: phone cost ${phone.cost} vs DIRECTOR ${DIRECTOR.energyCost[id]}`);
    assert.equal(
      phone.cooldownMs,
      DIRECTOR.patternCooldownMs[id],
      `${id}: phone cooldown ${phone.cooldownMs} vs DIRECTOR ${DIRECTOR.patternCooldownMs[id]}`,
    );
    const web = PATTERN_CATALOG.find((p) => p.id === id);
    assert.ok(web, `${id} missing from web catalogue`);
    assert.equal(web.cost, phone.cost, `${id}: web catalogue cost drift`);
    assert.equal(web.cooldownMs, phone.cooldownMs, `${id}: web catalogue cooldown drift`);
    assert.deepEqual(
      [...phone.controls].sort(),
      [...web.controls].sort(),
      `${id}: control kinds differ`,
    );
    assert.equal(phone.sweepable, web.sweepable, `${id}: sweepable flag differs`);
  }
});

test('P13 cooldown is 7000 ms on phone and host (R2#15 parity lock)', () => {
  assert.equal(DIRECTOR.patternCooldownMs.P13, 7000);
  assert.equal(PHONE_PATTERNS.find((p) => p.id === 'P13').cooldownMs, 7000);
  assert.equal(PATTERN_CATALOG.find((p) => p.id === 'P13').cooldownMs, 7000);
});

test('fine-control cooldowns match DIRECTOR.controlCooldownMs', () => {
  assert.deepEqual(Object.keys(CONTROL_COOLDOWN_MS).sort(), Object.keys(DIRECTOR.controlCooldownMs).sort());
  for (const [kind, ms] of Object.entries(CONTROL_COOLDOWN_MS)) {
    assert.equal(ms, DIRECTOR.controlCooldownMs[kind], `control ${kind} cooldown drift`);
  }
});
