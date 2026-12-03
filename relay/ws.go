package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// Application-defined WebSocket close codes in the private 4000–4999 range.
const (
	closeCodeFrameTooLarge = 4002
	closeCodeKicked        = 4003
)

// writeItem is one queued outbound frame. A zero closeCode means a data
// frame; a nonzero closeCode asks the write pump to emit a close frame after
// any already-queued data and then stop.
type writeItem struct {
	data        []byte
	closeCode   int
	closeReason string
}

// Conn is one WebSocket connection. Before authentication c.room/c.member are
// nil and only room.create/join/host.resume are accepted.
type Conn struct {
	ws     *websocket.Conn
	server *Server

	remoteIP string
	baseURL  string // advertised origin captured from the upgrade request

	room   *Room
	member *Member
	authed bool

	send         chan writeItem
	done         chan struct{}
	teardownOnce sync.Once
	closed       atomic.Bool
	closeQueued  atomic.Bool

	msgBucket   *tokenBucket
	queuedBytes atomic.Int64
}

// handleWS upgrades the connection and runs the read/write pumps.
func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	ip := remoteIP(r)
	now := time.Now()
	if !s.hub.AllowUpgrade(ip, now) {
		writeJSONError(w, 429, ErrorPayload{Code: ErrRateLimited, Message: "too many connection attempts"})
		return
	}
	if !s.checkOrigin(r) {
		s.log.Printf("ws origin rejected ip=%s origin=%q", ip, r.Header.Get("Origin"))
		writeJSONError(w, 403, ErrorPayload{Code: ErrForbidden, Message: "origin not allowed"})
		return
	}

	upgrader := websocket.Upgrader{
		ReadBufferSize:   4096,
		WriteBufferSize:  4096,
		HandshakeTimeout: 10 * time.Second,
		CheckOrigin:      s.checkOrigin,
	}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		// Upgrade already wrote the HTTP error response.
		return
	}

	c := &Conn{
		ws:        ws,
		server:    s,
		remoteIP:  ip,
		baseURL:   s.advertisedBase(r),
		send:      make(chan writeItem, s.opts.SendQueueSize),
		done:      make(chan struct{}),
		msgBucket: newTokenBucket(s.opts.MsgRate, s.opts.MsgBurst),
	}
	go c.writePump()
	c.readPump()
}

// checkOrigin enforces GDD §13.2: browser pages must be same-origin with the
// relay. Requests without an Origin header (native clients, curl, tests) are
// allowed but still must present a valid room token.
func (s *Server) checkOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}

func remoteIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) advertisedBase(r *http.Request) string {
	if s.opts.BaseURL != "" {
		return strings.TrimRight(s.opts.BaseURL, "/")
	}
	scheme := "http"
	if r.TLS != nil || s.opts.TLSCert != "" || s.opts.TLSAuto {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) joinURL(base, code, token string) string {
	return strings.TrimRight(base, "/") + "/phone/?room=" + code + "&token=" + url.QueryEscape(token)
}

// ---- write pump ---------------------------------------------------------

func (c *Conn) writePump() {
	ticker := time.NewTicker(30 * time.Second) // protocol ping (GDD §12.6)
	defer func() {
		ticker.Stop()
		c.forceClose()
	}()
	for {
		select {
		case item := <-c.send:
			if item.closeCode != 0 {
				_ = c.ws.SetWriteDeadline(time.Now().Add(2 * time.Second))
				_ = c.ws.WriteMessage(websocket.CloseMessage,
					websocket.FormatCloseMessage(item.closeCode, item.closeReason))
				_ = c.ws.Close()
				return
			}
			if err := c.ws.SetWriteDeadline(time.Now().Add(10 * time.Second)); err != nil {
				return
			}
			if err := c.ws.WriteMessage(websocket.TextMessage, item.data); err != nil {
				return
			}
			c.queuedBytes.Add(-int64(len(item.data)))
		case <-ticker.C:
			_ = c.ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.ws.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-c.done:
			return
		}
	}
}

// enqueueData queues a text frame. It applies the slow-consumer protection:
// more than SlowConsumerKB queued or a full queue disconnects the connection.
func (c *Conn) enqueueData(data []byte) bool {
	if c.closed.Load() {
		return false
	}
	c.queuedBytes.Add(int64(len(data)))
	select {
	case c.send <- writeItem{data: data}:
		if c.queuedBytes.Load() > int64(c.server.opts.SlowConsumerKB)*1024 {
			c.forceClose()
			return false
		}
		return true
	default:
		c.queuedBytes.Add(-int64(len(data)))
		c.forceClose()
		return false
	}
}

// enqueueClose orders a close frame after already-queued data. The write
// pump sends it and closes the socket. If the queue is full the connection is
// torn down immediately.
func (c *Conn) enqueueClose(code int, reason string) {
	if c.closed.Load() {
		return
	}
	c.closeQueued.Store(true)
	select {
	case c.send <- writeItem{closeCode: code, closeReason: reason}:
	default:
		c.forceClose()
	}
}

// forceClose tears down the underlying connection immediately and stops the
// write pump via done. Safe to call from any goroutine and multiple times.
func (c *Conn) forceClose() {
	c.teardownOnce.Do(func() {
		c.closed.Store(true)
		close(c.done)
		_ = c.ws.Close()
	})
}

// ---- read pump ----------------------------------------------------------

func (c *Conn) readPump() {
	defer c.server.handleConnEnd(c)

	c.ws.SetReadLimit(HardReadLimit)
	_ = c.ws.SetReadDeadline(time.Now().Add(c.server.opts.AuthTimeout)) // join within 5 s
	c.ws.SetPongHandler(func(string) error {
		if c.authed {
			return c.ws.SetReadDeadline(time.Now().Add(c.server.opts.ReadTimeout))
		}
		return nil
	})

	for {
		_, data, err := c.ws.ReadMessage()
		if err != nil {
			return
		}
		now := time.Now()
		if c.authed {
			_ = c.ws.SetReadDeadline(now.Add(c.server.opts.ReadTimeout))
		}

		if len(data) > MaxFrameBytes {
			c.server.sendConnError(c, ErrTooLarge, "frame exceeds 8192 bytes", "")
			c.enqueueClose(closeCodeFrameTooLarge, "frame too large")
			return
		}
		if !c.msgBucket.Allow(now) {
			c.server.sendConnError(c, ErrRateLimited, "message rate exceeded", "")
			continue
		}
		c.server.dispatch(c, data)
	}
}

// handleConnEnd performs presence cleanup when a read pump exits. A
// connection replaced by a reconnecting member is not allowed to mark the
// member offline. When a close frame was explicitly queued, the write pump
// owns teardown so queued error/close frames are flushed first.
func (s *Server) handleConnEnd(c *Conn) {
	if !c.closeQueued.Load() {
		c.forceClose()
	}
	if c.room == nil || c.member == nil {
		return
	}
	room := c.room
	member := c.member

	room.mu.Lock()
	stillBound := member.Conn == c
	role := member.Role
	if stillBound {
		member.Online = false
		member.Conn = nil
		member.OfflineAt = time.Now()
		if member.Role == RoleHost {
			room.LastHostSeen = time.Now()
		}
	}
	room.mu.Unlock()

	if !stillBound {
		return
	}
	room.broadcastPresence(member.ID, false)
	room.broadcastRoster()
	s.log.Printf("member disconnected code=%s member=%s role=%s", room.Code, member.ID, role)
}

// ---- dispatch -----------------------------------------------------------

func (s *Server) dispatch(c *Conn, data []byte) {
	var env Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		s.sendConnError(c, ErrBadRequest, "invalid JSON envelope", "")
		return
	}
	if env.T == "" || !knownMessageType(env.T) {
		s.sendConnError(c, ErrBadRequest, "unknown message type", env.T)
		return
	}

	if !c.authed {
		switch env.T {
		case MsgRoomCreate:
			s.handleRoomCreateWS(c, env)
		case MsgJoin:
			s.handleJoin(c, env)
		case MsgHostResume:
			s.handleHostResume(c, env)
		default:
			s.sendConnError(c, ErrBadRequest, "authenticate before sending "+env.T, env.T)
		}
		return
	}

	// The relay never trusts client-supplied identity fields.
	env.From = c.member.ID
	env.Room = c.room.Code

	switch env.T {
	case MsgPing:
		s.handlePing(c, env)
	case MsgReaction:
		s.handleReaction(c, env)
	case MsgChat:
		s.handleChat(c, env)
	case MsgOpIntent:
		s.handleOpIntent(c, env)
	case MsgSyncRequest:
		s.handleSyncRequest(c, env)
	case MsgRoleUpdate:
		s.handleRoleUpdate(c, env)
	case MsgOpAck, MsgStateFull:
		s.handleHostUnicast(c, env)
	case MsgLobbyConfig, MsgRoundStart, MsgState, MsgEvent, MsgHostKick, MsgHostClose:
		s.handleHostMessage(c, env)
	default:
		s.sendConnError(c, ErrBadRequest, "message type not accepted from client", env.T)
	}
}

// sendConnError sends a typed error, stamping the room seq when the connection
// is authenticated.
func (s *Server) sendConnError(c *Conn, code, message, ref string) {
	payload := mustJSON(ErrorPayload{Code: code, Message: message, Ref: ref})
	if c.room != nil && c.member != nil {
		c.room.sendTo(c.member, Envelope{T: MsgError, From: "server", Payload: payload})
		return
	}
	_ = c.enqueueData(mustJSON(Envelope{T: MsgError, From: "server", Payload: payload}))
}

func (s *Server) handlePing(c *Conn, env Envelope) {
	// Echo the client timestamp payload for RTT measurement (GDD §12.3).
	c.room.sendTo(c.member, Envelope{T: MsgPong, From: "server", Payload: env.Payload})
}

// ---- room creation over WS ----------------------------------------------

func (s *Server) handleRoomCreateWS(c *Conn, env Envelope) {
	now := time.Now()
	if !s.hub.AllowCreate(c.remoteIP, now) {
		s.sendConnError(c, ErrRateLimited, "room creation limit exceeded", "")
		return
	}

	cfg := RoomConfig{}
	if len(env.Payload) > 0 {
		var wrapper struct {
			Config RoomConfig `json:"config"`
		}
		if err := json.Unmarshal(env.Payload, &wrapper); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid room.create payload", "")
			return
		}
		cfg = wrapper.Config
		// Tolerate a flat config object as well.
		if cfg.Difficulty == "" && cfg.Duration == 0 && cfg.Lang == "" {
			_ = json.Unmarshal(env.Payload, &cfg)
		}
	}

	created, err := s.hub.CreateRoom(cfg)
	if err != nil {
		if pe, ok := err.(*ProtocolError); ok {
			s.sendConnError(c, pe.Code, pe.Message, "")
			return
		}
		s.sendConnError(c, ErrBadRequest, err.Error(), "")
		return
	}
	room := created.Room
	host := room.Members[room.HostID]

	room.mu.Lock()
	host.Conn = c
	host.Online = true
	room.LastHostSeen = time.Now()
	room.mu.Unlock()

	c.room = room
	c.member = host
	c.authed = true
	_ = c.ws.SetReadDeadline(time.Now().Add(s.opts.ReadTimeout))

	joinURL := s.joinURL(c.baseURL, room.Code, created.Token)
	createdPayload := CreatedPayload{
		Code:     room.Code,
		Token:    created.Token,
		MemberID: room.HostID,
		PairCode: room.PairCode,
		URLs:     []string{joinURL},
		Config:   room.Config,
	}
	room.sendTo(host, Envelope{T: MsgRoomCreated, From: "server", Payload: mustJSON(createdPayload)})
	room.broadcastRoster()
}

// ---- phone join ---------------------------------------------------------

func (s *Server) handleJoin(c *Conn, env Envelope) {
	now := time.Now()
	if s.hub.JoinBanned(c.remoteIP, now) {
		s.sendConnError(c, ErrRateLimited, "too many failed join attempts; try again later", "")
		return
	}

	var p JoinPayload
	if len(env.Payload) == 0 {
		s.sendConnError(c, ErrBadRequest, "missing join payload", "")
		return
	}
	if err := json.Unmarshal(env.Payload, &p); err != nil {
		s.sendConnError(c, ErrBadRequest, "invalid join payload", "")
		return
	}
	if p.V != 0 && p.V != ProtocolVersion {
		s.hub.RecordJoinFailure(c.remoteIP, now)
		s.sendConnError(c, ErrProtocolVersion, "unsupported protocol version", "")
		return
	}

	code := normalizeCode(p.Code)
	room := s.hub.Get(code)
	if room == nil {
		s.hub.RecordJoinFailure(c.remoteIP, now)
		s.sendConnError(c, ErrRoomNotFound, "room does not exist", code)
		return
	}

	room.mu.RLock()
	tokenOK := tokenMatches(room.tokenHash, p.Token)
	pairOK := pairCodeMatches(room.PairCode, p.PairCode)
	room.mu.RUnlock()
	if !tokenOK && !pairOK {
		banned := s.hub.RecordJoinFailure(c.remoteIP, now)
		codeOut := ErrBadToken
		if banned {
			codeOut = ErrRateLimited
		}
		s.sendConnError(c, codeOut, "invalid token or pairing code", "")
		return
	}
	s.hub.ResetJoinFailures(c.remoteIP)

	role := strings.ToLower(strings.TrimSpace(p.Role))
	if role == "" {
		role = RoleViewer
	}
	if role != RoleOperator && role != RoleViewer {
		s.sendConnError(c, ErrBadRequest, "role must be operator or viewer", "")
		return
	}
	client := strings.ToLower(strings.TrimSpace(p.Client))
	if client != "" && !validClients[client] {
		client = "web"
	}
	lang := strings.ToLower(strings.TrimSpace(p.Lang))
	if !validLangs[lang] {
		lang = room.Config.Lang
	}
	name := sanitizeName(p.Name, "Player")

	room.mu.Lock()
	// Reap long-gone members and release an abandoned operator seat before
	// identity resolution, so stale records neither lock the operator seat nor
	// count against capacity. The final roster broadcast below publishes any
	// role/removal changes.
	room.reapOfflineMembersLocked(now, s.opts.MemberOfflineGrace, s.opts.OperatorSeatGrace)

	var member *Member
	reused := false
	issuedToken := ""
	if p.MemberID != "" {
		if existing := room.Members[p.MemberID]; existing != nil {
			// The host identity is bound to the room token and resumes via
			// host.resume; a phone join must never attach to the host record
			// even if it knows the host id (roster exposes all ids).
			if existing.Role == RoleHost || existing.ID == room.HostID {
				room.mu.Unlock()
				s.hub.RecordJoinFailure(c.remoteIP, now)
				s.sendConnError(c, ErrBadToken, "host identity must resume via host.resume", "")
				return
			}
			// MemberID alone is not a credential: the per-member token issued
			// at first join must match the stored hash (constant-time).
			if !tokenMatches(existing.TokenHash, p.MemberToken) {
				room.mu.Unlock()
				s.hub.RecordJoinFailure(c.remoteIP, now)
				s.sendConnError(c, ErrBadToken, "member credential does not match memberId", "")
				return
			}
			member = existing
			reused = true
		}
		// A MemberID with no matching record (reaped after the grace window or
		// kicked) falls through to a fresh seat; the client adopts the new
		// memberId/token from the Joined payload.
	}

	if member == nil {
		// Capacity counts currently online participants; retained offline
		// members are reaped by the janitor and do not permanently hold seats.
		onlineCount := 0
		for _, m := range room.Members {
			if m.Online {
				onlineCount++
			}
		}
		if s.opts.MaxMembers > 0 && onlineCount >= s.opts.MaxMembers {
			room.mu.Unlock()
			s.sendConnError(c, ErrRoomFull, "room is full", "")
			return
		}
		if role == RoleOperator {
			if op := room.operatorLocked(); op != nil {
				opName := op.Name
				room.mu.Unlock()
				s.sendConnError(c, ErrRoleTaken, "operator seat is taken by "+opName, "")
				return
			}
		}
		issuedToken = newRoomToken()
		member = &Member{
			ID:        newMemberID("p-"),
			Name:      name,
			Role:      role,
			Client:    client,
			Lang:      lang,
			Color:     memberColors[len(room.Members)%len(memberColors)],
			TurnIndex: room.nextTurnIndexLocked(),
			JoinedAt:  time.Now(),
			TokenHash: hashToken(issuedToken),
			chatWin:   newWindowCounter(s.opts.ChatWindow, s.opts.ChatMax),
			opBucket:  newTokenBucket(s.opts.OpIntentRate, s.opts.OpIntentBurst),
		}
		room.Members[member.ID] = member
	} else {
		// Reconnect / re-join with a verified member credential. Validate any
		// role change before touching the existing connection so a rejected
		// switch does not drop the old one.
		if role == RoleOperator && member.Role != RoleOperator {
			if op := room.operatorLocked(); op != nil && op.ID != member.ID {
				opName := op.Name
				room.mu.Unlock()
				s.sendConnError(c, ErrRoleTaken, "operator seat is taken by "+opName, "")
				return
			}
			member.Role = RoleOperator
		} else if role == RoleViewer && member.Role == RoleOperator {
			member.Role = RoleViewer // explicit release via re-join
		}
		member.Name = name
		member.Client = client
		member.Lang = lang
		member.OfflineAt = time.Time{}
		if member.Conn != nil && member.Conn != c {
			old := member.Conn
			old.enqueueClose(websocket.CloseNormalClosure, "replaced by reconnect")
		}
	}

	member.Conn = c
	member.Online = true
	member.OfflineAt = time.Time{}
	c.room = room
	c.member = member
	c.authed = true
	memberID := member.ID
	roleOut := member.Role
	roster := room.rosterLocked()
	room.mu.Unlock()

	_ = c.ws.SetReadDeadline(time.Now().Add(s.opts.ReadTimeout))

	joined := JoinedPayload{
		MemberID:      memberID,
		MemberToken:   issuedToken, // plaintext exactly once, only for new seats
		Code:          room.Code,
		Role:          roleOut,
		RosterPayload: roster,
	}
	room.sendTo(member, Envelope{T: MsgJoined, From: "server", Payload: mustJSON(joined)})
	room.broadcastRoster()
	if reused {
		room.broadcastPresence(memberID, true)
	}
	s.log.Printf("member joined code=%s member=%s role=%s reused=%v tokenIssued=%v ip=%s",
		room.Code, memberID, roleOut, reused, issuedToken != "", c.remoteIP)
}

// ---- host resume after page reload -------------------------------------

func (s *Server) handleHostResume(c *Conn, env Envelope) {
	now := time.Now()
	if s.hub.JoinBanned(c.remoteIP, now) {
		s.sendConnError(c, ErrRateLimited, "too many failed join attempts; try again later", "")
		return
	}

	var p HostResumePayload
	if len(env.Payload) == 0 {
		s.sendConnError(c, ErrBadRequest, "missing host.resume payload", "")
		return
	}
	if err := json.Unmarshal(env.Payload, &p); err != nil {
		s.sendConnError(c, ErrBadRequest, "invalid host.resume payload", "")
		return
	}

	room := s.hub.Get(p.Code)
	if room == nil {
		s.hub.RecordJoinFailure(c.remoteIP, now)
		s.sendConnError(c, ErrRoomNotFound, "room does not exist", normalizeCode(p.Code))
		return
	}

	room.mu.RLock()
	tokenOK := tokenMatches(room.tokenHash, p.Token)
	host := room.Members[room.HostID]
	room.mu.RUnlock()
	if !tokenOK || host == nil {
		s.hub.RecordJoinFailure(c.remoteIP, now)
		s.sendConnError(c, ErrBadToken, "invalid host token", "")
		return
	}
	s.hub.ResetJoinFailures(c.remoteIP)

	room.mu.Lock()
	if host.Conn != nil && host.Conn != c {
		host.Conn.enqueueClose(websocket.CloseNormalClosure, "host reconnect")
	}
	host.Conn = c
	host.Online = true
	host.Role = RoleHost // defensive: the host record must never be role-mutated
	host.OfflineAt = time.Time{}
	room.LastHostSeen = time.Now()
	room.mu.Unlock()

	c.room = room
	c.member = host
	c.authed = true
	_ = c.ws.SetReadDeadline(time.Now().Add(s.opts.ReadTimeout))

	resumeURL := s.joinURL(c.baseURL, room.Code, p.Token)
	createdPayload := CreatedPayload{
		Code:     room.Code,
		Token:    p.Token,
		MemberID: host.ID,
		PairCode: room.PairCode,
		URLs:     []string{resumeURL},
		Config:   room.Config,
	}
	room.sendTo(host, Envelope{T: MsgRoomCreated, From: "server", Payload: mustJSON(createdPayload)})
	room.broadcastRoster()
	room.broadcastPresence(host.ID, true)
	s.log.Printf("host resumed code=%s host=%s ip=%s", room.Code, host.ID, c.remoteIP)
}

// ---- member-originated messages -----------------------------------------

func (s *Server) handleReaction(c *Conn, env Envelope) {
	var p ReactionPayload
	if len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid reaction payload", "")
			return
		}
	}
	emoji := strings.ToLower(strings.TrimSpace(p.Emoji))
	if !emojiAllowlist[emoji] {
		s.sendConnError(c, ErrBadRequest, "unsupported emoji", "")
		return
	}
	if !c.member.reactGate.Allow(time.Now(), s.opts.ReactInterval) {
		s.sendConnError(c, ErrRateLimited, "reaction rate limit", "")
		return
	}
	out := ReactionPayload{Emoji: emoji, Name: c.member.Name}
	c.room.broadcast(Envelope{T: MsgReaction, From: c.member.ID, Payload: mustJSON(out)}, c.member.ID)
}

func (s *Server) handleChat(c *Conn, env Envelope) {
	var p ChatPayload
	if len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid chat payload", "")
			return
		}
	}
	if len([]rune(p.Text)) > 64 {
		s.sendConnError(c, ErrBadRequest, "chat text must be at most 64 characters", "")
		return
	}
	text := sanitizeChat(p.Text)
	if text == "" {
		s.sendConnError(c, ErrBadRequest, "empty chat message", "")
		return
	}
	if !c.member.chatWin.Allow(time.Now()) {
		s.sendConnError(c, ErrRateLimited, "chat rate limit", "")
		return
	}
	out := ChatPayload{Text: text, Name: c.member.Name}
	c.room.broadcast(Envelope{T: MsgChat, From: c.member.ID, Payload: mustJSON(out)}, c.member.ID)
}

func sanitizeChat(text string) string {
	text = strings.TrimSpace(text)
	var b strings.Builder
	for _, r := range text {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	return truncateRunes(strings.TrimSpace(b.String()), 64)
}

func (s *Server) handleOpIntent(c *Conn, env Envelope) {
	member := c.member
	room := c.room
	if room.roleOf(member) != RoleOperator {
		s.sendConnError(c, ErrForbidden, "only the laser operator may send op.intent", "")
		return
	}
	if !member.opBucket.Allow(time.Now()) {
		s.sendConnError(c, ErrRateLimited, "op.intent rate limit", "")
		return
	}
	var p OpIntentPayload
	if len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid op.intent payload", "")
			return
		}
	}
	if !validActions[p.Action] {
		s.sendConnError(c, ErrBadRequest, "invalid op.action", "")
		return
	}
	// patternId may ride along on any action (queued triggers, future intents);
	// validate the shape uniformly instead of only on action=="pattern".
	if p.PatternID != "" && !patternIDPattern.MatchString(p.PatternID) {
		s.sendConnError(c, ErrBadRequest, "invalid patternId", "")
		return
	}
	if p.Action == "pattern" && p.PatternID == "" {
		s.sendConnError(c, ErrBadRequest, "pattern action requires patternId", "")
		return
	}
	if room.hostConn() == nil {
		s.sendConnError(c, ErrBadState, "host is offline", "")
		return
	}
	host := room.hostMember()
	// Relay routes operator intents to the authoritative host regardless of
	// the client-supplied "to"; the host applies fairness checks.
	room.sendTo(host, Envelope{
		T:       MsgOpIntent,
		From:    member.ID,
		To:      room.HostID,
		Payload: env.Payload,
	})
}

func (s *Server) handleSyncRequest(c *Conn, env Envelope) {
	room := c.room
	if room.hostConn() == nil {
		s.sendConnError(c, ErrBadState, "host is offline", "")
		return
	}
	host := room.hostMember()
	room.sendTo(host, Envelope{
		T:       MsgSyncRequest,
		From:    c.member.ID,
		To:      room.HostID,
		Payload: env.Payload,
	})
}

func (s *Server) handleRoleUpdate(c *Conn, env Envelope) {
	var p RoleUpdatePayload
	if len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid role.update payload", "")
			return
		}
	}
	role := strings.ToLower(strings.TrimSpace(p.Role))
	if role != RoleOperator && role != RoleViewer {
		s.sendConnError(c, ErrBadRequest, "role must be operator or viewer", "")
		return
	}

	room := c.room
	member := c.member
	room.mu.Lock()
	// The host identity is fixed for the room lifetime; a host connection must
	// not be able to downgrade itself into the operator/viewer seat table.
	if member.Role == RoleHost || member.ID == room.HostID {
		room.mu.Unlock()
		s.sendConnError(c, ErrForbidden, "the host role cannot be changed", "")
		return
	}
	if role == RoleOperator && member.Role != RoleOperator {
		if op := room.operatorLocked(); op != nil && op.ID != member.ID {
			opName := op.Name
			room.mu.Unlock()
			s.sendConnError(c, ErrRoleTaken, "operator seat is taken by "+opName, "")
			return
		}
		member.Role = RoleOperator
	} else if role == RoleViewer && member.Role == RoleOperator {
		member.Role = RoleViewer
	}
	room.mu.Unlock()
	room.broadcastRoster()
}

// ---- host-only messages -------------------------------------------------

func (s *Server) handleHostMessage(c *Conn, env Envelope) {
	room := c.room
	if !room.isHostMember(c.member) {
		s.sendConnError(c, ErrNotHost, "this message is host-only", env.T)
		return
	}

	switch env.T {
	case MsgHostClose:
		s.hub.CloseRoom(room, CloseHostLeft)
		return
	case MsgHostKick:
		s.handleKick(c, env)
		return
	case MsgLobbyConfig:
		if !s.applyLobbyConfig(room, env.Payload) {
			return // error already sent
		}
	case MsgRoundStart:
		if !s.applyRoundStart(room, env.Payload) {
			return
		}
	case MsgState:
		s.observeState(room, env.Payload)
	case MsgEvent:
		if !s.applyEvent(room, env.Payload) {
			return
		}
	}

	// Host-originated broadcasts go to all other members (no sender loopback).
	room.broadcast(Envelope{T: env.T, From: c.member.ID, Payload: env.Payload}, c.member.ID)
}

// handleHostUnicast routes host-only point-to-point messages (op.ack and
// state.full per GDD §12.3) to the member named by env.To. The relay does not
// inspect the payload; it only authenticates the sender as the room host and
// verifies the target is a current room member.
func (s *Server) handleHostUnicast(c *Conn, env Envelope) {
	if !c.room.isHostMember(c.member) {
		s.sendConnError(c, ErrNotHost, "this message is host-only", env.T)
		return
	}
	toID := strings.TrimSpace(env.To)
	if toID == "" {
		s.sendConnError(c, ErrBadRequest, "unicast message requires \"to\"", env.T)
		return
	}
	c.room.mu.RLock()
	target := c.room.Members[toID]
	c.room.mu.RUnlock()
	if target == nil {
		s.sendConnError(c, ErrBadRequest, "unknown target member", toID)
		return
	}
	c.room.sendTo(target, Envelope{
		T:       env.T,
		From:    c.member.ID,
		To:      toID,
		Payload: env.Payload,
	})
}

func (s *Server) handleKick(c *Conn, env Envelope) {
	var p KickPayload
	if len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			s.sendConnError(c, ErrBadRequest, "invalid host.kick payload", "")
			return
		}
	}
	room := c.room
	if p.MemberID == "" || p.MemberID == room.HostID {
		s.sendConnError(c, ErrBadRequest, "cannot kick that member", "")
		return
	}

	room.mu.Lock()
	target := room.Members[p.MemberID]
	if target == nil {
		room.mu.Unlock()
		s.sendConnError(c, ErrBadRequest, "member not found", p.MemberID)
		return
	}
	targetConn := target.Conn
	delete(room.Members, p.MemberID)
	target.Conn = nil
	target.Online = false
	room.mu.Unlock()

	if targetConn != nil {
		targetConn.enqueueData(mustJSON(Envelope{
			T:       MsgError,
			From:    "server",
			Payload: mustJSON(ErrorPayload{Code: ErrKicked, Message: "You were removed by the host"}),
		}))
		targetConn.enqueueClose(closeCodeKicked, "kicked by host")
	}
	room.broadcastRoster()
	s.log.Printf("member kicked code=%s member=%s", room.Code, p.MemberID)
}

// applyLobbyConfig validates and stores the host config/turn order. It returns
// false after sending an error when the payload is invalid.
func (s *Server) applyLobbyConfig(room *Room, raw json.RawMessage) bool {
	var p LobbyConfigPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		s.sendRoomError(room, ErrBadRequest, "invalid lobby.config payload", "")
		return false
	}
	if err := p.Config.Normalize(); err != nil {
		s.sendRoomError(room, ErrBadRequest, err.Error(), "")
		return false
	}
	room.mu.Lock()
	for _, id := range p.TurnOrder {
		if _, ok := room.Members[id]; !ok {
			room.mu.Unlock()
			s.sendRoomError(room, ErrBadRequest, "turnOrder contains unknown member", id)
			return false
		}
	}
	room.Config = p.Config
	room.TurnOrder = append([]string(nil), p.TurnOrder...)
	for i, id := range p.TurnOrder {
		if m := room.Members[id]; m != nil {
			m.TurnIndex = i
		}
	}
	room.Phase = "lobby"
	room.mu.Unlock()
	room.broadcastRoster()
	return true
}

func (s *Server) applyRoundStart(room *Room, raw json.RawMessage) bool {
	var p struct {
		RoundID  string `json:"roundId"`
		PlayerID string `json:"playerId"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		s.sendRoomError(room, ErrBadRequest, "invalid round.start payload", "")
		return false
	}
	p.RoundID = strings.TrimSpace(p.RoundID)
	if p.RoundID == "" || len(p.RoundID) > 64 {
		s.sendRoomError(room, ErrBadRequest, "roundId required", "")
		return false
	}
	room.mu.Lock()
	if p.PlayerID != "" {
		if _, ok := room.Members[p.PlayerID]; !ok {
			room.mu.Unlock()
			s.sendRoomError(room, ErrBadRequest, "unknown runner playerId", p.PlayerID)
			return false
		}
		room.RunnerID = p.PlayerID
	}
	room.Phase = "countdown"
	room.mu.Unlock()
	return true
}

// observeState extracts only presence metadata (phase/runner) from the 10–15 Hz
// snapshot; the relay never interprets game values.
func (s *Server) observeState(room *Room, raw json.RawMessage) {
	var meta struct {
		Phase    string `json:"phase"`
		RunnerID string `json:"runnerId"`
	}
	if err := json.Unmarshal(raw, &meta); err != nil {
		return
	}
	room.mu.Lock()
	switch meta.Phase {
	case "countdown", "active", "paused", "ended":
		room.Phase = meta.Phase
	}
	if meta.RunnerID != "" {
		room.RunnerID = meta.RunnerID
	}
	room.mu.Unlock()
}

func (s *Server) applyEvent(room *Room, raw json.RawMessage) bool {
	var meta struct {
		Kind string `json:"kind"`
	}
	if err := json.Unmarshal(raw, &meta); err != nil || meta.Kind == "" || len(meta.Kind) > 32 {
		s.sendRoomError(room, ErrBadRequest, "event.kind required", "")
		return false
	}
	if !validEventKinds[meta.Kind] {
		s.sendRoomError(room, ErrBadRequest, "unknown event kind", meta.Kind)
		return false
	}
	return true
}

// sendRoomError sends an error to the host member of a room (used by host
// message validation helpers that do not have the Conn at hand).
func (s *Server) sendRoomError(room *Room, code, message, ref string) {
	host := room.hostMember()
	if host == nil {
		return
	}
	room.sendTo(host, Envelope{T: MsgError, From: "server", Payload: mustJSON(ErrorPayload{
		Code: code, Message: message, Ref: ref,
	})})
}
