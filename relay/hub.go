package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Options tunes the relay. Defaults match GDD §12.6; tests shrink thresholds
// and timeouts to exercise policies quickly.
type Options struct {
	// Listen address (used by main; tests drive httptest directly).
	Addr string

	// Static directories. Empty strings fall back to auto-detection in main.
	WebDir   string
	PhoneDir string
	AudioDir string

	// BaseURL overrides the advertised origin used in join URLs / QR content.
	BaseURL string

	// TLS (main only).
	TLSCert string
	TLSKey  string
	TLSAuto bool

	// Resource caps (GDD §12.6).
	MaxRooms   int
	MaxMembers int

	// Timing.
	HostGrace       time.Duration // host disconnect retention (default 60s)
	JanitorInterval time.Duration // room sweep tick
	AuthTimeout     time.Duration // first message deadline
	ReadTimeout     time.Duration // post-auth read deadline (pong resets)

	// IP-scoped limits.
	UpgradeRatePerMin int
	CreateRatePerHour int
	JoinFailMax       int
	JoinFailWindow    time.Duration
	JoinBanDuration   time.Duration
	// QRRatePerMin caps GET /qr.svg per source IP (QR rendering is cheap but
	// the endpoint must not be an unthrottled amplification target).
	QRRatePerMin int

	// Member retention after a connection drops. Offline phone members are
	// deleted after MemberOfflineGrace; an offline operator loses the exclusive
	// seat after OperatorSeatGrace so a waiting phone can take over.
	MemberOfflineGrace time.Duration
	OperatorSeatGrace  time.Duration

	// Per-connection / per-member limits.
	MsgRate        float64 // messages per second per connection
	MsgBurst       int
	ReactInterval  time.Duration
	ChatMax        int
	ChatWindow     time.Duration
	OpIntentRate   float64
	OpIntentBurst  int
	SendQueueSize  int
	SlowConsumerKB int
}

// DefaultOptions returns the GDD §12.6 production values.
func DefaultOptions() Options {
	return Options{
		MaxRooms:           200,
		MaxMembers:         12,
		HostGrace:          60 * time.Second,
		JanitorInterval:    2 * time.Second,
		AuthTimeout:        5 * time.Second,
		ReadTimeout:        70 * time.Second,
		UpgradeRatePerMin:  30,
		CreateRatePerHour:  10,
		JoinFailMax:        5,
		JoinFailWindow:     10 * time.Minute,
		JoinBanDuration:    10 * time.Minute,
		QRRatePerMin:       60,
		MemberOfflineGrace: 3 * time.Minute,
		OperatorSeatGrace:  5 * time.Second,
		MsgRate:            30,
		MsgBurst:           30,
		ReactInterval:      1200 * time.Millisecond,
		ChatMax:            3,
		ChatWindow:         10 * time.Second,
		OpIntentRate:       20,
		OpIntentBurst:      20,
		SendQueueSize:      256,
		SlowConsumerKB:     256,
	}
}

// memberColors is a restrained soft palette for roster/score cards.
var memberColors = []string{
	"#E5484D", "#F5A524", "#3E9BFF", "#30A46C",
	"#8E4EC6", "#E5489D", "#00A2C7", "#D6409F",
	"#F76B15", "#5EAD00", "#6E56CF", "#0E9384",
}

// Member is one connected-or-retained room participant.
type Member struct {
	ID        string
	Name      string
	Role      string
	Client    string
	Lang      string
	Color     string
	TurnIndex int
	Online    bool
	Conn      *Conn
	JoinedAt  time.Time

	// TokenHash binds MemberID to the random per-member credential issued in
	// the Joined payload. A reconnect presenting MemberID must present the
	// matching plaintext token. The pre-registered host member has a zero
	// hash and authenticates solely with the room token via host.resume.
	TokenHash [sha256.Size]byte
	// OfflineAt records when the current connection dropped; it is zero while
	// the member is online. The janitor uses it for retention/seat release.
	OfflineAt time.Time

	reactGate intervalGate
	chatWin   *windowCounter
	opBucket  *tokenBucket
}

// Room is the in-memory party room. No persistence: process exit drops it.
type Room struct {
	mu sync.RWMutex `json:"-"`

	Code         string
	tokenHash    [sha256.Size]byte
	PairCode     string
	Config       RoomConfig
	HostID       string
	Members      map[string]*Member
	Seq          uint64
	CreatedAt    time.Time
	LastHostSeen time.Time
	Phase        string
	RunnerID     string
	TurnOrder    []string
	Closed       bool
}

// CreatedRoom is the one-time creation result; Token is the plaintext room
// join/host token and is never stored or logged.
type CreatedRoom struct {
	Room  *Room
	Token string
}

// Hub owns the room map and all cross-room rate limiters.
type Hub struct {
	mu    sync.RWMutex
	rooms map[string]*Room
	opts  Options
	log   *log.Logger

	upgrades  *slidingLimiter
	creates   *slidingLimiter
	joinFails *joinFailTracker
	qr        *slidingLimiter

	stopCh   chan struct{}
	stopOnce sync.Once
}

// NewHub constructs the hub and starts the room janitor. Call Close on
// shutdown.
func NewHub(opts Options, logger *log.Logger) *Hub {
	if logger == nil {
		logger = log.New(log.Writer(), "", log.LstdFlags)
	}
	if opts.QRRatePerMin <= 0 {
		opts.QRRatePerMin = 60
	}
	if opts.MemberOfflineGrace <= 0 {
		opts.MemberOfflineGrace = 3 * time.Minute
	}
	if opts.OperatorSeatGrace <= 0 {
		opts.OperatorSeatGrace = 5 * time.Second
	}
	h := &Hub{
		rooms:     make(map[string]*Room),
		opts:      opts,
		log:       logger,
		upgrades:  newSlidingLimiter(time.Minute, opts.UpgradeRatePerMin),
		creates:   newSlidingLimiter(time.Hour, opts.CreateRatePerHour),
		joinFails: newJoinFailTracker(opts.JoinFailWindow, opts.JoinFailMax, opts.JoinBanDuration),
		qr:        newSlidingLimiter(time.Minute, opts.QRRatePerMin),
		stopCh:    make(chan struct{}),
	}
	go h.janitorLoop()
	return h
}

// Close stops the janitor and closes every room with room.closed/shutdown.
func (h *Hub) Close() {
	h.stopOnce.Do(func() { close(h.stopCh) })
	h.CloseAll(CloseShutdown)
}

// AllowUpgrade enforces the per-IP WS upgrade cap.
func (h *Hub) AllowUpgrade(ip string, now time.Time) bool {
	return h.upgrades.Allow(ip, now)
}

// AllowCreate enforces the per-IP room creation cap (HTTP and WS).
func (h *Hub) AllowCreate(ip string, now time.Time) bool {
	return h.creates.Allow(ip, now)
}

// AllowQR enforces the per-IP QR SVG endpoint cap.
func (h *Hub) AllowQR(ip string, now time.Time) bool {
	return h.qr.Allow(ip, now)
}

// JoinBanned reports the join-failure penalty state for ip.
func (h *Hub) JoinBanned(ip string, now time.Time) bool {
	return h.joinFails.Banned(ip, now)
}

// RecordJoinFailure records a failed join and reports whether a ban triggered.
func (h *Hub) RecordJoinFailure(ip string, now time.Time) bool {
	return h.joinFails.RecordFailure(ip, now)
}

// ResetJoinFailures clears failure state after a successful join.
func (h *Hub) ResetJoinFailures(ip string) { h.joinFails.Reset(ip) }

// RoomCount returns the current number of live rooms.
func (h *Hub) RoomCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.rooms)
}

// Get returns the room for code (case-insensitive) or nil.
func (h *Hub) Get(code string) *Room {
	code = normalizeCode(code)
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.rooms[code]
}

// CreateRoom allocates a code, token, pair code and the pre-registered host
// member. The host connection binds later via room.create (WS) or
// host.resume (after POST /api/room).
func (h *Hub) CreateRoom(cfg RoomConfig) (*CreatedRoom, error) {
	if err := cfg.Normalize(); err != nil {
		return nil, err
	}

	token := newRoomToken()
	now := time.Now()
	room := &Room{
		Config:       cfg,
		Members:      make(map[string]*Member),
		CreatedAt:    now,
		LastHostSeen: now,
		Phase:        "lobby",
	}
	room.tokenHash = hashToken(token)
	room.PairCode = newPairCode()

	hostID := newMemberID(RoleHost + "-")
	room.HostID = hostID
	room.Members[hostID] = &Member{
		ID:        hostID,
		Name:      "Host",
		Role:      RoleHost,
		Client:    "web",
		Lang:      cfg.Lang,
		Color:     memberColors[0],
		TurnIndex: 0,
		JoinedAt:  now,
		chatWin:   newWindowCounter(h.opts.ChatWindow, h.opts.ChatMax),
		opBucket:  newTokenBucket(h.opts.OpIntentRate, h.opts.OpIntentBurst),
	}

	h.mu.Lock()
	if h.opts.MaxRooms > 0 && len(h.rooms) >= h.opts.MaxRooms {
		h.mu.Unlock()
		return nil, &ProtocolError{Code: ErrRateLimited, Message: "room limit reached"}
	}
	code := ""
	for attempt := 0; attempt < 200; attempt++ {
		candidate := newRoomCode()
		if _, exists := h.rooms[candidate]; !exists {
			code = candidate
			break
		}
	}
	if code == "" {
		h.mu.Unlock()
		return nil, errors.New("could not allocate a unique room code")
	}
	room.Code = code
	h.rooms[code] = room
	h.mu.Unlock()

	h.log.Printf("room created code=%s host=%s config=%s", code, hostID, cfg.Difficulty)
	return &CreatedRoom{Room: room, Token: token}, nil
}

// CloseRoom removes a room from the hub, announces room.closed to every member
// and closes their connections. It is idempotent.
func (h *Hub) CloseRoom(room *Room, reason string) {
	h.mu.Lock()
	current, ok := h.rooms[room.Code]
	if !ok || current != room {
		h.mu.Unlock()
		return
	}
	delete(h.rooms, room.Code)
	h.mu.Unlock()

	room.mu.Lock()
	room.Closed = true
	conns := make([]*Conn, 0, len(room.Members))
	for _, m := range room.Members {
		if m.Conn != nil {
			conns = append(conns, m.Conn)
		}
	}
	room.mu.Unlock()

	room.broadcast(Envelope{
		T:       MsgRoomClosed,
		From:    "server",
		Payload: mustJSON(RoomClosedPayload{Reason: reason}),
	}, "")
	for _, c := range conns {
		c.enqueueClose(websocket.CloseNormalClosure, "room closed")
	}
	h.log.Printf("room closed code=%s reason=%s", room.Code, reason)
}

// CloseAll terminates every room (process shutdown).
func (h *Hub) CloseAll(reason string) {
	h.stopOnce.Do(func() { close(h.stopCh) })
	h.mu.RLock()
	rooms := make([]*Room, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.mu.RUnlock()
	for _, r := range rooms {
		h.CloseRoom(r, reason)
	}
}

// janitorLoop periodically enforces the Host 60 s retention window.
func (h *Hub) janitorLoop() {
	interval := h.opts.JanitorInterval
	if interval <= 0 {
		interval = 2 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-h.stopCh:
			return
		case now := <-ticker.C:
			h.sweep(now)
		}
	}
}

func (h *Hub) sweep(now time.Time) {
	// Bound the per-IP limiter/tracker maps even when no room activity runs.
	h.upgrades.Prune(now)
	h.creates.Prune(now)
	h.qr.Prune(now)
	h.joinFails.Prune(now)

	h.mu.RLock()
	rooms := make([]*Room, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.mu.RUnlock()

	for _, r := range rooms {
		r.mu.Lock()
		host := r.Members[r.HostID]
		hostExpired := host == nil || (!host.Online && now.Sub(r.LastHostSeen) > h.opts.HostGrace)
		reaped, seatReleased := r.reapOfflineMembersLocked(now, h.opts.MemberOfflineGrace, h.opts.OperatorSeatGrace)
		r.mu.Unlock()

		if hostExpired {
			h.CloseRoom(r, CloseHostLeft)
			continue
		}
		if len(reaped) > 0 || seatReleased {
			r.broadcastRoster()
			for _, id := range reaped {
				r.broadcastPresence(id, false)
			}
			h.log.Printf("janitor reaped offline members code=%s removed=%v operatorSeatReleased=%v",
				r.Code, reaped, seatReleased)
		}
	}
}

// reapOfflineMembersLocked applies the disconnected-member retention policy.
// Non-host members offline longer than memberGrace are deleted (their
// memberId/token no longer resolves; a returning phone starts a fresh seat).
// An offline operator past opGrace is downgraded to viewer so the exclusive
// operator seat can be taken by another phone; the original operator can
// re-take it on reconnect if it is free. Caller holds r.mu for writing.
func (r *Room) reapOfflineMembersLocked(now time.Time, memberGrace, opGrace time.Duration) (removed []string, seatReleased bool) {
	for id, m := range r.Members {
		if m == nil || m.Role == RoleHost || id == r.HostID {
			continue
		}
		if m.Online {
			continue
		}
		if m.OfflineAt.IsZero() {
			// Defensive: a member record without a disconnect timestamp is
			// treated as having just gone offline.
			m.OfflineAt = now
			continue
		}
		offlineFor := now.Sub(m.OfflineAt)
		if m.Role == RoleOperator && offlineFor > opGrace {
			m.Role = RoleViewer
			seatReleased = true
		}
		if offlineFor > memberGrace {
			delete(r.Members, id)
			removed = append(removed, id)
		}
	}
	return removed, seatReleased
}

// ---- room helpers -------------------------------------------------------

func normalizeCode(code string) string {
	return strings.ToUpper(strings.TrimSpace(code))
}

// nextSeqLocked advances and returns the room sequence. Caller holds r.mu.
func (r *Room) nextSeqLocked() uint64 {
	r.Seq++
	return r.Seq
}

// broadcast stamps the next room seq and fans the envelope out to every
// member except exceptID (client broadcasts do not loop back to sender).
// The same seq is used for all copies of one logical event.
func (r *Room) broadcast(env Envelope, exceptID string) {
	r.mu.Lock()
	env.Seq = r.nextSeqLocked()
	env.Room = r.Code
	targets := make([]*Conn, 0, len(r.Members))
	for _, m := range r.Members {
		if m.ID == exceptID || m.Conn == nil {
			continue
		}
		targets = append(targets, m.Conn)
	}
	r.mu.Unlock()

	data, err := json.Marshal(env)
	if err != nil {
		return
	}
	for _, c := range targets {
		c.enqueueData(data)
	}
}

// sendTo stamps the next room seq and delivers to one member.
func (r *Room) sendTo(m *Member, env Envelope) bool {
	if m == nil {
		return false
	}
	r.mu.Lock()
	env.Seq = r.nextSeqLocked()
	env.Room = r.Code
	c := m.Conn
	r.mu.Unlock()
	if c == nil {
		return false
	}
	data, err := json.Marshal(env)
	if err != nil {
		return false
	}
	return c.enqueueData(data)
}

// rosterPayload builds the roster snapshot; caller may hold or not hold the
// lock (it takes it itself via rosterSnapshot).
func (r *Room) rosterSnapshot() RosterPayload {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.rosterLocked()
}

// rosterLocked builds the roster; caller holds r.mu (read or write).
func (r *Room) rosterLocked() RosterPayload {
	members := make([]MemberInfo, 0, len(r.Members))
	for _, m := range r.Members {
		members = append(members, MemberInfo{
			ID:        m.ID,
			Name:      m.Name,
			Role:      m.Role,
			Client:    m.Client,
			Lang:      m.Lang,
			Online:    m.Online,
			TurnIndex: m.TurnIndex,
			Color:     m.Color,
		})
	}
	sort.SliceStable(members, func(i, j int) bool {
		if members[i].TurnIndex != members[j].TurnIndex {
			return members[i].TurnIndex < members[j].TurnIndex
		}
		return members[i].ID < members[j].ID
	})
	return RosterPayload{
		HostID:   r.HostID,
		Phase:    r.Phase,
		RunnerID: r.RunnerID,
		Members:  members,
	}
}

func (r *Room) broadcastRoster() {
	r.broadcast(Envelope{T: MsgRoster, From: "server", Payload: mustJSON(r.rosterSnapshot())}, "")
}

func (r *Room) broadcastPresence(memberID string, online bool) {
	r.broadcast(Envelope{
		T:       MsgPresence,
		From:    "server",
		Payload: mustJSON(PresencePayload{MemberID: memberID, Online: online}),
	}, "")
}

// hostMember returns the host member record.
func (r *Room) hostMember() *Member {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.Members[r.HostID]
}

// hostConn returns the host's currently bound connection (or nil) under the
// room lock, so callers do not read Member.Conn concurrently with disconnect
// cleanup or host resume rebinding.
func (r *Room) hostConn() *Conn {
	r.mu.RLock()
	defer r.mu.RUnlock()
	h := r.Members[r.HostID]
	if h == nil {
		return nil
	}
	return h.Conn
}

// isHostMember reports whether m is the room's host record. The role field is
// read under the room lock because role updates and the janitor mutate roles.
func (r *Room) isHostMember(m *Member) bool {
	if m == nil {
		return false
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	return m.ID == r.HostID && m.Role == RoleHost
}

// roleOf returns the member's current role under the room lock.
func (r *Room) roleOf(m *Member) string {
	if m == nil {
		return ""
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	return m.Role
}

// nextTurnIndexLocked returns a fresh turn order position. Caller holds r.mu.
func (r *Room) nextTurnIndexLocked() int {
	next := 0
	for _, m := range r.Members {
		if m.TurnIndex >= next {
			next = m.TurnIndex + 1
		}
	}
	return next
}

// operatorLocked returns the current operator member or nil. Caller holds
// r.mu.
func (r *Room) operatorLocked() *Member {
	for _, m := range r.Members {
		if m.Role == RoleOperator {
			return m
		}
	}
	return nil
}

// ---- credential generation ----------------------------------------------

func randomIntn(max int) int {
	n, err := rand.Int(rand.Reader, big.NewInt(int64(max)))
	if err != nil {
		// crypto/rand failure is catastrophic for the process; fall back to
		// a deterministic-ish value rather than panicking in a handler.
		return int(time.Now().UnixNano() % int64(max))
	}
	return int(n.Int64())
}

func newRoomCode() string {
	b := make([]byte, 4)
	for i := range b {
		b[i] = roomCodeAlphabet[randomIntn(len(roomCodeAlphabet))]
	}
	return string(b)
}

func newMemberID(prefix string) string {
	b := make([]byte, 4)
	for i := range b {
		b[i] = memberIDAlphabet[randomIntn(len(memberIDAlphabet))]
	}
	return prefix + string(b)
}

// rawBase32 is unpadded RFC 4648 base32 (16 random bytes → 26 chars).
// Go 1.27 replaced the RawStdEncoding convenience var with WithPadding.
var rawBase32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// newRoomToken returns 16 random bytes encoded as unpadded base32 (26 chars).
func newRoomToken() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// Extremely unlikely; fail loudly rather than issue a weak token.
		panic(fmt.Sprintf("crypto/rand unavailable: %v", err))
	}
	return rawBase32.EncodeToString(b)
}

// newPairCode returns a 6-digit decimal pairing code (leading zero possible).
func newPairCode() string {
	return fmt.Sprintf("%06d", randomIntn(1_000_000))
}

func hashToken(token string) [sha256.Size]byte {
	return sha256.Sum256([]byte(token))
}

// tokenMatches reports whether the presented token matches the stored hash.
func tokenMatches(stored [sha256.Size]byte, presented string) bool {
	if presented == "" {
		return false
	}
	got := sha256.Sum256([]byte(presented))
	return subtle.ConstantTimeCompare(got[:], stored[:]) == 1
}

// pairCodeMatches compares the 6-digit pairing code in constant time.
func pairCodeMatches(stored, presented string) bool {
	if presented == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(stored), []byte(presented)) == 1
}
