# Third-party licenses

The Laser Party relay is MIT-licensed (see [`LICENSE`](./LICENSE)). It depends
on the following permissively licensed Go modules, resolved from the offline
module cache (`GOMODCACHE=/Users/ln/go/pkg/mod`) and recorded in `go.mod` /
`go.sum`. Full license texts are copied in [`licenses/`](./licenses/).

| Module | Version | License | License file |
|---|---|---|---|
| `github.com/gorilla/websocket` | `v1.5.3` | BSD 2-Clause "Simplified" License, Copyright (c) 2013 The Gorilla WebSocket Authors | [`licenses/gorilla-websocket-LICENSE`](./licenses/gorilla-websocket-LICENSE) |
| `github.com/skip2/go-qrcode` | `v0.0.0-20200617195104-da1b6568686e` | MIT License, Copyright (c) 2014 Tom Harwood | [`licenses/go-qrcode-LICENSE`](./licenses/go-qrcode-LICENSE) |

`go-qrcode` is used only to encode the join URL into a QR module matrix; the
relay renders that matrix itself as a standalone SVG (`qr.go`), so no QR
image assets or additional runtime dependencies are bundled.

The Go standard library is used under its own BSD-style license.
