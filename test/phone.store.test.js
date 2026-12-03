// Tests for PhoneStore summary/standings idempotency and envelope routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PhoneStore } from '../phone/js/store.js';

const results = [
  { memberId: 'host-1', name: 'Host', color: '#E5484D', score: 2480, maxCombo: 18, near: 14, close: 5, hits: 1, waves: 7, survivedMs: 75000, rank: 1 },
  { memberId: 'p-2', name: '小测', color: '#3E9BFF', score: 1965, maxCombo: 12, near: 9, close: 3, hits: 2, waves: 6, survivedMs: 75000, rank: 2 },
];
const summary = { roundId: 'r-qa-1', results, operator: { memberId: 'p-2', name: '小测', score: 486 } };

test('standings count each round once even when round-end.summary and summary both arrive', () => {
  const store = new PhoneStore();
  // Host sends round-end with embedded summary...
  store.handleEnvelope({ t: 'event', payload: { kind: 'round-end', reason: 'complete', summary } });
  // ...followed by the dedicated summary event.
  store.handleEnvelope({ t: 'event', payload: { kind: 'summary', ...summary } });

  assert.equal(store.standings.get('host-1').total, 2480);
  assert.equal(store.standings.get('p-2').total, 1965);
  assert.equal(store.standings.get('p-2').rounds, 1);
  assert.equal(store.bestDirector?.name, '小测');
  // Sorted order: host first by total.
  assert.deepEqual(store.standingsSorted().map((r) => r.memberId), ['host-1', 'p-2']);
});

test('replayed summary inside state.full does not double-count', () => {
  const store = new PhoneStore();
  store.handleEnvelope({ t: 'event', payload: { kind: 'summary', ...summary } });
  // Reconnect snapshot replays recent events including the summary.
  store.handleEnvelope({ t: 'state.full', payload: { roundId: 'r-qa-1', events: [{ kind: 'summary', ...summary }] } });
  assert.equal(store.standings.get('p-2').total, 1965);
  assert.equal(store.standings.get('p-2').rounds, 1);
});

test('different rounds accumulate into the same member total', () => {
  const store = new PhoneStore();
  store.handleEnvelope({ t: 'event', payload: { kind: 'summary', roundId: 'r1', results: [{ memberId: 'p-2', name: '小测', score: 100 }] } });
  store.handleEnvelope({ t: 'event', payload: { kind: 'summary', roundId: 'r2', results: [{ memberId: 'p-2', name: '小测', score: 250 }] } });
  assert.equal(store.standings.get('p-2').total, 350);
  assert.equal(store.standings.get('p-2').rounds, 2);
});

test('joined snapshot stores identity and roster; room.closed flags the store', () => {
  const store = new PhoneStore();
  store.handleEnvelope({
    t: 'joined',
    payload: {
      memberId: 'p-9', code: 'Q9DY', role: 'operator',
      hostId: 'host-1', phase: 'lobby',
      members: [
        { id: 'host-1', name: 'Host', role: 'host', online: true, turnIndex: 0, color: '#E5484D' },
        { id: 'p-9', name: '小测', role: 'operator', online: true, turnIndex: 1, color: '#3E9BFF' },
      ],
    },
  });
  assert.equal(store.session.memberId, 'p-9');
  assert.equal(store.session.code, 'Q9DY');
  assert.equal(store.myRole, 'operator');
  assert.equal(store.hostMember.id, 'host-1');

  store.handleEnvelope({ t: 'room.closed', payload: { reason: 'host-left' } });
  assert.equal(store.roomClosed.reason, 'host-left');
});
