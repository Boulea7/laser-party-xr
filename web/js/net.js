// js/net.js — host-side relay client.
//
// Speaks the Laser Party envelope protocol (relay/protocol.go):
//   { t, room?, from?, seq?, to?, payload }
// The relay stamps seq and routes; this client only sends with t/payload/to.
//
// The host is the authoritative game client; every game event and the 12 Hz
// state snapshot are broadcast here, and phone op.intent frames arrive here.

const PING_INTERVAL_MS = 20000;
const RECONNECT_BASE_MS = 600;
const RECONNECT_MAX_MS = 8000;

export class HostNet extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.url = null;
    this.connected = false;
    this.closedByUser = false;
    this.reconnectAttempts = 0;
    this.pingTimer = 0;
    this.reconnectTimer = 0;
    this.pending = new Map(); // ref -> {resolve, reject, timer}
    this._ref = 0;
    this.room = null; // { code, token, memberId, pairCode, urls, config }
  }

  static wsURL() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }

  connect(url = HostNet.wsURL()) {
    this.url = url;
    this.closedByUser = false;
    return this._open();
  }

  // Manual retry from the boot error card.
  reconnect() {
    this.closedByUser = false;
    clearTimeout(this.reconnectTimer);
    try { this.ws?.close(); } catch { /* noop */ }
    return this._open().catch(() => { /* auto-reconnect loop continues */ });
  }

  // Resolve once a socket is open (the pre-room menu socket is reaped by the
  // relay's 5 s auth timeout and cycles, so createRoom may land in a gap).
  waitOpen(timeoutMs = 8000) {
    if (this.connected && this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); this.removeEventListener('open', onOpen); resolve(); };
      const onOpen = () => finish();
      const timer = setTimeout(finish, timeoutMs);
      this.addEventListener('open', onOpen);
    });
  }

  _open() {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(this.url);
      } catch (err) {
        reject(err);
        this._scheduleReconnect();
        return;
      }
      this.ws = ws;
      let opened = false;

      const openTimer = setTimeout(() => {
        if (!opened) {
          try { ws.close(); } catch { /* noop */ }
          reject(new Error('ws-open-timeout'));
        }
      }, 8000);

      ws.addEventListener('open', () => {
        opened = true;
        clearTimeout(openTimer);
        this.connected = true;
        this.reconnectAttempts = 0;
        this._startPing();
        this._emit('status', { status: 'live' });
        resolve();
        this._emit('open');
      });

      ws.addEventListener('message', (ev) => {
        let env;
        try { env = JSON.parse(ev.data); } catch { return; }
        this._onEnvelope(env);
      });

      ws.addEventListener('close', () => {
        clearTimeout(openTimer);
        this.connected = false;
        this._stopPing();
        this._rejectAllPending(new Error('websocket closed'));
        this._emit('status', { status: 'off' });
        this._emit('close');
        if (!this.closedByUser) this._scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        // close follows; surface a waiting status.
        this._emit('status', { status: 'wait' });
      });
    });
  }

  _scheduleReconnect() {
    if (this.closedByUser) return;
    this._emit('status', { status: 'wait' });
    const attempt = ++this.reconnectAttempts;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (attempt - 1)) + Math.random() * 250;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(async () => {
      try {
        await this._open();
        // If we had a room, transparently resume the host seat.
        if (this.room?.code && this.room?.token && this.room?.memberId) {
          this.resumeHost(this.room).catch((err) => {
            // The App listens and clears the stale room / returns to menu when
            // the relay lost the in-memory room or the token is invalid.
            this._emit('resume-failed', {
              code: err?.code || 'RESUME_FAILED',
              message: err?.message || '',
            });
          });
        }
      } catch { /* _open schedules again on close path */ }
    }, delay);
  }

  close() {
    this.closedByUser = true;
    clearTimeout(this.reconnectTimer);
    this._stopPing();
    this._rejectAllPending(new Error('closed by user'));
    try { this.ws?.close(); } catch { /* noop */ }
    this.ws = null;
    this.connected = false;
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => {
      this.send('ping', { ts: Date.now() });
    }, PING_INTERVAL_MS);
  }
  _stopPing() { if (this.pingTimer) clearInterval(this.pingTimer); this.pingTimer = 0; }

  _rejectAllPending(err) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  // ---- sending ----------------------------------------------------------

  send(t, payload = {}, opts = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('websocket-not-open');
    }
    const env = { t, payload };
    if (opts.to) env.to = opts.to;
    if (this.room?.code) env.room = this.room.code;
    const text = JSON.stringify(env);
    if (text.length > 8192) throw new Error('frame-too-large');
    this.ws.send(text);
    return env;
  }

  // Wait for the next envelope matching predicate. A single waiter is used
  // for request/reply races so the losing branch leaves no orphaned timer.
  waitEnvelope(timeoutMs = 10000, predicate = () => true) {
    return new Promise((resolve, reject) => {
      const ref = `w${++this._ref}`;
      const timer = setTimeout(() => {
        this.pending.delete(ref);
        reject(new Error('envelope-timeout'));
      }, timeoutMs);
      this.pending.set(ref, { resolve, reject, timer, predicate });
    });
  }

  _onEnvelope(env) {
    if (!env || typeof env.t !== 'string') return;
    // Resolve any correlated waiter.
    for (const [ref, p] of [...this.pending]) {
      if (p.predicate(env)) {
        clearTimeout(p.timer);
        this.pending.delete(ref);
        env.__consumed = true;
        p.resolve(env);
      }
    }
    this._emit(env.t, env);
    this._emit('message', env);
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  // ---- high-level room flow --------------------------------------------

  async createRoom(config, { timeoutMs = 12000 } = {}) {
    // Register the waiter BEFORE sending so the reply cannot be missed.
    const reply = this.waitEnvelope(timeoutMs, (e) =>
      (e.t === 'room.created' && !!e.payload?.code) || e.t === 'error');
    this.send('room.create', { config });
    const env = await reply;
    if (env.t === 'error') {
      const p = env.payload || {};
      throw new NetError(p.code || 'CREATE_FAILED', p.message || 'room.create rejected', p);
    }
    this._adoptCreated(env.payload);
    return this.room;
  }

  async resumeHost(room, { timeoutMs = 8000 } = {}) {
    const reply = this.waitEnvelope(timeoutMs, (e) =>
      (e.t === 'room.created' && e.payload?.code === room.code) || e.t === 'error');
    this.send('host.resume', { code: room.code, token: room.token, memberId: room.memberId });
    const env = await reply;
    if (env.t === 'error') {
      const p = env.payload || {};
      throw new NetError(p.code || 'RESUME_FAILED', p.message || 'host.resume rejected', p);
    }
    this._adoptCreated(env.payload);
    return this.room;
  }

  _adoptCreated(p) {
    this.room = {
      code: p.code,
      token: p.token,
      memberId: p.memberId,
      pairCode: p.pairCode || '',
      urls: Array.isArray(p.urls) ? p.urls : [],
      config: p.config || null,
    };
    try {
      localStorage.setItem('lp.hostRoom', JSON.stringify({
        code: this.room.code, token: this.room.token, memberId: this.room.memberId,
      }));
    } catch { /* storage unavailable */ }
    this._emit('room', this.room);
  }

  clearSavedRoom() {
    try { localStorage.removeItem('lp.hostRoom'); } catch { /* ignore */ }
  }

  static loadSavedRoom() {
    try {
      const raw = localStorage.getItem('lp.hostRoom');
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  qrSrc() {
    if (!this.room) return '';
    return `/qr.svg?room=${encodeURIComponent(this.room.code)}&token=${encodeURIComponent(this.room.token)}`;
  }

  joinURL() {
    if (this.room?.urls?.[0]) return this.room.urls[0];
    if (!this.room) return '';
    const proto = location.protocol === 'https:' ? 'https' : 'http';
    return `${proto}://${location.host}/phone/?room=${this.room.code}&token=${this.room.token}`;
  }

  // ---- host broadcasts ---------------------------------------------------

  sendLobbyConfig(config, turnOrder) {
    this.send('lobby.config', { config, turnOrder });
  }
  sendRoundStart(payload) { this.send('round.start', payload); }
  sendState(snapshot) { this.send('state', snapshot); }
  sendGameEvent(ev) { this.send('event', ev); }
  sendAck(to, payload) { this.send('op.ack', payload, { to }); }
  sendStateFull(to, payload) { this.send('state.full', payload, { to }); }
  kick(memberId) { this.send('host.kick', { memberId }); }
  closeRoom() {
    try { this.send('host.close', {}); } catch { /* socket may be gone */ }
    this.clearSavedRoom();
  }
}

export class NetError extends Error {
  constructor(code, message, payload) {
    super(message);
    this.name = 'NetError';
    this.code = code;
    this.payload = payload;
  }
}
