// net.js — phone WebSocket client for the Laser Party relay.
//
// Responsibilities (GDD §2.6, §12.5):
//  - open /ws (URL derived by protocol.resolveWsUrl),
//  - send the first join within the relay's 5 s auth window,
//  - application ping every 15 s,
//  - exponential backoff reconnect (0.5→1→2→5 s) and automatic re-join with
//    the persisted memberId so the relay reuses the seat/nickname,
//  - decode envelopes and emit high-level events to the store/app.
//
// The class is DOM-adjacent (WebSocket) but contains no rendering.

import { decodeEnvelope, encodeEnvelope, T, buildPingPayload } from './protocol.js';
import { backoffDelayMs } from './cooldown.js';

export class RelaySocket {
  // handlers: onStatus(status, info), onEnvelope(env), onLog?(msg)
  constructor({ url, onStatus, onEnvelope, onLog } = {}) {
    this.url = url;
    this.onStatus = onStatus || (() => {});
    this.onEnvelope = onEnvelope || (() => {});
    this.onLog = onLog || (() => {});

    this.ws = null;
    this.closedByUser = false;
    this.attempt = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this._joinPayload = null;
    this._connecting = false;
    this._gen = 0;
    this.lastPongAt = 0;
  }

  // Store the join payload used for the initial join and every reconnect.
  setJoinPayload(payload) {
    this._joinPayload = payload;
  }

  connect() {
    this.closedByUser = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Tear down any previous socket so a fresh join does not overlap. The
    // generation guard makes the old socket's close handler a no-op.
    this._gen += 1;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try { old.close(); } catch { /* ignore */ }
    }
    this._open();
  }

  _open() {
    if (this._connecting) return;
    const gen = this._gen;
    this._connecting = true;
    this.onStatus('connecting', { attempt: this.attempt });
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this._connecting = false;
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (gen !== this._gen) return;
      this._connecting = false;
      this.attempt = 0;
      this.onStatus('open', { attempt: 0 });
      this._startHeartbeat();
      if (this._joinPayload) {
        this.send(T.JOIN, this._joinPayload);
      }
    });

    ws.addEventListener('message', (ev) => {
      if (gen !== this._gen) return;
      const text = typeof ev.data === 'string' ? ev.data : '';
      if (!text) return;
      const decoded = decodeEnvelope(text);
      if (!decoded.ok) {
        this.onLog('bad frame: ' + decoded.error);
        return;
      }
      const env = decoded.env;
      if (env.t === T.PONG) {
        this.lastPongAt = Date.now();
        return;
      }
      this.onEnvelope(env);
    });

    ws.addEventListener('close', (ev) => {
      if (gen !== this._gen) return;
      this._connecting = false;
      this._stopHeartbeat();
      this.onStatus('closed', { code: ev.code, reason: ev.reason, clean: ev.wasClean });
      // 4003 = kicked by host; the app handles the KICKED error frame which
      // usually arrives just before the close. Do not reconnect after a
      // deliberate user leave or a kick.
      if (this.closedByUser || ev.code === 4003) return;
      this._scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      if (gen !== this._gen) return;
      // close event follows; reconnect is driven from close.
      this.onStatus('error', {});
    });
  }

  _scheduleReconnect() {
    if (this.closedByUser) return;
    if (this.reconnectTimer) return;
    const delay = backoffDelayMs(this.attempt);
    this.attempt += 1;
    this.onStatus('reconnecting', { attempt: this.attempt, delay });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._open();
    }, delay);
  }

  // Manual reconnect (user tapping Retry).
  reconnectNow() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.attempt = 0;
    this._gen += 1;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try { old.close(); } catch { /* ignore */ }
    }
    this._open();
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send(T.PING, buildPingPayload(Date.now()));
      }
    }, 15000);
  }

  _stopHeartbeat() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  // Send an envelope. Returns false when the socket is not open.
  send(t, payload, fields) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(encodeEnvelope(t, payload, fields));
      return true;
    } catch (err) {
      this.onLog('send failed: ' + err.message);
      return false;
    }
  }

  // Graceful user-initiated leave: stop reconnecting and close.
  close() {
    this.closedByUser = true;
    this._gen += 1;
    this._stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try { old.close(1000, 'user leave'); } catch { /* ignore */ }
    }
    this.onStatus('closedByUser', {});
  }
}
