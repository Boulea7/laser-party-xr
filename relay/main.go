package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run parses flags and runs the relay until SIGINT/SIGTERM or a fatal error.
// It returns a process exit code.
func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("laser-party-relay", flag.ContinueOnError)
	fs.SetOutput(stderr)

	lan := fs.Bool("lan", false, "listen on 0.0.0.0 (LAN mode) instead of loopback 127.0.0.1")
	addr := fs.String("addr", "", "listen address (e.g. 127.0.0.1:8080 or :8080); overrides --lan/--port")
	port := fs.Int("port", 8080, "listen port (used when --addr is empty)")
	webDir := fs.String("web-dir", "", "directory containing the headset web app (default: auto-detect ./web or ../web)")
	phoneDir := fs.String("phone-dir", "", "directory containing the phone PWA (default: auto-detect ./phone or ../phone)")
	audioDir := fs.String("audio-dir", "", "directory containing audio cues (default: auto-detect ./assets/audio or ../assets/audio)")
	baseURL := fs.String("base-url", "", "advertised origin for join URLs and QR content (default: scheme://Host)")
	tlsCert := fs.String("tls-cert", "", "TLS certificate PEM path")
	tlsKey := fs.String("tls-key", "", "TLS private key PEM path")
	tlsAuto := fs.Bool("tls-auto", false, "generate an ephemeral self-signed certificate and print its fingerprint")
	maxRooms := fs.Int("max-rooms", DefaultOptions().MaxRooms, "maximum concurrent rooms")
	maxMembers := fs.Int("max-members", DefaultOptions().MaxMembers, "maximum members per room (host included)")

	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	logger := log.New(stdout, "", log.LstdFlags)

	listenAddr := *addr
	if listenAddr == "" {
		host := "127.0.0.1"
		if *lan {
			host = "0.0.0.0"
		}
		listenAddr = net.JoinHostPort(host, fmt.Sprintf("%d", *port))
	}

	web, phone, audio := resolveDefaultDirs(*webDir, *phoneDir, *audioDir)

	opts := DefaultOptions()
	opts.Addr = listenAddr
	opts.WebDir = web
	opts.PhoneDir = phone
	opts.AudioDir = audio
	opts.BaseURL = strings.TrimRight(*baseURL, "/")
	opts.TLSCert = *tlsCert
	opts.TLSKey = *tlsKey
	opts.TLSAuto = *tlsAuto
	opts.MaxRooms = *maxRooms
	opts.MaxMembers = *maxMembers

	srv := NewServer(opts, logger)
	httpSrv := &http.Server{
		Addr:              listenAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// ReadTimeout bounds the full request read (headers + body); WebSocket
		// connections are hijacked during Upgrade and then governed by the
		// pump's own read deadlines, so long-lived WS sessions are unaffected.
		ReadTimeout: 15 * time.Second,
		// IdleTimeout reaps keep-alive connections that never send another
		// request; hijacked WS conns are not tracked by the HTTP server.
		IdleTimeout: 60 * time.Second,
	}
	srv.SetHTTPServer(httpSrv)

	// TLS configuration.
	var tlsConfig *tls.Config
	useTLS := false
	switch {
	case *tlsCert != "" && *tlsKey != "":
		pair, err := tls.LoadX509KeyPair(*tlsCert, *tlsKey)
		if err != nil {
			logger.Printf("fatal: load TLS keypair: %v", err)
			return 1
		}
		tlsConfig = &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS12}
		useTLS = true
	case *tlsAuto:
		cert, fp, err := ephemeralSelfSignedCert()
		if err != nil {
			logger.Printf("fatal: generate self-signed certificate: %v", err)
			return 1
		}
		tlsConfig = &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}
		useTLS = true
		logger.Printf("TLS auto: ephemeral self-signed certificate SHA-256 fingerprint: %s", fp)
		logger.Printf("Trust it once on the headset/phone (or use HTTP for same-machine testing).")
	case (*tlsCert != "") != (*tlsKey != ""):
		logger.Printf("fatal: --tls-cert and --tls-key must be provided together")
		return 2
	}

	printStartupBanner(logger, listenAddr, *lan, useTLS, opts, web, phone, audio)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		if useTLS {
			// ServeTLS with an already-configured certificate skips file loading
			// when certFile/keyFile are empty.
			ln, err := net.Listen("tcp", listenAddr)
			if err != nil {
				errCh <- err
				return
			}
			httpSrv.TLSConfig = tlsConfig
			errCh <- httpSrv.ServeTLS(ln, "", "")
		} else {
			errCh <- httpSrv.ListenAndServe()
		}
	}()

	select {
	case <-ctx.Done():
		logger.Printf("shutdown signal received; closing rooms and HTTP server…")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Printf("shutdown error: %v", err)
		}
		logger.Printf("Laser Party relay stopped.")
		return 0
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Printf("fatal: server error: %v", err)
			return 1
		}
		return 0
	}
}

func printStartupBanner(logger *log.Logger, listenAddr string, lan, useTLS bool, opts Options, web, phone, audio string) {
	scheme := "http"
	if useTLS {
		scheme = "https"
	}
	logger.Printf("Laser Party relay v%s", Version)
	logger.Printf("  listen : %s (%s)", listenAddr, loopbackDescription(listenAddr, lan))
	logger.Printf("  web    : %s%s", web, dirMarker(web))
	logger.Printf("  phone  : %s%s", phone, dirMarker(phone))
	logger.Printf("  audio  : %s%s", audio, dirMarker(audio))
	logger.Printf("  limits : max rooms=%d max members/room=%d", opts.MaxRooms, opts.MaxMembers)

	if lan {
		logger.Printf("  ----------------------------------------------------------------")
		logger.Printf("  LAN MODE: reachable by devices on your Wi-Fi (0.0.0.0).")
		logger.Printf("  Do NOT run on public/shared networks. No internet tunnel is provided.")
		logger.Printf("  ----------------------------------------------------------------")
		for _, ip := range localIPv4s() {
			_, port, _ := net.SplitHostPort(listenAddr)
			logger.Printf("  LAN URL: %s://%s:%s/", scheme, ip, port)
		}
	} else {
		host, port, err := net.SplitHostPort(listenAddr)
		if err == nil && (host == "127.0.0.1" || host == "localhost" || host == "") {
			logger.Printf("  local  : %s://127.0.0.1:%s/", scheme, port)
		}
	}
	hintHost := listenAddr
	if host, port, err := net.SplitHostPort(listenAddr); err == nil && host == "0.0.0.0" {
		hintHost = net.JoinHostPort("127.0.0.1", port)
	}
	logger.Printf("  create room: curl -s -X POST %s://%s/api/room", scheme, hintHost)
}

func loopbackDescription(listenAddr string, lan bool) string {
	host, _, err := net.SplitHostPort(listenAddr)
	if err != nil {
		return "custom address"
	}
	if host == "0.0.0.0" || lan {
		return "all interfaces (LAN)"
	}
	return "loopback only"
}

func dirMarker(dir string) string {
	if st, err := os.Stat(dir); err == nil && st.IsDir() {
		return " [found]"
	}
	return " [missing — built-in status page / 404 until created]"
}

// localIPv4s returns non-loopback IPv4 addresses of up interfaces.
func localIPv4s() []string {
	var out []string
	ifaces, err := net.Interfaces()
	if err != nil {
		return out
	}
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := ifc.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			var ip net.IP
			switch v := a.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			if ip == nil {
				continue
			}
			if v4 := ip.To4(); v4 != nil {
				out = append(out, v4.String())
			}
		}
	}
	return out
}

// ephemeralSelfSignedCert creates a self-signed ECDSA certificate valid for
// localhost and all current LAN IPv4 addresses. It is held in memory only.
func ephemeralSelfSignedCert() (tls.Certificate, string, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	now := time.Now()
	tmpl := x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "laser-party-relay", Organization: []string{"Laser Party"}},
		NotBefore:    now.Add(-time.Hour),
		NotAfter:     now.Add(365 * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{"localhost"},
		IPAddresses:  []net.IP{net.IPv4(127, 0, 0, 1)},
	}
	for _, ip := range localIPv4s() {
		if parsed := net.ParseIP(ip).To4(); parsed != nil {
			tmpl.IPAddresses = append(tmpl.IPAddresses, parsed)
		}
	}

	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})

	pair, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	fp := sha256.Sum256(der)
	// Colon-separated SHA-256 fingerprint like browsers show.
	hexBytes := make([]string, sha256.Size)
	for i, b := range fp {
		hexBytes[i] = fmt.Sprintf("%02X", b)
	}
	return pair, strings.Join(hexBytes, ":"), nil
}
