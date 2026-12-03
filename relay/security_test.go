package main

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

// These regression tests cover the relay security/robustness review findings:
// per-member token binding (R2#1 host/member id hijack), offline member
// reaping and operator-seat release (R2#6), online-only capacity, the QR
// endpoint limiter (R2#18), uniform patternId validation (R2#18), host
// role immutability (R2#1), and limiter map pruning (R2#20).

// joinWith dials a fresh WS and sends one join.
func joinWith(t *testing.T, e *testEnv, p JoinPayload) *testWS {
	t.Helper()
	c := dialTestWS(t, e.wsURL(), e.origin())
	c.send(Envelope{T: MsgJoin, Payload: mustJSON(p)})
	return c
}

// TestMemberTokenBindsMemberID verifies that knowing another member's id (the
// roster broadcasts every id, including the host id) is not enough to reuse
// the seat: the per-member token is required and checked constant-time.
func TestMemberTokenBindsMemberID(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.JoinFailMax = 100 // keep the shared test IP out of the ban box
	})
	host, cp := hostCreateWS(t, e, nil)
	victim, jpV := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "Victim")
	attacker, jpA := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "Attacker")
	attacker.collectFor(100 * time.Millisecond)

	// 1) Reuse the victim's memberId with no token at all.
	steal1 := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "Thief", MemberID: jpV.MemberID,
	})
	steal1.waitErrorCode(ErrBadToken, 5*time.Second)

	// 2) Same id with a wrong token.
	steal2 := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "Thief",
		MemberID: jpV.MemberID, MemberToken: "wrong-token-value",
	})
	steal2.waitErrorCode(ErrBadToken, 5*time.Second)

	// 3) The host id can never be claimed through a phone join, even with the
	//    shared room token that every QR holder possesses.
	hostSteal := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "HostThief",
		MemberID: cp.MemberID, MemberToken: "anything",
	})
	hostSteal.waitErrorCode(ErrBadToken, 5*time.Second)

	// The real victim and host are still bound and functional.
	victim.send(Envelope{T: MsgPing, Payload: mustJSON(map[string]int{"ts": 7})})
	pong := victim.waitType(MsgPong, 5*time.Second)
	var pp map[string]int
	if err := json.Unmarshal(pong.Payload, &pp); err != nil || pp["ts"] != 7 {
		t.Fatalf("victim ping failed after hijack attempts: %v", pong.Payload)
	}
	host.send(Envelope{T: MsgPing})
	host.waitType(MsgPong, 5*time.Second)

	// The roster still shows the genuine members online with their roles.
	roster := e.srv.Hub().Get(cp.Code).rosterSnapshot()
	var foundVictim, foundAttacker, hostOnline bool
	for _, m := range roster.Members {
		switch m.ID {
		case jpV.MemberID:
			foundVictim = m.Online && m.Role == RoleViewer
		case jpA.MemberID:
			foundAttacker = m.Online && m.Role == RoleViewer
		case cp.MemberID:
			hostOnline = m.Online && m.Role == RoleHost
		}
	}
	if !foundVictim || !foundAttacker || !hostOnline {
		t.Fatalf("roster state wrong after attacks: victim=%v attacker=%v host=%v",
			foundVictim, foundAttacker, hostOnline)
	}
}

// TestValidMemberTokenReconnectReusesSeat verifies the happy path of the new
// binding: the issued token reuses the seat, replaces the old connection, and
// the plaintext token is not re-sent on a reuse join.
func TestValidMemberTokenReconnectReusesSeat(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	phone, jp := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "Op")
	phone.collectFor(100 * time.Millisecond)
	host.collectFor(100 * time.Millisecond)

	phone2 := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleOperator, Name: "Op", Client: "web",
		MemberID: jp.MemberID, MemberToken: jp.MemberToken,
	})
	joined := phone2.waitType(MsgJoined, 5*time.Second)
	j2 := payloadJSON[JoinedPayload](t, joined)
	if j2.MemberID != jp.MemberID {
		t.Fatalf("reconnect id %s != %s", j2.MemberID, jp.MemberID)
	}
	if j2.MemberToken != "" {
		t.Fatalf("reuse join must not re-issue the plaintext token, got %q", j2.MemberToken)
	}
	waitCloseCode(t, phone, 1000, 3*time.Second)

	// The reconnected operator can still send intents.
	phone2.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{
		Action: "sweep", Dir: "left",
	})})
	host.waitType(MsgOpIntent, 5*time.Second)
}

// TestOfflineOperatorSeatReclaimed verifies R2#6: after the operator's
// connection drops and OperatorSeatGrace elapses, the janitor/join reap
// downgrades the stale operator to viewer so a new phone can take the seat;
// the old operator's token reconnect then hits ROLE_TAKEN.
func TestOfflineOperatorSeatReclaimed(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.OperatorSeatGrace = 80 * time.Millisecond
		o.MemberOfflineGrace = time.Hour
		o.JanitorInterval = 20 * time.Millisecond
	})
	host, cp := hostCreateWS(t, e, nil)
	op1, jp1 := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "OldOp")
	host.collectFor(100 * time.Millisecond)

	op1.close()
	off := host.waitType(MsgPresence, 5*time.Second)
	if payloadJSON[PresencePayload](t, off).Online {
		t.Fatal("expected operator offline presence")
	}
	// Let the seat grace elapse beyond the disconnect timestamp.
	time.Sleep(250 * time.Millisecond)

	// A new phone takes the operator seat; the join itself runs the reap.
	_, jp2 := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "NewOp")
	if jp2.Role != RoleOperator {
		t.Fatalf("new operator role=%s want operator", jp2.Role)
	}
	var oldEntry *MemberInfo
	for i := range jp2.Members {
		if jp2.Members[i].ID == jp1.MemberID {
			oldEntry = &jp2.Members[i]
		}
	}
	if oldEntry == nil {
		t.Fatal("old operator member record should be retained within member grace")
	}
	if oldEntry.Role != RoleViewer || oldEntry.Online {
		t.Fatalf("stale operator should be downgraded to offline viewer, got %+v", oldEntry)
	}
	waitRosterRole(t, host, jp2.MemberID, RoleOperator, 5*time.Second)

	// The old operator reconnects with the valid token but the seat is taken.
	oldBack := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleOperator, Name: "OldOp",
		MemberID: jp1.MemberID, MemberToken: jp1.MemberToken,
	})
	oldBack.waitErrorCode(ErrRoleTaken, 5*time.Second)
}

// TestOfflineMemberReaped verifies R2#6: phone members offline longer than
// MemberOfflineGrace are deleted from the roster; a later reconnect with the
// stale id/token starts a fresh seat instead of resurrecting the record.
func TestOfflineMemberReaped(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.MemberOfflineGrace = 80 * time.Millisecond
		o.OperatorSeatGrace = time.Hour
		o.JanitorInterval = 20 * time.Millisecond
	})
	host, cp := hostCreateWS(t, e, nil)
	phone, jp := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "Gone")
	host.collectFor(100 * time.Millisecond)

	phone.close()
	off := host.waitType(MsgPresence, 5*time.Second)
	if payloadJSON[PresencePayload](t, off).Online {
		t.Fatal("expected phone offline presence")
	}
	waitRosterWithoutMember(t, host, jp.MemberID, 5*time.Second)

	// Stale credentials no longer resolve to a member: the join creates a new
	// seat and returns a new id + token.
	back := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "Gone",
		MemberID: jp.MemberID, MemberToken: jp.MemberToken,
	})
	joined := back.waitType(MsgJoined, 5*time.Second)
	j2 := payloadJSON[JoinedPayload](t, joined)
	if j2.MemberID == jp.MemberID {
		t.Fatalf("reaped member id must not be reused: %s", j2.MemberID)
	}
	if j2.MemberToken == "" {
		t.Fatal("fresh seat after reap must issue a new memberToken")
	}
}

// TestCapacityCountsOnlineMembers verifies the R2#6 capacity fix: an offline
// retained member does not consume the online seat cap, so a new phone can
// join while the stale record waits out its grace.
func TestCapacityCountsOnlineMembers(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.MaxMembers = 2 // host + one online phone
		o.MemberOfflineGrace = time.Hour
	})
	_, cp := hostCreateWS(t, e, nil)
	p1, j1 := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "P1")
	p1.collectFor(100 * time.Millisecond)

	// P1 disconnects but is retained (long grace): map size is host+P1 = 2.
	p1.close()
	time.Sleep(120 * time.Millisecond)

	// P2 joins: only the host is online, so the online cap (2) is not reached.
	p2 := joinWith(t, e, JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "P2",
	})
	j2 := p2.waitType(MsgJoined, 5*time.Second)
	j2p := payloadJSON[JoinedPayload](t, j2)
	if j2p.MemberID == "" || j2p.MemberID == j1.MemberID {
		t.Fatalf("P2 should get a fresh member id, got %+v", j2p)
	}
	if len(j2p.Members) != 3 {
		t.Fatalf("roster should retain offline P1 plus host and P2, got %d", len(j2p.Members))
	}
}

// TestQREndpointRateLimited verifies R2#18: /qr.svg is behind a per-IP cap.
func TestQREndpointRateLimited(t *testing.T) {
	e := newTestEnv(t, func(o *Options) { o.QRRatePerMin = 3 })
	_ = e.apiCreateRoom(t, nil)

	statuses := make([]int, 0, 5)
	for i := 0; i < 5; i++ {
		resp, err := http.Get(e.httpURL + "/qr.svg?text=rate-limit-probe")
		if err != nil {
			t.Fatalf("qr request %d: %v", i, err)
		}
		statuses = append(statuses, resp.StatusCode)
		resp.Body.Close()
	}
	want := []int{200, 200, 200, http.StatusTooManyRequests, http.StatusTooManyRequests}
	for i, got := range statuses {
		if got != want[i] {
			t.Fatalf("qr statuses=%v want %v", statuses, want)
		}
	}
}

// TestOpIntentPatternIDValidatedForEveryAction verifies the R2#18 validation
// gap is closed: a malformed patternId is rejected regardless of action, and
// the pattern action requires a patternId.
func TestOpIntentPatternIDValidatedForEveryAction(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	op, _ := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "Op")
	host.collectFor(100 * time.Millisecond)

	op.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{
		Action: "sweep", PatternID: "P99",
	})})
	op.waitErrorCode(ErrBadRequest, 5*time.Second)

	op.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{
		Action: "pattern", PatternID: "nope",
	})})
	op.waitErrorCode(ErrBadRequest, 5*time.Second)

	op.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{
		Action: "pattern",
	})})
	op.waitErrorCode(ErrBadRequest, 5*time.Second)

	// A valid patternId on another action still routes to the host.
	op.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{
		Action: "phase", PatternID: "P16",
	})})
	host.waitType(MsgOpIntent, 5*time.Second)
}

// TestHostRoleUpdateForbidden verifies a host connection cannot mutate its
// own role through role.update.
func TestHostRoleUpdateForbidden(t *testing.T) {
	e := newTestEnv(t, nil)
	host, _ := hostCreateWS(t, e, nil)
	host.send(Envelope{T: MsgRoleUpdate, Payload: mustJSON(RoleUpdatePayload{Role: RoleViewer})})
	host.waitErrorCode(ErrForbidden, 5*time.Second)
}

// TestLimiterPruneBoundsMaps verifies R2#20: pruning drops empty keys and
// expired failure state instead of growing the maps forever.
func TestLimiterPruneBoundsMaps(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	l := newSlidingLimiter(time.Minute, 10)
	l.Allow("1.1.1.1", now)
	l.Allow("2.2.2.2", now)
	l.Prune(now.Add(2 * time.Minute))
	l.mu.Lock()
	if len(l.hits) != 0 {
		l.mu.Unlock()
		t.Fatalf("slidingLimiter map should be empty after prune, got %d keys", len(l.hits))
	}
	l.mu.Unlock()

	// Recent hits survive pruning.
	l.Allow("3.3.3.3", now.Add(2*time.Minute))
	l.Prune(now.Add(2*time.Minute + 5*time.Second))
	l.mu.Lock()
	if _, ok := l.hits["3.3.3.3"]; !ok || len(l.hits) != 1 {
		l.mu.Unlock()
		t.Fatalf("recent key should survive prune: %+v", l.hits)
	}
	l.mu.Unlock()

	tr := newJoinFailTracker(time.Minute, 3, 10*time.Minute)
	tr.RecordFailure("9.9.9.9", now)
	tr.RecordFailure("9.9.9.9", now)
	if banned := tr.RecordFailure("9.9.9.9", now); !banned {
		t.Fatal("third failure should trigger a ban")
	}
	if !tr.Banned("9.9.9.9", now) {
		t.Fatal("expected ban after max failures")
	}
	tr.Prune(now.Add(11 * time.Minute)) // ban expired and fail window passed
	tr.mu.Lock()
	if len(tr.bannedUntil) != 0 || len(tr.fails) != 0 {
		tr.mu.Unlock()
		t.Fatalf("joinFailTracker maps should be pruned, bans=%d fails=%d",
			len(tr.bannedUntil), len(tr.fails))
	}
	tr.mu.Unlock()
}
