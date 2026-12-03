# Laser Party Relay (`laser-party-relay`)

Single-binary WebSocket room relay for **激光派对 Laser Party**. It serves the
headset web app (`../web`) and the phone PWA (`../phone`), the shared audio
cues (`../assets/audio`), the JSON room API and the SVG QR endpoint, and
forwards JSON envelopes between the headset (authoritative Host) and phones
(operator / commentator).

The relay has **no game logic and no persistence**: it authenticates room
membership, routes envelopes, stamps per-room sequence numbers, enforces frame
size and rate limits, and keeps the in-memory member/role table. All state
disappears when the process exits.

License: MIT (see [`LICENSE`](./LICENSE)). Third-party dependencies and their
licenses are listed in [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md).

## Build

Requires Go 1.27+ (developed with `go1.27.4 darwin/arm64`). The only external
modules are `github.com/gorilla/websocket v1.5.3` (BSD-2-Clause) and
`github.com/skip2/go-qrcode` (MIT), both already present in the offline module
cache on this machine.

```sh
cd relay
go build -o bin/laser-party-relay .
go vet ./...
go test ./...          # add -race for the race detector
```

For a fully offline build: `GOPROXY=off go build ./...` (the `go.sum` entries
are populated from the local module cache).

## Run

```sh
# Development / same-machine testing: loopback only (default 127.0.0.1:8080)
./bin/laser-party-relay

# Party mode on the home Wi-Fi: listen on 0.0.0.0 and print LAN URLs + QR base
./bin/laser-party-relay --lan

# Custom port / address and asset directories
./bin/laser-party-relay --lan --port 8080 \
  --web-dir ../web --phone-dir ../phone --audio-dir ../assets/audio

# HTTPS for WebXR / PWA service workers (self-signed ephemeral cert)
./bin/laser-party-relay --lan --tls-auto --port 8443
# or with a real certificate
./bin/laser-party-relay --lan --tls-cert cert.pem --tls-key key.pem --port 8443
```

Directory flags default to auto-detection of `web`, `phone`, `assets/audio`
relative to the current directory and the executable (so the binary works both
from the repo root and from `relay/`). When `web/` is absent the root path
serves a small built-in status page; missing `phone/`/`audio/` return 404.

The default bind is **`127.0.0.1`** and is unreachable from the network.
`--lan` is the only way to bind `0.0.0.0`; the startup banner prints a warning
and every non-loopback IPv4 address. Log lines contain the request path only —
query strings (which carry join tokens) and message payloads are never logged.

### Flags

| Flag | Default | Description |
|---|---|---|
| `--lan` | `false` | Bind `0.0.0.0` instead of `127.0.0.1` |
| `--addr` | `""` | Explicit listen address (overrides `--lan`/`--port`) |
| `--port` | `8080` | Listen port when `--addr` is empty |
| `--web-dir` | auto | Headset web app directory served at `/` |
| `--phone-dir` | auto | Phone PWA directory served at `/phone/` |
| `--audio-dir` | auto | Audio cues served at `/audio/` |
| `--base-url` | `""` | Advertised origin for join URLs / QR content |
| `--tls-cert` / `--tls-key` | `""` | PEM certificate/key for HTTPS |
| `--tls-auto` | `false` | Generate an in-memory self-signed cert (SANs include localhost + all LAN IPv4) and print its SHA-256 fingerprint |
| `--max-rooms` | `200` | Maximum concurrent rooms |
| `--max-members` | `12` | Maximum members per room (Host included) |

## HTTP endpoints

| Method/path | Purpose |
|---|---|
| `GET /` | Headset web app (`web/`); built-in status page if absent |
| `GET /phone/...` | Phone PWA (`phone/`), prefix stripped |
| `GET /audio/...` | Shared audio cues (`assets/audio/`) |
| `GET /healthz` | `{ok,name,version,rooms,time}` |
| `POST /api/room` | Create a room. Optional body `{"config":{...}}`. Returns `code`, one-time `token`, `memberId` (Host), `pairCode` (6 digits), `joinUrl` (token embedded), `qrUrl`/`qrSvgUrl`, `urls`, normalized `config`. |
| `GET /qr.svg?room=CODE&token=TOKEN` | SVG QR of the canonical join URL after verifying the room token |
| `GET /qr.svg?text=...` (or `url=`) | Generic SVG QR (text capped at 256 runes) |
| `GET /ws` | WebSocket room relay |

All responses set `X-Content-Type-Options: nosniff`, `Referrer-Policy:
no-referrer` and the GDD §13.3 CSP. Static paths reject `..` segments and go
through `http.Dir` cleaning.

## WebSocket protocol

All frames are JSON text envelopes (GDD §12.2):

```json
{ "t": "state", "room": "K7QM", "from": "host-8f31", "seq": 1042, "to": "p-22ab", "payload": {} }
```

- `seq` is a per-room monotonic event sequence stamped by the relay on every
  outbound frame; all copies of one logical broadcast share it.
- Clients send `seq` as `0`/omit it. The relay overrides `from` with the
  authenticated member id and `room` with the room code.
- A broadcast without `to` is fanned out to every member **except the sender**
  (the sender renders its own optimistic state). `to`-addressed messages are
  unicast (used for `op.intent`/`sync.request` → Host and Host → phone acks).
- The first message must arrive within 5 s and be one of:
  - `room.create` (Host over WS; rate-limited 10/IP/hour) → `room.created`
    with `code, token, memberId, pairCode, urls, config`;
  - `join` `{v:1, code, token|pairCode, role:'operator'|'viewer', name, lang,
    client, memberId?}` → `joined` full snapshot (`memberId, code, role,
    hostId, phase, roster`);
  - `host.resume` `{code, token}` after a Host page reload → `room.created` +
    roster/presence.

Server-pushed types include `roster`, `presence`, `error`
(`code` from the GDD §12.7 table), `room.closed`, `pong`. Client-routed types
follow GDD §12.3 (`lobby.config`, `round.start`, `state`, `event`,
`op.intent`, `sync.request`, `reaction`, `chat`, `host.kick`, `host.close`,
`ping`, `role.update`).

### Room credentials

- Room code: 4 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no I/O/0/1),
  collision-retried.
- Join/Host token: 16 crypto-random bytes → unpadded base32 (26 chars); the
  relay stores only its SHA-256 hash and compares in constant time. The token
  is embedded in the QR/join URL and is the sole credential for `join` and
  `host.resume`.
- Pairing code: 6 crypto-random digits, shown in the Host lobby; accepted as an
  alternative to the token.
- Failed joins are tracked per IP: 5 failures / 10 min → 10 min ban
  (`RATE_LIMITED`).

### Limits (GDD §12.6)

WS upgrade 30/IP/min; room creation 10/IP/hour; per-connection 30 msg/s token
bucket; whole frame ≤ 8192 bytes (larger → `TOO_LARGE` + close 4002);
`reaction` 1 per 1.2 s/member; `chat` 3 per 10 s/member with ≤ 64 chars;
`op.intent` 20/s/operator; ≤ 200 rooms; ≤ 12 members/room; server protocol
ping every 30 s, read deadline 70 s; slow consumers (> 256 KB queued or full
queue) are disconnected.

The Host connection loss retains the room for 60 s (configurable via the
`Options` used by tests); the janitor then broadcasts `room.closed`
(`reason:"host-left"`) and deletes the room. Process shutdown broadcasts
`room.closed` with `reason:"shutdown"`.

## Layout

```
relay/
├── main.go          # flags, listeners, TLS auto cert, LAN banner, signals
├── server.go        # Server, routes, middleware, /api/room, static files
├── hub.go           # Hub/Room/Member, codes/tokens, lifecycle, seq, fan-out
├── ws.go            # upgrade, origin check, read/write pumps, dispatch
├── protocol.go      # envelope, message/error constants, config + validation
├── ratelimit.go     # token bucket, sliding window, join-fail tracker, gates
├── qr.go            # SVG QR rendering via go-qrcode bitmap matrix
├── *_test.go        # unit + HTTP + WebSocket integration tests
├── helpers_test.go  # httptest harness and WS client
├── LICENSE          # MIT for the relay code
└── licenses/        # full texts of bundled dependency licenses
```

## Testing

```sh
go test ./... -count=1          # room lifecycle, token/pair checks, rate limits,
                                # fan-out/seq, role rules, caps, frames, origin,
                                # grace/reconnect, static serving, QR SVG
go test ./... -race            # concurrency checks
```

Tests construct an in-process `Server` with `httptest` and temporary
`web/phone/audio` directories; timing/limit thresholds are shrunk via
`Options` so the suite runs in a few seconds without real waits.
