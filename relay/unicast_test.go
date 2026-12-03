package main

import (
	"encoding/json"
	"testing"
	"time"
)

// TestHostUnicastRouting verifies GDD §12.3 host→phone point-to-point messages
// (op.ack / state.full) are routed only to the named member and stamped with
// the room sequence, while non-host senders are rejected.
func TestHostUnicastRouting(t *testing.T) {
	e := newTestEnv(t, nil)
	host, created := hostCreateWS(t, e, nil)
	host.collectFor(100 * time.Millisecond)

	phone, joined := phoneJoinWS(t, e, created.Code, created.Token, RoleOperator, "OpPhone")
	phone.collectFor(100 * time.Millisecond)
	host.collectFor(100 * time.Millisecond)

	// Host sends an op.ack unicast to the operator.
	ackPayload := mustJSON(map[string]any{
		"roundId": "r1", "ok": false, "action": "pattern", "reason": "cooldown",
	})
	host.send(Envelope{T: MsgOpAck, To: joined.MemberID, Payload: ackPayload})
	ack := phone.waitType(MsgOpAck, 5*time.Second)
	if ack.From != created.MemberID {
		t.Fatalf("op.ack from=%q want host %q", ack.From, created.MemberID)
	}
	if ack.To != joined.MemberID {
		t.Fatalf("op.ack to=%q want %q", ack.To, joined.MemberID)
	}
	if ack.Seq == 0 {
		t.Fatal("op.ack should be stamped with a room seq")
	}
	var got map[string]any
	if err := json.Unmarshal(ack.Payload, &got); err != nil {
		t.Fatalf("ack payload: %v", err)
	}
	if got["reason"] != "cooldown" {
		t.Fatalf("ack payload not forwarded: %s", ack.Payload)
	}

	// Host sends state.full to the same phone.
	fullPayload := mustJSON(map[string]any{"roundId": "r1", "phase": "active", "score": 42})
	host.send(Envelope{T: MsgStateFull, To: joined.MemberID, Payload: fullPayload})
	full := phone.waitType(MsgStateFull, 5*time.Second)
	if full.To != joined.MemberID || full.From != created.MemberID {
		t.Fatalf("state.full routing wrong: from=%q to=%q", full.From, full.To)
	}

	// A unicast to an unknown member is rejected with BAD_REQUEST.
	host.send(Envelope{T: MsgOpAck, To: "p-deadbeef", Payload: ackPayload})
	host.waitErrorCode(ErrBadRequest, 5*time.Second)

	// A phone cannot send host-only unicast messages.
	phone.send(Envelope{T: MsgOpAck, To: created.MemberID, Payload: ackPayload})
	phone.waitErrorCode(ErrNotHost, 5*time.Second)
}
