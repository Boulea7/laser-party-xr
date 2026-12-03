# 激光派对 Laser Party

An original local-party MR game for the PICO Space Pro (and any WebXR /
desktop browser): **one player wears the headset and dodges laser patterns
projected on a 2 m laser wall; the whole family scans a QR code to join as
phone directors** who trigger the 16 GDD patterns, sweep beams, flip grids and
fire slow-motion. Hot-seat rotation, party standings and a champion round keep
the party going.

- Design source of truth: [`docs/GDD.md`](docs/GDD.md) (parameters, protocol,
  acceptance criteria, scoring worked example).
- Headset/host client: [`web/`](web/) — vanilla ESM + vendored three.js r174,
  no build step, no network assets.
- Phone PWA (zero install): [`phone/`](phone/).
- Relay (single Go binary, WebSocket + static + QR): [`relay/`](relay/).

## Run it

Requirements: Go 1.27+ (relay), Node.js 20+ for the zero-dependency test
runner (developed with Node 26). A WebXR-capable headset browser gives the
immersive-ar passthrough mode (immersive-vr bright studio is the fallback);
any desktop browser gets the mouse/keyboard stage.

```sh
# 1. Build the relay
cd relay
go build -o bin/laser-party-relay .
cd ..

# 2. Run from the repo root (it auto-detects ./web, ./phone, ./assets/audio)
./relay/bin/laser-party-relay --addr=127.0.0.1:8080
# For a headset/phone on the same LAN:
./relay/bin/laser-party-relay --lan
```

Then open:

- Host / headset client: <http://127.0.0.1:8080/>
- Phone PWA: <http://127.0.0.1:8080/phone/> — or scan the QR code shown in
  the host lobby (`/qr.svg?room=CODE&token=...`).

The lobby creates a 4-letter room code and a token-embedded join URL. Phones
join as **operator** (laser director) or **viewer** (reactions/chat); the host
configures difficulty (轻松/派对/狂热), round length (60/75/90 s), seated
mode, auto-director, progressive difficulty, all-patterns unlock and
turns-per-player, then starts the hot-seat rotation.

## Desktop controls

Mouse position drives the smoothed head-proxy target in dodge coordinates;
WASD / arrow keys move at 1.1 m/s; click or Space confirms; Esc / P pauses;
R restarts the current round. Pause also triggers on the HUD button, the
XR controller menu button, `visibilitychange` and XR session end — all game
clocks freeze.

## Tests and verification

```sh
npm test                 # node --test test/ — 88 tests
cd relay && go test ./... # relay protocol, routing, unicast, QR, hub
node scripts/fairness-matrix.mjs --seeds=1000   # 48k structural waves
node scripts/fairness-matrix.mjs --seeds=200 --deep=24  # time-expanded grid gate
```

The pure game kernel lives in [`web/logic/`](web/logic/) (constants, RNG, the
16 pattern builders, capsule/beam collision, scoring/combos, the time-expanded
fairness validator and the `RoundEngine` state machine). It has **no DOM or
three.js dependency**, so the same modules run under `node --test` and in the
browser. The browser layer is `web/js/` (`net`, `ui`, `scene`, `input`,
`audio`, `i18n`).

QA automation hook (used for the screenshots in
[`docs/media/`](docs/media/)):

```
/?qa=1&qaStage=lobby                 # auto-create room, stay in lobby
/?qa=1&qaStage=round&qaPattern=P16  # auto start + deterministic pattern
/?qa=1&qaStage=summary               # short round to the summary card
```

`window.__lp` exposes `start()`, `confirm()`, `forceEnd()`, `setPattern(id)`,
`pause()`, `resume()` and the live `app` controller.

## Assets and licenses

- three.js r174 is vendored under [`web/vendor/`](web/vendor/) (MIT;
  `web/vendor/LICENSE-three.txt`).
- All sound cues are local CC0-1.0 files in [`web/audio/cues/`](web/audio/cues/);
  [`web/audio/CREDITS.json`](web/audio/CREDITS.json) and
  [`docs/AUDIO_CREDITS.md`](docs/AUDIO_CREDITS.md) list sources. The WebAudio
  engine synthesizes fallback cues if a file cannot be decoded.
- `assets/audio` is a symlink to `../web/audio` so the relay's default audio
  directory serves the cues at `/audio/`.

## Safety

The MR mode places a virtual laser wall 2 m in front of the calibrated
neutral pose. Before entering XR, clear at least a 2×2 m area of cables and
furniture; the client never touches the physical headset settings and all
lasers are virtual.
