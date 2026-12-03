// i18n consistency: every literal t('key') used by the phone UI must exist in
// the bilingual table, every entry must have zh + en, and the 16 pattern ids
// must have bilingual names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { STRINGS, PATTERN_NAMES, createI18n } from '../phone/js/i18n.js';
import { PATTERNS } from '../phone/js/patterns.js';

const here = dirname(fileURLToPath(import.meta.url));
const phoneJs = join(here, '..', 'phone', 'js');

function literalKeysFrom(file) {
  const src = readFileSync(join(phoneJs, file), 'utf8');
  const keys = new Set();
  const re = /\bt\(\s*['"]([A-Za-z0-9_.]+)['"]/g;
  let m;
  while ((m = re.exec(src))) keys.add(m[1]);
  return keys;
}

test('every string entry has both zh and en text', () => {
  const missing = [];
  for (const [key, entry] of Object.entries(STRINGS)) {
    if (!entry.zh || !String(entry.zh).trim()) missing.push(`${key}:zh`);
    if (!entry.en || !String(entry.en).trim()) missing.push(`${key}:en`);
  }
  assert.deepEqual(missing, []);
});

test('all literal t() keys in screens.js and app.js exist', () => {
  const used = new Set([...literalKeysFrom('screens.js'), ...literalKeysFrom('app.js')]);
  const unknown = [...used].filter((k) => !STRINGS[k]);
  assert.deepEqual(unknown, [], `missing i18n keys: ${unknown.join(', ')}`);
});

test('all 16 patterns have bilingual names and catalogue metadata', () => {
  assert.equal(PATTERNS.length, 16);
  for (const p of PATTERNS) {
    assert.ok(PATTERN_NAMES[p.id], `missing names for ${p.id}`);
    assert.ok(PATTERN_NAMES[p.id].zh.length > 0);
    assert.ok(PATTERN_NAMES[p.id].en.length > 0);
    assert.ok(p.cost >= 20 && p.cost <= 45);
    assert.ok(p.cooldownMs >= 4000 && p.cooldownMs <= 10000);
  }
  const ids = PATTERNS.map((p) => p.id).join(',');
  assert.equal(ids, 'P01,P02,P03,P04,P05,P06,P07,P08,P09,P10,P11,P12,P13,P14,P15,P16');
});

test('translator interpolates and the bare t carries patternName', () => {
  const zh = createI18n('zh');
  assert.equal(zh.t('role.taken', { name: '小夏' }), '已被 小夏 占用');
  assert.equal(zh.t.patternName('P03'), '旋转风扇');
  assert.equal(zh.patternName('P03'), '旋转风扇');
  const en = createI18n('en');
  assert.equal(en.t('app.title'), 'Laser Party');
  assert.equal(en.t.patternName('P16'), 'Laser Lattice');
  // Unknown keys fall back to the key itself rather than throwing.
  assert.equal(zh.t('does.not.exist'), 'does.not.exist');
});
