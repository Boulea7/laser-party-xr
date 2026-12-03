// protocol.js — pure Laser Party relay envelope codec and payload builders.
//
// No DOM / WebSocket dependencies: this module is imported by the phone app and
// by node --test suites. The wire format is documented in GDD §12.2–12.3 and
// implemented by relay/protocol.go + relay/ws.go.
//
// Envelope: { t, room?, from?, seq?, to?, payload? }
// Clients leave seq unset/0; the relay stamps per-room monotonic seq on every
// outbound frame.

export const PROTOCOL_VERSION = 1;

export const T = Object.freeze({
  ROOM_CREATE: 'room.create',
  ROOM_CREATED: 'room.created',
  JOIN: 'join',
  JOINED: 'joined',
  ERROR: 'error',
  ROSTER: 'roster',
  PRESENCE: 'presence',
  LOBBY_CONFIG: 'lobby.config',
  ROUND_START: 'round.start',
  STATE: 'state',
  SYNC_REQUEST: 'sync.request',
  STATE_FULL: 'state.full',
  EVENT: 'event',
  OP_INTENT: 'op.intent',
  OP_ACK: 'op.ack',
  REACTION: 'reaction',
  CHAT: 'chat',
  HOST_KICK: 'host.kick',
  HOST_CLOSE: 'host.close',
  PING: 'ping',
  PONG: 'pong',
  ROOM_CLOSED: 'room.closed',
  HOST_RESUME: 'host.resume',
  ROLE_UPDATE: 'role.update',
});

// Message types the phone may send. The relay rejects anything else from an
// authenticated phone connection.
export const PHONE_OUTBOUND_TYPES = new Set([
  T.JOIN, T.PING, T.REACTION, T.CHAT, T.OP_INTENT,
  T.SYNC_REQUEST, T.ROLE_UPDATE,
]);

export const ERROR_CODES = Object.freeze([
  'BAD_REQUEST', 'ROOM_NOT_FOUND', 'BAD_TOKEN', 'PROTOCOL_VERSION',
  'ROLE_TAKEN', 'ROOM_FULL', 'RATE_LIMITED', 'NOT_HOST', 'BAD_STATE',
  'TOO_LARGE', 'KICKED', 'ROOM_CLOSED', 'FORBIDDEN',
]);

// Relay room-code alphabet (relay/protocol.go roomCodeAlphabet): no I/O/0/1.
export const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
export const PAIR_CODE_RE = /^[0-9]{6}$/;
export const PATTERN_ID_RE = /^P(0[1-9]|1[0-6])$/;
export const REACTION_EMOJIS = ['clap', 'gasp', 'fire', 'tada', 'heart', 'cheer'];
export const ROLES = ['operator', 'viewer'];
export const CLIENTS = ['ios', 'android', 'web'];

// Normalize a user-typed room code: trim + uppercase.
export function normalizeCode(code) {
  return String(code ?? '').trim().toUpperCase();
}

export function isValidRoomCode(code) {
  return ROOM_CODE_RE.test(normalizeCode(code));
}

export function isValidPairCode(pin) {
  return PAIR_CODE_RE.test(String(pin ?? '').trim());
}

// Detect the phone client class for the join payload (relay accepts
// ios|android|web and falls back to web).
export function detectClient(ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const s = String(ua || '');
  if (/iPad|iPhone|iPod/.test(s)) return 'ios';
  if (/Android/i.test(s)) return 'android';
  return 'web';
}

// Build an envelope object. `payload` is attached only when provided so the
// encoded frame matches the Go omitempty shape.
export function envelope(t, payload, fields = {}) {
  if (typeof t !== 'string' || t.length === 0) {
    throw new TypeError('envelope: t must be a non-empty string');
  }
  const env = { t };
  if (fields.room) env.room = String(fields.room);
  if (fields.from) env.from = String(fields.from);
  if (fields.to) env.to = String(fields.to);
  if (fields.seq) env.seq = Number(fields.seq);
  if (payload !== undefined) env.payload = payload;
  return env;
}

// Encode an envelope to a JSON text frame.
export function encodeEnvelope(t, payload, fields) {
  return JSON.stringify(envelope(t, payload, fields));
}

// Decode a raw WS text frame. Returns { ok:true, env } or { ok:false, error }.
// Never throws on malformed input so the socket loop can ignore bad frames.
export function decodeEnvelope(text) {
  let env;
  try {
    env = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: 'invalid JSON: ' + err.message };
  }
  if (env === null || typeof env !== 'object' || Array.isArray(env)) {
    return { ok: false, error: 'envelope must be a JSON object' };
  }
  if (typeof env.t !== 'string' || env.t.length === 0) {
    return { ok: false, error: 'envelope missing string t' };
  }
  if (env.payload !== undefined && (env.payload === null || typeof env.payload !== 'object')) {
    return { ok: false, error: 'envelope payload must be an object' };
  }
  return { ok: true, env };
}

// ---- payload builders -----------------------------------------------------

export function buildJoinPayload({
  code, token = '', pairCode = '', role = 'viewer', name = '',
  lang = 'zh', client = 'web', memberId = '', memberToken = '',
} = {}) {
  const payload = {
    v: PROTOCOL_VERSION,
    code: normalizeCode(code),
    role: ROLES.includes(role) ? role : 'viewer',
    name: String(name ?? '').trim().slice(0, 24),
    lang: lang === 'en' ? 'en' : 'zh',
    client: CLIENTS.includes(client) ? client : 'web',
  };
  if (token) payload.token = String(token);
  if (pairCode) payload.pairCode = String(pairCode).trim();
  if (memberId) payload.memberId = String(memberId);
  // Per-member credential issued by the relay in `joined`; required whenever
  // memberId is presented so a room credential holder cannot reuse another
  // member's id (notably the host id).
  if (memberToken) payload.memberToken = String(memberToken);
  return payload;
}

export function buildRoleUpdatePayload(role) {
  if (!ROLES.includes(role)) throw new TypeError('role must be operator or viewer');
  return { role };
}

export function buildReactionPayload(emoji, name = '') {
  if (!REACTION_EMOJIS.includes(emoji)) throw new TypeError('unknown reaction emoji');
  const p = { emoji };
  if (name) p.name = name;
  return p;
}

export function buildChatPayload(text, name = '') {
  const clean = String(text ?? '').trim().slice(0, 64);
  if (!clean) throw new TypeError('chat text must not be empty');
  const p = { text: clean };
  if (name) p.name = name;
  return p;
}

// action: pattern | sweep | slowmo | phase | flip | tilt (relay whitelist).
export function buildOpIntent({
  roundId = '', action, patternId = '', bias, rate, dir, preset,
} = {}) {
  const validActions = ['pattern', 'sweep', 'slowmo', 'phase', 'flip', 'tilt'];
  if (!validActions.includes(action)) throw new TypeError('invalid op action: ' + action);
  const p = { roundId: String(roundId || ''), action };
  if (patternId) {
    if (!PATTERN_ID_RE.test(patternId)) throw new TypeError('invalid patternId: ' + patternId);
    p.patternId = patternId;
  }
  if (bias !== undefined && bias !== null && !Number.isNaN(Number(bias))) {
    p.bias = clamp(Number(bias), -1, 1);
  }
  if (rate !== undefined && rate !== null && !Number.isNaN(Number(rate))) {
    p.rate = Number(rate);
  }
  if (dir) p.dir = String(dir);
  if (preset !== undefined && preset !== null && preset !== '') p.preset = String(preset);
  return p;
}

export function buildPingPayload(ts = Date.now()) {
  return { ts };
}

export function buildSyncRequest(roundId = '') {
  return roundId ? { roundId } : {};
}

// Validate the join form before opening a socket. Returns { ok, errors:{code?,pin?,name?} }.
// A QR deep link carries a token and therefore does not need the pair code.
export function validateJoinForm({ code, token = '', pairCode = '', name = '' }) {
  const errors = {};
  if (!isValidRoomCode(code)) errors.code = 'phone.error.code';
  const hasCredential = Boolean(String(token || '').trim()) || isValidPairCode(pairCode);
  if (!hasCredential) errors.pin = 'phone.error.token';
  if (String(name ?? '').trim().length === 0) errors.name = 'phone.error.needName';
  return { ok: Object.keys(errors).length === 0, errors };
}

// Derive the WebSocket URL for the relay from a relay address field.
// Empty/`auto` means the page origin; otherwise accept host:port or a full
// ws(s):// URL. The page is always served by the relay in production.
export function resolveWsUrl(relayInput = '', locationLike = globalThis.location) {
  const raw = String(relayInput ?? '').trim();
  if (raw && /^wss?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '') + '/ws';
  }
  let host;
  let secure;
  if (raw) {
    host = raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    secure = false; // explicit host:port defaults to ws:// for LAN dev
  } else if (locationLike && locationLike.host) {
    host = locationLike.host;
    secure = locationLike.protocol === 'https:';
  } else {
    host = '127.0.0.1:8080';
    secure = false;
  }
  return (secure ? 'wss://' : 'ws://') + host + '/ws';
}

// Parse a phone join URL (?room=CODE&token=... or ?code=...&pairCode=...).
export function parseJoinQuery(search = (typeof location !== 'undefined' ? location.search : '')) {
  const params = new URLSearchParams(String(search || ''));
  const code = normalizeCode(params.get('room') || params.get('code') || '');
  return {
    code,
    token: params.get('token') || '',
    pairCode: params.get('pairCode') || params.get('pin') || '',
  };
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// Map a relay error envelope payload to an i18n key (see i18n.ERROR_I18N).
export function errorI18nKey(code) {
  const map = {
    ROOM_NOT_FOUND: 'phone.error.code',
    BAD_TOKEN: 'phone.error.token',
    PROTOCOL_VERSION: 'phone.error.protocol',
    ROLE_TAKEN: 'phone.error.roleTaken',
    ROOM_FULL: 'phone.error.full',
    RATE_LIMITED: 'phone.error.ratelimit',
    KICKED: 'phone.error.kicked',
    ROOM_CLOSED: 'net.roomGone',
    BAD_REQUEST: 'phone.error.unknown',
    NOT_HOST: 'phone.error.unknown',
    BAD_STATE: 'op.denyState',
    TOO_LARGE: 'phone.error.unknown',
    FORBIDDEN: 'phone.error.unknown',
  };
  return map[code] || 'phone.error.unknown';
}
