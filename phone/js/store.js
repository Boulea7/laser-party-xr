// store.js — phone-side client state. The phone is never authoritative: it
// mirrors relay roster/phase and host state snapshots, keeps the live event
// feed, accumulates party standings from summary events, and tracks transient
// toasts. No DOM here; app.js subscribes and renders.

import { REACTION_EMOJIS, errorI18nKey } from './protocol.js';

const FEED_LIMIT = 60;
const TOAST_TTL_MS = 3600;

export class PhoneStore {
  constructor() {
    // Connection/session
    this.connStatus = 'idle'; // idle|connecting|open|reconnecting|closed|closedByUser|error
    this.connInfo = { attempt: 0, delay: 0, code: 0 };
    this.session = {
      code: '', token: '', pairCode: '', memberId: '', memberToken: '',
      role: 'viewer', name: '', lang: 'zh', relay: '',
    };
    this.kicked = false;
    this.roomClosed = null; // {reason} | null
    this.hostLost = false;

    // Room mirror (from joined/roster/lobby.config/round.start/state)
    this.roster = { hostId: '', phase: 'lobby', runnerId: '', members: [] };
    this.config = null; // normalized RoomConfig from lobby.config/round.start
    this.turnOrder = [];

    // Round mirror
    this.roundStart = null; // raw round.start payload
    this.state = null; // latest 10–15 Hz state snapshot
    this.summary = null; // latest summary event payload
    this.roundEnd = null; // {reason, at}

    // Feed (newest last, capped)
    this.feed = [];
    this.feedSeq = 0;
    this.reactions = []; // recent floating reactions {id,emoji,name,at}
    this.toasts = [];

    // Party standings accumulated across summary events: memberId -> row
    this.standings = new Map();
    this.championId = null;
    this.bestDirector = null;
    // Idempotency keys: the host may send both round-end.summary and a summary
    // event (and state.full may replay one after reconnect); each round's
    // results must count exactly once.
    this._seenStandingKeys = new Set();

    // Local UI interaction state
    this.view = 'join'; // join|role|lobby|console|board|summary
    this.summaryReturnView = 'board';
    this.yourTurnDismissedRound = null;
    this.sweepBias = 0;
    this.tiltOn = false;
    this.muted = false;
    this.hapticsOn = true;
    this.installAvailable = false;

    this._listeners = new Set();
    this._toastTimers = new Map();
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  emit(kind = 'change') {
    for (const fn of this._listeners) {
      try { fn(kind, this); } catch (err) { console.error('store listener error', err); }
    }
  }

  // ---- session helpers ----------------------------------------------------

  setSession(patch) {
    Object.assign(this.session, patch);
  }

  get me() {
    return this.roster.members.find((m) => m.id === this.session.memberId) || null;
  }

  get myRole() {
    // Prefer the roster role (relay-authoritative); fall back to session.
    return this.me?.role || this.session.role || 'viewer';
  }

  get hostMember() {
    return this.roster.members.find((m) => m.id === this.roster.hostId) || null;
  }

  get isMyTurn() {
    const roundId = this.roundStart?.roundId || this.state?.roundId;
    if (!this.session.memberId || !roundId) return false;
    const runnerId = this.roundStart?.playerId || this.state?.runnerId || this.roster.runnerId;
    return runnerId === this.session.memberId && this.yourTurnDismissedRound !== roundId;
  }

  // ---- toasts -------------------------------------------------------------
  // `key` is an i18n key; `vars` are interpolation values. The UI translates.
  toast(key, vars = {}, kind = 'info', ttl = TOAST_TTL_MS) {
    const id = ++this.feedSeq;
    this.toasts.push({ id, key, vars, kind, at: Date.now() });
    if (this.toasts.length > 4) this.toasts.shift();
    this.emit('toast');
    const timer = setTimeout(() => this.dismissToast(id), ttl);
    this._toastTimers.set(id, timer);
    return id;
  }

  dismissToast(id) {
    const i = this.toasts.findIndex((t) => t.id === id);
    if (i >= 0) this.toasts.splice(i, 1);
    const timer = this._toastTimers.get(id);
    if (timer) clearTimeout(timer);
    this._toastTimers.delete(id);
    this.emit('toast');
  }

  // ---- envelope ingestion -------------------------------------------------

  handleEnvelope(env) {
    const p = env.payload || {};
    switch (env.t) {
      case 'joined':
        this._handleJoined(p);
        break;
      case 'roster':
        this._handleRoster(p);
        break;
      case 'presence':
        this._handlePresence(p);
        break;
      case 'lobby.config':
        if (p.config) this.config = { ...this.config, ...p.config };
        if (Array.isArray(p.turnOrder)) this.turnOrder = p.turnOrder;
        this._handleRoster(this.roster); // roster is also broadcast by relay
        break;
      case 'round.start':
        this.roundStart = p;
        this.roundEnd = null;
        this.summary = null;
        this.yourTurnDismissedRound = null;
        // The host's round.start payload carries no timestamp; stamp ingestion
        // time so the feed formatter never renders "Invalid Date".
        this.addFeed({ type: 'round-start', ...p, at: Date.now() });
        this.emit('round-start');
        break;
      case 'state':
        this.state = p;
        if (p.phase) this.roster.phase = p.phase;
        if (p.runnerId) this.roster.runnerId = p.runnerId;
        this._updateHostLost();
        this.emit('state');
        break;
      case 'state.full':
        this.state = p;
        // The host replays its capped event log under `eventLog`; older builds
        // (and the store tests) used `events`. Accept both.
        const replayLog = Array.isArray(p.eventLog) ? p.eventLog : p.events;
        if (Array.isArray(replayLog)) {
          // Host may include recent event log; merge any we missed.
          for (const ev of replayLog) this._ingestGameEvent(ev);
        }
        this.emit('state');
        break;
      case 'event':
        this._ingestGameEvent(p);
        break;
      case 'reaction':
        this._handleReaction(p);
        break;
      case 'chat':
        this.addFeed({ type: 'chat', name: p.name || '?', text: p.text, at: Date.now() });
        this.emit('feed');
        break;
      case 'op.ack':
        this._handleOpAck(p);
        break;
      case 'error':
        this._handleError(p);
        break;
      case 'room.closed':
        this.roomClosed = { reason: p.reason || 'host-left' };
        this.emit('room-closed');
        break;
      default:
        // pong and unknown-to-phone types are ignored.
        break;
    }
  }

  _handleJoined(p) {
    this.session.memberId = p.memberId || this.session.memberId;
    // The relay issues a fresh per-member token on every new membership; on
    // reconnect reuse it must echo the same token. Never overwrite a known
    // token with an empty payload.
    if (p.memberToken) this.session.memberToken = p.memberToken;
    this.session.code = p.code || this.session.code;
    if (p.role) this.session.role = p.role;
    this.kicked = false;
    this.roomClosed = null;
    this._handleRoster(p);
    this.emit('joined');
  }

  _handleRoster(p) {
    if (!p || !Array.isArray(p.members)) return;
    this.roster = {
      hostId: p.hostId || this.roster.hostId,
      phase: p.phase || this.roster.phase || 'lobby',
      runnerId: p.runnerId || this.roster.runnerId || '',
      members: p.members,
    };
    this._updateHostLost();
    this.emit('roster');
  }

  _handlePresence(p) {
    const m = this.roster.members.find((x) => x.id === p.memberId);
    if (m) m.online = Boolean(p.online);
    this._updateHostLost();
    this.emit('roster');
  }

  _updateHostLost() {
    const host = this.hostMember;
    this.hostLost = Boolean(host && host.online === false && !this.roomClosed);
  }

  _handleReaction(p) {
    const emoji = REACTION_EMOJIS.includes(p.emoji) ? p.emoji : 'tada';
    const entry = {
      id: ++this.feedSeq,
      type: 'reaction',
      emoji,
      name: p.name || '?',
      at: Date.now(),
    };
    this.reactions.push(entry);
    if (this.reactions.length > 24) this.reactions.shift();
    this.addFeed(entry);
    this.emit('reaction');
  }

  _ingestGameEvent(p) {
    if (!p || !p.kind) return;
    if (p.kind === 'summary') {
      this.summary = p;
      this._accumulateStandings(p);
      this.addFeed({ type: 'summary', ...p, at: Date.now() });
      this.emit('summary');
      return;
    }
    if (p.kind === 'round-end') {
      this.roundEnd = { reason: p.reason, at: Date.now(), summary: p.summary || null };
      if (p.summary) {
        this.summary = p.summary;
        this._accumulateStandings(p.summary);
        // The host forwards round-end with the enriched summary nested (it may
        // also send a dedicated `summary` event). The phone navigation only
        // listens for the `summary` store signal, so emit it here too; the
        // standings idempotency key makes the duplicate dedicated event safe.
        this.emit('summary');
      }
    }
    this.addFeed({ type: 'event', ...p, at: Date.now() });
    // Haptic cues for impactful events when the phone is the operator/viewer.
    if (p.kind === 'hit') this.emit('haptic', 'hit');
    else if (p.kind === 'near' || p.kind === 'close') this.emit('haptic', 'near');
    this.emit('event');
  }

  _accumulateStandings(summary) {
    if (!summary || !Array.isArray(summary.results)) return;
    // Dedup key: round id plus the score signature of the result set.
    const signature = summary.results
      .map((r) => `${r.memberId}:${r.score}`)
      .sort()
      .join('|');
    const key = `${summary.roundId || 'round'}::${signature}`;
    if (this._seenStandingKeys.has(key)) return;
    this._seenStandingKeys.add(key);
    for (const r of summary.results) {
      const row = this.standings.get(r.memberId) || {
        memberId: r.memberId, name: r.name, color: r.color || '#2F6BFF',
        total: 0, maxCombo: 0, near: 0, close: 0, rounds: 0,
      };
      row.total += Number(r.score) || 0;
      row.maxCombo = Math.max(row.maxCombo, Number(r.maxCombo) || 0);
      row.near += Number(r.near) || 0;
      row.close += Number(r.close) || 0;
      row.rounds += 1;
      if (r.name) row.name = r.name;
      if (r.color) row.color = r.color;
      this.standings.set(r.memberId, row);
    }
    if (summary.championId) this.championId = summary.championId;
    if (summary.operator) this.bestDirector = summary.operator;
  }

  standingsSorted() {
    return [...this.standings.values()].sort((a, b) =>
      (b.total - a.total) || (b.maxCombo - a.maxCombo) || (b.near - a.near));
  }

  addFeed(entry) {
    this.feed.push(entry);
    if (this.feed.length > FEED_LIMIT) this.feed.splice(0, this.feed.length - FEED_LIMIT);
    this.emit('feed');
  }

  _handleOpAck(p) {
    this.lastAck = p;
    if (p.ok === false) {
      const reason = p.reason || 'unknown';
      const key = {
        cooldown: 'op.denyCooldown',
        energy: 'op.denyEnergy',
        'fairness-fallback': 'op.fairnessFallback',
        'bad-state': 'op.denyState',
      }[reason] || 'phone.error.unknown';
      this.toast(key, {}, reason === 'fairness-fallback' ? 'warn' : 'error');
      this.emit('op-ack');
    } else {
      // The host queues the safe wave but flags that the fairness guard
      // substituted a pattern; GDD §7.3.3 requires the operator notice even
      // though the intent was accepted.
      if (p.fairnessFallback) {
        this.toast('op.fairnessFallback', {}, 'warn');
      }
      this.emit('op-ack');
    }
  }

  _handleError(p) {
    if (!p || !p.code) return;
    this.lastError = p;
    if (p.code === 'KICKED') {
      this.kicked = true;
      this.emit('kicked');
      return;
    }
    if (p.code === 'ROOM_CLOSED') {
      this.roomClosed = { reason: 'shutdown' };
      this.emit('room-closed');
      return;
    }
    // ROLE_TAKEN carries the occupant name in the relay message.
    if (p.code === 'ROLE_TAKEN') {
      const nameMatch = /taken by (.+)$/i.exec(p.message || '');
      this.toast('toast.seatTaken', nameMatch ? { name: nameMatch[1] } : {}, 'error');
      this.emit('error');
      return;
    }
    this.toast(errorI18nKey(p.code), {}, 'error');
    this.emit('error');
  }

  // Called by app when the user dismisses the your-turn overlay.
  dismissYourTurn() {
    this.yourTurnDismissedRound = this.roundStart?.roundId || this.state?.roundId || null;
    this.emit('your-turn-dismissed');
  }

  resetRoomState() {
    this.roster = { hostId: '', phase: 'lobby', runnerId: '', members: [] };
    this.config = null;
    this.turnOrder = [];
    this.roundStart = null;
    this.state = null;
    this.summary = null;
    this.roundEnd = null;
    this.feed = [];
    this.reactions = [];
    this.standings.clear();
    this._seenStandingKeys.clear();
    this.championId = null;
    this.bestDirector = null;
    this.kicked = false;
    this.roomClosed = null;
    this.hostLost = false;
    this.yourTurnDismissedRound = null;
  }
}
