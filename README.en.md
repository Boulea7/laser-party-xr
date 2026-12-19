# Laser Party

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · English · [日本語](README.ja.md) · [Русский](README.ru.md)

One player dodges virtual beams on a plane about two metres ahead. Friends scan a QR code to steer the lasers or comment from their phones. Pass the headset after each 60–90 second round.

![Laser wall during a round](docs/media/web-02-mid-round.png)

**PICO Space Pro · WebXR · Desktop**  |  UI · 简体中文 / English

## Try both roles on one computer

Run from the repository root with Go 1.27.4 or later. The first build may download two Go modules. Keep the web directories in place alongside the relay. The clients use native ES modules and a local copy of three.js with no bundling step.

```sh
(cd relay && go build -o bin/laser-party-relay .)
./relay/bin/laser-party-relay
```

Open the [host](http://127.0.0.1:8080/) and select **Create Party Room**. Leave the automatic director on for solo play. In another tab, open the [phone view](http://127.0.0.1:8080/phone/), enter the four-character room code and six-digit pairing code from the lobby, then take the operator seat. Check that the host roster updates. If the page fails to load, look for `"ok": true` at [the health endpoint](http://127.0.0.1:8080/healthz).

## Connect phones and a headset

By default only the local computer can connect. Press Ctrl+C and restart on a trusted LAN.

```sh
./relay/bin/laser-party-relay --lan
```

1. Connect all devices to the same Wi-Fi. Open the printed LAN root URL on the headset and create a room. On a phone, scan the lobby QR code or enter both codes at `/phone/` on the same server. The QR code contains the room token. Keep it private and keep the port off the public internet.
2. One operator controls the beams. Everyone else can follow scores, react and comment. The operator seat becomes available after 5 seconds offline. Reconnect in the same phone tab. The relay retains disconnected members for 3 minutes and gives the host 60 seconds to reconnect. Restarting the relay clears all rooms.
3. Desktop play works over LAN HTTP. Immersive WebXR may require trusted HTTPS. Supply `--tls-cert` and `--tls-key` together. Browsers may distrust the self-signed certificate from `--tls-auto`. The host checks for passthrough AR, then VR, with desktop controls as a fallback. Testing on PICO Space Pro hardware is still pending.

## Play a round

- Set the order, turns per player and duration (60, 75 or 90 seconds). Easy, Party and Hard grant 4, 3 and 3 shields respectively. Clear at least 2 × 2 metres before entering XR and face the wall to calibrate. Seated mode changes calibration prompts. Do not assume it disables head collisions.
- Move with the mouse, WASD or arrow keys. Confirm with Space or Enter, pause with Esc or P and restart with R. In XR, pinch or squeeze the trigger to confirm.
- Watch the amber warnings and dodge hints before beams activate. As energy and cooldowns allow, the operator can request P01–P16, sweep beams, flip grids or trigger slow motion. The host checks for a reachable path and can substitute another pattern.
- Combos multiply the score up to ×5 and award a slow-motion charge every 10 consecutive dodges. When shields or time run out, review the summary, share the text report and pass the headset. The final turn leads to the overall standings.

## Checks and development

Run from the root with Node.js 20+ and Go. The matrix covers 16 patterns across three difficulties. The second run includes hand poses.

```sh
npm test
(cd relay && go vet ./... && go test ./... && go test -race ./...)
node scripts/fairness-matrix.mjs --seeds=20
node scripts/fairness-matrix.mjs --seeds=3 --deep=3 --hands
```

Append `/?qa=1&qaStage=round&qaPattern=P16` to the host origin to check automatic start and the P16 request. Use `/?qa=1&qaStage=summary` for a short run to the summary.

[Game design](docs/GDD.md) · [Host roadmap](docs/ARCHITECTURE_HOST.md) · [Relay protocol and limits](relay/README.md) · [Screenshots](docs/media/) · [Contributing](CONTRIBUTING.md)

## Code and asset credits

- Laser Party [MIT](LICENSE) · [Relay MIT](relay/LICENSE)
- [three.js r174](https://github.com/mrdoob/three.js/blob/r174/LICENSE) · [MIT](web/vendor/LICENSE-three.txt)
- [gorilla/websocket · go-qrcode](relay/go.mod) · [BSD-2-Clause · MIT](relay/THIRD_PARTY_LICENSES.md) · [LICENSES](relay/licenses/)
- [pico-asset-library/audio](docs/AUDIO_CREDITS.md) · [CC0-1.0](web/audio/CREDITS.json) · [Audio](web/audio/cues/)
- [Feather · Lucide](assets/ASSET_CREDITS.md) · [MIT · ISC](assets/licenses/)
