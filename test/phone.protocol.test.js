// Tests for the phone PWA protocol codec and payload builders
// (phone/js/protocol.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROTOCOL_VERSION, T, encodeEnvelope, decodeEnvelope, envelope,
  normalizeCode, isValidRoomCode, isValidPairCode, detectClient,
  buildJoinPayload, buildRoleUpdatePayload, buildReactionPayload,
  buildChatPayload, buildOpIntent, validateJoinForm, resolveWsUrl,
  parseJoinQuery, errorI18nKey, ROOM_CODE_RE, REACTION_EMOJIS,
} from '../phone/js/protocol.js';

test('envelope encodes the unified wire shape and round-trips', () => {
  const text = encodeEnvelope(T.STATE, { score: 42 }, { room: 'K7QM', from: 'p-ab12', to: 'host-8f31' });
  const parsed = JSON.parse(text);
  assert.equal(parsed.t, 'state');
  assert.equal(parsed.room, 'K7QM');
  assert.equal(parsed.from, 'p-ab12');
  assert.equal(parsed.to, 'host-8f31');
  assert.deepEqual(parsed.payload, { score: 42 });
  // seq is never client-stamped.
  assert.equal('seq' in parsed, false);

  const decoded = decodeEnvelope(text);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.env.t, 'state');
  assert.equal(decoded.env.payload.score, 42);
});

test('envelope omits empty optional fields', () => {
  const env = envelope(T.PING, { ts: 1 });
  assert.deepEqual(Object.keys(env), ['t', 'payload']);
  assert.throws(() => envelope(''), /non-empty/);
});

test('decodeEnvelope rejects malformed frames without throwing', () => {
  assert.equal(decodeEnvelope('not json').ok, false);
  assert.equal(decodeEnvelope('[]').ok, false);
  assert.equal(decodeEnvelope('null').ok, false);
  assert.equal(decodeEnvelope('{"payload": []}').ok, false);
  assert.equal(decodeEnvelope('{"t": 42}').ok, false);
  const ok = decodeEnvelope(JSON.stringify({ t: 'pong' }));
  assert.equal(ok.ok, true);
});

test('room code normalization and alphabet match the relay', () => {
  assert.equal(normalizeCode(' k7qm '), 'K7QM');
  assert.ok(isValidRoomCode('K7QM'));
  assert.ok(isValidRoomCode('2345'));
  // Confusable characters excluded by relay alphabet.
  for (const bad of ['IABC', 'OABC', '0ABC', '1ABC', 'K7Q', 'K7QMM', 'k7qm!']) {
    assert.equal(isValidRoomCode(bad), false, `expected ${bad} invalid`);
  }
  assert.ok(ROOM_CODE_RE.test('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.slice(0, 4)));
  assert.equal(isValidPairCode('123456'), true);
  assert.equal(isValidPairCode('12345'), false);
  assert.equal(isValidPairCode('12345a'), false);
});

test('detectClient classifies common user agents', () => {
  assert.equal(detectClient('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'ios');
  assert.equal(detectClient('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'ios');
  assert.equal(detectClient('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), 'android');
  assert.equal(detectClient('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'web');
});

test('buildJoinPayload carries protocol v1 and sanitized fields', () => {
  const p = buildJoinPayload({
    code: 'k7qm', token: 'ABC23', pairCode: '654321', role: 'operator',
    name: '  小明  ', lang: 'zh', client: 'ios', memberId: 'p-12ab',
  });
  assert.equal(p.v, PROTOCOL_VERSION);
  assert.equal(p.code, 'K7QM');
  assert.equal(p.token, 'ABC23');
  assert.equal(p.pairCode, '654321');
  assert.equal(p.role, 'operator');
  assert.equal(p.name, '小明');
  assert.equal(p.lang, 'zh');
  assert.equal(p.client, 'ios');
  assert.equal(p.memberId, 'p-12ab');

  const fallback = buildJoinPayload({ role: 'superuser', lang: 'fr', client: 'watch' });
  assert.equal(fallback.role, 'viewer');
  assert.equal(fallback.lang, 'zh');
  assert.equal(fallback.client, 'web');
  assert.equal('token' in fallback, false);
});

test('role/reaction/chat builders validate their inputs', () => {
  assert.deepEqual(buildRoleUpdatePayload('viewer'), { role: 'viewer' });
  assert.throws(() => buildRoleUpdatePayload('host'));
  assert.deepEqual(buildReactionPayload('fire', 'Ana'), { emoji: 'fire', name: 'Ana' });
  assert.throws(() => buildReactionPayload('nope'));
  assert.deepEqual(buildChatPayload('  hi  ', 'Ana'), { text: 'hi', name: 'Ana' });
  assert.throws(() => buildChatPayload('   '));
  assert.equal(buildChatPayload('x'.repeat(100)).text.length, 64);
  assert.deepEqual(REACTION_EMOJIS, ['clap', 'gasp', 'fire', 'tada', 'heart', 'cheer']);
});

test('buildOpIntent validates action/pattern and clamps bias', () => {
  const p = buildOpIntent({ roundId: 'r1', action: 'pattern', patternId: 'P16' });
  assert.equal(p.action, 'pattern');
  assert.equal(p.patternId, 'P16');
  assert.throws(() => buildOpIntent({ action: 'hack' }));
  assert.throws(() => buildOpIntent({ action: 'pattern', patternId: 'P99' }));
  const sweep = buildOpIntent({ action: 'sweep', bias: 3 });
  assert.equal(sweep.bias, 1);
  const sweep2 = buildOpIntent({ action: 'sweep', bias: -2 });
  assert.equal(sweep2.bias, -1);
  const slow = buildOpIntent({ roundId: 'r2', action: 'slowmo' });
  assert.deepEqual(Object.keys(slow).sort(), ['action', 'roundId']);
});

test('validateJoinForm requires code and a credential', () => {
  assert.equal(validateJoinForm({ code: 'K7QM', token: 'tok', name: 'A' }).ok, true);
  assert.equal(validateJoinForm({ code: 'K7QM', pairCode: '123456', name: 'A' }).ok, true);
  const bad = validateJoinForm({ code: 'NOPE', name: '' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.code);
  assert.ok(bad.errors.pin);
  assert.ok(bad.errors.name);
  const noCred = validateJoinForm({ code: 'K7QM', name: 'A' });
  assert.equal(noCred.ok, false);
  assert.equal(noCred.errors.pin, 'phone.error.token');
});

test('parseJoinQuery reads QR deep links and manual params', () => {
  const qr = parseJoinQuery('?room=k7qm&token=ABCDEF');
  assert.equal(qr.code, 'K7QM');
  assert.equal(qr.token, 'ABCDEF');
  assert.equal(qr.pairCode, '');
  const manual = parseJoinQuery('?code=AB23&pairCode=000001');
  assert.equal(manual.code, 'AB23');
  assert.equal(manual.pairCode, '000001');
});

test('resolveWsUrl derives same-origin and explicit addresses', () => {
  const loc = { host: '192.168.1.5:8080', protocol: 'http:' };
  assert.equal(resolveWsUrl('', loc), 'ws://192.168.1.5:8080/ws');
  const secure = { host: 'party.local:8443', protocol: 'https:' };
  assert.equal(resolveWsUrl('', secure), 'wss://party.local:8443/ws');
  assert.equal(resolveWsUrl('127.0.0.1:9000', loc), 'ws://127.0.0.1:9000/ws');
  assert.equal(resolveWsUrl('wss://example.com/relay/', loc), 'wss://example.com/relay/ws');
});

test('error codes map to phone i18n keys', () => {
  assert.equal(errorI18nKey('ROOM_NOT_FOUND'), 'phone.error.code');
  assert.equal(errorI18nKey('BAD_TOKEN'), 'phone.error.token');
  assert.equal(errorI18nKey('ROOM_FULL'), 'phone.error.full');
  assert.equal(errorI18nKey('RATE_LIMITED'), 'phone.error.ratelimit');
  assert.equal(errorI18nKey('KICKED'), 'phone.error.kicked');
  assert.equal(errorI18nKey('WHATEVER'), 'phone.error.unknown');
});
