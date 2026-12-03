// fairness-matrix.mjs — GDD §7.3 acceptance matrix.
//
// Runs all 16 patterns x 3 tiers x N seeds through:
//   1. deterministic generation + structural invariants (every seed);
//   2. the time-expanded grid reachability validator for DEEP seeds per combo
//      (default 20; pass --deep=0 to skip).
//
// Usage:
//   node scripts/fairness-matrix.mjs [--seeds=1000] [--deep=20] [--hands]
//
// Exits non-zero if any generated wave fails its validation.
import { createWave, PATTERN_IDS } from '../web/logic/patterns.mjs';
import { checkStructural, validateWave } from '../web/logic/fairness.mjs';
import { DIFFICULTIES } from '../web/logic/constants.mjs';

function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : fallback;
}
const SEEDS = arg('seeds', 1000);
const DEEP = arg('deep', 20);
const WITH_HANDS = process.argv.includes('--hands');

const t0 = Date.now();
let structuralFailures = 0;
let deepFailures = 0;
let deepRuns = 0;
const failureSamples = [];

for (const tier of ['easy', 'party', 'hard']) {
  const tierCfg = DIFFICULTIES[tier];
  for (const id of PATTERN_IDS) {
    for (let s = 0; s < SEEDS; s++) {
      const seed = 100000 + s * 7919 + id.charCodeAt(1) * 131 + tier.length * 17;
      const w = createWave(id, { tier, seed });
      const violations = checkStructural(w, tierCfg);
      if (violations.length) {
        structuralFailures++;
        if (failureSamples.length < 20) failureSamples.push({ tier, id, seed, violations });
      }
    }
    for (let d = 0; d < DEEP; d++) {
      const seed = 500000 + d * 104729 + id.charCodeAt(1) * 977 + tier.length * 31;
      const w = createWave(id, { tier, seed });
      const v = validateWave(w, { preset: 'fast', hands: WITH_HANDS });
      deepRuns++;
      if (!v.ok) {
        deepFailures++;
        if (failureSamples.length < 20) failureSamples.push({ tier, id, seed, violations: v.violations });
      }
    }
    process.stdout.write(`  ${tier.padEnd(5)} ${id} structural x${SEEDS} + deep x${DEEP} done\n`);
  }
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log('\n=== Fairness matrix report ===');
console.log(`combos: ${PATTERN_IDS.length * 3} | structural seeds/combo: ${SEEDS} (total ${PATTERN_IDS.length * 3 * SEEDS})`);
console.log(`deep grid runs: ${deepRuns} (${DEEP}/combo${WITH_HANDS ? ', head+hands' : ', head-only'})`);
console.log(`structural failures: ${structuralFailures}`);
console.log(`deep failures: ${deepFailures}`);
console.log(`elapsed: ${elapsed}s`);
if (failureSamples.length) {
  console.log('failure samples:', JSON.stringify(failureSamples, null, 2));
  process.exit(1);
}
console.log('PASS: 100% of generated waves satisfy the fairness gate.');
