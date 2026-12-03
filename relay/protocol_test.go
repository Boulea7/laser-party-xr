package main

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestRoomCodeFormatAndUniqueness(t *testing.T) {
	seen := make(map[string]bool)
	pat := regexp.MustCompile(`^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$`)
	for i := 0; i < 2000; i++ {
		code := newRoomCode()
		if !pat.MatchString(code) {
			t.Fatalf("code %q violates alphabet", code)
		}
		// No ambiguous characters.
		for _, r := range code {
			if strings.ContainsRune("IO01", r) {
				t.Fatalf("code %q contains ambiguous rune %q", code, r)
			}
		}
		if seen[code] {
			// Collisions are possible across 2000 draws in a ~1M space but
			// extremely unlikely; the hub retries anyway.
			t.Logf("duplicate code drawn: %s", code)
		}
		seen[code] = true
	}
	if len(seen) < 1990 {
		t.Fatalf("expected near-unique codes, got %d unique of 2000", len(seen))
	}
	if !validateRoomCode("K7QM") || !validateRoomCode("k7qm") {
		t.Fatal("validateRoomCode should accept K7QM and lowercase")
	}
	if validateRoomCode("K7O0") || validateRoomCode("AB1I") || validateRoomCode("ABC") || validateRoomCode("ABCDE") {
		t.Fatal("validateRoomCode should reject ambiguous/wrong-length codes")
	}
}

func TestMemberIDsAndToken(t *testing.T) {
	host := newMemberID(RoleHost + "-")
	if !regexp.MustCompile(`^host-[0-9a-f]{4}$`).MatchString(host) {
		t.Fatalf("bad host id %q", host)
	}
	phone := newMemberID("p-")
	if !regexp.MustCompile(`^p-[0-9a-f]{4}$`).MatchString(phone) {
		t.Fatalf("bad phone id %q", phone)
	}

	tok := newRoomToken()
	if len(tok) != 26 {
		t.Fatalf("token length = %d, want 26 (16 bytes unpadded base32)", len(tok))
	}
	if !regexp.MustCompile(`^[A-Z2-7]{26}$`).MatchString(tok) {
		t.Fatalf("token %q not unpadded base32", tok)
	}
	tok2 := newRoomToken()
	if tok == tok2 {
		t.Fatal("two tokens must differ")
	}

	pair := newPairCode()
	if !regexp.MustCompile(`^[0-9]{6}$`).MatchString(pair) {
		t.Fatalf("pair code %q not 6 digits", pair)
	}

	hash := hashToken(tok)
	if !tokenMatches(hash, tok) {
		t.Fatal("token should match its hash")
	}
	if tokenMatches(hash, tok2) {
		t.Fatal("different token must not match")
	}
	if tokenMatches(hash, "") {
		t.Fatal("empty token must not match")
	}
	if !pairCodeMatches(pair, pair) {
		t.Fatal("pair code should match itself")
	}
	if pairCodeMatches(pair, "000000") && pair != "000000" {
		t.Fatal("wrong pair code matched")
	}
}

func TestConfigNormalizeDefaultsAndClamps(t *testing.T) {
	c := RoomConfig{}
	if err := c.Normalize(); err != nil {
		t.Fatal(err)
	}
	if c.Difficulty != "party" || c.Duration != 75 || c.DurationMs != 75000 || c.Lang != "zh" || c.TurnsPerPlayer != 1 {
		t.Fatalf("defaults wrong: %+v", c)
	}

	easy := RoomConfig{Difficulty: "easy"}
	_ = easy.Normalize()
	if easy.Duration != 60 {
		t.Fatalf("easy default duration = %d want 60", easy.Duration)
	}
	hard := RoomConfig{Difficulty: "hard"}
	_ = hard.Normalize()
	if hard.Duration != 90 {
		t.Fatalf("hard default duration = %d want 90", hard.Duration)
	}

	// durationMs alias wins.
	ms := RoomConfig{DurationMs: 123000}
	_ = ms.Normalize()
	if ms.Duration != 123 || ms.DurationMs != 123000 {
		t.Fatalf("durationMs alias wrong: %+v", ms)
	}

	// Clamps.
	clamp := RoomConfig{Duration: 5, TurnsPerPlayer: 9}
	_ = clamp.Normalize()
	if clamp.Duration != 30 || clamp.TurnsPerPlayer != 3 {
		t.Fatalf("clamp wrong: %+v", clamp)
	}
	clamp2 := RoomConfig{Duration: 9999}
	_ = clamp2.Normalize()
	if clamp2.Duration != 600 {
		t.Fatalf("duration clamp = %d want 600", clamp2.Duration)
	}

	// Bad enum rejected.
	bad := RoomConfig{Difficulty: "insane"}
	if err := bad.Normalize(); err == nil {
		t.Fatal("invalid difficulty should error")
	}
	// Bad lang falls back to zh.
	badLang := RoomConfig{Lang: "fr"}
	_ = badLang.Normalize()
	if badLang.Lang != "zh" {
		t.Fatalf("bad lang should fall back to zh, got %q", badLang.Lang)
	}
}

func TestSanitizeName(t *testing.T) {
	if got := sanitizeName("  小明  ", "Player"); got != "小明" {
		t.Fatalf("trim name = %q", got)
	}
	if got := sanitizeName("", "Player A"); got != "Player A" {
		t.Fatalf("empty name fallback = %q", got)
	}
	if got := sanitizeName("a\x00b", "x"); got != "ab" {
		t.Fatalf("control chars stripped = %q", got)
	}
	long := strings.Repeat("玩", 40)
	got := sanitizeName(long, "x")
	if len([]rune(got)) != 24 {
		t.Fatalf("name rune cap = %d want 24", len([]rune(got)))
	}
}

func TestEnvelopeJSONRoundTrip(t *testing.T) {
	env := Envelope{
		T:    MsgState,
		Room: "K7QM",
		From: "host-8f31",
		Seq:  1042,
		To:   "p-22ab",
		Payload: mustJSON(map[string]any{
			"phase": "active", "score": 1200,
		}),
	}
	b, err := json.Marshal(env)
	if err != nil {
		t.Fatal(err)
	}
	var back Envelope
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	if back.T != MsgState || back.Room != "K7QM" || back.From != "host-8f31" || back.Seq != 1042 || back.To != "p-22ab" {
		t.Fatalf("round trip mismatch: %+v", back)
	}
	var p map[string]any
	if err := json.Unmarshal(back.Payload, &p); err != nil {
		t.Fatal(err)
	}
	if p["phase"] != "active" || p["score"] != float64(1200) {
		t.Fatalf("payload mismatch: %v", p)
	}

	// Client envelopes omit seq; omitempty keeps the wire small.
	client := Envelope{T: MsgPing, Payload: mustJSON(map[string]int{"ts": 1})}
	cb, _ := json.Marshal(client)
	if strings.Contains(string(cb), `"seq"`) {
		t.Fatalf("zero seq should be omitted: %s", cb)
	}
}

func TestKnownMessageTypes(t *testing.T) {
	for _, typ := range []string{MsgRoomCreate, MsgJoin, MsgRoomCreated, MsgJoined, MsgError,
		MsgRoster, MsgPresence, MsgLobbyConfig, MsgRoundStart, MsgState, MsgSyncRequest,
		MsgStateFull, MsgEvent, MsgOpIntent, MsgOpAck, MsgReaction, MsgChat, MsgHostKick,
		MsgHostClose, MsgPing, MsgPong, MsgRoomClosed, MsgHostResume, MsgRoleUpdate} {
		if !knownMessageType(typ) {
			t.Errorf("known type %q rejected", typ)
		}
	}
	if knownMessageType("rmt.hack") || knownMessageType("") {
		t.Fatal("unknown/empty type must not be known")
	}
}

func TestTokenBucket(t *testing.T) {
	b := newTokenBucket(10, 3) // 10/s, burst 3
	now := time.Unix(1000, 0)
	for i := 0; i < 3; i++ {
		if !b.Allow(now) {
			t.Fatalf("burst token %d should be allowed", i)
		}
	}
	if b.Allow(now) {
		t.Fatal("4th immediate request should be denied")
	}
	// After 200 ms, 2 tokens replenished (cap burst 3).
	later := now.Add(200 * time.Millisecond)
	allowed := 0
	for i := 0; i < 3; i++ {
		if b.Allow(later) {
			allowed++
		}
	}
	if allowed != 2 {
		t.Fatalf("expected 2 replenished tokens, got %d", allowed)
	}
}

func TestSlidingLimiter(t *testing.T) {
	l := newSlidingLimiter(time.Minute, 2)
	now := time.Unix(1000, 0)
	if !l.Allow("1.1.1.1", now) || !l.Allow("1.1.1.1", now.Add(time.Second)) {
		t.Fatal("first two should pass")
	}
	if l.Allow("1.1.1.1", now.Add(2*time.Second)) {
		t.Fatal("third within window should be denied")
	}
	// Different key independent.
	if !l.Allow("2.2.2.2", now.Add(2*time.Second)) {
		t.Fatal("other IP should be independent")
	}
	// After window slides, allowed again.
	if !l.Allow("1.1.1.1", now.Add(61*time.Second)) {
		t.Fatal("after window expiry should allow")
	}
}

func TestJoinFailTracker(t *testing.T) {
	tr := newJoinFailTracker(10*time.Minute, 3, 10*time.Minute)
	now := time.Unix(2000, 0)
	if tr.Banned("ip", now) {
		t.Fatal("should not be banned initially")
	}
	if tr.RecordFailure("ip", now) {
		t.Fatal("1st failure should not ban")
	}
	if tr.RecordFailure("ip", now.Add(time.Second)) {
		t.Fatal("2nd failure should not ban")
	}
	if !tr.RecordFailure("ip", now.Add(2*time.Second)) {
		t.Fatal("3rd failure should trigger ban")
	}
	if !tr.Banned("ip", now.Add(3*time.Second)) {
		t.Fatal("should be banned immediately after threshold")
	}
	if tr.Banned("ip", now.Add(11*time.Minute)) {
		t.Fatal("ban should expire after 10 minutes")
	}
	// Reset clears state.
	tr.RecordFailure("other", now)
	tr.Reset("other")
	if tr.Banned("other", now) {
		t.Fatal("reset should clear ban state")
	}
}

func TestIntervalGateAndWindowCounter(t *testing.T) {
	g := &intervalGate{}
	now := time.Unix(3000, 0)
	if !g.Allow(now, 1200*time.Millisecond) {
		t.Fatal("first reaction allowed")
	}
	if g.Allow(now.Add(1*time.Second), 1200*time.Millisecond) {
		t.Fatal("reaction within 1.2s denied")
	}
	if !g.Allow(now.Add(1201*time.Millisecond), 1200*time.Millisecond) {
		t.Fatal("reaction after interval allowed")
	}

	c := newWindowCounter(10*time.Second, 3)
	base := time.Unix(4000, 0)
	for i := 0; i < 3; i++ {
		if !c.Allow(base.Add(time.Duration(i) * time.Second)) {
			t.Fatalf("chat %d allowed", i)
		}
	}
	if c.Allow(base.Add(4 * time.Second)) {
		t.Fatal("4th chat in window denied")
	}
	if !c.Allow(base.Add(11 * time.Second)) {
		t.Fatal("chat after window allowed")
	}
}
