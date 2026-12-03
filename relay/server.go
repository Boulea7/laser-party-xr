package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Server wires the hub to the HTTP mux (static files, JSON API, QR SVG and
// the WebSocket endpoint).
type Server struct {
	opts    Options
	hub     *Hub
	log     *log.Logger
	mux     *http.ServeMux
	httpSrv *http.Server
}

// NewServer builds a Server with all routes registered. The returned handler
// is suitable for httptest in tests.
func NewServer(opts Options, logger *log.Logger) *Server {
	if logger == nil {
		logger = log.New(os.Stdout, "", log.LstdFlags)
	}
	// Normalize retention/limit defaults on the Server's own copy because
	// handlers read s.opts directly (NewHub normalizes its copy too).
	if opts.MemberOfflineGrace <= 0 {
		opts.MemberOfflineGrace = 3 * time.Minute
	}
	if opts.OperatorSeatGrace <= 0 {
		opts.OperatorSeatGrace = 5 * time.Second
	}
	if opts.QRRatePerMin <= 0 {
		opts.QRRatePerMin = 60
	}
	s := &Server{opts: opts, log: logger, mux: http.NewServeMux()}
	s.hub = NewHub(opts, logger)
	s.routes()
	return s
}

// Hub exposes the room hub (tests and shutdown).
func (s *Server) Hub() *Hub { return s.hub }

// Options returns the effective options.
func (s *Server) Options() Options { return s.opts }

// Handler returns the middleware-wrapped root handler.
func (s *Server) Handler() http.Handler {
	return s.logging(s.securityHeaders(s.mux))
}

// SetHTTPServer attaches the running http.Server so Shutdown can stop it.
func (s *Server) SetHTTPServer(h *http.Server) { s.httpSrv = h }

// Shutdown stops HTTP accept and closes all rooms/connections.
func (s *Server) Shutdown(ctx context.Context) error {
	if s.httpSrv != nil {
		_ = s.httpSrv.Shutdown(ctx)
	}
	s.hub.Close()
	return nil
}

func (s *Server) routes() {
	m := s.mux

	m.HandleFunc("GET /healthz", s.handleHealth)
	m.HandleFunc("POST /api/room", s.handleCreateRoom)
	m.HandleFunc("GET /qr.svg", s.handleQRLimited)
	m.HandleFunc("GET /ws", s.handleWS)

	// Phone PWA under /phone/ and shared audio cues under /audio/.
	m.HandleFunc("GET /phone", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/phone/", http.StatusMovedPermanently)
	})
	m.Handle("GET /phone/", http.StripPrefix("/phone/", s.staticHandler(s.opts.PhoneDir)))

	m.HandleFunc("GET /audio", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/audio/", http.StatusMovedPermanently)
	})
	m.Handle("GET /audio/", http.StripPrefix("/audio/", s.staticHandler(s.opts.AudioDir)))

	// Headset web app at root (catch-all subtree).
	m.Handle("GET /", s.rootHandler())
}

// ---- middleware ---------------------------------------------------------

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		// GDD §13.3 CSP. All assets are local; connect-src allows the same
		// origin WebSocket (and ws/wss for explicit relay addresses).
		h.Set("Content-Security-Policy",
			"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "+
				"connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; script-src 'self'")
		next.ServeHTTP(w, r)
	})
}

// logging emits one access line per request. The query string is deliberately
// omitted because join tokens travel in it (GDD §13.4: logs never contain
// tokens or message content).
func (s *Server) logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		s.log.Printf("%s %s %d %dms ip=%s",
			r.Method, r.URL.Path, sw.status, time.Since(start).Milliseconds(), remoteIP(r))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// Hijack delegates to the underlying connection so the WebSocket upgrader can
// take over the TCP connection even though access logging wraps the writer.
func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errHijackUnsupported
	}
	return h.Hijack()
}

// Flush delegates so streaming responses keep working through the wrapper.
func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

var errHijackUnsupported = &hijackUnsupportedError{}

type hijackUnsupportedError struct{}

func (*hijackUnsupportedError) Error() string {
	return "underlying ResponseWriter does not support Hijack"
}

// ---- health / API -------------------------------------------------------

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"name":    "laser-party-relay",
		"version": Version,
		"rooms":   s.hub.RoomCount(),
		"time":    time.Now().Unix(),
	})
}

// handleQRLimited wraps the QR SVG endpoint with the per-IP sliding cap so
// the (CPU-cheap but uncached) renderer cannot be hammered.
func (s *Server) handleQRLimited(w http.ResponseWriter, r *http.Request) {
	if !s.hub.AllowQR(remoteIP(r), time.Now()) {
		writeJSONError(w, http.StatusTooManyRequests, ErrorPayload{
			Code: ErrRateLimited, Message: "QR request limit exceeded",
		})
		return
	}
	s.handleQR(w, r)
}

// createRoomRequest is the optional POST /api/room body.
type createRoomRequest struct {
	Config RoomConfig `json:"config"`
}

// CreateRoomResponse is returned by POST /api/room. The token is the per-room
// join/host credential embedded in the QR URL; it is returned exactly once.
type CreateRoomResponse struct {
	Code     string     `json:"code"`
	Token    string     `json:"token"`
	MemberID string     `json:"memberId"`
	PairCode string     `json:"pairCode"`
	JoinURL  string     `json:"joinUrl"`
	QRURL    string     `json:"qrUrl"`
	QRSVGURL string     `json:"qrSvgUrl"`
	URLs     []string   `json:"urls"`
	Config   RoomConfig `json:"config"`
}

func (s *Server) handleCreateRoom(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	ip := remoteIP(r)
	if !s.hub.AllowCreate(ip, now) {
		writeJSONError(w, http.StatusTooManyRequests, ErrorPayload{
			Code: ErrRateLimited, Message: "room creation limit exceeded (10 per hour)",
		})
		return
	}

	var req createRoomRequest
	if r.Body != nil {
		body, err := io.ReadAll(io.LimitReader(r.Body, 16<<10))
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, ErrorPayload{Code: ErrBadRequest, Message: "cannot read body"})
			return
		}
		if trimmed := strings.TrimSpace(string(body)); trimmed != "" {
			if err := json.Unmarshal(body, &req); err != nil {
				writeJSONError(w, http.StatusBadRequest, ErrorPayload{Code: ErrBadRequest, Message: "invalid JSON body"})
				return
			}
		}
	}

	created, err := s.hub.CreateRoom(req.Config)
	if err != nil {
		if pe, ok := err.(*ProtocolError); ok {
			status := http.StatusBadRequest
			if pe.Code == ErrRateLimited {
				status = http.StatusTooManyRequests
			}
			writeJSONError(w, status, ErrorPayload{Code: pe.Code, Message: pe.Message})
			return
		}
		writeJSONError(w, http.StatusInternalServerError, ErrorPayload{Code: ErrBadRequest, Message: err.Error()})
		return
	}

	base := s.advertisedBase(r)
	joinURL := s.joinURL(base, created.Room.Code, created.Token)
	qrPath := "/qr.svg?room=" + created.Room.Code + "&token=" + url.QueryEscape(created.Token)
	resp := CreateRoomResponse{
		Code:     created.Room.Code,
		Token:    created.Token,
		MemberID: created.Room.HostID,
		PairCode: created.Room.PairCode,
		JoinURL:  joinURL,
		QRURL:    qrPath,
		QRSVGURL: base + qrPath,
		URLs:     []string{joinURL},
		Config:   created.Room.Config,
	}
	writeJSON(w, http.StatusCreated, resp)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONError(w http.ResponseWriter, status int, e ErrorPayload) {
	writeJSON(w, status, map[string]any{"error": e})
}

// ---- static files -------------------------------------------------------

// rootHandler serves the web/ app when present, otherwise a small built-in
// status page so the relay is verifiable before the web/ package exists.
func (s *Server) rootHandler() http.Handler {
	fileHandler := s.staticHandler(s.opts.WebDir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" && !indexExists(s.opts.WebDir) {
			s.serveStatusPage(w, r)
			return
		}
		fileHandler.ServeHTTP(w, r)
	})
}

// staticHandler builds a directory file server with explicit path-segment
// traversal rejection (defense in depth on top of http.Dir cleaning).
func (s *Server) staticHandler(dir string) http.Handler {
	fileServer := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for _, seg := range strings.Split(r.URL.Path, "/") {
			if seg == ".." {
				http.Error(w, "invalid path", http.StatusBadRequest)
				return
			}
		}
		if _, err := os.Stat(dir); err != nil {
			http.NotFound(w, r)
			return
		}
		// Go's built-in MIME table may not know .webmanifest on every host;
		// pre-set the standard manifest type so PWA installability works.
		// http.FileServer only overrides Content-Type when the extension has a
		// registered type, so this header is preserved.
		if strings.HasSuffix(strings.ToLower(r.URL.Path), ".webmanifest") {
			w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
		}
		fileServer.ServeHTTP(w, r)
	})
}

func indexExists(dir string) bool {
	if dir == "" {
		return false
	}
	st, err := os.Stat(filepath.Join(dir, "index.html"))
	return err == nil && !st.IsDir()
}

// serveStatusPage is the built-in relay landing page shown when web/ has not
// been implemented yet. It is intentionally small and dependency-free.
func (s *Server) serveStatusPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Laser Party Relay</title>
<style>
:root{color-scheme:light}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;
 background:#f4f6fb;color:#1d2433;display:grid;place-items:center;min-height:100vh}
.card{background:rgba(255,255,255,.82);backdrop-filter:blur(18px);border:1px solid rgba(20,30,60,.08);
 border-radius:24px;padding:40px 44px;max-width:560px;box-shadow:0 24px 60px rgba(30,45,90,.12)}
h1{margin:0 0 6px;font-size:28px;letter-spacing:.5px}
p{margin:8px 0;line-height:1.6;color:#46506a}
code{background:#eef1f8;border-radius:8px;padding:2px 8px;font-size:13px}
.ok{display:inline-block;background:#e7f6ec;color:#1c7a43;border-radius:999px;padding:4px 14px;font-size:13px;font-weight:600;margin-bottom:14px}
</style>
</head>
<body>
<main class="card">
<div class="ok">Relay running · 中继运行中</div>
<h1>激光派对 Laser Party</h1>
<p>The relay is up. The headset web app (<code>web/</code>) and phone PWA (<code>phone/</code>) are not installed in this directory yet.</p>
<p>Create a room: <code>POST /api/room</code> · Health: <code>GET /healthz</code> · WebSocket: <code>/ws</code> · QR: <code>/qr.svg?room=CODE&amp;token=TOKEN</code></p>
</main>
</body>
</html>`))
}

// resolveDefaultDirs fills empty directory flags by checking, relative to the
// current working directory and the executable directory, the conventional
// repo layout (relay/ runs with ../web; repo root runs with ./web).
func resolveDefaultDirs(web, phone, audio string) (string, string, string) {
	web = resolveDir(web, []string{"web", "../web"})
	phone = resolveDir(phone, []string{"phone", "../phone"})
	audio = resolveDir(audio, []string{"assets/audio", "../assets/audio"})
	return web, phone, audio
}

func resolveDir(explicit string, candidates []string) string {
	if explicit != "" {
		return explicit
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		for _, c := range candidates {
			fromExe := filepath.Join(exeDir, c)
			if st, err := os.Stat(fromExe); err == nil && st.IsDir() {
				return fromExe
			}
			fromExeParent := filepath.Join(exeDir, "..", c)
			if st, err := os.Stat(fromExeParent); err == nil && st.IsDir() {
				return fromExeParent
			}
		}
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && st.IsDir() {
			return c
		}
	}
	return candidates[0]
}
