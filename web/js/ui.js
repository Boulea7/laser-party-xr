// js/ui.js — DOM screens and HUD for the Laser Party host client.
//
// Pure presentation: it reads app state passed by main.js and emits intent
// callbacks through `bind(handlers)`. All user text goes through the i18n
// dictionary; dynamic HTML is escaped before insertion.

import { t, patternLabel, applyDom, getLang, onLang } from './i18n.js';
import { COLORS } from '../logic/constants.mjs';

export const REACTION_GLYPHS = {
  clap: '👏', gasp: '😮', fire: '🔥', tada: '🎉', heart: '❤️', cheer: '📣',
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.handlers = {};
    this._hudLast = {};
    this._subtitleTimer = 0;
    this._countdownTimer = 0;
    this._shieldPips = [];
    this._cacheEls();
    onLang(() => this._onLangChange());
  }

  _cacheEls() {
    this.el = {
      topbar: $('topbar'), connPill: $('conn-pill'), connText: $('conn-text'),
      btnLang: $('btn-lang'), btnMute: $('btn-mute'), btnPauseTop: $('btn-pause-top'),
      screens: $('screens'),
      boot: $('screen-boot'), bootText: $('boot-text'), bootActions: $('boot-actions'),
      btnBootRetry: $('btn-boot-retry'),
      menu: $('screen-menu'), xrStatus: $('xr-status'), btnEnterXr: $('btn-enter-xr'),
      inHostName: $('in-host-name'), segDifficulty: $('seg-difficulty'), segDuration: $('seg-duration'),
      segTurns: $('seg-turns'), chkSeated: $('chk-seated'), chkAuto: $('chk-auto'),
      chkProgressive: $('chk-progressive'), chkAll: $('chk-all'), rngSfx: $('rng-sfx'),
      rngSens: $('rng-sens'), chkReduced: $('chk-reduced'),
      btnCreate: $('btn-create'), btnHowtoMenu: $('btn-howto-menu'), desktopHint: $('desktop-hint'),
      lobby: $('screen-lobby'), lobbyCode: $('lobby-code'), lobbyPair: $('lobby-pair'),
      lobbyQr: $('lobby-qr'), lobbyUrl: $('lobby-url'), btnCopyUrl: $('btn-copy-url'),
      btnCloseRoom: $('btn-close-room'), phonesCount: $('phones-count'), memberList: $('member-list'),
      turnOrder: $('turn-order'), lobbyConfig: $('lobby-config'), lobbyStatus: $('lobby-status'),
      btnStartTurn: $('btn-start-turn'),
      calib: $('screen-calib'), calBody: $('cal-body'), calDesktopNote: $('cal-desktop-note'),
      btnCalConfirm: $('btn-cal-confirm'), btnCalSkip: $('btn-cal-skip'), btnCalBack: $('btn-cal-back'),
      howto: $('screen-howto'), btnHowtoClose: $('btn-howto-close'),
      standings: $('screen-standings'), championBanner: $('champion-banner'), championName: $('champion-name'),
      standingsList: $('standings-list'), btnRematchParty: $('btn-rematch-party'), btnStandingsLobby: $('btn-standings-lobby'),
      hud: $('hud'), hudTime: $('hud-time'), hudTimeBar: $('hud-time-bar'),
      hudWarning: $('hud-warning'), hudWarningText: $('hud-warning-text'),
      hudScore: $('hud-score'), hudCombo: $('hud-combo'), hudMult: $('hud-mult'),
      countdown: $('countdown-big'), floatLayer: $('float-layer'), reactionLayer: $('reaction-layer'),
      hudShields: $('hud-shields'), hudWaveIndex: $('hud-wave-index'), hudPattern: $('hud-pattern'),
      hudSlowmo: $('hud-slowmo'), hudSlowmoText: $('hud-slowmo-text'), hudDirector: $('hud-director'),
      btnHudMute: $('btn-hud-mute'), btnHudPause: $('btn-hud-pause'),
      subtitle: $('subtitle-bar'), pauseOverlay: $('pause-overlay'),
      btnPauseResume: $('btn-pause-resume'), btnPauseRestart: $('btn-pause-restart'), btnPauseLobby: $('btn-pause-lobby'),
      summaryOverlay: $('summary-overlay'), summaryCard: $('summary-card'),
      toasts: $('toasts'),
    };
  }

  bind(handlers) {
    this.handlers = handlers;
    const h = (name) => (...args) => { try { this.handlers[name]?.(...args); } catch (err) { console.error(`ui handler ${name}`, err); } };

    this.el.btnLang.addEventListener('click', h('toggleLang'));
    this.el.btnMute.addEventListener('click', h('toggleMute'));
    this.el.btnHudMute.addEventListener('click', h('toggleMute'));
    this.el.btnPauseTop.addEventListener('click', h('pause'));
    this.el.btnHudPause.addEventListener('click', h('pause'));
    this.el.btnBootRetry.addEventListener('click', h('retryConnect'));
    this.el.btnCreate.addEventListener('click', h('createRoom'));
    this.el.btnEnterXr.addEventListener('click', h('enterXrFromMenu'));
    this.el.btnHowtoMenu.addEventListener('click', () => this.showScreen('howto'));
    this.el.btnHowtoClose.addEventListener('click', () => this.showScreen(this._howtoReturn || 'menu'));
    this.el.btnCopyUrl.addEventListener('click', h('copyInvite'));
    this.el.btnCloseRoom.addEventListener('click', h('closeRoom'));
    this.el.btnStartTurn.addEventListener('click', h('startTurn'));
    this.el.btnCalConfirm.addEventListener('click', h('calConfirm'));
    this.el.btnCalSkip.addEventListener('click', h('calSkip'));
    this.el.btnCalBack.addEventListener('click', h('calBack'));
    this.el.btnPauseResume.addEventListener('click', h('resume'));
    this.el.btnPauseRestart.addEventListener('click', h('restartRound'));
    this.el.btnPauseLobby.addEventListener('click', h('quitToLobby'));
    this.el.btnRematchParty.addEventListener('click', h('rematchParty'));
    this.el.btnStandingsLobby.addEventListener('click', h('standingsLobby'));

    // Segmented controls (menu form).
    this._wireSegmented(this.el.segDifficulty, (v) => h('configChange')({ difficulty: v }));
    this._wireSegmented(this.el.segDuration, (v) => h('configChange')({ duration: Number(v) }));
    this._wireSegmented(this.el.segTurns, (v) => h('configChange')({ turnsPerPlayer: Number(v) }));
    for (const [chk, key] of [
      [this.el.chkSeated, 'seated'], [this.el.chkAuto, 'autoDirector'],
      [this.el.chkProgressive, 'progressive'], [this.el.chkAll, 'allPatterns'],
      [this.el.chkReduced, 'reducedMotion'],
    ]) {
      chk.addEventListener('change', () => h('configChange')({ [key]: chk.checked }));
    }
    this.el.rngSfx.addEventListener('input', () => h('configChange')({ sfxVolume: Number(this.el.rngSfx.value) / 100 }));
    this.el.rngSens.addEventListener('input', () => h('configChange')({ headSensitivity: Number(this.el.rngSens.value) / 100 }));
    this.el.inHostName.addEventListener('input', () => h('configChange')({ playerName: this.el.inHostName.value }));

    // Delegated lobby roster / turn-order / config actions.
    this.el.memberList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-member-action]');
      if (!btn) return;
      const id = btn.dataset.memberId;
      const act = btn.dataset.memberAction;
      if (act === 'kick') h('kickMember')(id);
      if (act === 'up' || act === 'down') h('moveTurn')(id, act === 'up' ? -1 : 1);
    });
    this.el.turnOrder.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-turn-action]');
      if (!btn) return;
      h('moveTurn')(btn.dataset.turnId, Number(btn.dataset.dir));
    });
    this.el.lobbyConfig.addEventListener('click', (e) => {
      const seg = e.target.closest('.segmented button[data-value]');
      if (seg) {
        const key = seg.parentElement.dataset.configKey;
        const value = seg.dataset.value;
        this._setSegmentActive(seg.parentElement, value);
        h('lobbyConfigChange')({ [key]: key === 'difficulty' ? value : Number(value) });
      }
    });
    this.el.lobbyConfig.addEventListener('change', (e) => {
      const chk = e.target.closest('input[data-config-key]');
      if (!chk) return;
      h('lobbyConfigChange')({ [chk.dataset.configKey]: chk.checked });
    });
    this.el.summaryCard.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-summary-action]');
      if (!btn) return;
      h('summaryAction')(btn.dataset.summaryAction);
    });
    this.el.standingsList; // static list rendered by renderStandings
  }

  _wireSegmented(container, onChange) {
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-value]');
      if (!btn) return;
      this._setSegmentActive(container, btn.dataset.value);
      onChange(btn.dataset.value);
    });
  }
  _setSegmentActive(container, value) {
    container.querySelectorAll('button[data-value]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.value === String(value));
    });
  }

  _onLangChange() {
    applyDom(document);
    this.el.btnLang.textContent = getLang() === 'zh' ? 'EN' : '中';
    // Re-render dynamic text if the app supplied a refresh hook.
    this.handlers.langChanged?.();
  }

  // ---- screen flow --------------------------------------------------------

  showScreen(name) {
    const map = {
      boot: this.el.boot, menu: this.el.menu, lobby: this.el.lobby,
      calib: this.el.calib, howto: this.el.howto, standings: this.el.standings,
    };
    for (const [key, el] of Object.entries(map)) {
      if (el) el.hidden = key !== name;
    }
    this.el.screens.hidden = name === null;
    this.el.topbar.hidden = !(name === 'menu' || name === 'lobby' || name === 'standings' || name === 'calib');
    if (name === 'howto') this._howtoReturn = this._currentScreen || 'menu';
    this._currentScreen = name;
    if (name === 'calib') this._renderCalibText();
    applyDom(document);
  }

  showHud(show) {
    this.el.hud.hidden = !show;
    this.el.btnPauseTop.hidden = !show;
  }

  setBootStatus({ textKey = 'boot.connecting', error = false } = {}) {
    this.el.bootText.textContent = t(textKey);
    this.el.bootActions.hidden = !error;
    const spinner = this.el.boot.parentElement.querySelector('.spinner');
    if (spinner) spinner.style.display = error ? 'none' : '';
  }

  setConnStatus(status, text) {
    const pill = this.el.connPill;
    pill.classList.remove('is-live', 'is-wait', 'is-off');
    pill.classList.add(`is-${status}`);
    this.el.connText.textContent = text || (status === 'live' ? t('boot.connected') : status === 'wait' ? t('boot.reconnecting') : t('boot.cannotReach'));
  }

  setMuted(muted) {
    const icon = muted ? '🔇' : '🔊';
    this.el.btnMute.textContent = icon;
    this.el.btnHudMute.textContent = icon;
    this.el.btnMute.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }

  setXRStatus(kind) {
    const el = this.el.xrStatus;
    el.className = `xr-status is-${kind}`;
    if (kind === 'mr') el.textContent = t('menu.webxrSupported');
    else if (kind === 'vr') el.textContent = t('menu.webxrSupported');
    else if (kind === 'desktop') el.textContent = t('menu.webxrUnavailable');
    else el.textContent = '';
    this.el.btnEnterXr.hidden = !(kind === 'mr' || kind === 'vr');
    if (kind === 'mr') this.el.btnEnterXr.textContent = t('menu.enterMr');
    else if (kind === 'vr') this.el.btnEnterXr.textContent = t('menu.enterVr');
    this.el.desktopHint.textContent = t('menu.desktopHint');
  }

  // ---- menu form ---------------------------------------------------------

  readMenuConfig() {
    const active = (seg) => seg.querySelector('button.is-active')?.dataset.value;
    return {
      playerName: this.el.inHostName.value.trim() || 'Host',
      difficulty: active(this.el.segDifficulty) || 'party',
      duration: Number(active(this.el.segDuration) || 75),
      turnsPerPlayer: Number(active(this.el.segTurns) || 1),
      seated: this.el.chkSeated.checked,
      autoDirector: this.el.chkAuto.checked,
      progressive: this.el.chkProgressive.checked,
      allPatterns: this.el.chkAll.checked,
      reducedMotion: this.el.chkReduced.checked,
      sfxVolume: Number(this.el.rngSfx.value) / 100,
      headSensitivity: Number(this.el.rngSens.value) / 100,
    };
  }

  syncMenuConfig(cfg) {
    this.el.inHostName.value = cfg.playerName || '';
    this._setSegmentActive(this.el.segDifficulty, cfg.difficulty || 'party');
    this._setSegmentActive(this.el.segDuration, cfg.duration || 75);
    this._setSegmentActive(this.el.segTurns, cfg.turnsPerPlayer || 1);
    this.el.chkSeated.checked = !!cfg.seated;
    this.el.chkAuto.checked = cfg.autoDirector !== false;
    this.el.chkProgressive.checked = !!cfg.progressive;
    this.el.chkAll.checked = cfg.allPatterns !== false;
    this.el.chkReduced.checked = !!cfg.reducedMotion;
    this.el.rngSfx.value = Math.round((cfg.sfxVolume ?? 0.9) * 100);
    this.el.rngSens.value = Math.round((cfg.headSensitivity ?? 1) * 100);
    document.body.classList.toggle('reduced-motion', !!cfg.reducedMotion);
  }

  // ---- calibration --------------------------------------------------------

  _renderCalibText() {
    const cfg = this._calibCfg || {};
    const key = cfg.seated ? 'cal.bodySeated' : 'cal.bodyStand';
    this.el.calBody.textContent = t(key);
    this.el.calDesktopNote.hidden = !!cfg.xr;
    if (!cfg.xr) this.el.calDesktopNote.textContent = t('cal.desktopNote');
  }
  setCalibContext(cfg) { this._calibCfg = cfg; this._renderCalibText(); }

  // ---- lobby -------------------------------------------------------------

  renderLobby(state) {
    const { room, roster, turnOrderIds, config, party } = state;
    this.el.lobbyCode.textContent = room.code || '----';
    this.el.lobbyPair.textContent = room.pairCode ? `${t('lobby.pairCode')} ${room.pairCode}` : '';
    this.el.lobbyQr.src = room.qrSrc;
    this.el.lobbyQr.alt = `QR ${room.code}`;
    this.el.lobbyUrl.textContent = room.joinURL;
    this.el.phonesCount.textContent = roster.members.filter((m) => m.role !== 'host').length;

    this._renderMemberList(roster, room.memberId);
    this._renderTurnOrder(turnOrderIds, roster.members, state.currentRunnerId);
    this._renderLobbyConfig(config);

    const phoneCount = roster.members.filter((m) => m.role !== 'host' && m.online !== false).length;
    const status = state.status || '';
    this.el.lobbyStatus.textContent = status || (phoneCount > 0
      ? t('lobby.phonesConnected', { n: phoneCount })
      : t('lobby.waitingPhones'));
    this.el.lobbyStatus.classList.toggle('is-ready', phoneCount > 0);

    const turnN = state.turnNumber || 1;
    const totalTurns = state.totalTurns || 1;
    this.el.btnStartTurn.textContent = state.startLabel || t('lobby.startTurn', { n: turnN });
    this.el.btnStartTurn.disabled = !!state.startDisabled;
  }

  _avatarHtml(member, size) {
    const color = member.color || COLORS.runnerColors[0];
    const ch = (member.name || '?').trim().charAt(0).toUpperCase();
    return `<span class="member-avatar" style="background:${esc(color)};${size ? `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px` : ''}">${esc(ch)}</span>`;
  }

  _roleTag(role) {
    if (role === 'host') return `<span class="role-tag host">${esc(t('lobby.host'))}</span>`;
    if (role === 'operator') return `<span class="role-tag op">${esc(t('lobby.operator'))}</span>`;
    return `<span class="role-tag runner">${esc(t('lobby.commentator'))}</span>`;
  }

  _renderMemberList(roster, hostId) {
    const members = roster.members || [];
    if (!members.length) {
      this.el.memberList.innerHTML = `<li class="empty-roster">${esc(t('lobby.waitingPhones'))}</li>`;
      return;
    }
    this.el.memberList.innerHTML = members.map((m) => {
      const isHost = m.id === hostId || m.role === 'host';
      const offline = m.online === false;
      return `
        <li class="member-row" data-member-id="${esc(m.id)}" title="${esc(m.id)}" style="${offline ? 'opacity:.55' : ''}">
          ${this._avatarHtml(m)}
          <div class="member-meta">
            <div class="member-name">${esc(m.name || m.id)} ${this._roleTag(m.role)}</div>
            <div class="member-sub">${offline ? 'offline' : esc(m.client || 'web')}${m.lang ? ' · ' + esc(m.lang.toUpperCase()) : ''}</div>
          </div>
          <div class="member-actions">
            ${isHost ? '' : `
              <button class="mini-btn" type="button" data-member-action="up" data-member-id="${esc(m.id)}" title="${esc(t('common.up'))}" aria-label="${esc(t('common.up'))}">↑</button>
              <button class="mini-btn" type="button" data-member-action="down" data-member-id="${esc(m.id)}" title="${esc(t('common.down'))}" aria-label="${esc(t('common.down'))}">↓</button>
              <button class="mini-btn danger" type="button" data-member-action="kick" data-member-id="${esc(m.id)}" title="${esc(t('lobby.kick'))}" aria-label="${esc(t('lobby.kick'))}">✕</button>
            `}
          </div>
        </li>`;
    }).join('');
  }

  _renderTurnOrder(turnOrderIds, members, currentRunnerId) {
    const byId = new Map(members.map((m) => [m.id, m]));
    const ids = turnOrderIds.filter((id) => byId.has(id));
    this.el.turnOrder.innerHTML = ids.map((id, i) => {
      const m = byId.get(id);
      const isCurrent = id === currentRunnerId;
      return `
        <li class="turn-row ${isCurrent ? 'is-current' : ''}" data-turn-id="${esc(id)}">
          <span class="turn-num">${i + 1}</span>
          ${this._avatarHtml(m, 30)}
          <span>${esc(m.name || id)}</span>
          <span class="turn-turns">×${m.turnsPerPlayer || 1}</span>
          <span class="member-actions">
            <button class="mini-btn" type="button" data-turn-action="-1" data-turn-id="${esc(id)}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(t('common.up'))}">↑</button>
            <button class="mini-btn" type="button" data-turn-action="1" data-turn-id="${esc(id)}" ${i === ids.length - 1 ? 'disabled' : ''} aria-label="${esc(t('common.down'))}">↓</button>
          </span>
        </li>`;
    }).join('') || `<li class="empty-roster">${esc(t('lobby.waitingPhones'))}</li>`;
  }

  _renderLobbyConfig(cfg) {
    const diffKey = { easy: 'chill', party: 'party', hard: 'frenzy' };
    const diffBtns = ['easy', 'party', 'hard'].map((d) =>
      `<button type="button" data-value="${d}" class="${cfg.difficulty === d ? 'is-active' : ''}">${esc(t(`menu.difficulty.${diffKey[d]}`))}</button>`).join('');
    const durBtns = [60, 75, 90].map((d) =>
      `<button type="button" data-value="${d}" class="${Number(cfg.duration) === d ? 'is-active' : ''}">${d}s</button>`).join('');
    const turnBtns = [1, 2, 3].map((d) =>
      `<button type="button" data-value="${d}" class="${Number(cfg.turnsPerPlayer) === d ? 'is-active' : ''}">${d}</button>`).join('');
    const sw = (key, label, checked) => `
      <label class="switch-row"><input type="checkbox" data-config-key="${key}" ${checked ? 'checked' : ''}>
        <span class="switch-track"><span class="switch-thumb"></span></span><span>${esc(t(label))}</span></label>`;
    this.el.lobbyConfig.innerHTML = `
      <div class="field"><span class="field-label">${esc(t('menu.difficulty'))}</span>
        <div class="segmented" data-config-key="difficulty">${diffBtns}</div></div>
      <div class="field"><span class="field-label">${esc(t('menu.duration'))}</span>
        <div class="segmented" data-config-key="duration">${durBtns}</div></div>
      <div class="field"><span class="field-label">${esc(t('menu.turnsPerPlayer'))}</span>
        <div class="segmented" data-config-key="turnsPerPlayer">${turnBtns}</div></div>
      <div class="field field-row">
        ${sw('seated', 'menu.seated', cfg.seated)}
        ${sw('autoDirector', 'menu.autoDirector', cfg.autoDirector)}
      </div>
      <div class="field field-row">
        ${sw('progressive', 'menu.progressive', cfg.progressive)}
        ${sw('allPatterns', 'menu.allPatterns', cfg.allPatterns)}
      </div>`;
  }

  // ---- HUD ---------------------------------------------------------------

  ensureShieldPips(max) {
    if (this._shieldPips.length === max) return;
    this.el.hudShields.innerHTML = '';
    this._shieldPips = [];
    for (let i = 0; i < max; i++) {
      const pip = document.createElement('span');
      pip.className = 'shield-pip';
      pip.textContent = '🛡';
      this.el.hudShields.appendChild(pip);
      this._shieldPips.push(pip);
    }
  }

  flashShield(index) {
    const pip = this._shieldPips[index];
    if (!pip) return;
    pip.classList.add('is-hit');
    setTimeout(() => pip.classList.remove('is-hit'), 550);
  }

  renderHud(s) {
    if (!s) return;
    const lang = getLang();
    const secs = Math.ceil(s.tLeftMs / 1000);
    if (this._hudLast.secs !== secs) {
      this.el.hudTime.textContent = String(secs);
      this.el.hudTime.classList.toggle('is-urgent', secs <= 10 && s.phase === 'active');
      this._hudLast.secs = secs;
    }
    const frac = s.tTotalMs ? Math.max(0, Math.min(1, s.tLeftMs / s.tTotalMs)) : 0;
    this.el.hudTimeBar.style.width = `${frac * 100}%`;
    this.el.hudTimeBar.classList.toggle('is-danger', frac <= 0.15);
    this.el.hudTimeBar.classList.toggle('is-warn', frac <= 0.35 && frac > 0.15);

    if (this._hudLast.score !== s.score) {
      this.el.hudScore.textContent = s.score.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US');
      this._hudLast.score = s.score;
    }
    if (this._hudLast.combo !== s.combo) {
      this.el.hudCombo.textContent = s.combo;
      this.el.hudCombo.classList.toggle('is-hot', s.combo >= 5);
      if (s.combo > 0) {
        this.el.hudCombo.classList.remove('is-hot');
        void this.el.hudCombo.offsetWidth;
        this.el.hudCombo.classList.add('is-hot');
      }
      this._hudLast.combo = s.combo;
    }
    this.el.hudMult.textContent = `×${Number(s.mult).toFixed(1)}`;

    this.ensureShieldPips(s.shieldsMax);
    this._shieldPips.forEach((pip, i) => pip.classList.toggle('is-lost', i >= s.shields));

    this.el.hudWaveIndex.textContent = s.waveIndex > 0 ? `WAVE ${String(s.waveIndex).padStart(2, '0')}` : '—';
    const pname = lang === 'zh' ? s.patternNameZh : s.patternNameEn;
    this.el.hudPattern.textContent = s.patternId ? `${s.patternId} · ${pname || patternLabel(s.patternId)}` : '—';

    // Warning banner.
    if (s.warn && s.patternId) {
      this.el.hudWarning.hidden = false;
      this.el.hudWarningText.textContent = t('hud.warning', { pattern: `${s.patternId} ${pname || patternLabel(s.patternId)}` });
      this.el.hudWarning.classList.toggle('is-danger', false);
    } else {
      this.el.hudWarning.hidden = true;
    }

    // Slow-mo chip (the dictionary strings carry their own placeholders).
    const sm = s.slowmo || {};
    if (sm.active) {
      this.el.hudSlowmo.hidden = false;
      this.el.hudSlowmoText.textContent = t('hud.slowmoActive', { s: Math.ceil(sm.leftMs / 1000) });
    } else if (sm.charges > 0 && sm.cdMs > 0) {
      this.el.hudSlowmo.hidden = false;
      this.el.hudSlowmoText.textContent = `${t('hud.slowmoReady', { n: sm.charges })} · ${Math.ceil(sm.cdMs / 1000)}s`;
    } else if (sm.charges > 0) {
      this.el.hudSlowmo.hidden = false;
      this.el.hudSlowmoText.textContent = t('hud.slowmoReady', { n: sm.charges });
    } else {
      this.el.hudSlowmo.hidden = true;
    }

    // Director energy + hottest cooldowns (compact).
    const op = s.op || {};
    const cds = op.cd || {};
    const cooling = Object.entries(cds).filter(([, ms]) => ms > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    this.el.hudDirector.innerHTML = `
      <span class="dir-chip">🎬 ${esc(t('hud.directorEnergy', { n: op.energy ?? 0 }))}</span>
      ${cooling.map(([id, ms]) => `<span class="dir-chip is-cd">${id} ${Math.ceil(ms / 1000)}s</span>`).join('')}`;
  }

  // ---- transient feedback -------------------------------------------------

  showCountdown(n) {
    const el = this.el.countdown;
    el.hidden = false;
    el.classList.remove('is-go');
    el.textContent = String(n);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    clearTimeout(this._countdownTimer);
    this._countdownTimer = setTimeout(() => { el.hidden = true; }, 950);
  }
  showGo() {
    const el = this.el.countdown;
    el.hidden = false;
    el.classList.add('is-go');
    el.textContent = 'GO!';
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    clearTimeout(this._countdownTimer);
    this._countdownTimer = setTimeout(() => { el.hidden = true; el.classList.remove('is-go'); }, 800);
  }
  hideCountdown() { this.el.countdown.hidden = true; }

  floatText(text, cls = 'score') {
    const layer = this.el.floatLayer;
    const el = document.createElement('div');
    el.className = `float-text ${cls}`;
    el.textContent = text;
    // Cycle vertical slots so rapid near-miss/combo texts do not stack.
    this._floatSlot = ((this._floatSlot || 0) + 1) % 6;
    el.style.top = `${36 + this._floatSlot * 4.5}%`;
    el.style.marginLeft = `${(Math.random() * 80 - 40).toFixed(0)}px`;
    layer.appendChild(el);
    while (layer.children.length > 14) layer.firstChild.remove();
    setTimeout(() => el.remove(), 1100);
  }

  spawnReaction(emojiId, name) {
    const glyph = REACTION_GLYPHS[emojiId] || '🎉';
    const el = document.createElement('div');
    el.className = 'reaction-emoji';
    el.textContent = glyph;
    el.style.left = `${12 + Math.random() * 72}%`;
    el.style.top = `${30 + Math.random() * 34}%`;
    if (name) el.title = name;
    this.el.reactionLayer.appendChild(el);
    while (this.el.reactionLayer.children.length > 12) this.el.reactionLayer.firstChild.remove();
    setTimeout(() => el.remove(), 2700);
  }

  subtitle(text, ms = 2800) {
    const bar = this.el.subtitle;
    bar.textContent = text;
    bar.hidden = false;
    clearTimeout(this._subtitleTimer);
    this._subtitleTimer = setTimeout(() => { bar.hidden = true; }, ms);
  }

  toast(message, kind = 'info', ms = 2600) {
    const el = document.createElement('div');
    el.className = `toast is-${kind}`;
    el.textContent = message;
    this.el.toasts.appendChild(el);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
    setTimeout(() => {
      el.classList.add('is-out');
      setTimeout(() => el.remove(), 320);
    }, ms);
  }

  // ---- pause / summary / standings --------------------------------------

  setPaused(paused) {
    this.el.pauseOverlay.hidden = !paused;
    if (paused) this.el.btnPauseResume.focus?.();
  }

  renderSummary(data) {
    const { summary, result, partyRows, nextPlayer, isLastTurn, champion, director } = data;
    const lang = getLang();
    const reasonKey = summary.reason === 'shields' ? 'sum.early' : 'sum.complete';
    const me = result;
    const stats = [
      [me.maxCombo ?? 0, 'sum.maxCombo'],
      [me.near ?? 0, 'sum.near'],
      [me.close ?? 0, 'sum.close'],
      [me.hits ?? 0, 'sum.hits'],
      [me.waves ?? 0, 'sum.waves'],
      [`${Math.round((me.survivedMs ?? 0) / 1000)}s`, 'sum.survived'],
    ];
    const rowsHtml = (partyRows || []).map((r) => `
      <div class="sum-row ${r.memberId === me.memberId ? 'is-me' : ''}">
        ${this._avatarHtml(r, 34)}
        <span class="sum-name">${esc(r.name)}${r.memberId === me.memberId ? '（' + esc(t('lobby.host')) + '）' : ''}</span>
        <span class="sum-nums">${t('sum.maxCombo')} ${r.maxCombo || 0} · ${t('sum.near')} ${r.near || 0}</span>
        <span class="sum-pts tnum">${r.total}</span>
      </div>`).join('');
    const nextLine = nextPlayer
      ? `<div class="sum-next">➡️ ${esc(t('sum.next', { name: nextPlayer.name }))}</div>` : '';
    const directorLine = director
      ? `<div class="sum-director">🎬 ${esc(t('sum.operatorScore'))}：${esc(director.name || '—')} · ${director.score ?? 0}${champion?.directorId ? ` · 🏆 ${esc(t('sum.bestDirector'))}` : ''}</div>`
      : '';
    const primaryAction = isLastTurn ? 'standings' : 'next';
    const primaryLabel = isLastTurn ? t('sum.viewStandings') : t('sum.nextButton');
    this.el.summaryCard.innerHTML = `
      <div class="sum-head">
        <div class="sum-reason">${esc(t(reasonKey))}</div>
        <h2 class="sum-title">${esc(t('sum.title'))}</h2>
        <div class="sum-runner">${this._avatarHtml(me, 26)} ${esc(me.name || '')} · ${esc(summary.roundId || '')}</div>
        <div class="sum-score-big tnum">${(me.score ?? 0).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US')}</div>
        ${me.newRecord ? `<div class="sum-newrecord">🏅 ${esc(t('sum.newRecord'))}</div>` : ''}
      </div>
      <div class="sum-stats">
        ${stats.map(([v, k]) => `<div class="sum-stat"><b class="tnum">${esc(String(v))}</b><span>${esc(t(k))}</span></div>`).join('')}
      </div>
      <div class="sum-rows">${rowsHtml}</div>
      ${directorLine}
      ${nextLine}
      <div class="sum-actions">
        <button class="btn btn-primary btn-large" type="button" data-summary-action="${primaryAction}">${esc(primaryLabel)}</button>
        <button class="btn btn-ghost" type="button" data-summary-action="lobby">${esc(t('sum.backLobby'))}</button>
      </div>
      <p class="hint" style="text-align:center">${esc(t('sum.waitingHost'))}</p>`;
    this.el.summaryOverlay.hidden = false;
  }

  hideSummary() { this.el.summaryOverlay.hidden = true; }

  renderStandings({ rows, champion }) {
    this.el.standingsList.innerHTML = (rows || []).map((r, i) => `
      <li class="standing-row ${i === 0 ? 'is-first' : i === 1 ? 'is-second' : i === 2 ? 'is-third' : ''}">
        <span class="standing-rank">${i + 1}</span>
        ${this._avatarHtml(r, 40)}
        <span class="standing-name">${esc(r.name)}</span>
        <span class="standing-stats">${t('sum.maxCombo')} ${r.maxCombo || 0} · ${t('sum.near')} ${r.near || 0} · ${r.rounds || 0} ${t('common.seconds') === 's' ? 'rounds' : '回合'}</span>
        <span class="standing-score tnum">${r.total}</span>
      </li>`).join('');
    if (champion) {
      this.el.championBanner.hidden = false;
      this.el.championName.textContent = champion.name || '';
    } else {
      this.el.championBanner.hidden = true;
    }
    this.showScreen('standings');
  }
}
