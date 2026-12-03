// app.js — Laser Party phone PWA bootstrap and controller.
//
// Wires the pure modules (protocol/cooldown/patterns/i18n) to the relay socket,
// the observable store and the screen renderers. Uses event delegation so
// screens can be re-rendered freely; a single rAF paint loop updates dynamic
// HUD values and cooldown rings without rebuilding the DOM.

import { createI18n, detectLang } from './i18n.js';
import { PhoneStore } from './store.js';
import { RelaySocket } from './net.js';
import { TiltController } from './tilt.js';
import { cue as hapticCue, setHapticsEnabled } from './haptics.js';
import { unlockAudio, setMuted, play } from './sfx.js';
import {
  CooldownTimers, gatePattern, gateControl, slowmoView, formatSeconds,
} from './cooldown.js';
import {
  PATTERNS, PATTERN_BY_ID, CONTROL_COOLDOWN_MS, DEFAULT_OPTIONS,
  SLOWMO_COOLDOWN_MS, REACTION_INTERVAL_MS, SWEEP_SEND_INTERVAL_MS,
} from './patterns.js';
import {
  T, parseJoinQuery, resolveWsUrl, normalizeCode, isValidRoomCode,
  validateJoinForm, buildJoinPayload, buildRoleUpdatePayload,
  buildReactionPayload, buildChatPayload, buildOpIntent, detectClient,
  errorI18nKey, clamp,
} from './protocol.js';
import * as Screens from './screens.js';

const PREFS_KEY = 'lp.prefs.v1';
const SESSION_KEY = 'lp.session.v1';

// ---- persistent prefs -----------------------------------------------------

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
  } catch { return {}; }
}
function savePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
}
function loadSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
}
function saveSession(session) {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* ignore */ }
}
function clearSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

const prefs = loadPrefs();
const query = parseJoinQuery(location.search);
const lang = prefs.lang && ['zh', 'en'].includes(prefs.lang) ? prefs.lang : detectLang();
const i18n = createI18n(lang);
const t = i18n.t;

const defaultName = prefs.defaultName ||
  `${i18n.lang === 'zh' ? '玩家' : 'Player'} ${String.fromCharCode(65 + Math.floor(Math.random() * 26))}`;
if (!prefs.defaultName) { prefs.defaultName = defaultName; savePrefs(prefs); }

// ---- core objects ---------------------------------------------------------

const store = new PhoneStore();
store.session.lang = i18n.lang;
store.session.name = prefs.name || '';
store.session.relay = prefs.relay || '';
store.muted = Boolean(prefs.muted);
store.hapticsOn = prefs.haptics !== false;
setMuted(store.muted);
setHapticsEnabled(store.hapticsOn);
document.documentElement.lang = i18n.lang === 'zh' ? 'zh-CN' : 'en';

const timers = new CooldownTimers(() => Date.now());
const ui = {
  modal: null,
  options: { ...DEFAULT_OPTIONS },
  lastReactionAt: 0,
  lastSweepPerf: 0,
  sweepTimer: null,
  localEnergy: 100,
  localSlowmoCdEnd: 0,
  installPrompt: null,
  justJoined: false,
  lastTiltOn: false,
};

const screenEl = document.getElementById('screen');
const overlayRoot = document.getElementById('overlay-root');
const floatLayer = document.getElementById('float-layer');
const toastEl = document.getElementById('toasts');

// Network banner element (inserted above the screen).
const netBanner = document.createElement('div');
netBanner.className = 'net-banner';
netBanner.hidden = true;
netBanner.dataset.bind = 'net-banner';
screenEl.parentElement.insertBefore(netBanner, screenEl);

let net = makeNet();

function makeNet() {
  return new RelaySocket({
    url: resolveWsUrl(store.session.relay),
    onStatus: (status, info) => {
      store.connStatus = status;
      store.connInfo = info || {};
      renderNetBanner();
      updateConnDot();
    },
    onEnvelope: (env) => store.handleEnvelope(env),
    onLog: (msg) => { try { console.debug('[phone-net]', msg); } catch { /* no console */ } },
  });
}

const tilt = new TiltController({
  onValue: (v) => { if (store.tiltOn) setSweepBias(v); },
  onStatus: (status) => {
    if (status === 'denied') {
      store.tiltOn = false;
      store.toast('op.tiltDenied', {}, 'warn');
      renderScreen();
    } else if (status === 'on') {
      store.tiltOn = true;
      renderScreen();
    }
  },
});

// ---- rendering ------------------------------------------------------------

const ctx = () => ({ store, t, i18n, query, options: ui.options, ui, defaultName });

function renderTopbar() {
  const old = document.getElementById('topbar');
  const next = Screens.renderTopbar(ctx());
  if (old) old.replaceWith(next);
  else document.getElementById('root').prepend(next);
  updateConnDot();
}

function renderScreen() {
  const c = ctx();
  let node;
  if (store.roomClosed) node = Screens.renderEnd(c, 'closed');
  else if (store.kicked) node = Screens.renderEnd(c, 'kicked');
  else {
    switch (store.view) {
      case 'role': node = Screens.renderRole(c); break;
      case 'lobby': node = Screens.renderLobby(c); break;
      case 'console': node = Screens.renderConsole(c); break;
      case 'board': node = Screens.renderBoard(c); break;
      case 'summary': node = Screens.renderSummary(c); break;
      case 'join':
      default: node = Screens.renderJoin(c); break;
    }
  }
  screenEl.replaceChildren(node);
  updateFeed();
  updateOverlay();
  renderToasts();
  updateInstallButton();
}

function renderToasts() {
  Screens.renderToasts(ctx());
}

function updateOverlay() {
  overlayRoot.replaceChildren(Screens.renderOverlay(ctx()));
}

function updateFeed() {
  const html = Screens.feedHtml(store, t, 40);
  for (const sel of ['[data-bind="event-feed"]', '[data-bind="mini-feed"]']) {
    const el = screenEl.querySelector(sel);
    if (!el) continue;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    el.innerHTML = html;
    if (atBottom || sel.includes('event-feed')) el.scrollTop = el.scrollHeight;
  }
}

function updateInstallButton() {
  const btn = screenEl.querySelector('[data-bind="install-btn"]');
  if (btn) btn.classList.toggle('is-available', Boolean(ui.installPrompt));
}

function updateConnDot() {
  const dot = document.querySelector('#topbar [data-bind="conn-dot"]');
  if (!dot) return;
  dot.className = 'conn-dot';
  if (store.connStatus === 'open') dot.classList.add('is-open');
  else if (store.connStatus === 'connecting' || store.connStatus === 'reconnecting') dot.classList.add('is-reconnecting');
  else if (store.connStatus === 'closed' || store.connStatus === 'error') dot.classList.add('is-closed');
}

function renderNetBanner() {
  let html = '';
  let cls = 'is-warn';
  let action = '';
  if (store.roomClosed || store.kicked) {
    netBanner.hidden = true;
    return;
  }
  if (store.hostLost && store.connStatus === 'open') {
    html = `<span class="net-banner-text">${t('net.hostLost')}</span>`;
    cls = 'is-error';
  } else if (store.connStatus === 'reconnecting') {
    html = `<span class="net-banner-text">${t('net.disconnected', { n: store.connInfo.attempt || 1 })}</span>
      <button class="btn btn-soft" type="button" data-action="reconnect">${t('net.reconnect')}</button>`;
  } else if (store.connStatus === 'connecting' && store.view !== 'join') {
    html = `<span class="net-banner-text">${t('net.connecting')}</span>`;
  } else {
    netBanner.hidden = true;
    return;
  }
  netBanner.className = `net-banner ${cls}`;
  netBanner.innerHTML = html;
  netBanner.hidden = false;
}

function go(view) {
  store.view = view;
  ui.modal = null;
  renderScreen();
  window.scrollTo({ top: 0 });
}

// ---- store reactions ------------------------------------------------------

store.subscribe((kind) => {
  switch (kind) {
    case 'feed':
      updateFeed();
      break;
    case 'reaction': {
      const last = store.reactions[store.reactions.length - 1];
      if (last) spawnFloating(last);
      updateFeed();
      break;
    }
    case 'toast':
      renderToasts();
      break;
    case 'joined':
      saveSession(store.session);
      renderTopbar();
      if (ui.justJoined) {
        ui.justJoined = false;
        go('role');
        play('join');
        hapticCue('confirm');
      } else {
        routeToMain();
      }
      break;
    case 'roster':
      renderTopbar();
      if (store.view === 'role' || store.view === 'lobby') renderScreen();
      renderNetBanner();
      break;
    case 'round-start':
      renderNetBanner();
      updateOverlay();
      if (['join', 'role', 'lobby'].includes(store.view)) routeToMain();
      else if (store.view === 'summary') routeToMain();
      break;
    case 'summary':
      store.summaryReturnView = store.view === 'board' ? 'board' : 'console';
      go('summary');
      play('confirm');
      hapticCue('confirm');
      break;
    case 'room-closed':
      net.close();
      go('closed');
      break;
    case 'kicked':
      net.close();
      go('kicked');
      break;
    case 'error':
      handleSocketError();
      break;
    case 'event': {
      const last = store.feed[store.feed.length - 1];
      if (last && last.type === 'event') {
        if (last.kind === 'hit') hapticCue('hit');
        else if (last.kind === 'near' || last.kind === 'close') hapticCue('near');
        else if (last.kind === 'combo') hapticCue('confirm');
      }
      break;
    }
    default:
      break;
  }
});

// sfx cues are dispatched through the sfx module's play() map.

function handleSocketError() {
  const err = store.lastError;
  if (!err) return;
  if (store.view === 'join') {
    const box = screenEl.querySelector('[data-bind="join-error"]');
    if (box) {
      box.textContent = t(errorI18nKey(err.code));
      box.hidden = false;
    }
    setJoinLoading(false);
    // Terminal join failures: stop the reconnect loop so the user can edit.
    if (['ROOM_NOT_FOUND', 'BAD_TOKEN', 'PROTOCOL_VERSION', 'ROOM_FULL', 'RATE_LIMITED', 'BAD_REQUEST'].includes(err.code)) {
      net.close();
    }
  }
  if (err.code === 'ROLE_TAKEN' && store.view !== 'role') {
    go('role');
  }
  if (err.code === 'ROOM_NOT_FOUND' && store.view !== 'join') {
    store.roomClosed = { reason: 'host-left' };
    net.close();
    go('closed');
  }
}

function routeToMain() {
  const role = store.myRole;
  go(role === 'operator' ? 'console' : 'board');
}

// ---- join / leave ---------------------------------------------------------

function setJoinLoading(loading) {
  const btn = screenEl.querySelector('button[data-action="join-submit"]');
  const label = screenEl.querySelector('[data-bind="join-button-label"]');
  if (btn) btn.disabled = loading;
  if (label) label.textContent = loading ? t('phone.joining') : t('phone.joinButton');
}

function submitJoin(form) {
  unlockAudio();
  const codeInput = form.elements.code;
  const pinInput = form.elements.pairCode;
  const nameInput = form.elements.name;
  const relayInput = form.elements.relay;
  const code = normalizeCode(codeInput.value);
  const pairCode = (pinInput?.value || '').trim();
  const name = (nameInput?.value || '').trim();
  const relay = (relayInput?.value || '').trim();
  const token = query.token || store.session.token || '';

  prefs.name = name;
  prefs.relay = relay;
  savePrefs(prefs);
  store.session.name = name;
  store.session.relay = relay;

  const validation = validateJoinForm({ code, token, pairCode, name });
  const box = screenEl.querySelector('[data-bind="join-error"]');
  if (!validation.ok) {
    const key = validation.errors.code || validation.errors.pin || validation.errors.name;
    if (box) { box.textContent = t(key); box.hidden = false; }
    hapticCue('deny');
    play('deny');
    return;
  }
  if (box) box.hidden = true;

  store.session.code = code;
  store.session.token = token;
  store.session.pairCode = pairCode;

  // Recreate the socket if the relay address changed.
  const expectedUrl = resolveWsUrl(relay);
  if (net.url !== expectedUrl) {
    net.close();
    net = makeNet();
  }

  const payload = buildJoinPayload({
    code, token, pairCode,
    role: store.session.role === 'operator' ? 'operator' : 'viewer',
    name, lang: i18n.lang, client: detectClient(),
    memberId: store.session.memberId || undefined,
  });
  net.setJoinPayload(payload);
  ui.justJoined = true;
  setJoinLoading(true);
  net.connect();
}

function chooseRole(role) {
  unlockAudio();
  if (role !== 'operator' && role !== 'viewer') return;
  play('tap');
  const ok = net.send(T.ROLE_UPDATE, buildRoleUpdatePayload(role));
  if (!ok) {
    store.toast('phone.error.relay', {}, 'error');
    return;
  }
  hapticCue('tap');
  // Optimistic routing; the relay roster broadcast confirms the seat. If the
  // operator seat was taken, the error handler routes back to the role pick.
  store.session.role = role;
  saveSession(store.session);
  go(role === 'operator' ? 'console' : 'board');
}

function doLeave() {
  ui.modal = null;
  net.close();
  clearSession();
  store.resetRoomState();
  store.session.memberId = '';
  store.session.code = '';
  store.session.token = '';
  store.session.pairCode = '';
  store.session.role = 'viewer';
  timers.reset();
  store.toast('toast.left', {}, 'info');
  renderTopbar();
  go('join');
}

function backToJoin() {
  net.close();
  clearSession();
  store.resetRoomState();
  store.session.memberId = '';
  store.session.code = '';
  store.session.token = '';
  store.session.pairCode = '';
  store.session.role = 'viewer';
  timers.reset();
  renderTopbar();
  go('join');
}

// ---- invite / install -----------------------------------------------------

async function copyInvite() {
  const code = store.session.code;
  const token = store.session.token || query.token || '';
  const url = `${location.origin}/phone/?room=${encodeURIComponent(code)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url);
      ok = true;
    }
  } catch { /* fall through */ }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  store.toast(ok ? 'toast.copied' : 'toast.copyFailed', {}, ok ? 'success' : 'error');
  play(ok ? 'confirm' : 'deny');
}

function promptInstall() {
  const p = ui.installPrompt;
  if (!p) {
    store.toast('phone.installHint', {}, 'info');
    return;
  }
  p.prompt();
  p.userChoice?.then(() => { ui.installPrompt = null; updateInstallButton(); }).catch(() => {});
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  ui.installPrompt = e;
  store.installAvailable = true;
  updateInstallButton();
});

// ---- operator actions -----------------------------------------------------

function activePhase() {
  return store.state?.phase || store.roster.phase || 'lobby';
}
function currentRoundId() {
  return store.roundStart?.roundId || store.state?.roundId || '';
}
function currentEnergy() {
  const host = store.state?.op?.energy;
  return typeof host === 'number' ? host : ui.localEnergy;
}
function optionFields(pid) {
  const o = ui.options[pid];
  const p = PATTERN_BY_ID[pid];
  if (!p || !o) return {};
  if (p.controls.includes('dir')) return { dir: o };
  if (p.controls.includes('angle') || p.controls.includes('mode')) return { preset: o };
  return {};
}

function onPattern(pid) {
  unlockAudio();
  if (store.myRole !== 'operator') {
    store.toast('op.viewerOnly', {}, 'error');
    hapticCue('deny'); play('deny');
    return;
  }
  const phase = activePhase();
  const rem = timers.remaining(pid);
  const energy = currentEnergy();
  const gate = gatePattern({ role: store.myRole, phase, patternId: pid, energy, cooldownRemainingMs: rem });
  if (!gate.ok) {
    const key = {
      cooldown: 'op.denyCooldown', energy: 'op.denyEnergy',
      state: 'op.denyState', role: 'op.viewerOnly',
    }[gate.reason] || 'phone.error.unknown';
    store.toast(key, {}, 'error');
    hapticCue('deny'); play('deny');
    return;
  }
  timers.start(pid, PATTERN_BY_ID[pid].cooldownMs);
  ui.localEnergy = Math.max(0, energy - gate.cost);
  const payload = buildOpIntent({
    roundId: currentRoundId(), action: 'pattern', patternId: pid,
    ...optionFields(pid),
  });
  if (net.send(T.OP_INTENT, payload)) {
    hapticCue('pattern');
    play('pattern');
  }
}

function onControl(btn) {
  unlockAudio();
  const pid = btn.dataset.patternId;
  const kind = btn.dataset.control;
  const value = btn.dataset.value;
  const key = btn.dataset.controlKey;
  if (['dir', 'angle', 'mode'].includes(kind) && value) ui.options[pid] = value;

  const gate = gateControl({ role: store.myRole, phase: activePhase(), remainingMs: timers.remaining(key) });
  if (!gate.ok) {
    const keyMsg = gate.reason === 'cooldown' ? 'op.denyCooldown' : gate.reason === 'state' ? 'op.denyState' : 'op.viewerOnly';
    store.toast(keyMsg, {}, 'error');
    hapticCue('deny'); play('deny');
    return;
  }
  timers.start(key, CONTROL_COOLDOWN_MS[kind] || 6000);

  let payload;
  if (kind === 'flip') {
    payload = buildOpIntent({ roundId: currentRoundId(), action: 'flip', patternId: pid });
  } else if (kind === 'boost') {
    payload = buildOpIntent({ roundId: currentRoundId(), action: 'phase', patternId: pid, preset: 'boost' });
  } else {
    payload = buildOpIntent({
      roundId: currentRoundId(), action: 'phase', patternId: pid,
      dir: kind === 'dir' ? value : undefined,
      preset: (kind === 'angle' || kind === 'mode') ? value : undefined,
    });
  }
  net.send(T.OP_INTENT, payload);
  hapticCue('tap'); play('tap');
  screenEl.querySelectorAll(`[data-control-key="${CSS.escape(key)}"]`).forEach((b) => {
    b.classList.toggle('is-active', b === btn || (b.dataset.value === value && value));
  });
}

function onSlowmo() {
  unlockAudio();
  if (store.myRole !== 'operator' || activePhase() !== 'active') {
    store.toast('op.denyState', {}, 'error');
    hapticCue('deny'); play('deny');
    return;
  }
  const view = slowmoView(store.state?.slowmo || {}, { now: Date.now(), localCdEndsAt: ui.localSlowmoCdEnd });
  if (view.active) return;
  if (view.cdMs > 0) {
    store.toast('op.denyCooldown', {}, 'error');
    hapticCue('deny'); play('deny');
    return;
  }
  if (view.charges <= 0) {
    store.toast('op.slowmoEmpty', {}, 'warn');
    hapticCue('deny'); play('deny');
    return;
  }
  ui.localSlowmoCdEnd = Date.now() + SLOWMO_COOLDOWN_MS;
  net.send(T.OP_INTENT, buildOpIntent({ roundId: currentRoundId(), action: 'slowmo' }));
  hapticCue('slowmo'); play('slowmo');
}

function onReaction(emoji) {
  unlockAudio();
  const now = Date.now();
  if (now - ui.lastReactionAt < REACTION_INTERVAL_MS) {
    store.toast('toast.reactionRate', {}, 'warn');
    return;
  }
  ui.lastReactionAt = now;
  net.send(T.REACTION, buildReactionPayload(emoji, store.session.name));
  spawnFloating({ emoji, name: store.session.name, at: now });
  hapticCue('reaction'); play('reaction');
}

function onCheer() {
  unlockAudio();
  const now = Date.now();
  if (now - ui.lastReactionAt < REACTION_INTERVAL_MS) {
    store.toast('toast.reactionRate', {}, 'warn');
    return;
  }
  ui.lastReactionAt = now;
  net.send(T.REACTION, buildReactionPayload('cheer', store.session.name));
  spawnFloating({ emoji: 'cheer', name: store.session.name, at: now });
  hapticCue('confirm'); play('cheer');
  store.toast('cm.cheerSent', {}, 'success');
}

async function onTiltToggle() {
  unlockAudio();
  if (store.tiltOn) {
    tilt.disable();
    store.tiltOn = false;
    renderScreen();
    return;
  }
  const result = await tilt.enable();
  if (result === 'on') {
    store.tiltOn = true;
    hapticCue('confirm'); play('confirm');
  } else if (result === 'denied') {
    store.toast('op.tiltDenied', {}, 'warn');
  } else {
    store.toast('op.tiltIos', {}, 'warn');
  }
  renderScreen();
}

function submitChat(form) {
  const input = form.elements.text;
  const text = (input?.value || '').trim();
  if (!text) return;
  const sent = net.send(T.CHAT, buildChatPayload(text, store.session.name));
  if (sent) {
    store.addFeed({ type: 'chat', name: store.session.name, text, at: Date.now() });
    input.value = '';
    play('tap');
  } else {
    store.toast('phone.error.relay', {}, 'error');
  }
}

// ---- sweep pad / slider ---------------------------------------------------

function setSweepBias(v) {
  const bias = clamp(Number(v) || 0, -1, 1);
  store.sweepBias = bias;
  const knob = screenEl.querySelector('[data-bind="sweep-knob"]');
  if (knob) knob.style.transform = `translate(${bias * 36}px, 0)`;
  const slider = screenEl.querySelector('[data-bind="sweep-slider"]');
  if (slider && document.activeElement !== slider) slider.value = String(Math.round(bias * 100));
  const pad = screenEl.querySelector('[data-action="sweep-pad"]');
  if (pad) pad.setAttribute('aria-valuenow', String(Math.round(bias * 100)));

  const now = performance.now();
  const elapsed = now - ui.lastSweepPerf;
  if (elapsed >= SWEEP_SEND_INTERVAL_MS) {
    ui.lastSweepPerf = now;
    sendSweepIntent();
  } else {
    clearTimeout(ui.sweepTimer);
    ui.sweepTimer = setTimeout(() => {
      ui.lastSweepPerf = performance.now();
      sendSweepIntent();
    }, SWEEP_SEND_INTERVAL_MS - elapsed);
  }
}

function sendSweepIntent() {
  if (store.myRole !== 'operator' || activePhase() !== 'active') return;
  net.send(T.OP_INTENT, buildOpIntent({
    roundId: currentRoundId(), action: 'sweep', bias: store.sweepBias,
  }));
}

// ---- floating reactions --------------------------------------------------

function spawnFloating(entry) {
  const glyph = { clap: '👏', gasp: '😮', fire: '🔥', tada: '🎉', heart: '❤️', cheer: '📣' }[entry.emoji] || '🎉';
  const el = document.createElement('span');
  el.className = 'float-emoji';
  el.textContent = glyph;
  el.style.left = `${10 + Math.random() * 72}%`;
  el.style.bottom = `${20 + Math.random() * 30}%`;
  floatLayer.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 3200);
}

// ---- language / settings -------------------------------------------------

function toggleLang() {
  setLang(i18n.lang === 'zh' ? 'en' : 'zh');
}
function setLang(next) {
  if (!['zh', 'en'].includes(next) || next === i18n.lang) return;
  prefs.lang = next;
  savePrefs(prefs);
  i18n.setLang(next);
  store.session.lang = next;
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  renderTopbar();
  renderScreen();
}
function toggleMute() {
  store.muted = !store.muted;
  prefs.muted = store.muted;
  savePrefs(prefs);
  setMuted(store.muted);
  renderTopbar();
  if (!store.muted) play('tap');
}

// ---- global delegated events ---------------------------------------------

document.addEventListener('click', (e) => {
  const actionEl = e.target.closest?.('[data-action]');
  if (!actionEl) return;
  unlockAudio();
  const action = actionEl.dataset.action;
  switch (action) {
    case 'lang-toggle': toggleLang(); break;
    case 'lang-set': setLang(actionEl.dataset.lang); break;
    case 'sound-toggle': toggleMute(); break;
    case 'open-settings': ui.modal = 'settings'; updateOverlay(); play('tap'); break;
    case 'close-modal': ui.modal = null; updateOverlay(); play('back'); break;
    case 'show-howto': ui.modal = 'howto'; updateOverlay(); play('tap'); break;
    case 'ask-leave': ui.modal = 'leave-confirm'; updateOverlay(); play('tap'); break;
    case 'confirm-leave': doLeave(); break;
    case 'install-app': promptInstall(); break;
    case 'copy-invite': copyInvite(); break;
    case 'choose-role': chooseRole(actionEl.dataset.role); break;
    case 'goto-lobby': ui.modal = null; go('lobby'); play('tap'); break;
    case 'goto-role': go('role'); play('tap'); break;
    case 'goto-console': routeToMain(); break;
    case 'goto-board': go('board'); play('tap'); break;
    case 'enter-main': routeToMain(); play('tap'); break;
    case 'pattern': onPattern(actionEl.dataset.patternId); break;
    case 'control': onControl(actionEl); break;
    case 'slowmo': onSlowmo(); break;
    case 'reaction': onReaction(actionEl.dataset.emoji); break;
    case 'cheer': onCheer(); break;
    case 'tilt-toggle': onTiltToggle(); break;
    case 'sweep-center': setSweepBias(0); play('tap'); break;
    case 'dismiss-your-turn': store.dismissYourTurn(); updateOverlay(); break;
    case 'summary-standings': go('board'); break;
    case 'reconnect': net.reconnectNow(); break;
    case 'back-to-join': backToJoin(); break;
    case 'join-submit':
      // Form submit handler performs the join; nothing here.
      break;
    default:
      break;
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest?.('form[data-form]');
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === 'join') submitJoin(form);
  else if (form.dataset.form === 'chat') submitChat(form);
});

document.addEventListener('input', (e) => {
  const slider = e.target.closest?.('[data-bind="sweep-slider"]');
  if (slider) setSweepBias(Number(slider.value) / 100);
});

document.addEventListener('change', (e) => {
  const setting = e.target.closest?.('input[data-setting]');
  if (!setting) return;
  if (setting.dataset.setting === 'muted') {
    store.muted = setting.checked;
    prefs.muted = setting.checked;
    savePrefs(prefs);
    setMuted(setting.checked);
    renderTopbar();
  } else if (setting.dataset.setting === 'haptics') {
    store.hapticsOn = setting.checked;
    prefs.haptics = setting.checked;
    savePrefs(prefs);
    setHapticsEnabled(setting.checked);
  }
});

// Sweep pad pointer drag (horizontal mapping to bias [-1,1]).
document.addEventListener('pointerdown', (e) => {
  const pad = e.target.closest?.('[data-action="sweep-pad"]');
  if (!pad || pad.classList.contains('is-disabled')) return;
  e.preventDefault();
  const rect = pad.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const max = rect.width / 2 - 23;
  const move = (ev) => {
    const v = clamp((ev.clientX - cx) / max, -1, 1);
    setSweepBias(v);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  move(e);
});

// Unlock audio on the first gesture anywhere.
document.addEventListener('pointerdown', () => unlockAudio(), { once: true });
document.addEventListener('keydown', () => unlockAudio(), { once: true });

// ---- dynamic paint loop ---------------------------------------------------

const RING_C_PATTERN = 2 * Math.PI * 19;
const RING_C_SLOWMO = 2 * Math.PI * 52;

function setText(sel, text) {
  const el = screenEl.querySelector(sel);
  if (el && el.textContent !== text) el.textContent = text;
}
function setStyle(sel, prop, value) {
  const el = screenEl.querySelector(sel);
  if (el && el.style[prop] !== value) el.style[prop] = value;
}

let lastEnergyPaint = Date.now();
let paintedEnergy = 100;

function paintDynamic(now) {
  updateConnDot();
  const s = store.state;
  const view = store.view;

  if ((view === 'console' || view === 'board') && s) {
    const tLeft = s.tLeftMs ?? 0;
    const tTotal = s.tTotalMs || 75000;
    const ratio = clamp(tLeft / tTotal, 0, 1);
    const timeLabel = formatClock(tLeft);
    setText('[data-bind="time-text"]', timeLabel);
    const bar = screenEl.querySelector('[data-bind="time-bar"]');
    if (bar) bar.style.width = `${(ratio * 100).toFixed(1)}%`;
    const track = screenEl.querySelector('[data-bind="time-track"]');
    if (track) track.classList.toggle('is-low', ratio < 0.2);

    setText('[data-bind="score-text"]', String(s.score ?? 0));
    setText('[data-bind="combo-text"]', view === 'console'
      ? `${s.combo ?? 0} · ×${s.mult ?? 1}`
      : `${s.combo ?? 0}×${s.mult ?? 1}`);

    // Shield pips.
    const shieldRow = screenEl.querySelector('[data-bind="shields"]');
    if (shieldRow) {
      const pips = shieldRow.querySelectorAll('.shield');
      const left = s.shields ?? pips.length;
      pips.forEach((pip, i) => pip.classList.toggle('lost', i >= left));
    }

    if (view === 'console') {
      // Phase banner.
      const banner = screenEl.querySelector('[data-bind="phase-banner"]');
      if (banner) {
        const phase = s.phase || 'lobby';
        let text;
        if (phase === 'active') text = s.warn && s.patternId ? t('hud.warning', { pattern: i18n.patternName(s.patternId) }) : t('pl.phase.active');
        else if (phase === 'countdown') text = t('pl.phase.countdown');
        else if (phase === 'paused') text = t('common.pause');
        else if (phase === 'ended') text = t('pl.phase.ended');
        else text = t('op.waitingRound');
        if (banner.textContent !== text) banner.textContent = text;
        banner.classList.toggle('is-paused', phase === 'paused');
        banner.classList.toggle('is-warn', phase === 'active' && Boolean(s.warn));
      }

      // Runner name/avatar follow snapshots.
      const runner = store.roster.members.find((m) => m.id === (s.runnerId || store.roundStart?.playerId));
      const runnerName = store.roundStart?.playerName || runner?.name;
      if (runnerName) setText('[data-bind="runner-name"]', runnerName);
      const avatar = screenEl.querySelector('[data-bind="runner-avatar"]');
      if (avatar && runner?.color) {
        avatar.style.background = runner.color;
        const ch = (runnerName || '?').trim().charAt(0).toUpperCase();
        if (avatar.textContent !== ch) avatar.textContent = ch;
      }

      // Energy (host authoritative, local fallback).
      let energy;
      if (typeof s.op?.energy === 'number') energy = s.op.energy;
      else {
        const dt = now - lastEnergyPaint;
        const rate = (store.config?.difficulty === 'easy' ? 14 : store.config?.difficulty === 'hard' ? 10 : 12);
        ui.localEnergy = clamp(ui.localEnergy + (dt / 1000) * rate, 0, 100);
        energy = ui.localEnergy;
      }
      lastEnergyPaint = now;
      paintedEnergy = energy;
      setText('[data-bind="energy-text"]', String(Math.round(energy)));
      const eBar = screenEl.querySelector('[data-bind="energy-bar"]');
      if (eBar) eBar.style.width = `${energy}%`;
      const eTrack = screenEl.querySelector('[data-bind="energy-track"]');
      if (eTrack) eTrack.classList.toggle('is-low', energy < 25);

      // Reconcile host cooldown map.
      if (s.op?.cd && typeof s.op.cd === 'object') {
        for (const p of PATTERNS) {
          if (s.op.cd[p.id] != null) timers.syncRemaining(p.id, s.op.cd[p.id]);
        }
      }

      // Pattern rings + states.
      for (const p of PATTERNS) {
        const rem = timers.remaining(p.id);
        const frac = rem > 0 ? clamp(rem / p.cooldownMs, 0, 1) : 0;
        const ring = screenEl.querySelector(`[data-cd-ring="${p.id}"]`);
        if (ring) ring.style.strokeDashoffset = (RING_C_PATTERN * (1 - frac)).toFixed(1);
        const label = screenEl.querySelector(`[data-cd-label="${p.id}"]`);
        if (label) label.textContent = rem > 0 ? formatSeconds(rem) : '';
        const trigger = screenEl.querySelector(`[data-pattern-trigger="${p.id}"]`);
        if (trigger) {
          trigger.classList.toggle('is-cooling', rem > 0);
          trigger.classList.toggle('is-low-energy', energy < p.cost);
          trigger.classList.toggle('is-current', s.patternId === p.id && s.phase === 'active');
          trigger.setAttribute('aria-disabled', rem > 0 || energy < p.cost ? 'true' : 'false');
        }
      }

      // Fine-control cooldown labels.
      screenEl.querySelectorAll('[data-control-key]').forEach((btn) => {
        const key = btn.dataset.controlKey;
        const rem = timers.remaining(key);
        btn.classList.toggle('is-cooling', rem > 0);
        const cd = btn.querySelector(`[data-ctrl-cd="${CSS.escape(key)}"]`);
        if (cd) cd.textContent = rem > 0 ? ` ${formatSeconds(rem)}s` : '';
      });

      // Slow-mo ring/label.
      const sv = slowmoView(s.slowmo || {}, { now: Date.now(), localCdEndsAt: ui.localSlowmoCdEnd });
      const smRing = screenEl.querySelector('[data-bind="slowmo-ring"]');
      const smLabel = screenEl.querySelector('[data-bind="slowmo-label"]');
      const smBtn = screenEl.querySelector('[data-bind="slowmo-btn"]');
      const smCharges = screenEl.querySelector('[data-bind="slowmo-charges"]');
      if (smRing) {
        if (sv.active) smRing.style.strokeDashoffset = (RING_C_SLOWMO * (1 - sv.activeProgress)).toFixed(1);
        else if (sv.cdMs > 0) smRing.style.strokeDashoffset = (RING_C_SLOWMO * (1 - sv.cdProgress)).toFixed(1);
        else smRing.style.strokeDashoffset = '0';
      }
      if (smLabel) smLabel.textContent = sv.active ? t('op.slowmoActive', { s: formatSeconds(sv.leftMs) })
        : sv.cdMs > 0 ? t('op.slowmoCd', { s: formatSeconds(sv.cdMs) })
          : `×${sv.charges}`;
      if (smCharges) smCharges.textContent = String(sv.charges);
      if (smBtn) {
        smBtn.classList.toggle('is-active', sv.active);
        smBtn.classList.toggle('is-disabled', !sv.canFire && !sv.active);
      }

      // Tilt button label sync.
      const tiltBtn = screenEl.querySelector('[data-bind="tilt-btn"]');
      if (tiltBtn && ui.lastTiltOn !== store.tiltOn) {
        ui.lastTiltOn = store.tiltOn;
        tiltBtn.classList.toggle('is-on', store.tiltOn);
        tiltBtn.innerHTML = store.tiltOn ? `📱 ${t('op.tiltOn')}` : `📱 ${t('op.tiltEnable')}`;
      }

      // Sweep knob follows local bias unless the pad is being dragged.
      const knob = screenEl.querySelector('[data-bind="sweep-knob"]');
      if (knob) knob.style.transform = `translate(${store.sweepBias * 36}px, 0)`;
      const slider = screenEl.querySelector('[data-bind="sweep-slider"]');
      if (slider && document.activeElement !== slider) slider.value = String(Math.round(store.sweepBias * 100));
    }
  }
  requestAnimationFrame(paintDynamic);
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

requestAnimationFrame(paintDynamic);

// ---- PWA service worker (secure contexts only) ---------------------------

if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* SW is optional */ });
  });
}

// ---- Auto-resume a stored session (refresh / background return) ------------

(function autoResume() {
  const saved = loadSession();
  if (!query.code && saved && saved.code && saved.memberId) {
    store.setSession({
      code: saved.code, token: saved.token || '', pairCode: saved.pairCode || '',
      memberId: saved.memberId, role: saved.role || 'viewer', name: saved.name || store.session.name,
      lang: saved.lang || i18n.lang, relay: saved.relay || store.session.relay,
    });
    if (saved.name) { prefs.name = saved.name; savePrefs(prefs); }
    net = makeNet();
    net.setJoinPayload(buildJoinPayload({
      code: saved.code, token: saved.token, pairCode: saved.pairCode,
      role: saved.role || 'viewer', name: saved.name || store.session.name,
      lang: saved.lang || i18n.lang, client: detectClient(), memberId: saved.memberId,
    }));
    ui.justJoined = false;
    net.connect();
  }
})();

// ---- Boot -----------------------------------------------------------------

renderTopbar();
renderScreen();
renderNetBanner();

// Debug/QA hook (used by headless screenshot scripts and manual inspection).
window.__lp = {
  store, i18n, ui, timers,
  getNet: () => net,
  go, setLang, setSweepBias,
};
