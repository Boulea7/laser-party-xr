package main

import (
	"bytes"
	"encoding/xml"
	"net/http"
	"strings"

	qrcode "github.com/skip2/go-qrcode"
)

// qrSVGSize is the rendered SVG viewport size in user units; modules are
// drawn at integer coordinates so crispEdges keeps the scan sharp.
const qrSVGSize = 320

// renderQRSVG encodes content as a QR code (error correction M) and renders
// the module matrix as a standalone SVG document. The go-qrcode Bitmap
// includes the quiet zone and reports true for dark (foreground) modules.
func renderQRSVG(content string) ([]byte, error) {
	qr, err := qrcode.New(content, qrcode.Medium)
	if err != nil {
		return nil, err
	}
	bitmap := qr.Bitmap()
	n := len(bitmap)

	var buf bytes.Buffer
	buf.WriteString(xml.Header)
	buf.WriteString(`<svg xmlns="http://www.w3.org/2000/svg" width="`)
	buf.WriteString(itoa(qrSVGSize))
	buf.WriteString(`" height="`)
	buf.WriteString(itoa(qrSVGSize))
	buf.WriteString(`" viewBox="0 0 `)
	buf.WriteString(itoa(n))
	buf.WriteString(` `)
	buf.WriteString(itoa(n))
	buf.WriteString(`" role="img" aria-label="Laser Party join QR code">`)
	buf.WriteString(`<title>Laser Party join QR</title>`)
	// White background (the bitmap already carries a quiet zone, but an
	// explicit rect guarantees contrast on any host page).
	buf.WriteString(`<rect width="100%" height="100%" fill="#ffffff"/>`)

	// One path for all dark modules keeps the document small.
	var d strings.Builder
	for y, row := range bitmap {
		for x, dark := range row {
			if !dark {
				continue
			}
			d.WriteString("M")
			d.WriteString(itoa(x))
			d.WriteByte(' ')
			d.WriteString(itoa(y))
			d.WriteString("h1v1h-1z")
		}
	}
	buf.WriteString(`<path fill="#14181f" shape-rendering="crispEdges" d="`)
	buf.WriteString(d.String())
	buf.WriteString(`"/>`)
	buf.WriteString(`</svg>`)
	return buf.Bytes(), nil
}

// darkModuleCount counts true modules in the QR bitmap (used by tests).
func darkModuleCount(content string) (int, int, error) {
	qr, err := qrcode.New(content, qrcode.Medium)
	if err != nil {
		return 0, 0, err
	}
	bmp := qr.Bitmap()
	dark := 0
	for _, row := range bmp {
		for _, v := range row {
			if v {
				dark++
			}
		}
	}
	return dark, len(bmp), nil
}

// handleQR serves the SVG QR endpoint.
//
//	GET /qr.svg?room=K7QM&token=<token>  -> canonical join URL for the room
//	GET /qr.svg?text=<arbitrary text>     -> generic QR (capped length)
//
// The room form verifies the token before encoding so the endpoint cannot be
// used to mint QR codes for rooms the caller does not belong to.
func (s *Server) handleQR(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	content := ""

	if code := strings.TrimSpace(q.Get("room")); code != "" {
		token := q.Get("token")
		room := s.hub.Get(code)
		if room == nil {
			writeJSONError(w, http.StatusNotFound, ErrorPayload{Code: ErrRoomNotFound, Message: "room does not exist"})
			return
		}
		room.mu.RLock()
		ok := tokenMatches(room.tokenHash, token)
		room.mu.RUnlock()
		if !ok {
			writeJSONError(w, http.StatusForbidden, ErrorPayload{Code: ErrBadToken, Message: "invalid token"})
			return
		}
		content = s.joinURL(s.advertisedBase(r), room.Code, token)
	} else if text := q.Get("text"); text != "" {
		content = truncateRunes(text, 256)
	} else if u := q.Get("url"); u != "" {
		content = truncateRunes(u, 256)
	} else {
		writeJSONError(w, http.StatusBadRequest, ErrorPayload{Code: ErrBadRequest, Message: "room+token or text required"})
		return
	}

	svg, err := renderQRSVG(content)
	if err != nil {
		s.log.Printf("qr render failed: %v", err)
		writeJSONError(w, http.StatusInternalServerError, ErrorPayload{Code: ErrBadRequest, Message: "could not encode QR"})
		return
	}
	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(svg)
}

// itoa is a tiny allocation-free integer formatter for SVG coordinates.
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
