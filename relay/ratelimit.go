package main

import (
	"math"
	"sync"
	"time"
)

// tokenBucket is a thread-safe token bucket. It is used for per-connection
// message rate (30 msg/s) and per-member op.intent rate (20/s).
type tokenBucket struct {
	mu     sync.Mutex
	rate   float64 // replenishment tokens per second
	burst  float64 // maximum accumulated tokens
	tokens float64
	last   time.Time
}

func newTokenBucket(rate float64, burst int) *tokenBucket {
	if rate <= 0 {
		rate = 1e9 // effectively unlimited when disabled
	}
	if burst <= 0 {
		burst = int(rate)
	}
	return &tokenBucket{rate: rate, burst: float64(burst), tokens: float64(burst)}
}

// Allow consumes one token if available at now.
func (b *tokenBucket) Allow(now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.last.IsZero() {
		b.last = now
		b.tokens = b.burst
	}
	elapsed := now.Sub(b.last).Seconds()
	b.last = now
	if elapsed > 0 {
		b.tokens = math.Min(b.burst, b.tokens+elapsed*b.rate)
	}
	if b.tokens >= 1 {
		b.tokens -= 1
		return true
	}
	return false
}

// slidingLimiter is a fixed-count sliding window per string key. Used for
// IP-scoped WS upgrade (30/min) and room creation (10/hour).
type slidingLimiter struct {
	mu     sync.Mutex
	window time.Duration
	max    int
	hits   map[string][]time.Time
}

func newSlidingLimiter(window time.Duration, max int) *slidingLimiter {
	return &slidingLimiter{window: window, max: max, hits: make(map[string][]time.Time)}
}

// Allow records an event for key and reports whether the limit is still met.
// Old timestamps are pruned.
func (l *slidingLimiter) Allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-l.window)
	old := l.hits[key]
	kept := old[:0]
	for _, t := range old {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= l.max {
		l.hits[key] = kept
		return false
	}
	kept = append(kept, now)
	l.hits[key] = kept
	return true
}

// Prune drops expired timestamps for every key and deletes keys whose window
// is empty. The janitor calls this so the per-IP maps cannot grow without
// bound when many distinct source IPs hit the relay (review R2#20).
func (l *slidingLimiter) Prune(now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-l.window)
	for key, old := range l.hits {
		kept := make([]time.Time, 0, len(old))
		for _, t := range old {
			if t.After(cutoff) {
				kept = append(kept, t)
			}
		}
		if len(kept) == 0 {
			delete(l.hits, key)
		} else {
			l.hits[key] = kept
		}
	}
}

// joinFailTracker implements the GDD §12.6 join-failure policy: maxFails
// failures within window trigger a ban for banDuration. Successful joins
// reset the counter for the IP.
type joinFailTracker struct {
	mu          sync.Mutex
	window      time.Duration
	maxFails    int
	banDuration time.Duration
	fails       map[string][]time.Time
	bannedUntil map[string]time.Time
}

func newJoinFailTracker(window time.Duration, maxFails int, ban time.Duration) *joinFailTracker {
	return &joinFailTracker{
		window:      window,
		maxFails:    maxFails,
		banDuration: ban,
		fails:       make(map[string][]time.Time),
		bannedUntil: make(map[string]time.Time),
	}
}

// Banned reports whether ip is currently in the penalty box. Expired bans are
// cleared lazily.
func (t *joinFailTracker) Banned(ip string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	until, ok := t.bannedUntil[ip]
	if !ok {
		return false
	}
	if now.Before(until) {
		return true
	}
	delete(t.bannedUntil, ip)
	delete(t.fails, ip)
	return false
}

// RecordFailure adds one failed join attempt and returns true if this failure
// (or an earlier one in the window) has triggered a ban.
func (t *joinFailTracker) RecordFailure(ip string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	cutoff := now.Add(-t.window)
	old := t.fails[ip]
	kept := old[:0]
	for _, ft := range old {
		if ft.After(cutoff) {
			kept = append(kept, ft)
		}
	}
	kept = append(kept, now)
	t.fails[ip] = kept
	if len(kept) >= t.maxFails {
		t.bannedUntil[ip] = now.Add(t.banDuration)
		return true
	}
	return false
}

// Reset clears failure state after a successful join.
func (t *joinFailTracker) Reset(ip string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.fails, ip)
	delete(t.bannedUntil, ip)
}

// Prune removes expired bans and failure slices with no hits inside the
// window, keeping the tracker maps bounded across distinct IPs.
func (t *joinFailTracker) Prune(now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for ip, until := range t.bannedUntil {
		if !now.Before(until) {
			delete(t.bannedUntil, ip)
		}
	}
	cutoff := now.Add(-t.window)
	for ip, old := range t.fails {
		kept := make([]time.Time, 0, len(old))
		for _, ft := range old {
			if ft.After(cutoff) {
				kept = append(kept, ft)
			}
		}
		if len(kept) == 0 {
			delete(t.fails, ip)
		} else {
			t.fails[ip] = kept
		}
	}
}

// intervalGate enforces a minimum spacing between events for one member
// (reaction: 1 per 1.2 s). Zero value is not ready; use newIntervalGate.
type intervalGate struct {
	mu   sync.Mutex
	last time.Time
}

// Allow reports whether an event is permitted at now and updates the last
// event time when allowed.
func (g *intervalGate) Allow(now time.Time, minInterval time.Duration) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.last.IsZero() && now.Sub(g.last) < minInterval {
		return false
	}
	g.last = now
	return true
}

// windowCounter enforces max events per window for one member (chat:
// 3 per 10 s).
type windowCounter struct {
	mu     sync.Mutex
	window time.Duration
	max    int
	times  []time.Time
}

func newWindowCounter(window time.Duration, max int) *windowCounter {
	return &windowCounter{window: window, max: max}
}

func (c *windowCounter) Allow(now time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	cutoff := now.Add(-c.window)
	kept := c.times[:0]
	for _, t := range c.times {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= c.max {
		c.times = kept
		return false
	}
	c.times = append(kept, now)
	return true
}
