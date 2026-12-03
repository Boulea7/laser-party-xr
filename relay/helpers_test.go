package main

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// testEnv bundles a relay Server backed by httptest and fixture directories.
type testEnv struct {
	t        *testing.T
	srv      *Server
	httpURL  string
	webDir   string
	phoneDir string
	audioDir string
}

// newTestEnv starts a relay with fixture web/phone/audio directories.
// mutate may shrink thresholds/timings for a specific test.
func newTestEnv(t *testing.T, mutate func(*Options)) *testEnv {
	t.Helper()
	root := t.TempDir()
	webDir := filepath.Join(root, "web")
	phoneDir := filepath.Join(root, "phone")
	audioDir := filepath.Join(root, "assets", "audio")
	mustMkdir(t, webDir)
	mustMkdir(t, phoneDir)
	mustMkdir(t, audioDir)
	mustWrite(t, filepath.Join(webDir, "index.html"), []byte("<!doctype html><title>LP Web</title>"))
	mustWrite(t, filepath.Join(webDir, "app.js"), []byte("console.log('web')"))
	mustWrite(t, filepath.Join(phoneDir, "index.html"), []byte("<!doctype html><title>LP Phone</title>"))
	mustWrite(t, filepath.Join(phoneDir, "manifest.webmanifest"), []byte(`{"name":"Laser Party"}`))
	mustWrite(t, filepath.Join(audioDir, "cue.wav"), []byte("RIFFxxxxWAVE"))

	opts := DefaultOptions()
	opts.WebDir = webDir
	opts.PhoneDir = phoneDir
	opts.AudioDir = audioDir
	// Fast janitor by default; grace tests override HostGrace.
	opts.JanitorInterval = 50 * time.Millisecond
	if mutate != nil {
		mutate(&opts)
	}

	logger := log.New(io.Discard, "", 0)
	if os.Getenv("LP_TEST_LOG") != "" {
		logger = log.New(os.Stdout, "", log.LstdFlags|log.Lmsgprefix)
	}
	srv := NewServer(opts, logger)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() {
		ts.Close()
		_ = srv.Shutdown(context.Background())
	})

	return &testEnv{t: t, srv: srv, httpURL: ts.URL, webDir: webDir, phoneDir: phoneDir, audioDir: audioDir}
}

func mustMkdir(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
}

func mustWrite(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir parent %s: %v", path, err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func (e *testEnv) wsURL() string {
	return strings.Replace(e.httpURL, "http://", "ws://", 1) + "/ws"
}

func (e *testEnv) origin() string { return e.httpURL }

// apiCreateRoom calls POST /api/room and decodes the response.
func (e *testEnv) apiCreateRoom(t *testing.T, body any) CreateRoomResponse {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		rdr = strings.NewReader(string(b))
	}
	req, err := http.NewRequest(http.MethodPost, e.httpURL+"/api/room", rdr)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /api/room: %v", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("POST /api/room status=%d body=%s", resp.StatusCode, data)
	}
	var out CreateRoomResponse
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("decode room response %s: %v", data, err)
	}
	return out
}

func (e *testEnv) apiCreateRoomStatus(t *testing.T, body string) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, e.httpURL+"/api/room", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST: %v", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	var out map[string]any
	_ = json.Unmarshal(data, &out)
	return resp.StatusCode, out
}

// testWS is a WebSocket client with a background reader that queues envelopes.
type testWS struct {
	t       *testing.T
	conn    *websocket.Conn
	msgs    chan Envelope
	mu      sync.Mutex
	readErr error
	done    chan struct{}
}

func dialTestWS(t *testing.T, url, origin string) *testWS {
	t.Helper()
	dialer := websocket.Dialer{HandshakeTimeout: 5 * time.Second}
	hdr := http.Header{}
	if origin != "" {
		hdr.Set("Origin", origin)
	}
	conn, resp, err := dialer.DialContext(context.Background(), url, hdr)
	if err != nil {
		if resp != nil {
			body, _ := io.ReadAll(resp.Body)
			t.Fatalf("dial %s failed: %v status=%d body=%s", url, err, resp.StatusCode, body)
		}
		t.Fatalf("dial %s failed: %v", url, err)
	}
	w := &testWS{
		t:    t,
		conn: conn,
		msgs: make(chan Envelope, 1024),
		done: make(chan struct{}),
	}
	go w.readLoop()
	t.Cleanup(w.close)
	return w
}

// dialTestWSRaw dials and returns the error/response for negative tests.
func dialTestWSRaw(t *testing.T, url, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	dialer := websocket.Dialer{HandshakeTimeout: 5 * time.Second}
	hdr := http.Header{}
	if origin != "" {
		hdr.Set("Origin", origin)
	}
	return dialer.DialContext(context.Background(), url, hdr)
}

func (w *testWS) readLoop() {
	defer close(w.done)
	for {
		_, data, err := w.conn.ReadMessage()
		if err != nil {
			w.mu.Lock()
			w.readErr = err
			w.mu.Unlock()
			return
		}
		var env Envelope
		if err := json.Unmarshal(data, &env); err != nil {
			w.t.Errorf("client received non-JSON frame: %s", data)
			continue
		}
		select {
		case w.msgs <- env:
		default:
			w.t.Errorf("testWS message queue full; dropping %s", env.T)
		}
	}
}

func (w *testWS) send(env Envelope) {
	w.t.Helper()
	b, err := json.Marshal(env)
	if err != nil {
		w.t.Fatalf("marshal envelope: %v", err)
	}
	if err := w.conn.WriteMessage(websocket.TextMessage, b); err != nil {
		w.t.Fatalf("write %s: %v", env.T, err)
	}
}

func (w *testWS) sendRaw(data []byte) {
	w.t.Helper()
	if err := w.conn.WriteMessage(websocket.TextMessage, data); err != nil {
		w.t.Fatalf("raw write: %v", err)
	}
}

func (w *testWS) close() {
	_ = w.conn.Close()
	select {
	case <-w.done:
	case <-time.After(2 * time.Second):
	}
}

func (w *testWS) readError() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.readErr
}

// waitType waits for an envelope of the given type, skipping others.
func (w *testWS) waitType(typ string, timeout time.Duration) Envelope {
	w.t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			w.t.Fatalf("timeout waiting for message type %q (readErr=%v)", typ, w.readError())
		}
		select {
		case env := <-w.msgs:
			if env.T == typ {
				return env
			}
		case <-time.After(remaining):
			w.t.Fatalf("timeout waiting for message type %q (readErr=%v)", typ, w.readError())
		}
	}
}

// waitErrorCode waits for an error envelope with the given code.
func (w *testWS) waitErrorCode(code string, timeout time.Duration) ErrorPayload {
	w.t.Helper()
	env := w.waitType(MsgError, timeout)
	var p ErrorPayload
	if err := json.Unmarshal(env.Payload, &p); err != nil {
		w.t.Fatalf("error payload: %v (%s)", err, env.Payload)
	}
	if p.Code != code {
		w.t.Fatalf("expected error code %s, got %s message=%q", code, p.Code, p.Message)
	}
	return p
}

// collectFor drains queued messages for d and returns everything received.
func (w *testWS) collectFor(d time.Duration) []Envelope {
	var out []Envelope
	deadline := time.Now().Add(d)
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return out
		}
		select {
		case env := <-w.msgs:
			out = append(out, env)
		case <-time.After(remaining):
			return out
		}
	}
}

// countType returns how many messages of typ are currently queued (non-blocking
// drain is not performed; use collectFor for timed collection).
func envsOfType(envs []Envelope, typ string) []Envelope {
	var out []Envelope
	for _, e := range envs {
		if e.T == typ {
			out = append(out, e)
		}
	}
	return out
}

func payloadJSON[T any](t *testing.T, env Envelope) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(env.Payload, &out); err != nil {
		t.Fatalf("unmarshal payload %s: %v (%s)", env.T, err, env.Payload)
	}
	return out
}

// hostCreateWS creates a room over WS and returns the client and created
// payload. The host client has also received a roster after room.created.
func hostCreateWS(t *testing.T, e *testEnv, cfg *RoomConfig) (*testWS, CreatedPayload) {
	t.Helper()
	c := dialTestWS(t, e.wsURL(), e.origin())
	payload := any(RoomConfig{})
	if cfg != nil {
		payload = map[string]any{"config": *cfg}
	} else {
		payload = map[string]any{"config": RoomConfig{Difficulty: "party", Lang: "zh"}}
	}
	c.send(Envelope{T: MsgRoomCreate, Payload: mustJSON(payload)})
	created := c.waitType(MsgRoomCreated, 5*time.Second)
	cp := payloadJSON[CreatedPayload](t, created)
	if cp.Code == "" || cp.Token == "" || cp.MemberID == "" {
		t.Fatalf("bad room.created payload: %+v", cp)
	}
	return c, cp
}

// phoneJoinWS joins a room as a phone role and returns the client plus the
// joined payload.
func phoneJoinWS(t *testing.T, e *testEnv, code, token, role, name string) (*testWS, JoinedPayload) {
	t.Helper()
	c := dialTestWS(t, e.wsURL(), e.origin())
	c.send(Envelope{T: MsgJoin, Payload: mustJSON(JoinPayload{
		V:      ProtocolVersion,
		Code:   code,
		Token:  token,
		Role:   role,
		Name:   name,
		Lang:   "zh",
		Client: "web",
	})})
	joined := c.waitType(MsgJoined, 5*time.Second)
	jp := payloadJSON[JoinedPayload](t, joined)
	if jp.MemberID == "" {
		t.Fatalf("bad joined payload: %+v", jp)
	}
	if jp.MemberToken == "" {
		t.Fatalf("fresh join must issue a one-time memberToken: %+v", jp)
	}
	return c, jp
}
