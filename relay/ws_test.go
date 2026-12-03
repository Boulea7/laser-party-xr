package main

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// waitNType collects n envelopes of typ, skipping others.
func waitNType(t *testing.T, w *testWS, typ string, n int, timeout time.Duration) []Envelope {
	t.Helper()
	var got []Envelope
	deadline := time.Now().Add(timeout)
	for len(got) < n {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			t.Fatalf("waitNType %s: got %d/%d (readErr=%v)", typ, len(got), n, w.readError())
		}
		select {
		case env := <-w.msgs:
			if env.T == typ {
				got = append(got, env)
			}
		case <-time.After(remaining):
			t.Fatalf("waitNType %s timed out: got %d/%d (readErr=%v)", typ, len(got), n, w.readError())
		}
	}
	return got
}

// waitNextError reads the next error envelope.
func waitNextError(t *testing.T, w *testWS, timeout time.Duration) ErrorPayload {
	t.Helper()
	env := w.waitType(MsgError, timeout)
	var p ErrorPayload
	if err := json.Unmarshal(env.Payload, &p); err != nil {
		t.Fatalf("error payload: %v (%s)", err, env.Payload)
	}
	return p
}

// waitCloseCode waits until the client connection closes with the given WS
// close code.
func waitCloseCode(t *testing.T, w *testWS, want int, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if err := w.readError(); err != nil {
			var ce *websocket.CloseError
			if errors.As(err, &ce) && ce.Code == want {
				return
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("expected close code %d, readErr=%v", want, w.readError())
}

// waitRosterRole waits for a roster snapshot where memberID has role.
func waitRosterRole(t *testing.T, w *testWS, memberID, role string, timeout time.Duration) RosterPayload {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		select {
		case env := <-w.msgs:
			if env.T == MsgRoster {
				rp := payloadJSON[RosterPayload](t, env)
				for _, m := range rp.Members {
					if m.ID == memberID && m.Role == role {
						return rp
					}
				}
			}
		case <-time.After(50 * time.Millisecond):
		}
	}
	t.Fatalf("roster with member %s role %s not seen", memberID, role)
	return RosterPayload{}
}

// waitRosterWithoutMember waits for a roster snapshot missing memberID.
func waitRosterWithoutMember(t *testing.T, w *testWS, memberID string, timeout time.Duration) RosterPayload {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		select {
		case env := <-w.msgs:
			if env.T == MsgRoster {
				rp := payloadJSON[RosterPayload](t, env)
				present := false
				for _, m := range rp.Members {
					if m.ID == memberID {
						present = true
					}
				}
				if !present {
					return rp
				}
			}
		case <-time.After(50 * time.Millisecond):
		}
	}
	t.Fatalf("roster without member %s not seen", memberID)
	return RosterPayload{}
}

func TestWSRoomLifecyclePingAndClose(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	host.collectFor(100 * time.Millisecond) // drain initial roster

	// Application ping/pong RTT.
	host.send(Envelope{T: MsgPing, Payload: mustJSON(map[string]int{"ts": 42})})
	pong := host.waitType(MsgPong, 5*time.Second)
	var pp map[string]int
	if err := json.Unmarshal(pong.Payload, &pp); err != nil || pp["ts"] != 42 {
		t.Fatalf("pong payload wrong: %s err=%v", pong.Payload, err)
	}

	phone, jp := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "P1")
	host.waitType(MsgRoster, 5*time.Second) // join roster

	// Host closes the room: everyone gets room.closed and connections close.
	host.send(Envelope{T: MsgHostClose})
	hc := host.waitType(MsgRoomClosed, 5*time.Second)
	hcp := payloadJSON[RoomClosedPayload](t, hc)
	if hcp.Reason != CloseHostLeft {
		t.Fatalf("host room.closed reason=%q", hcp.Reason)
	}
	pc := phone.waitType(MsgRoomClosed, 5*time.Second)
	pcp := payloadJSON[RoomClosedPayload](t, pc)
	if pcp.Reason != CloseHostLeft {
		t.Fatalf("phone room.closed reason=%q", pcp.Reason)
	}
	waitCloseCode(t, host, websocket.CloseNormalClosure, 3*time.Second)
	waitCloseCode(t, phone, websocket.CloseNormalClosure, 3*time.Second)
	if e.srv.Hub().RoomCount() != 0 {
		t.Fatal("closed room must be removed from hub")
	}
	_ = jp
}

func TestWSJoinAuthErrorsAndPairCode(t *testing.T) {
	e := newTestEnv(t, nil)
	room := e.apiCreateRoom(t, nil)

	// Unknown room code.
	c1 := dialTestWS(t, e.wsURL(), e.origin())
	c1.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: "ZZZZ", Token: "x", Role: RoleViewer,
	})})
	c1.waitErrorCode(ErrRoomNotFound, 5*time.Second)

	// Wrong token.
	c2 := dialTestWS(t, e.wsURL(), e.origin())
	c2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: room.Code, Token: "not-the-token", Role: RoleViewer,
	})})
	c2.waitErrorCode(ErrBadToken, 5*time.Second)

	// Protocol version mismatch.
	c3 := dialTestWS(t, e.wsURL(), e.origin())
	c3.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: 2, Code: room.Code, Token: room.Token, Role: RoleViewer,
	})})
	c3.waitErrorCode(ErrProtocolVersion, 5*time.Second)

	// 6-digit pairing code alone is accepted.
	c4 := dialTestWS(t, e.wsURL(), e.origin())
	c4.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: room.Code, PairCode: room.PairCode,
		Role: RoleViewer, Name: "PairPlayer", Client: "ios", Lang: "zh",
	})})
	joined := c4.waitType(MsgJoined, 5*time.Second)
	jp := payloadJSON[JoinedPayload](t, joined)
	if jp.MemberID == "" || jp.Role != RoleViewer {
		t.Fatalf("pair-code join failed: %+v", jp)
	}
	if jp.HostID != room.MemberID || len(jp.Members) != 2 {
		t.Fatalf("snapshot wrong: host=%s members=%d", jp.HostID, len(jp.Members))
	}
}

func TestWSJoinFailureRateBan(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.JoinFailMax = 3
		o.JoinFailWindow = 10 * time.Minute
		o.JoinBanDuration = 10 * time.Minute
	})
	room := e.apiCreateRoom(t, nil)

	c := dialTestWS(t, e.wsURL(), e.origin())
	var codes []string
	for i := 0; i < 4; i++ {
		token := "wrong-token"
		if i == 3 {
			token = room.Token // correct credential, but IP already banned
		}
		c.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
			V: ProtocolVersion, Code: room.Code, Token: token, Role: RoleViewer,
		})})
		ep := waitNextError(t, c, 5*time.Second)
		codes = append(codes, ep.Code)
	}
	want := []string{ErrBadToken, ErrBadToken, ErrRateLimited, ErrRateLimited}
	if strings.Join(codes, ",") != strings.Join(want, ",") {
		t.Fatalf("join failure codes = %v want %v", codes, want)
	}

	// Ban is keyed by IP and applies to a fresh connection too.
	c2 := dialTestWS(t, e.wsURL(), e.origin())
	c2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: room.Code, Token: room.Token, Role: RoleViewer,
	})})
	c2.waitErrorCode(ErrRateLimited, 5*time.Second)
}

func TestMessageFanOutSeqAndUnicast(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	op, opJ := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "Op")
	v1, v1J := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "V1")
	v2, _ := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "V2")

	// Flush join rosters.
	host.collectFor(150 * time.Millisecond)
	op.collectFor(150 * time.Millisecond)
	v1.collectFor(150 * time.Millisecond)
	v2.collectFor(150 * time.Millisecond)

	// Broadcast reaction: all phones receive the same logical seq; sender
	// (host) gets no loopback.
	host.send(Envelope{T: MsgReaction, Payload: mustJSON(ReactionPayload{Emoji: "clap"})})
	rOp := op.waitType(MsgReaction, 5*time.Second)
	rV1 := v1.waitType(MsgReaction, 5*time.Second)
	rV2 := v2.waitType(MsgReaction, 5*time.Second)
	for _, env := range []Envelope{rOp, rV1, rV2} {
		p := payloadJSON[ReactionPayload](t, env)
		if p.Emoji != "clap" || p.Name != "Host" {
			t.Fatalf("reaction payload wrong: %+v", p)
		}
		if env.From != cp.MemberID {
			t.Fatalf("reaction from=%s want host %s", env.From, cp.MemberID)
		}
		if env.Seq == 0 {
			t.Fatal("outbound envelope must carry seq")
		}
	}
	if rOp.Seq != rV1.Seq || rV1.Seq != rV2.Seq {
		t.Fatalf("fan-out copies should share seq: %d %d %d", rOp.Seq, rV1.Seq, rV2.Seq)
	}
	if leaked := envsOfType(host.collectFor(300*time.Millisecond), MsgReaction); len(leaked) != 0 {
		t.Fatalf("sender received its own broadcast: %d", len(leaked))
	}

	// Host events are broadcast with strictly increasing per-stream seq.
	for i := 0; i < 5; i++ {
		host.send(Envelope{T: MsgEvent, Payload: mustJSON(map[string]any{"kind": "go", "n": i})})
	}
	events := waitNType(t, v1, MsgEvent, 5, 5*time.Second)
	var prev uint64
	for i, ev := range events {
		if ev.Seq <= prev {
			t.Fatalf("seq not increasing at event %d: %d after %d", i, ev.Seq, prev)
		}
		prev = ev.Seq
	}
	if evs := waitNType(t, v2, MsgEvent, 5, 5*time.Second); len(evs) != 5 {
		t.Fatalf("v2 should receive all 5 events, got %d", len(evs))
	}

	// op.intent is unicast to the host only.
	op.send(Envelope{T: MsgOpIntent, To: cp.MemberID, Payload: mustJSON(OpIntentPayload{
		Action: "pattern", PatternID: "P07",
	})})
	intent := host.waitType(MsgOpIntent, 5*time.Second)
	ip := payloadJSON[OpIntentPayload](t, intent)
	if ip.Action != "pattern" || ip.PatternID != "P07" {
		t.Fatalf("intent payload wrong: %+v", ip)
	}
	if intent.From != opJ.MemberID || intent.To != cp.MemberID {
		t.Fatalf("intent routing wrong: from=%s to=%s", intent.From, intent.To)
	}
	if leaked := envsOfType(v1.collectFor(300*time.Millisecond), MsgOpIntent); len(leaked) != 0 {
		t.Fatal("viewer must not receive operator intent")
	}

	// A viewer is not allowed to send operator intents.
	v1.send(Envelope{T: MsgOpIntent, Payload: mustJSON(OpIntentPayload{Action: "slowmo"})})
	v1.waitErrorCode(ErrForbidden, 5*time.Second)
	_ = v1J
}

func TestRoleRulesSeatHostOnlyAndKick(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	op1, op1J := phoneJoinWS(t, e, cp.Code, cp.Token, RoleOperator, "OpOne")

	// Operator seat is unique.
	op2 := dialTestWS(t, e.wsURL(), e.origin())
	op2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token, Role: RoleOperator, Name: "OpTwo",
	})})
	op2.waitErrorCode(ErrRoleTaken, 5*time.Second)

	// The rejected connection can re-join as a viewer.
	op2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token, Role: RoleViewer, Name: "VTwo",
	})})
	op2Joined := op2.waitType(MsgJoined, 5*time.Second)
	op2J := payloadJSON[JoinedPayload](t, op2Joined)
	if op2J.Role != RoleViewer {
		t.Fatalf("op2 role=%s want viewer", op2J.Role)
	}

	// Host-only message from a viewer is rejected and not forwarded.
	op2.send(Envelope{T: MsgLobbyConfig, Payload: mustJSON(LobbyConfigPayload{
		Config: RoomConfig{Difficulty: "party"},
	})})
	op2.waitErrorCode(ErrNotHost, 5*time.Second)
	if leaked := envsOfType(host.collectFor(200*time.Millisecond), MsgLobbyConfig); len(leaked) != 0 {
		t.Fatal("non-host lobby.config must not be forwarded")
	}

	// Current operator releases the seat.
	op1.send(Envelope{T: MsgRoleUpdate, Payload: mustJSON(RoleUpdatePayload{Role: RoleViewer})})
	waitRosterRole(t, op1, op1J.MemberID, RoleViewer, 5*time.Second)

	// The waiting viewer takes the operator seat.
	op2.send(Envelope{T: MsgRoleUpdate, Payload: mustJSON(RoleUpdatePayload{Role: RoleOperator})})
	waitRosterRole(t, op2, op2J.MemberID, RoleOperator, 5*time.Second)

	// op1 trying to take it now gets ROLE_TAKEN.
	op1.send(Envelope{T: MsgRoleUpdate, Payload: mustJSON(RoleUpdatePayload{Role: RoleOperator})})
	op1.waitErrorCode(ErrRoleTaken, 5*time.Second)

	// Host kicks the current operator: KICKED error + 4003 close + roster update.
	host.send(Envelope{T: MsgHostKick, Payload: mustJSON(KickPayload{MemberID: op2J.MemberID})})
	op2.waitErrorCode(ErrKicked, 5*time.Second)
	waitCloseCode(t, op2, 4003, 3*time.Second)
	waitRosterWithoutMember(t, host, op2J.MemberID, 5*time.Second)

	// Seat is free again; op1 can become operator.
	op1.send(Envelope{T: MsgRoleUpdate, Payload: mustJSON(RoleUpdatePayload{Role: RoleOperator})})
	waitRosterRole(t, op1, op1J.MemberID, RoleOperator, 5*time.Second)

	// Room still alive and host can ping.
	host.send(Envelope{T: MsgPing})
	host.waitType(MsgPong, 5*time.Second)
}

func TestMemberCap(t *testing.T) {
	e := newTestEnv(t, func(o *Options) { o.MaxMembers = 2 })
	_, cp := hostCreateWS(t, e, nil)
	_, j1 := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "P1")
	if len(j1.Members) != 2 {
		t.Fatalf("expected host+1, roster=%d", len(j1.Members))
	}
	p2 := dialTestWS(t, e.wsURL(), e.origin())
	p2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token, Role: RoleViewer, Name: "P2",
	})})
	p2.waitErrorCode(ErrRoomFull, 5*time.Second)
}

func TestFrameTooLargeRejected(t *testing.T) {
	e := newTestEnv(t, nil)
	host, _ := hostCreateWS(t, e, nil)
	host.collectFor(100 * time.Millisecond)

	big := make([]byte, MaxFrameBytes+128)
	for i := range big {
		big[i] = ' '
	}
	host.sendRaw(big)
	host.waitErrorCode(ErrTooLarge, 5*time.Second)
	waitCloseCode(t, host, 4002, 3*time.Second)
}

func TestOriginPolicy(t *testing.T) {
	e := newTestEnv(t, nil)

	// Cross-origin browser handshake is rejected with 403.
	c, resp, err := dialTestWSRaw(t, e.wsURL(), "http://evil.example.com")
	if err == nil {
		_ = c.Close()
		t.Fatal("cross-origin dial should fail")
	}
	if resp == nil || resp.StatusCode != httpStatusForbidden {
		t.Fatalf("cross-origin response=%v err=%v", resp, err)
	}

	// No Origin header (native/non-browser client) is allowed; token still
	// gates room access.
	c2, resp2, err := dialTestWSRaw(t, e.wsURL(), "")
	if err != nil {
		t.Fatalf("no-origin dial should succeed: %v resp=%v", err, resp2)
	}
	_ = c2.Close()

	// Direct checkOrigin table.
	req := httptest.NewRequest("GET", "/ws", nil)
	req.Host = "192.168.1.5:8080"
	req.Header.Set("Origin", "http://192.168.1.5:8080")
	if !e.srv.checkOrigin(req) {
		t.Fatal("same-origin should be allowed")
	}
	req.Header.Set("Origin", "http://evil.example.com")
	if e.srv.checkOrigin(req) {
		t.Fatal("cross-origin should be denied")
	}
	req.Header.Del("Origin")
	if !e.srv.checkOrigin(req) {
		t.Fatal("missing Origin should be allowed")
	}
}

const httpStatusForbidden = 403

func TestHostDisconnectGraceExpiry(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.HostGrace = 300 * time.Millisecond
		o.JanitorInterval = 50 * time.Millisecond
	})
	host, cp := hostCreateWS(t, e, nil)
	phone, _ := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "Watcher")
	phone.collectFor(150 * time.Millisecond)

	host.close() // host headset reloads / network drops

	pres := phone.waitType(MsgPresence, 5*time.Second)
	pp := payloadJSON[PresencePayload](t, pres)
	if pp.Online {
		t.Fatal("presence should report host offline")
	}
	if e.srv.Hub().Get(cp.Code) == nil {
		t.Fatal("room must be retained during the 60s-style grace window")
	}

	closed := phone.waitType(MsgRoomClosed, 5*time.Second)
	rc := payloadJSON[RoomClosedPayload](t, closed)
	if rc.Reason != CloseHostLeft {
		t.Fatalf("expiry close reason=%q", rc.Reason)
	}
	if e.srv.Hub().Get(cp.Code) != nil {
		t.Fatal("room should be destroyed after grace expires")
	}
	waitCloseCode(t, phone, websocket.CloseNormalClosure, 3*time.Second)
}

func TestHostResumeWithinGraceAndPhoneReconnect(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.HostGrace = 5 * time.Second
		o.JanitorInterval = 50 * time.Millisecond
	})
	host, cp := hostCreateWS(t, e, nil)
	phone, jp := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "P")
	phone.collectFor(100 * time.Millisecond)

	host.close()
	off := phone.waitType(MsgPresence, 5*time.Second)
	if payloadJSON[PresencePayload](t, off).Online {
		t.Fatal("expected host offline presence")
	}

	// Host reloads and resumes with the saved token.
	host2 := dialTestWS(t, e.wsURL(), e.origin())
	host2.send(Envelope{T: MsgHostResume, Payload: mustJSON(HostResumePayload{
		Code: cp.Code, Token: cp.Token, MemberID: cp.MemberID,
	})})
	rc := host2.waitType(MsgRoomCreated, 5*time.Second)
	rcp := payloadJSON[CreatedPayload](t, rc)
	if rcp.MemberID != cp.MemberID {
		t.Fatalf("resume restored %s want %s", rcp.MemberID, cp.MemberID)
	}
	on := phone.waitType(MsgPresence, 5*time.Second)
	if !payloadJSON[PresencePayload](t, on).Online {
		t.Fatal("phone should see host back online")
	}
	if e.srv.Hub().Get(cp.Code) == nil {
		t.Fatal("room must survive resume")
	}

	// Phone reconnect with its memberId + per-member token reuses the seat and
	// replaces the old connection.
	phone2 := dialTestWS(t, e.wsURL(), e.origin())
	phone2.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V: ProtocolVersion, Code: cp.Code, Token: cp.Token,
		Role: RoleViewer, Name: "P", Client: "web",
		MemberID: jp.MemberID, MemberToken: jp.MemberToken,
	})})
	j2 := phone2.waitType(MsgJoined, 5*time.Second)
	j2p := payloadJSON[JoinedPayload](t, j2)
	if j2p.MemberID != jp.MemberID {
		t.Fatalf("reconnect member %s != original %s", j2p.MemberID, jp.MemberID)
	}
	waitCloseCode(t, phone, websocket.CloseNormalClosure, 3*time.Second)
}

func TestPerConnectionMessageRate(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.MsgRate = 5
		o.MsgBurst = 5
	})
	host, _ := hostCreateWS(t, e, nil)
	host.collectFor(100 * time.Millisecond)

	for i := 0; i < 20; i++ {
		host.send(Envelope{T: MsgPing, Payload: mustJSON(map[string]int{"ts": i})})
	}
	msgs := host.collectFor(800 * time.Millisecond)
	limited := 0
	for _, en := range msgs {
		if en.T != MsgError {
			continue
		}
		var ep ErrorPayload
		if json.Unmarshal(en.Payload, &ep) == nil && ep.Code == ErrRateLimited {
			limited++
		}
	}
	if limited < 10 {
		t.Fatalf("expected >=10 RATE_LIMITED frames, got %d (total frames %d)", limited, len(msgs))
	}
}

func TestReactionAndChatLimitsAndValidation(t *testing.T) {
	e := newTestEnv(t, nil)
	host, cp := hostCreateWS(t, e, nil)
	viewer, _ := phoneJoinWS(t, e, cp.Code, cp.Token, RoleViewer, "V")
	host.collectFor(100 * time.Millisecond)
	viewer.collectFor(100 * time.Millisecond)

	// Reaction spacing: first goes through, second is rate limited.
	host.send(Envelope{T: MsgReaction, Payload: mustJSON(ReactionPayload{Emoji: "fire"})})
	first := viewer.waitType(MsgReaction, 5*time.Second)
	if p := payloadJSON[ReactionPayload](t, first); p.Emoji != "fire" || p.Name != "Host" {
		t.Fatalf("reaction wrong: %+v", p)
	}
	host.send(Envelope{T: MsgReaction, Payload: mustJSON(ReactionPayload{Emoji: "clap"})})
	host.waitErrorCode(ErrRateLimited, 5*time.Second)
	if extra := envsOfType(viewer.collectFor(300*time.Millisecond), MsgReaction); len(extra) != 0 {
		t.Fatal("rate-limited reaction must not fan out")
	}

	// Invalid emoji rejected.
	host.send(Envelope{T: MsgReaction, Payload: mustJSON(ReactionPayload{Emoji: "diamond"})})
	host.waitErrorCode(ErrBadRequest, 5*time.Second)

	// Chat: 3 per 10 s per member; the server stamps the authoritative name.
	for i := 0; i < 3; i++ {
		viewer.send(Envelope{T: MsgChat, Payload: mustJSON(ChatPayload{Text: "hello"})})
	}
	chats := waitNType(t, host, MsgChat, 3, 5*time.Second)
	for _, c := range chats {
		p := payloadJSON[ChatPayload](t, c)
		if p.Text != "hello" || p.Name != "V" {
			t.Fatalf("chat payload wrong: %+v", p)
		}
	}
	viewer.send(Envelope{T: MsgChat, Payload: mustJSON(ChatPayload{Text: "fourth"})})
	viewer.waitErrorCode(ErrRateLimited, 5*time.Second)

	// Overlong and empty chat rejected.
	viewer.send(Envelope{T: MsgChat, Payload: mustJSON(ChatPayload{Text: strings.Repeat("a", 65)})})
	viewer.waitErrorCode(ErrBadRequest, 5*time.Second)
	viewer.send(Envelope{T: MsgChat, Payload: mustJSON(ChatPayload{Text: "   "})})
	viewer.waitErrorCode(ErrBadRequest, 5*time.Second)
}

func TestUnknownAndPrematureMessages(t *testing.T) {
	e := newTestEnv(t, nil)
	c := dialTestWS(t, e.wsURL(), e.origin())

	c.send(Envelope{T: "totally.unknown"})
	ep := c.waitErrorCode(ErrBadRequest, 5*time.Second)
	if ep.Ref != "totally.unknown" {
		t.Fatalf("error ref should echo type, got %q", ep.Ref)
	}

	// Authenticated-only types before join are rejected.
	c.send(Envelope{T: MsgPing})
	c.waitErrorCode(ErrBadRequest, 5*time.Second)
}
