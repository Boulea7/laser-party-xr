package main

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestHealthz(t *testing.T) {
	e := newTestEnv(t, nil)
	resp, err := http.Get(e.httpURL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("health status %d", resp.StatusCode)
	}
	body, _ := io.ReadAll(resp.Body)
	if !strings.Contains(string(body), `"ok":true`) || !strings.Contains(string(body), Version) {
		t.Fatalf("health body %s", body)
	}
}

func TestCreateRoomAPI(t *testing.T) {
	e := newTestEnv(t, nil)
	room := e.apiCreateRoom(t, map[string]any{
		"config": map[string]any{"difficulty": "easy", "lang": "en"},
	})
	if !validateRoomCode(room.Code) {
		t.Fatalf("bad code %q", room.Code)
	}
	if len(room.Token) != 26 {
		t.Fatalf("token len %d", len(room.Token))
	}
	if !strings.Contains(room.JoinURL, "/phone/?room="+room.Code+"&token="+room.Token) {
		t.Fatalf("joinUrl mismatch: %s", room.JoinURL)
	}
	if !strings.HasPrefix(room.QRURL, "/qr.svg?room="+room.Code+"&token=") {
		t.Fatalf("qrUrl mismatch: %s", room.QRURL)
	}
	if room.Config.Difficulty != "easy" || room.Config.Duration != 60 || room.Config.Lang != "en" {
		t.Fatalf("config not normalized/echoed: %+v", room.Config)
	}
	if !regexp.MustCompile(`^host-[0-9a-f]{4}$`).MatchString(room.MemberID) {
		t.Fatalf("host member id %q", room.MemberID)
	}
	if len(room.PairCode) != 6 {
		t.Fatalf("pair code %q", room.PairCode)
	}
	if e.srv.Hub().RoomCount() != 1 {
		t.Fatal("hub should count the created room")
	}
}

func TestCreateRoomAPIBadJSONAndConfig(t *testing.T) {
	e := newTestEnv(t, nil)
	status, body := e.apiCreateRoomStatus(t, `{not json`)
	if status != http.StatusBadRequest {
		t.Fatalf("bad json status=%d body=%v", status, body)
	}
	status, body = e.apiCreateRoomStatus(t, `{"config":{"difficulty":"nope"}}`)
	if status != http.StatusBadRequest {
		t.Fatalf("bad difficulty status=%d body=%v", status, body)
	}
	if errObj, ok := body["error"].(map[string]any); !ok || errObj["code"] != ErrBadRequest {
		t.Fatalf("expected error.code BAD_REQUEST, got %v", body)
	}
}

func TestCreateRoomRateLimitPerIP(t *testing.T) {
	e := newTestEnv(t, func(o *Options) { o.CreateRatePerHour = 2 })
	// First two succeed.
	e.apiCreateRoom(t, nil)
	e.apiCreateRoom(t, nil)
	// Third is rate limited.
	status, body := e.apiCreateRoomStatus(t, `{}`)
	if status != http.StatusTooManyRequests {
		t.Fatalf("third create status=%d want 429", status)
	}
	errObj, _ := body["error"].(map[string]any)
	if errObj["code"] != ErrRateLimited {
		t.Fatalf("expected RATE_LIMITED, got %v", body)
	}
}

func TestQRHTTPEndpoint(t *testing.T) {
	e := newTestEnv(t, nil)
	room := e.apiCreateRoom(t, nil)

	// Valid room+token -> SVG.
	resp, err := http.Get(e.httpURL + room.QRURL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("qr status %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "image/svg+xml") {
		t.Fatalf("content-type %q", ct)
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("cache-control %q", resp.Header.Get("Cache-Control"))
	}
	body, _ := io.ReadAll(resp.Body)
	if !strings.HasPrefix(string(body), `<?xml`) || !strings.Contains(string(body), "<path") {
		t.Fatalf("qr body not svg: %.120s", body)
	}

	// Generic text QR.
	resp2, err := http.Get(e.httpURL + "/qr.svg?text=hello-laser-party")
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != 200 {
		t.Fatalf("text qr status %d", resp2.StatusCode)
	}

	// Missing params.
	resp3, err := http.Get(e.httpURL + "/qr.svg")
	if err != nil {
		t.Fatal(err)
	}
	defer resp3.Body.Close()
	if resp3.StatusCode != 400 {
		t.Fatalf("empty qr status %d want 400", resp3.StatusCode)
	}
}

func TestStaticServingAndHeaders(t *testing.T) {
	e := newTestEnv(t, nil)

	// Web root index.
	resp, err := http.Get(e.httpURL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 || !strings.Contains(string(body), "LP Web") {
		t.Fatalf("root should serve web/index.html: status=%d body=%.100s", resp.StatusCode, body)
	}
	assertSecurityHeaders(t, resp)

	// Web asset.
	respJS, err := http.Get(e.httpURL + "/app.js")
	if err != nil {
		t.Fatal(err)
	}
	defer respJS.Body.Close()
	js, _ := io.ReadAll(respJS.Body)
	if respJS.StatusCode != 200 || !strings.Contains(string(js), "console.log('web')") {
		t.Fatalf("app.js not served: %d", respJS.StatusCode)
	}

	// Phone subtree with prefix stripped.
	respP, err := http.Get(e.httpURL + "/phone/")
	if err != nil {
		t.Fatal(err)
	}
	defer respP.Body.Close()
	pb, _ := io.ReadAll(respP.Body)
	if respP.StatusCode != 200 || !strings.Contains(string(pb), "LP Phone") {
		t.Fatalf("/phone/ should serve phone/index.html: %d", respP.StatusCode)
	}
	assertSecurityHeaders(t, respP)

	// Phone manifest.
	respM, err := http.Get(e.httpURL + "/phone/manifest.webmanifest")
	if err != nil {
		t.Fatal(err)
	}
	defer respM.Body.Close()
	if respM.StatusCode != 200 {
		t.Fatalf("manifest status %d", respM.StatusCode)
	}

	// Audio route.
	respA, err := http.Get(e.httpURL + "/audio/cue.wav")
	if err != nil {
		t.Fatal(err)
	}
	defer respA.Body.Close()
	if respA.StatusCode != 200 {
		t.Fatalf("audio cue status %d", respA.StatusCode)
	}

	// /phone redirects to /phone/.
	respR, err := http.Get(e.httpURL + "/phone")
	if err != nil {
		t.Fatal(err)
	}
	defer respR.Body.Close()
	// Default client follows redirects; assert final page is phone.
	rb, _ := io.ReadAll(respR.Body)
	if !strings.Contains(string(rb), "LP Phone") {
		t.Fatalf("/phone should redirect to /phone/: %s", rb)
	}
}

func assertSecurityHeaders(t *testing.T, resp *http.Response) {
	t.Helper()
	if got := resp.Header.Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("X-Content-Type-Options=%q", got)
	}
	if got := resp.Header.Get("Referrer-Policy"); got != "no-referrer" {
		t.Errorf("Referrer-Policy=%q", got)
	}
	csp := resp.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "default-src 'self'") || !strings.Contains(csp, "script-src 'self'") {
		t.Errorf("CSP missing expected directives: %q", csp)
	}
}

func TestStaticTraversalRejected(t *testing.T) {
	e := newTestEnv(t, nil)
	// Raw request with traversal segments; Go's mux canonicalizes with a
	// redirect, and the cleaned target must not escape the web dir.
	client := &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse // do not follow
		},
	}
	resp, err := client.Get(e.httpURL + "/../../../../etc/passwd")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == 200 {
		body, _ := io.ReadAll(resp.Body)
		if strings.Contains(string(body), "root:") {
			t.Fatal("directory traversal exposed /etc/passwd")
		}
	}
	// The cleaned path /etc/passwd is not inside the web dir -> 404.
	resp2, err := http.Get(e.httpURL + "/etc/passwd")
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != 404 {
		t.Fatalf("cleaned traversal target status=%d want 404", resp2.StatusCode)
	}
}

func TestMissingWebDirServesStatusPage(t *testing.T) {
	e := newTestEnv(t, func(o *Options) {
		o.WebDir = t.TempDir() + "/does-not-exist-web"
		o.PhoneDir = t.TempDir() + "/does-not-exist-phone"
	})
	resp, err := http.Get(e.httpURL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 || !strings.Contains(string(body), "Laser Party") {
		t.Fatalf("status page expected: %d %.120s", resp.StatusCode, body)
	}
	respP, err := http.Get(e.httpURL + "/phone/")
	if err != nil {
		t.Fatal(err)
	}
	defer respP.Body.Close()
	if respP.StatusCode != 404 {
		t.Fatalf("missing phone dir should 404, got %d", respP.StatusCode)
	}
}

// TestAPIRoomThenWSResumeAndJoin exercises the full HTTP-create → WS flow
// that the host web app and phone PWA use.
func TestAPIRoomThenWSResumeAndJoin(t *testing.T) {
	e := newTestEnv(t, nil)
	room := e.apiCreateRoom(t, nil)

	// Host resumes over WS with the token from the API response.
	host := dialTestWS(t, e.wsURL(), e.origin())
	host.send(Envelope{T: MsgHostResume, Payload: mustJSON(HostResumePayload{
		Code: room.Code, Token: room.Token, MemberID: room.MemberID,
	})})
	created := host.waitType(MsgRoomCreated, 5*time.Second)
	cp := payloadJSON[CreatedPayload](t, created)
	if cp.MemberID != room.MemberID {
		t.Fatalf("resume member %s != created %s", cp.MemberID, room.MemberID)
	}

	// Phone joins with the same token (as embedded in the QR URL).
	phone, joined := phoneJoinWS(t, e, room.Code, room.Token, RoleViewer, "手机玩家")
	if joined.Code != room.Code || joined.HostID != room.MemberID {
		t.Fatalf("joined snapshot wrong: %+v", joined)
	}
	if len(joined.Members) != 2 {
		t.Fatalf("roster should have host+phone, got %d: %+v", len(joined.Members), joined.Members)
	}
	// Host sees the roster update.
	host.waitType(MsgRoster, 5*time.Second)
	_ = phone
}
