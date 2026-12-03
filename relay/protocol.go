// Package main implements the Laser Party room relay: a single Go binary that
// serves the headset web app and the phone PWA and forwards JSON envelopes
// between WebSocket clients inside one party room.
//
// The relay is deliberately dumb about game semantics: it authenticates room
// membership, routes envelopes, stamps per-room sequence numbers, enforces
// frame sizes and rate limits, and maintains the in-memory member/role table.
// The headset (web/) is the authoritative game client; the phone only sends
// intents. No state is persisted.
package main

import (
	"encoding/json"
	"regexp"
	"strings"
)

// Version is the relay build version reported by /healthz and startup logs.
const Version = "0.1.0"

// ProtocolVersion is the envelope/payload protocol major version. The phone
// join payload carries "v":1.
const ProtocolVersion = 1

// Frame limits from GDD §12.6.
const (
	// MaxFrameBytes is the maximum accepted JSON text frame (whole envelope).
	MaxFrameBytes = 8192
	// HardReadLimit is the transport-level cap; frames above it are rejected
	// as TOO_LARGE before the application limit is enforced.
	HardReadLimit = 64 << 10 // 64 KiB
)

// Message types (GDD §12.3).
const (
	MsgRoomCreate  = "room.create"  // C→S (Host): create a room over WS
	MsgRoomCreated = "room.created" // S→Host: creation/resume result
	MsgJoin        = "join"         // C→S (Phone): join with code + token/pair code
	MsgJoined      = "joined"       // S→Phone: full join snapshot
	MsgError       = "error"        // S→C: typed error
	MsgRoster      = "roster"       // S→All: member/role table
	MsgPresence    = "presence"     // S→All: lightweight online change
	MsgLobbyConfig = "lobby.config" // H→All: config + turn order
	MsgRoundStart  = "round.start"  // H→All
	MsgState       = "state"        // H→All: 10–15 Hz snapshot
	MsgSyncRequest = "sync.request" // P→H: request full snapshot
	MsgStateFull   = "state.full"   // H→P (unicast)
	MsgEvent       = "event"        // H→All
	MsgOpIntent    = "op.intent"    // P→H: operator intent
	MsgOpAck       = "op.ack"       // H→P (unicast)
	MsgReaction    = "reaction"     // All→All
	MsgChat        = "chat"         // All→All
	MsgHostKick    = "host.kick"    // H→S
	MsgHostClose   = "host.close"   // H→S
	MsgPing        = "ping"         // C↔S
	MsgPong        = "pong"         // C↔S
	MsgRoomClosed  = "room.closed"  // S→All
	MsgHostResume  = "host.resume"  // C→S (Host reconnect after reload)
	MsgRoleUpdate  = "role.update"  // C→S: self role switch/release (v1 extension)
)

// Error codes (GDD §12.7). FORBIDDEN is a relay-side extension for role
// violations that do not map to a dedicated table code; unknown codes fall
// back to the client's generic error string.
const (
	ErrBadRequest      = "BAD_REQUEST"
	ErrRoomNotFound    = "ROOM_NOT_FOUND"
	ErrBadToken        = "BAD_TOKEN"
	ErrProtocolVersion = "PROTOCOL_VERSION"
	ErrRoleTaken       = "ROLE_TAKEN"
	ErrRoomFull        = "ROOM_FULL"
	ErrRateLimited     = "RATE_LIMITED"
	ErrNotHost         = "NOT_HOST"
	ErrBadState        = "BAD_STATE"
	ErrTooLarge        = "TOO_LARGE"
	ErrKicked          = "KICKED"
	ErrRoomClosed      = "ROOM_CLOSED"
	ErrForbidden       = "FORBIDDEN"
)

// Roles.
const (
	RoleHost     = "host"
	RoleOperator = "operator"
	RoleViewer   = "viewer"
)

// Room closure reasons (room.closed payload).
const (
	CloseHostLeft = "host-left"
	CloseIdle     = "idle"
	CloseShutdown = "shutdown"
)

// roomCodeAlphabet excludes easily confused characters I/O/0/1 (GDD §12.4).
const roomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// memberIDAlphabet is hex-ish to match the GDD examples host-8f31 / p-22ab.
const memberIDAlphabet = "0123456789abcdef"

var (
	roomCodePattern  = regexp.MustCompile(`^[A-HJ-NP-Z2-9]{4}$`)
	pairCodePattern  = regexp.MustCompile(`^[0-9]{6}$`)
	patternIDPattern = regexp.MustCompile(`^P(0[1-9]|1[0-6])$`)
	emojiAllowlist   = map[string]bool{
		"clap": true, "gasp": true, "fire": true,
		"tada": true, "heart": true, "cheer": true,
	}
	validClients = map[string]bool{"ios": true, "android": true, "web": true}
	validDiffs   = map[string]bool{"easy": true, "party": true, "hard": true}
	validLangs   = map[string]bool{"zh": true, "en": true}
	validActions = map[string]bool{
		"pattern": true, "sweep": true, "slowmo": true,
		"phase": true, "flip": true, "tilt": true,
	}
	validEventKinds = map[string]bool{
		"count": true, "go": true, "warn": true, "wave": true,
		"hit": true, "near": true, "close": true, "combo": true,
		"wave-clear": true, "slowmo": true, "round-end": true, "summary": true,
	}
)

// Envelope is the unified JSON frame (GDD §12.2). Clients leave Seq at zero;
// the relay stamps the room sequence on every outbound frame.
type Envelope struct {
	T       string          `json:"t"`
	Room    string          `json:"room,omitempty"`
	From    string          `json:"from,omitempty"`
	Seq     uint64          `json:"seq,omitempty"`
	To      string          `json:"to,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

// ErrorPayload is the payload of an "error" envelope.
type ErrorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message,omitempty"`
	Ref     string `json:"ref,omitempty"`
}

// RoomConfig is the lobby configuration shared by create/joined/lobby.config.
// Duration is expressed in seconds (60/75/90); DurationMs is accepted on
// input as an alias and always echoed back normalized.
type RoomConfig struct {
	Difficulty     string `json:"difficulty"`
	Duration       int    `json:"duration"`
	DurationMs     int    `json:"durationMs,omitempty"`
	Seated         bool   `json:"seated"`
	AutoDirector   bool   `json:"autoDirector"`
	Lang           string `json:"lang"`
	Progressive    bool   `json:"progressive"`
	AllPatterns    bool   `json:"allPatterns"`
	TurnsPerPlayer int    `json:"turnsPerPlayer"`
}

// Normalize validates and fills defaults. It returns an error for enum values
// that are present but unsupported; numeric ranges are clamped.
func (c *RoomConfig) Normalize() error {
	c.Difficulty = strings.ToLower(strings.TrimSpace(c.Difficulty))
	if c.Difficulty == "" {
		c.Difficulty = "party"
	}
	if !validDiffs[c.Difficulty] {
		return &ProtocolError{Code: ErrBadRequest, Message: "difficulty must be easy, party or hard"}
	}

	// durationMs takes precedence when explicitly supplied.
	if c.DurationMs > 0 {
		c.Duration = c.DurationMs / 1000
	}
	if c.Duration == 0 {
		switch c.Difficulty {
		case "easy":
			c.Duration = 60
		case "hard":
			c.Duration = 90
		default:
			c.Duration = 75
		}
	}
	if c.Duration < 30 {
		c.Duration = 30
	}
	if c.Duration > 600 {
		c.Duration = 600
	}
	c.DurationMs = c.Duration * 1000

	c.Lang = strings.ToLower(strings.TrimSpace(c.Lang))
	if c.Lang == "" {
		c.Lang = "zh"
	}
	if !validLangs[c.Lang] {
		c.Lang = "zh"
	}

	if c.TurnsPerPlayer == 0 {
		c.TurnsPerPlayer = 1
	}
	if c.TurnsPerPlayer < 1 {
		c.TurnsPerPlayer = 1
	}
	if c.TurnsPerPlayer > 3 {
		c.TurnsPerPlayer = 3
	}
	return nil
}

// JoinPayload is the "join" message payload (GDD §12.3).
type JoinPayload struct {
	V        int    `json:"v"`
	Code     string `json:"code"`
	Token    string `json:"token"`
	PairCode string `json:"pairCode"`
	Role     string `json:"role"`
	Name     string `json:"name"`
	Lang     string `json:"lang"`
	Client   string `json:"client"`
	// MemberID is an optional reconnect hint: a phone that already holds its
	// member id reuses the seat/nickname instead of creating a new member.
	MemberID string `json:"memberId"`
	// MemberToken is the per-member credential issued in Joined. Whenever
	// MemberID is presented on (re)join it must match the stored hash, so a
	// room credential holder cannot reuse another member's id (notably the
	// host id). The host itself authenticates with the room token via
	// host.resume and never uses a member token.
	MemberToken string `json:"memberToken,omitempty"`
}

// HostResumePayload is the "host.resume" payload (GDD §12.5).
type HostResumePayload struct {
	Code     string `json:"code"`
	Token    string `json:"token"`
	MemberID string `json:"memberId"`
}

// ReactionPayload is the "reaction" payload.
type ReactionPayload struct {
	Emoji string `json:"emoji"`
	Name  string `json:"name,omitempty"`
}

// ChatPayload is the "chat" payload; Text is capped at 64 runes.
type ChatPayload struct {
	Text string `json:"text"`
	Name string `json:"name,omitempty"`
}

// KickPayload is the "host.kick" payload.
type KickPayload struct {
	MemberID string `json:"memberId"`
}

// RoleUpdatePayload is the "role.update" payload.
type RoleUpdatePayload struct {
	Role string `json:"role"`
}

// OpIntentPayload is the "op.intent" payload; the relay only validates the
// envelope-level fields and action whitelist, game fairness stays in Host.
type OpIntentPayload struct {
	RoundID   string  `json:"roundId"`
	Action    string  `json:"action"`
	PatternID string  `json:"patternId,omitempty"`
	Bias      float64 `json:"bias,omitempty"`
	Rate      float64 `json:"rate,omitempty"`
	Dir       string  `json:"dir,omitempty"`
	Preset    string  `json:"preset,omitempty"`
}

// LobbyConfigPayload is the "lobby.config" payload.
type LobbyConfigPayload struct {
	Config    RoomConfig `json:"config"`
	TurnOrder []string   `json:"turnOrder"`
}

// MemberInfo is one roster entry (GDD §12.3 roster).
type MemberInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Client    string `json:"client,omitempty"`
	Lang      string `json:"lang,omitempty"`
	Online    bool   `json:"online"`
	TurnIndex int    `json:"turnIndex"`
	Color     string `json:"color,omitempty"`
}

// RosterPayload is the "roster" / "joined" snapshot body.
type RosterPayload struct {
	HostID   string       `json:"hostId"`
	Phase    string       `json:"phase"`
	RunnerID string       `json:"runnerId,omitempty"`
	Members  []MemberInfo `json:"members"`
}

// CreatedPayload is the "room.created" payload returned by room.create and
// host.resume.
type CreatedPayload struct {
	Code     string     `json:"code"`
	Token    string     `json:"token"`
	MemberID string     `json:"memberId"`
	PairCode string     `json:"pairCode,omitempty"`
	URLs     []string   `json:"urls"`
	Config   RoomConfig `json:"config"`
}

// JoinedPayload wraps RosterPayload with the joining member's identity.
type JoinedPayload struct {
	MemberID    string `json:"memberId"`
	MemberToken string `json:"memberToken,omitempty"`
	Code        string `json:"code"`
	Role        string `json:"role"`
	RosterPayload
}

// RoomClosedPayload is the "room.closed" payload.
type RoomClosedPayload struct {
	Reason string `json:"reason"`
}

// PresencePayload is the "presence" payload.
type PresencePayload struct {
	MemberID string `json:"memberId"`
	Online   bool   `json:"online"`
}

// ProtocolError carries a typed error code for client responses.
type ProtocolError struct {
	Code    string
	Message string
}

func (e *ProtocolError) Error() string { return e.Code + ": " + e.Message }

// validateRoomCode reports whether code uses the 4-letter unambiguous alphabet.
func validateRoomCode(code string) bool {
	return roomCodePattern.MatchString(strings.ToUpper(strings.TrimSpace(code)))
}

// sanitizeName trims and bounds a display name (max 24 runes) and strips
// control characters. Empty input yields the fallback.
func sanitizeName(name, fallback string) string {
	name = strings.TrimSpace(name)
	var b strings.Builder
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
		if b.Len() > 72 { // 24 runes worst case at 3 bytes each
			break
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return fallback
	}
	runes := []rune(out)
	if len(runes) > 24 {
		out = string(runes[:24])
	}
	return out
}

// truncateRunes bounds a string by rune count.
func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// knownMessageType reports whether t is a protocol message the relay handles
// or forwards. Unknown types get an error and are never routed.
func knownMessageType(t string) bool {
	switch t {
	case MsgRoomCreate, MsgRoomCreated, MsgJoin, MsgJoined, MsgError,
		MsgRoster, MsgPresence, MsgLobbyConfig, MsgRoundStart, MsgState,
		MsgSyncRequest, MsgStateFull, MsgEvent, MsgOpIntent, MsgOpAck,
		MsgReaction, MsgChat, MsgHostKick, MsgHostClose, MsgPing, MsgPong,
		MsgRoomClosed, MsgHostResume, MsgRoleUpdate:
		return true
	default:
		return false
	}
}

// mustJSON marshals v or panics; used only for static test/response payloads
// where the shapes are known.
func mustJSON(v any) json.RawMessage {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}
