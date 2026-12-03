// screens.js — DOM rendering for every phone PWA screen.
//
// Pure rendering over the PhoneStore + i18n. Event handling lives in app.js
// via delegated data-action / data-bind hooks; this module only produces
// markup and small HTML fragments. All dynamic user text is HTML-escaped.

import { PATTERNS } from './patterns.js';
import { REACTION_GLYPHS } from './i18n.js';
import { REACTION_EMOJIS } from './protocol.js';
import { formatDurationMs } from './cooldown.js';

export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SVG = {
  bolt: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <defs><linearGradient id="lpBolt" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#FF5A52"/><stop offset="1" stop-color="#FFB347"/>
    </linearGradient></defs>
    <path d="M27 3 10 27h11l-2 18 19-26H26l1-16Z" fill="url(#lpBolt)" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
  </svg>`,
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  soundOn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  soundOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
};

function shieldSvg(lost = false, breaking = false) {
  return `<svg class="shield ${lost ? 'lost' : ''} ${breaking ? 'breaking' : ''}" viewBox="0 0 24 26" aria-hidden="true">
    <path d="M12 1.5 21 5v7.2c0 5.6-3.8 9.6-9 12.3-5.2-2.7-9-6.7-9-12.3V5l9-3.5Z"/></svg>`;
}

function clockTime(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function feedTime(at) {
  try {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

// ---- top bar -------------------------------------------------------------

export function renderTopbar(ctx) {
  const { store, t } = ctx;
  const code = store.session.code || store.roster.members.length ? store.session.code : '';
  const el = document.createElement('header');
  el.className = 'topbar';
  el.id = 'topbar';
  el.innerHTML = `
    <div class="topbar-left">
      <div class="brand-mini"><span class="brand-dot"></span><span class="brand-name">${esc(t('app.title'))}</span></div>
      <div class="room-chip" data-bind="room-chip" ${code ? '' : 'hidden'}>
        <span>${esc(t('lobby.code'))}</span>
        <strong data-bind="room-code" class="tnum">${esc(code)}</strong>
        <button class="icon-btn" type="button" data-action="copy-invite" aria-label="${esc(t('common.copy'))}" title="${esc(t('common.copy'))}">${SVG.copy}</button>
      </div>
    </div>
    <div class="topbar-right">
      <span class="conn-dot" data-bind="conn-dot" title="${esc(t('net.connected'))}"></span>
      <button class="pill-btn" type="button" data-action="lang-toggle" data-bind="lang-label" aria-label="${esc(t('lang.label'))}">${store.session.lang === 'en' ? 'EN' : '中'}</button>
      <button class="icon-btn" type="button" data-action="sound-toggle" data-bind="sound-icon" aria-label="${esc(t('settings.sound'))}" title="${esc(t('settings.sound'))}">${store.muted ? SVG.soundOff : SVG.soundOn}</button>
      <button class="icon-btn" type="button" data-action="open-settings" aria-label="${esc(t('common.settings'))}" title="${esc(t('common.settings'))}">${SVG.gear}</button>
    </div>`;
  return el;
}

// ---- join screen ---------------------------------------------------------

export function renderJoin(ctx) {
  const { store, t } = ctx;
  const q = ctx.query || {};
  const hasToken = Boolean(q.token || store.session.token);
  const el = document.createElement('section');
  el.className = 'view view-join';
  el.dataset.view = 'join';
  el.innerHTML = `
    <div class="join-hero">
      <div class="logo-mark">${SVG.bolt}</div>
      <h1 class="app-title">${esc(t('app.title'))}</h1>
      <p class="app-tagline">${esc(t('app.tagline'))}</p>
      <p class="app-tagline-en">One headset. Everyone else directs.</p>
    </div>
    <form class="glass-card join-card" data-form="join" novalidate>
      <div class="qr-badge" data-bind="qr-badge" ${hasToken ? '' : 'hidden'}>
        <span class="qr-check">✓</span><span>${esc(t('phone.qrDetected'))}</span>
      </div>
      <label class="field">
        <span class="field-label">${esc(t('phone.codeLabel'))}</span>
        <input class="input code-input" name="code" data-bind="code-input" inputmode="latin"
          maxlength="4" autocomplete="one-time-code" placeholder="${esc(t('phone.codePlaceholder'))}"
          value="${esc(q.code || store.session.code || '')}" autocapitalize="characters" spellcheck="false">
      </label>
      <label class="field" data-bind="pin-field" ${hasToken ? 'hidden' : ''}>
        <span class="field-label">${esc(t('phone.pinLabel'))}</span>
        <input class="input" name="pairCode" inputmode="numeric" maxlength="6"
          placeholder="••••••" value="${esc(q.pairCode || store.session.pairCode || '')}" autocomplete="one-time-code">
      </label>
      <label class="field">
        <span class="field-label">${esc(t('phone.nameLabel'))}</span>
        <input class="input" name="name" data-bind="name-input" maxlength="24"
          placeholder="${esc(t('phone.namePlaceholder'))}" value="${esc(store.session.name || ctx.defaultName || '')}">
      </label>
      <details class="advanced">
        <summary>${esc(t('phone.relayLabel'))}</summary>
        <input class="input" name="relay" data-bind="relay-input" placeholder="127.0.0.1:8080"
          value="${esc(store.session.relay || '')}" autocomplete="off" spellcheck="false">
      </details>
      <div class="form-error" data-bind="join-error" role="alert" hidden></div>
      <button class="btn btn-primary btn-large btn-block" type="submit" data-action="join-submit">
        <span data-bind="join-button-label">${esc(t('phone.joinButton'))}</span>
      </button>
      <button class="btn btn-ghost btn-block" type="button" data-action="show-howto">${esc(t('phone.howto'))}</button>
      <button class="btn btn-soft btn-block install-btn" type="button" data-action="install-app" data-bind="install-btn">
        ⬇ ${esc(t('phone.install'))}
      </button>
      <p class="install-hint">${esc(t('phone.installHint'))}</p>
    </form>
    <p class="join-foot">MIT License · ${esc(t('app.title'))} · LAN party · 4–12</p>`;
  return el;
}

// ---- role pick -----------------------------------------------------------

export function renderRole(ctx) {
  const { store, t } = ctx;
  const op = store.roster.members.find((m) => m.role === 'operator' && m.id !== store.session.memberId);
  const me = store.me;
  const turnN = me ? me.turnIndex + 1 : 1;
  const el = document.createElement('section');
  el.className = 'view view-role';
  el.dataset.view = 'role';
  el.innerHTML = `
    <div class="view-head">
      <h2>${esc(t('role.title'))}</h2>
      <p>${esc(t('role.subtitle', { code: store.session.code }))} · ${esc(store.session.name || '')}</p>
    </div>
    <div class="role-cards">
      <button class="role-card role-operator ${op ? 'is-taken' : ''}" type="button"
        data-action="choose-role" data-role="operator" data-bind="op-card">
        <span class="role-seat" data-bind="op-seat" ${op ? '' : 'hidden'}>${op ? esc(t('role.taken', { name: op.name })) : ''}</span>
        <span class="role-icon">🎛️</span>
        <span class="role-name">${esc(t('role.operator.name'))}</span>
        <span class="role-desc">${esc(t('role.operator.desc'))}</span>
        <span class="role-cta" data-bind="op-cta">${op ? esc(t('role.requestSeat')) : esc(t('role.joinAsOperator'))}</span>
      </button>
      <button class="role-card role-viewer" type="button" data-action="choose-role" data-role="viewer">
        <span class="role-icon">📊</span>
        <span class="role-name">${esc(t('role.viewer.name'))}</span>
        <span class="role-desc">${esc(t('role.viewer.desc'))}</span>
        <span class="role-cta">${esc(t('role.joinAsViewer'))}</span>
      </button>
    </div>
    <div class="glass-card runner-card">
      <span class="runner-icon">🎧</span>
      <div>
        <strong>${esc(t('role.runner.name'))}</strong>
        <p>${esc(t('role.runner.desc'))}<br><span data-bind="turn-pos">${esc(t('role.yourTurnPos', { n: turnN }))}</span></p>
      </div>
    </div>
    <button class="btn btn-ghost btn-block" type="button" data-action="goto-lobby">${esc(t('role.backLobby'))}</button>`;
  return el;
}

// ---- lobby ---------------------------------------------------------------

function memberRowHtml(m, t, selfId) {
  const badges = [];
  if (m.role === 'host') badges.push(`<span class="badge badge-host">${esc(t('pl.host'))}</span>`);
  if (m.role === 'operator') badges.push(`<span class="badge badge-op">${esc(t('pl.operator'))}</span>`);
  if (m.role === 'viewer') badges.push(`<span class="badge badge-viewer">${esc(t('pl.commentator'))}</span>`);
  return `<li class="member-row">
    <span class="member-color" style="background:${esc(m.color || '#2F6BFF')}"></span>
    <div class="member-info">
      <div class="member-name">${esc(m.name)}${m.id === selfId ? ` <span class="badge badge-viewer">${esc(t('pl.you'))}</span>` : ''}</div>
      <div class="member-sub">${esc(t('pl.turnN', { n: (m.turnIndex ?? 0) + 1 }))} · ${m.client ? esc(m.client) : 'web'}</div>
    </div>
    <div class="member-tags">
      ${badges.join('')}
      <span class="presence-dot ${m.online ? '' : 'off'}" title="${m.online ? esc(t('pl.online')) : esc(t('pl.offline'))}"></span>
    </div>
  </li>`;
}

function configRowsHtml(cfg, t) {
  const c = cfg || {};
  const diffKey = { easy: 'menu.difficulty.chill', party: 'menu.difficulty.party', hard: 'menu.difficulty.frenzy' }[c.difficulty] || 'menu.difficulty.party';
  const dur = c.duration || ({ easy: 60, party: 75, hard: 90 }[c.difficulty] || 75);
  const rows = [
    [t('pl.difficulty'), t(diffKey)],
    [t('pl.duration'), `${dur} ${t('common.seconds')}`],
    [t('pl.seated'), c.seated ? t('pl.on') : t('pl.off')],
    [t('pl.autoDirector'), c.autoDirector !== false ? t('pl.on') : t('pl.off')],
  ];
  return rows.map(([k, v]) => `<div class="config-item"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
}

export function renderLobby(ctx) {
  const { store, t } = ctx;
  const phase = store.roster.phase || 'lobby';
  const phaseKey = { lobby: 'pl.phase.lobby', countdown: 'pl.phase.countdown', active: 'pl.phase.active', paused: 'pl.phase.paused', ended: 'pl.phase.ended' }[phase] || 'pl.phase.lobby';
  const role = store.myRole;
  const el = document.createElement('section');
  el.className = 'view view-lobby';
  el.dataset.view = 'lobby';
  el.innerHTML = `
    <div class="glass-card lobby-code-card">
      <div class="lobby-code-label">${esc(t('lobby.code'))} · ROOM CODE</div>
      <div class="lobby-code tnum" data-bind="lobby-code">${esc(store.session.code)}</div>
      <button class="btn btn-soft btn-sm" type="button" data-action="copy-invite">${SVG.copy} ${esc(t('pl.copyInvite'))}</button>
      <div><span class="phase-pill" data-bind="phase-pill" data-phase="${esc(phase)}">${esc(t(phaseKey))}</span></div>
    </div>
    <section class="glass-card">
      <h3>${esc(t('pl.members'))} <span class="card-hint" data-bind="member-count">${store.roster.members.length}</span></h3>
      <ul class="member-list" data-bind="member-list">
        ${store.roster.members.map((m) => memberRowHtml(m, t, store.session.memberId)).join('')}
      </ul>
    </section>
    <section class="glass-card">
      <h3>${esc(t('pl.config'))}</h3>
      <dl class="config-grid" data-bind="config-grid">${configRowsHtml(store.config, t)}</dl>
    </section>
    <div class="lobby-actions">
      <button class="btn btn-primary btn-large btn-block" type="button" data-action="enter-main" data-bind="enter-main">
        ${role === 'operator' ? esc(t('pl.enterConsole')) : esc(t('pl.enterBoard'))}
      </button>
      <button class="btn btn-ghost btn-block" type="button" data-action="goto-role">${esc(t('role.switch'))}</button>
      <button class="btn btn-danger-ghost btn-block" type="button" data-action="ask-leave">${esc(t('pl.leave'))}</button>
      <p class="empty-note">${esc(t('pl.waitingStart'))}</p>
    </div>`;
  return el;
}

// ---- operator console ----------------------------------------------------

function patternCardHtml(p, ctx) {
  const { t, options } = ctx;
  const opt = options || {};
  let controls = '';
  if (p.controls.includes('dir')) {
    controls = ['cw', 'ccw'].map((v) => `
      <button class="ctrl-btn ${opt[p.id] === v ? 'is-active' : ''}" type="button"
        data-action="control" data-control="dir" data-pattern-id="${p.id}" data-value="${v}"
        data-control-key="ctrl:${p.id}:dir">${esc(t(v === 'cw' ? 'op.option.dirCw' : 'op.option.dirCcw'))}<span class="ctrl-cd" data-ctrl-cd="ctrl:${p.id}:dir"></span></button>`).join('');
  } else if (p.controls.includes('angle')) {
    controls = ['30', '45', '60'].map((v) => `
      <button class="ctrl-btn ${opt[p.id] === v ? 'is-active' : ''}" type="button"
        data-action="control" data-control="angle" data-pattern-id="${p.id}" data-value="${v}"
        data-control-key="ctrl:${p.id}:angle">${v}°<span class="ctrl-cd" data-ctrl-cd="ctrl:${p.id}:angle"></span></button>`).join('');
  } else if (p.controls.includes('flip')) {
    controls = `
      <button class="ctrl-btn" type="button" data-action="control" data-control="flip" data-pattern-id="${p.id}"
        data-control-key="ctrl:${p.id}:flip">${esc(t('op.option.flip'))}<span class="ctrl-cd" data-ctrl-cd="ctrl:${p.id}:flip"></span></button>`;
  } else if (p.controls.includes('mode')) {
    controls = ['sync', 'interleave'].map((v) => `
      <button class="ctrl-btn ${opt[p.id] === v ? 'is-active' : ''}" type="button"
        data-action="control" data-control="mode" data-pattern-id="${p.id}" data-value="${v}"
        data-control-key="ctrl:${p.id}:mode">${esc(t(v === 'sync' ? 'op.option.sync' : 'op.option.interleave'))}<span class="ctrl-cd" data-ctrl-cd="ctrl:${p.id}:mode"></span></button>`).join('');
  } else if (p.controls.includes('boost')) {
    controls = `
      <button class="ctrl-btn" type="button" data-action="control" data-control="boost" data-pattern-id="${p.id}"
        data-control-key="ctrl:${p.id}:boost">⚡ ${esc(t('op.option.boost'))}<span class="ctrl-cd" data-ctrl-cd="ctrl:${p.id}:boost"></span></button>`;
  }
  const C = 2 * Math.PI * 19;
  return `<div class="pattern-card" data-pattern-card="${p.id}">
    <button class="pattern-trigger" type="button" data-action="pattern" data-pattern-id="${p.id}"
      data-pattern-trigger="${p.id}" aria-label="${esc(t.patternName(p.id))}">
      <svg class="cd-ring" viewBox="0 0 44 44" aria-hidden="true">
        <circle class="cd-ring-bg" cx="22" cy="22" r="19"></circle>
        <circle class="cd-ring-fg" cx="22" cy="22" r="19" data-cd-ring="${p.id}"
          stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${C.toFixed(1)}"></circle>
      </svg>
      <span class="cd-label" data-cd-label="${p.id}"></span>
      <span class="pattern-id">${p.id}</span>
      <span class="pattern-name">${esc(t.patternName(p.id))}</span>
      <span class="pattern-en">${esc(patternEn(p.id))}</span>
      <span class="pattern-cost">⚡ ${p.cost}</span>
    </button>
    <div class="pattern-controls">${controls}</div>
  </div>`;
}

function patternEn(id) {
  // English name for the small subtitle regardless of UI language.
  const map = {
    P01: 'Horizontal Sweep', P02: 'Vertical Gate', P03: 'Rotating Fan', P04: 'Closing Walls',
    P05: 'Random Rain', P06: 'Cross Grid', P07: 'Moving Window', P08: 'Pulse Fence',
    P09: 'Spiral Scan', P10: 'Dual Pendulum', P11: 'Diagonal Slash', P12: 'Shrinking Ring',
    P13: 'Wave Queue', P14: 'Cross Tracker', P15: 'Checker Blink', P16: 'Laser Lattice',
  };
  return map[id] || id;
}

function reactionRowHtml(t) {
  // The five emoji reactions; 'cheer' is the dedicated full-room cheer button
  // rendered as the sixth cell (the relay allowlist includes all six ids).
  return REACTION_EMOJIS.filter((emoji) => emoji !== 'cheer').map((emoji) => `
    <button class="reaction-btn" type="button" data-action="reaction" data-emoji="${emoji}"
      aria-label="${esc(emoji)}" title="${esc(emoji)}">${REACTION_GLYPHS[emoji] || '🎉'}</button>`).join('') +
    `<button class="reaction-btn reaction-cheer" type="button" data-action="cheer" aria-label="${esc(t('op.cheer'))}" title="${esc(t('op.cheer'))}">📣</button>`;
}

function bottomNavHtml(active, t) {
  const items = [
    { action: 'goto-lobby', icon: '🏠', label: t('pl.title'), key: 'lobby' },
    { action: active === 'board' ? 'goto-board' : 'goto-console', icon: active === 'board' ? '📊' : '🎛️', label: active === 'board' ? t('cm.title') : t('op.title'), key: active },
    { action: 'goto-role', icon: '🎭', label: t('role.switch'), key: 'role' },
  ];
  return `<nav class="bottom-nav" aria-label="primary">
    ${items.map((i) => `<button class="nav-btn ${i.key === active ? 'is-active' : ''}" type="button" data-action="${i.action}">
      <span>${i.icon}</span>${esc(i.label)}
    </button>`).join('')}
  </nav>`;
}

export function renderConsole(ctx) {
  const { store, t } = ctx;
  const s = store.state || {};
  const runner = store.roster.members.find((m) => m.id === (s.runnerId || store.roundStart?.playerId || store.roster.runnerId));
  const runnerName = store.roundStart?.playerName || runner?.name || '—';
  const runnerColor = runner?.color || '#2F6BFF';
  const initial = (runnerName || '?').trim().charAt(0).toUpperCase();
  const shieldsMax = s.shieldsMax || store.config?.shields || (store.config?.difficulty === 'easy' ? 4 : 3);
  const shields = Array.from({ length: shieldsMax }, (_, i) => shieldSvg(i >= (s.shields ?? shieldsMax))).join('');
  const phase = s.phase || store.roster.phase || 'lobby';
  const phaseText = phase === 'active'
    ? (s.warn && s.patternNameZh ? t('hud.warning', { pattern: t.patternName(s.patternId) || s.patternNameZh }) : t('pl.phase.active'))
    : phase === 'countdown' ? t('pl.phase.countdown')
      : phase === 'paused' ? t('common.pause')
        : phase === 'ended' ? t('pl.phase.ended') : t('op.waitingRound');
  const el = document.createElement('section');
  el.className = 'view view-console';
  el.dataset.view = 'console';
  el.innerHTML = `
    <div class="runner-bar glass-card">
      <div class="runner-id">
        <span class="runner-avatar" data-bind="runner-avatar" style="background:${esc(runnerColor)}">${esc(initial)}</span>
        <div style="min-width:0">
          <div class="runner-label">${esc(t('op.runner'))}</div>
          <div class="runner-name" data-bind="runner-name">${esc(runnerName)}</div>
        </div>
      </div>
      <div class="hud-mini">
        <div class="hud-block hud-time">
          <div class="hud-value tnum" data-bind="time-text">${clockTime(s.tLeftMs ?? (s.tTotalMs || 75000))}</div>
          <div class="time-track" data-bind="time-track"><i data-bind="time-bar" style="width:100%"></i></div>
        </div>
        <div class="hud-block">
          <div class="hud-value tnum" data-bind="score-text">${s.score ?? 0}</div>
          <div class="hud-caption">${esc(t('hud.score'))}</div>
        </div>
        <div class="hud-block hud-combo">
          <div class="hud-value tnum" data-bind="combo-text">${s.combo ?? 0} · ×${s.mult ?? 1}</div>
          <div class="hud-caption">${esc(t('hud.combo'))}</div>
        </div>
        <div class="hud-block">
          <div class="shield-row" data-bind="shields">${shields}</div>
          <div class="hud-caption" style="text-align:right">${esc(t('hud.shields'))}</div>
        </div>
      </div>
      <div class="phase-banner ${phase === 'paused' ? 'is-paused' : phase === 'active' && s.warn ? 'is-warn' : ''}" data-bind="phase-banner">${esc(phaseText)}</div>
    </div>

    <div class="energy-card glass-card">
      <div class="energy-head"><span>⚡ ${esc(t('op.energy'))}</span><strong data-bind="energy-text" class="tnum">${Math.round(s.op?.energy ?? 100)}</strong></div>
      <div class="energy-track" data-bind="energy-track"><i data-bind="energy-bar" style="width:${Math.round(s.op?.energy ?? 100)}%"></i></div>
    </div>

    <section class="glass-card patterns-card">
      <h3>${esc(t('op.patterns'))} <span class="card-hint">16</span></h3>
      <div class="pattern-grid">
        ${PATTERNS.map((p) => patternCardHtml(p, ctx)).join('')}
      </div>
    </section>

    <section class="glass-card sweep-card">
      <h3>${esc(t('op.sweep'))}</h3>
      <p class="card-sub">${esc(t('op.sweepHint'))}</p>
      <div class="sweep-row">
        <div class="sweep-pad ${phase === 'active' ? '' : 'is-disabled'}" data-action="sweep-pad" data-bind="sweep-pad" role="slider"
          aria-label="${esc(t('op.sweep'))}" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0" tabindex="0">
          <span class="sweep-pad-ring"></span>
          <span class="sweep-center-mark"></span>
          <span class="sweep-knob" data-bind="sweep-knob"></span>
        </div>
        <div class="sweep-slider-wrap">
          <input type="range" class="sweep-slider" min="-100" max="100" value="0" step="1"
            data-bind="sweep-slider" aria-label="${esc(t('op.sweep'))}" ${phase === 'active' ? '' : 'disabled'}>
          <div class="sweep-labels">
            <span>−</span>
            <button class="sweep-center-btn" type="button" data-action="sweep-center">${esc(t('op.sweepCenter'))}</button>
            <span>+</span>
          </div>
          <button class="btn btn-soft tilt-btn ${store.tiltOn ? 'is-on' : ''}" type="button" data-action="tilt-toggle" data-bind="tilt-btn">
            ${store.tiltOn ? '📱 ' + esc(t('op.tiltOn')) : '📱 ' + esc(t('op.tiltEnable'))}
          </button>
        </div>
      </div>
    </section>

    <section class="glass-card slowmo-card">
      <button class="slowmo-btn" type="button" data-action="slowmo" data-bind="slowmo-btn" aria-label="${esc(t('op.slowmo'))}">
        <svg class="ring-svg" viewBox="0 0 120 120" aria-hidden="true">
          <circle class="ring-bg" cx="60" cy="60" r="52"></circle>
          <circle class="ring-fg" cx="60" cy="60" r="52" data-bind="slowmo-ring"
            stroke-dasharray="${(2 * Math.PI * 52).toFixed(1)}" stroke-dashoffset="0"></circle>
        </svg>
        <span class="slowmo-inner">
          <span class="slowmo-title">${esc(t('op.slowmo'))}</span>
          <span class="slowmo-sub" data-bind="slowmo-label">×${s.slowmo?.charges ?? 2}</span>
        </span>
      </button>
      <div class="slowmo-meta">
        <div class="slowmo-meta-row"><span>${esc(t('op.slowmoCharges'))}</span><strong data-bind="slowmo-charges">${s.slowmo?.charges ?? 2}</strong></div>
        <p class="card-sub" style="margin:8px 0 0">3.0 s · timeScale 0.5</p>
      </div>
    </section>

    <section class="glass-card reactions-card">
      <h3>${esc(t('op.reactions'))}</h3>
      <div class="reaction-row">${reactionRowHtml(t)}</div>
      <form class="chat-form" data-form="chat">
        <input class="input" name="text" maxlength="64" placeholder="${esc(t('op.chatPlaceholder'))}" aria-label="chat">
        <button class="btn btn-primary" type="submit">${esc(t('op.send'))}</button>
      </form>
      <ul class="mini-feed" data-bind="mini-feed"></ul>
    </section>
    ${bottomNavHtml('console', t)}`;
  return el;
}

// ---- commentator board ----------------------------------------------------

export function renderBoard(ctx) {
  const { store, t } = ctx;
  const s = store.state || {};
  const runner = store.roster.members.find((m) => m.id === (s.runnerId || store.roundStart?.playerId || store.roster.runnerId));
  const runnerName = store.roundStart?.playerName || runner?.name || '—';
  const shieldsMax = s.shieldsMax || 3;
  const shields = Array.from({ length: shieldsMax }, (_, i) => shieldSvg(i >= (s.shields ?? shieldsMax))).join('');
  const standings = store.standingsSorted();
  const el = document.createElement('section');
  el.className = 'view view-board';
  el.dataset.view = 'board';
  el.innerHTML = `
    <div class="board-hud glass-card">
      <div class="board-live">
        <span class="live-dot"></span>${esc(t('cm.live'))}
        <span class="board-runner">${esc(t('op.runner'))}：${esc(runnerName)}</span>
      </div>
      <div class="board-stats">
        <div class="stat"><strong class="tnum" data-bind="score-text">${s.score ?? 0}</strong><span>${esc(t('cm.score'))}</span></div>
        <div class="stat"><strong class="tnum" data-bind="combo-text">${s.combo ?? 0}×${s.mult ?? 1}</strong><span>${esc(t('cm.combo'))}</span></div>
        <div class="stat"><strong class="tnum" data-bind="time-text">${clockTime(s.tLeftMs ?? 75000)}</strong><span>${esc(t('cm.time'))}</span></div>
        <div class="stat"><div class="shield-row" data-bind="shields" style="justify-content:center">${shields}</div><span>${esc(t('cm.shields'))}</span></div>
      </div>
      <div class="time-track" data-bind="time-track"><i data-bind="time-bar" style="width:100%"></i></div>
    </div>

    <section class="glass-card feed-card">
      <h3>${esc(t('cm.eventFeed'))}</h3>
      <ul class="event-feed" data-bind="event-feed"></ul>
    </section>

    <section class="glass-card standings-card">
      <h3>${esc(t('cm.standings'))}</h3>
      ${standings.length ? `<ol class="standings-list" data-bind="standings-list">${standingsRowsHtml(standings)}</ol>`
        : `<p class="empty-note" data-bind="standings-empty">${esc(t('cm.emptyStandings'))}</p>`}
    </section>

    <section class="glass-card reactions-card">
      <h3>${esc(t('op.reactions'))}</h3>
      <div class="reaction-row">${reactionRowHtml(t)}</div>
      <form class="chat-form" data-form="chat">
        <input class="input" name="text" maxlength="64" placeholder="${esc(t('op.chatPlaceholder'))}" aria-label="chat">
        <button class="btn btn-primary" type="submit">${esc(t('op.send'))}</button>
      </form>
      <ul class="mini-feed" data-bind="mini-feed"></ul>
    </section>
    ${bottomNavHtml('board', t)}`;
  return el;
}

function standingsRowsHtml(rows) {
  return rows.map((r, i) => `
    <li class="standing-row">
      <span class="rank-badge rank-${i + 1 <= 3 ? i + 1 : ''}">${i + 1}</span>
      <span class="standing-color" style="background:${esc(r.color || '#2F6BFF')}"></span>
      <span class="standing-name">${esc(r.name)}</span>
      <span class="standing-score tnum">${r.total}</span>
    </li>`).join('');
}

// ---- summary card --------------------------------------------------------

export function renderSummary(ctx) {
  const { store, t } = ctx;
  const sum = store.summary || store.roundEnd?.summary || null;
  const results = sum?.results || [];
  const meId = store.session.memberId;
  const myResult = results.find((r) => r.memberId === meId);
  const focus = myResult || results[0] || {};
  const reason = store.roundEnd?.reason || (sum ? 'complete' : 'complete');
  const nextName = sum?.nextPlayerName || store.roundStart?.playerName || '';
  const isMyNext = sum?.nextPlayerId === meId || (store.roundStart?.playerId === meId && store.roundStart?.roundId);
  const el = document.createElement('section');
  el.className = 'view view-summary';
  el.dataset.view = 'summary';
  el.innerHTML = `
    <div class="summary-card glass-card">
      <div class="summary-avatar" data-bind="sum-color" style="background:${esc(focus.color || '#2F6BFF')}">${esc((focus.name || '?').trim().charAt(0).toUpperCase())}</div>
      <h2>${esc(t('sum.title'))}</h2>
      <p class="summary-reason">${reason === 'shields' ? esc(t('sum.early')) : esc(t('sum.complete'))}</p>
      <div class="summary-score tnum" data-bind="sum-score">${focus.score ?? 0}</div>
      ${focus.newRecord ? `<div class="summary-record">🏅 ${esc(t('sum.newRecord'))}</div>` : ''}
      <div class="summary-grid">
        <div class="sum-stat"><strong class="tnum">${focus.maxCombo ?? 0}</strong><span>${esc(t('sum.maxCombo'))}</span></div>
        <div class="sum-stat"><strong class="tnum">${focus.near ?? 0}</strong><span>${esc(t('sum.near'))}</span></div>
        <div class="sum-stat"><strong class="tnum">${focus.close ?? 0}</strong><span>${esc(t('sum.close'))}</span></div>
        <div class="sum-stat"><strong class="tnum">${focus.hits ?? 0}</strong><span>${esc(t('sum.hits'))}</span></div>
        <div class="sum-stat"><strong class="tnum">${focus.waves ?? 0}</strong><span>${esc(t('sum.waves'))}</span></div>
        <div class="sum-stat"><strong class="tnum">${formatDurationMs(focus.survivedMs ?? 0)}</strong><span>${esc(t('sum.survived'))}</span></div>
      </div>
      ${focus.rank ? `<div class="summary-line">${esc(t('sum.rank'))} #${focus.rank}</div>` : ''}
      ${sum?.operator ? `<div class="summary-line director">🎬 ${esc(t('sum.operatorScore'))}：${esc(sum.operator.name || '—')} · ${sum.operator.score ?? 0}${sum.bestDirectorId ? ` · 🏆 ${esc(t('sum.bestDirector'))}` : ''}</div>` : ''}
      ${nextName ? `<div class="summary-line">➡️ ${esc(t('sum.next', { name: nextName }))}</div>` : ''}
      ${isMyNext ? `<div class="summary-line" style="background:rgba(34,197,94,.12);color:#15803d;font-size:15px">🎧 ${esc(t('sum.yourTurnBanner'))}</div>` : ''}
      <button class="btn btn-primary btn-large btn-block" type="button" data-action="summary-standings">🏆 ${esc(t('sum.viewStandings'))}</button>
      <p class="summary-wait">${esc(t('sum.waitingHost'))}</p>
    </div>`;
  return el;
}

// ---- end screens (closed / kicked) ---------------------------------------

export function renderEnd(ctx, kind) {
  const { t } = ctx;
  const closed = kind === 'closed';
  const el = document.createElement('section');
  el.className = 'view end-screen';
  el.dataset.view = kind;
  el.innerHTML = `
    <div class="end-card glass-card">
      <div class="end-emoji">${closed ? '🔌' : '🚪'}</div>
      <h2>${esc(closed ? t('net.roomGone') : t('net.kicked'))}</h2>
      <p>${esc(closed ? t('net.roomGoneBody') : t('net.kickedBody'))}</p>
      <button class="btn btn-primary btn-large btn-block" type="button" data-action="back-to-join">${esc(t('net.backToJoin'))}</button>
    </div>`;
  return el;
}

// ---- feed fragments ------------------------------------------------------

export function feedItemHtml(entry, t) {
  let icon = '•';
  let text = '';
  let kindClass = '';
  if (entry.type === 'chat') {
    icon = '💬'; kindClass = 'kind-chat';
    text = t('ev.chat', { name: entry.name, text: entry.text });
  } else if (entry.type === 'reaction') {
    icon = REACTION_GLYPHS[entry.emoji] || '🎉'; kindClass = 'kind-reaction';
    text = t('ev.reaction', { name: entry.name, emoji: '' }).replace(/\s+$/, '');
  } else if (entry.type === 'round-start') {
    icon = '🎬'; kindClass = 'kind-combo';
    text = t('cd.ready');
  } else {
    const p = entry;
    switch (p.kind) {
      case 'count': icon = '🔢'; kindClass = 'kind-combo'; text = t('ev.count', { n: p.n }); break;
      case 'go': icon = '🚀'; kindClass = 'kind-good'; text = t('ev.go'); break;
      case 'warn': icon = '⚠️'; kindClass = 'kind-warn'; text = t('ev.warn', { pattern: t.patternName(p.patternId) || p.nameZh || '' }); break;
      case 'wave': icon = '🌊'; text = t('ev.wave', { n: p.waveIndex, pattern: t.patternName(p.patternId) }); break;
      case 'hit': {
        icon = '💥'; kindClass = 'kind-hit';
        const key = p.collider === 'handL' ? 'ev.hit.handL' : p.collider === 'handR' ? 'ev.hit.handR' : 'ev.hit.head';
        text = t(key);
        break;
      }
      case 'near': icon = '✨'; kindClass = 'kind-good'; text = t('ev.near', { n: p.points }); break;
      case 'close': icon = '⚡'; kindClass = 'kind-good'; text = t('ev.close', { n: p.points }); break;
      case 'combo': icon = '🔥'; kindClass = 'kind-combo'; text = t('ev.combo', { c: p.combo, m: p.mult }); break;
      case 'wave-clear': icon = '✅'; kindClass = 'kind-good'; text = t('ev.waveClear', { n: p.waveIndex, points: p.points }); break;
      case 'slowmo': icon = '⏳'; kindClass = 'kind-combo'; text = t('ev.slowmo', { n: p.chargesLeft }); break;
      case 'round-end': icon = '🏁'; kindClass = p.reason === 'shields' ? 'kind-hit' : 'kind-good'; text = p.reason === 'shields' ? t('ev.roundEndShields') : t('ev.roundEndComplete'); break;
      case 'summary': icon = '🏆'; kindClass = 'kind-summary'; text = t('sum.title'); break;
      default: icon = '•'; text = p.kind || '';
    }
  }
  return `<li class="feed-item ${kindClass}">
    <span class="feed-icon">${icon}</span>
    <span class="feed-text">${esc(text)}</span>
    <span class="feed-time">${feedTime(entry.at)}</span>
  </li>`;
}

export function feedHtml(store, t, limit = 40) {
  return store.feed.slice(-limit).map((e) => feedItemHtml(e, t)).join('');
}

// ---- overlays ------------------------------------------------------------

export function renderOverlay(ctx) {
  const { store, t, ui } = ctx;
  const root = document.createElement('div');
  root.id = 'overlay-root-content';

  if (store.isMyTurn && !ui.modal) {
    root.innerHTML = `
      <div class="overlay-backdrop" data-overlay="your-turn">
        <div class="overlay-card your-turn-card" role="dialog" aria-modal="true" aria-label="${esc(t('sum.yourTurnBanner'))}">
          <div class="your-turn-emoji">🎧</div>
          <h2>${esc(t('sum.yourTurnBanner'))}</h2>
          <p>${esc(t('sum.youAreNext') || t('sum.yourTurnBanner'))}</p>
          <div class="turn-room">${esc(store.session.code)} · ${esc(t('app.title'))}</div>
          <div class="overlay-actions">
            <button class="btn btn-primary btn-large btn-block" type="button" data-action="dismiss-your-turn">${esc(t('common.confirm'))}</button>
          </div>
        </div>
      </div>`;
    return root;
  }

  if (ui.modal === 'settings') {
    root.innerHTML = `
      <div class="overlay-backdrop" data-overlay="settings">
        <div class="overlay-card" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h2>${esc(t('settings.title'))}</h2>
            <button class="icon-btn" type="button" data-action="close-modal" aria-label="${esc(t('common.close'))}">${SVG.close}</button>
          </div>
          <div class="modal-body">
            <div class="setting-row">
              <div><div class="setting-label">${esc(t('settings.language'))}</div></div>
              <div class="segmented">
                <button type="button" data-action="lang-set" data-lang="zh" class="${store.session.lang === 'zh' ? 'is-active' : ''}">中文</button>
                <button type="button" data-action="lang-set" data-lang="en" class="${store.session.lang === 'en' ? 'is-active' : ''}">English</button>
              </div>
            </div>
            <div class="setting-row">
              <div><div class="setting-label">${esc(t('settings.sound'))}</div><div class="setting-sub">UI / reactions</div></div>
              <label class="switch"><input type="checkbox" data-setting="muted" ${store.muted ? '' : 'checked'}><span class="track"></span><span class="thumb"></span></label>
            </div>
            <div class="setting-row">
              <div><div class="setting-label">${esc(t('settings.haptics'))}</div><div class="setting-sub">navigator.vibrate</div></div>
              <label class="switch"><input type="checkbox" data-setting="haptics" ${store.hapticsOn ? 'checked' : ''}><span class="track"></span><span class="thumb"></span></label>
            </div>
            <button class="btn btn-soft btn-block" type="button" data-action="show-howto">${esc(t('phone.howto'))}</button>
            <button class="btn btn-primary btn-block" type="button" data-action="close-modal">${esc(t('settings.close'))}</button>
          </div>
        </div>
      </div>`;
    return root;
  }

  if (ui.modal === 'howto') {
    const steps = [t('howto.1'), t('howto.2'), t('howto.3'), t('howto.4')];
    root.innerHTML = `
      <div class="overlay-backdrop" data-overlay="howto">
        <div class="overlay-card" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h2>${esc(t('howto.title'))}</h2>
            <button class="icon-btn" type="button" data-action="close-modal" aria-label="${esc(t('common.close'))}">${SVG.close}</button>
          </div>
          <div class="modal-body">
            ${steps.map((s, i) => `<div class="howto-step"><span class="howto-num">${i + 1}</span><p>${esc(s)}</p></div>`).join('')}
            <div class="howto-safety">⚠️ ${esc(t('howto.safety'))}</div>
            <button class="btn btn-primary btn-block" type="button" data-action="close-modal">${esc(t('common.confirm'))}</button>
          </div>
        </div>
      </div>`;
    return root;
  }

  if (ui.modal === 'leave-confirm') {
    root.innerHTML = `
      <div class="overlay-backdrop" data-overlay="leave">
        <div class="overlay-card" role="dialog" aria-modal="true">
          <h2>${esc(t('pl.leave'))}</h2>
          <p>${esc(t('pl.leaveConfirm'))}</p>
          <div class="overlay-actions">
            <button class="btn btn-danger-ghost btn-large btn-block" type="button" data-action="confirm-leave">${esc(t('pl.leave'))}</button>
            <button class="btn btn-ghost btn-block" type="button" data-action="close-modal">${esc(t('common.cancel'))}</button>
          </div>
        </div>
      </div>`;
    return root;
  }

  return root;
}

// ---- toast stack ---------------------------------------------------------

export function renderToasts(ctx) {
  const { store, t } = ctx;
  const el = document.getElementById('toasts');
  if (!el) return;
  el.innerHTML = store.toasts.map((toast) => `
    <div class="toast kind-${esc(toast.kind)}" data-toast-id="${toast.id}" role="status">
      <span>${esc(t(toast.key, toast.vars))}</span>
    </div>`).join('');
}

export { SVG };
