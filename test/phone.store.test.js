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

// Clear the store's toast TTL timers so the test process does not wait on them.
function clearToastTimers(store) {
  for (const timer of store._toastTimers.values()) clearTimeout(timer);
  store._toastTimers.clear();
}

const rosterWith = (memberId, role = 'viewer') => ({
  hostId: 'host-1', phase: 'lobby',
  members: [
    { id: 'host-1', name: 'Host', role: 'host', online: true, turnIndex: 0, color: '#E5484D' },
    { id: memberId, name: 'P', role, online: true, turnIndex: 1, color: '#3E9BFF' },
  ],
});

test('joined stores the one-time memberToken and keeps it on token-less reuse', () => {
  const store = new PhoneStore();
  store.handleEnvelope({ t: 'joined', payload: { memberId: 'p-1', memberToken: 'tok-abc', code: 'ABCD', role: 'viewer', ...rosterWith('p-1') } });
  assert.equal(store.session.memberId, 'p-1');
  assert.equal(store.session.memberToken, 'tok-abc');

  // Reconnect reuse response omits memberToken; the stored credential survives.
  store.handleEnvelope({ t: 'joined', payload: { memberId: 'p-1', code: 'ABCD', role: 'viewer', ...rosterWith('p-1') } });
  assert.equal(store.session.memberToken, 'tok-abc');

  // A fresh seat (old member reaped) carries a new token and replaces it.
  store.handleEnvelope({ t: 'joined', payload: { memberId: 'p-2', memberToken: 'tok-new', code: 'ABCD', role: 'viewer', ...rosterWith('p-2') } });
  assert.equal(store.session.memberId, 'p-2');
  assert.equal(store.session.memberToken, 'tok-new');
});

test('state.full eventLog replays summary and hit entries without double counting', () => {
  const store = new PhoneStore();
  let summarySignals = 0;
  store.subscribe((kind) => { if (kind === 'summary') summarySignals += 1; });

  store.handleEnvelope({
    t: 'state.full',
    payload: {
      roundId: 'r9', phase: 'ended',
      eventLog: [
        { kind: 'hit', roundId: 'r9', memberId: 'p-2', shieldsLeft: 2 },
        { kind: 'summary', roundId: 'r9', results: [{ memberId: 'p-2', name: '小测', score: 500, rank: 1 }] },
      ],
    },
  });
  assert.equal(store.standings.get('p-2').total, 500);
  assert.equal(store.standings.get('p-2').rounds, 1);
  assert.equal(summarySignals, 1);
  assert.ok(store.feed.some((e) => e.type === 'event' && e.kind === 'hit'), 'hit event enters the feed');

  // Reconnect replaying the same eventLog must not count the round twice.
  store.handleEnvelope({
    t: 'state.full',
    payload: {
      roundId: 'r9',
      eventLog: [{ kind: 'summary', roundId: 'r9', results: [{ memberId: 'p-2', name: '小测', score: 500, rank: 1 }] }],
    },
  });
  assert.equal(store.standings.get('p-2').total, 500);
  assert.equal(store.standings.get('p-2').rounds, 1);
});

test('op.ack fairness fallback and denials map to the right toast keys', () => {
  const store = new PhoneStore();

  // Accepted intent but the host substituted a fair pattern: warn notice.
  store.handleEnvelope({ t: 'op.ack', payload: { roundId: 'r1', ok: true, action: 'pattern', fairnessFallback: true } });
  assert.equal(store.toasts.at(-1).key, 'op.fairnessFallback');
  assert.equal(store.toasts.at(-1).kind, 'warn');
  clearToastTimers(store);

  // Rejected with fairness-fallback reason uses the same notice key.
  store.handleEnvelope({ t: 'op.ack', payload: { roundId: 'r1', ok: false, action: 'pattern', reason: 'fairness-fallback' } });
  assert.equal(store.toasts.at(-1).key, 'op.fairnessFallback');
  assert.equal(store.toasts.at(-1).kind, 'warn');
  clearToastTimers(store);

  store.handleEnvelope({ t: 'op.ack', payload: { ok: false, action: 'pattern', reason: 'cooldown' } });
  assert.equal(store.toasts.at(-1).key, 'op.denyCooldown');
  assert.equal(store.toasts.at(-1).kind, 'error');
  clearToastTimers(store);

  store.handleEnvelope({ t: 'op.ack', payload: { ok: false, action: 'pattern', reason: 'energy' } });
  assert.equal(store.toasts.at(-1).key, 'op.denyEnergy');
  clearToastTimers(store);

  store.handleEnvelope({ t: 'op.ack', payload: { ok: false, reason: 'bad-state' } });
  assert.equal(store.toasts.at(-1).key, 'op.denyState');
  clearToastTimers(store);
});

test('round-end with nested summary emits the summary signal the phone routes on', () => {
  const store = new PhoneStore();
  const kinds = [];
  store.subscribe((kind) => kinds.push(kind));

  store.handleEnvelope({
    t: 'event',
    payload: {
      kind: 'round-end', reason: 'complete',
      summary: { roundId: 'r7', results: [{ memberId: 'p-3', name: 'P3', score: 900, rank: 1 }] },
    },
  });
  assert.ok(kinds.includes('summary'), 'store must emit summary for nested round-end summary');
  assert.equal(store.summary.roundId, 'r7');
  assert.equal(store.standings.get('p-3').total, 900);
  assert.equal(store.roundEnd.reason, 'complete');
});
