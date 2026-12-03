// js/main.js — Laser Party host/headset application controller.
//
// Owns the room connection, the authoritative RoundEngine (pure logic), the
// three.js stage, desktop/XR input, audio and the DOM UI. The frame loop is
// driven by three's setAnimationLoop so the same loop serves desktop rAF and
// the WebXR session RAF (with the XRFrame passed through).

import { UI } from './ui.js';
import { HostNet } from './net.js';
import { audio } from './audio.js';
import { LaserScene } from './scene.js';
import { InputManager } from './input.js';
import { RoundEngine } from '../logic/round.mjs';
import { getLang, toggleLang, applyDom, t as i18nT } from './i18n.js';
import { COLORS } from '../logic/constants.mjs';

const SETTINGS_KEY = 'lp.settings.v1';

const DEFAULT_CONFIG = {
  playerName: '',
  difficulty: 'party',
  duration: 75,
  turnsPerPlayer: 1,
  seated: false,
  autoDirector: true,
  progressive: false,
  allPatterns: true,
  reducedMotion: typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  sfxVolume: 0.9,
  headSensitivity: 1,
  xrPreferred: false,
};

// Engine event kinds the relay whitelist forwards (relay/protocol.go
// validEventKinds). Pause/resume travel inside the 12 Hz state snapshot.
const FORWARD_EVENT_KINDS = new Set([
  'count', 'go', 'warn', 'wave', 'hit', 'near', 'close', 'combo',
  'wave-clear', 'slowmo', 'round-end', 'summary',
]);

const QA_PARAMS = new URLSearchParams(location.search);
const QA = QA_PARAMS.has('qa');
const QA_STAGE = QA_PARAMS.get('qaStage') || 'auto';
const QA_DURATION = QA_STAGE === 'summary' ? 9000 : QA_STAGE === 'round' ? 45000 : 20000;
const QA_PATTERN = QA_PARAMS.get('qaPattern') || '';

class App {
  constructor() {
    this.config = this._loadSettings();
    // QA URL overrides for deterministic screenshot stages.
    if (QA_PARAMS.get('qaAuto') === '0') this.config.autoDirector = false;
    this.ui = new UI();
    this.net = new HostNet();
    this.scene = null;
    this.input = null;

    this.roster = { hostId: '', phase: 'lobby', runnerId: '', members: [] };
    this.turnOrderIds = [];
    this.party = new Map(); // memberId -> cumulative row
    this.directorTotals = new Map(); // memberId -> {name, score}

    this.partyState = { queue: [], cursor: 0, started: false, finished: false };
    this.engine = null;
    this.inRound = false;
    this.summaryOpen = false;
    this.paused = false;
    this.xrMode = null; // 'immersive-ar' | 'immersive-vr' | null
    this.xrActive = false;

    this._lastFrame = 0;
    this._hudAccum = 0;
    this._stateAccum = 0;
    this._booted = false;
    this._lastLobbyState = null;
    this._lastSummaryData = null;
    this._lastStandings = null;
    this._qaTimers = [];
  }

  // ---- settings -----------------------------------------------------------

  _loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_CONFIG };
    } catch { return { ...DEFAULT_CONFIG }; }
  }
  saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.config)); } catch { /* ignore */ }
  }

  // ---- bootstrap ----------------------------------------------------------

  async init() {
    applyDom(document);
    this.ui.bind(this._uiHandlers());
    this.ui.syncMenuConfig(this.config);
    this.ui.setMuted(audio.settings.muted);
    this.ui.el.btnLang.textContent = getLang() === 'zh' ? 'EN' : '中';
    document.body.classList.toggle('reduced-motion', !!this.config.reducedMotion);
    audio.setVolume('sfx', this.config.sfxVolume);

    // First-gesture audio unlock.
    const unlock = () => { audio.unlock().catch(() => {}); };
    window.addEventListener('pointerdown', unlock, { once: false });
    window.addEventListener('keydown', unlock, { once: false });

    // 3D stage (failure must not take down the DOM shell or the game clock).
    try {
      const canvas = document.getElementById('three-canvas');
      this.scene = new LaserScene(canvas).init();
      this.scene.renderer.setAnimationLoop((time, frame) => this.frame(time, frame));
    } catch (err) {
      console.error('[app] WebGL stage init failed', err);
      const fb = document.getElementById('stage-fallback');
      if (fb) { fb.hidden = false; fb.textContent = 'WebGL 不可用，激光舞台无法渲染；请使用支持 WebGL2 的浏览器。'; }
      // The frame driver must start independently of scene construction so the
      // engine tick + HUD still run on WebGL2-less devices (review R2#13).
      const fallbackLoop = (now) => { this.frame(now); requestAnimationFrame(fallbackLoop); };
      requestAnimationFrame(fallbackLoop);
    }

    this.input = new InputManager({
      canvas: document.getElementById('three-canvas'),
      scene: this.scene || { frame: null, xr: { getReferenceSpace: () => null }, calibrateFromViewer() {}, exitXR() {}, pulseHaptic() {} },
      onPose: (pose) => { try { this.engine?.setPose(pose); } catch { /* engine gone */ } },
      onConfirm: () => this.primaryConfirm(),
      onPauseToggle: () => this.togglePause(),
      onRestart: () => this.restartRound(),
      onXRChange: ({ active }) => {
        this.xrActive = active;
        document.body.classList.toggle('xr-active', active);
        if (!active) this.onXRSessionEnded();
      },
    });
    this.input.setSensitivity(this.config.headSensitivity);

    // Capability detection for the menu XR badge.
    try {
      this.xrMode = await InputManager.detectXR();
      this.ui.setXRStatus(this.xrMode === 'immersive-ar' ? 'mr' : this.xrMode === 'immersive-vr' ? 'vr' : 'desktop');
    } catch {
      this.ui.setXRStatus('desktop');
    }

    this._wireNet();
    this._wireVisibility();

    // QA automation handle (used by headless screenshot smoke).
    if (QA) {
      window.__lp = {
        app: this,
        get engine() { return this.app.engine; },
        start: () => this.startTurnFromLobby(),
        confirm: () => this.confirmCalibration(),
        forceEnd: () => { if (this.engine && !this.engine.finished) this.engine.tLeftMs = Math.min(this.engine.tLeftMs, 80); },
        setPattern: (id) => this.engine?.requestPattern(id, { source: 'auto' }),
        pause: () => this.pauseGame(),
        resume: () => this.resumeGame(),
        qaStage: QA_STAGE,
      };
    }

    // Connect to the relay (auto-reconnect lives in HostNet).
    this.ui.showScreen('boot');
    this.ui.setBootStatus({ textKey: 'boot.connecting' });
    this.net.connect().catch(() => { /* reconnect loop + status UI handle it */ });
  }

  _wireNet() {
    const net = this.net;
    net.addEventListener('status', (e) => {
      const status = e.detail.status;
      this.ui.setConnStatus(status);
    });
    net.addEventListener('open', () => {
      this.ui.setConnStatus('live');
      if (!this._booted) {
        this._booted = true;
        this.onFirstConnect();
      }
    });
    net.addEventListener('room.created', () => { /* create/resume awaiters handle adoption */ });
    net.addEventListener('roster', (e) => this.onRoster(e.detail.payload));
    net.addEventListener('presence', (e) => this.onPresence(e.detail.payload));
    net.addEventListener('lobby.config', (e) => {
      const p = e.detail.payload || {};
      if (p.config) { this.config = { ...this.config, ...p.config }; this.saveSettings(); }
    });
    net.addEventListener('op.intent', (e) => this.handleOpIntent(e.detail));
    net.addEventListener('sync.request', (e) => this.handleSyncRequest(e.detail));
    net.addEventListener('reaction', (e) => {
      const p = e.detail.payload || {};
      this.ui.spawnReaction(p.emoji, p.name);
      if (p.emoji === 'cheer') audio.play('crowd_shout', { gain: 0.8 });
    });
    net.addEventListener('chat', (e) => {
      const p = e.detail.payload || {};
      this.ui.subtitle(`${p.name || ''}: ${p.text || ''}`);
    });
    net.addEventListener('room.closed', (e) => {
      const reason = e.detail.payload?.reason || '';
      this.net.clearSavedRoom();
      this.net.room = null;
      this.room = null;
      this.engine = null;
      this.inRound = false;
      this.summaryOpen = false;
      this.ui.setPaused(false);
      this.ui.hideSummary();
      this.ui.showHud(false);
      // Map the relay close reason to proper bilingual copy (review R0#16).
      this.ui.toast(reason === 'shutdown' ? this.t('net.shutdown') : this.t('net.roomClosed'), 'warn', 3600);
      this.enterMenu();
    });
    net.addEventListener('resume-failed', (e) => this.onResumeFailed(e.detail));
    net.addEventListener('error', (e) => {
      if (e.detail.__consumed) return;
      const p = e.detail.payload || {};
      if (p.code === 'KICKED') {
        this.ui.toast(this.t('net.kicked') || 'You were removed from the room', 'error');
      } else if (p.message) {
        this.ui.toast(p.message, 'error');
      }
    });
  }

  _wireVisibility() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.inRound && this.engine && !this.engine.finished && !this.engine.paused) {
        this.pauseGame();
      }
    });
  }

  t(key, vars) { return i18nT(key, vars); }

  async onFirstConnect() {
    this.ui.setBootStatus({ textKey: 'boot.connected' });
    const saved = HostNet.loadSavedRoom();
    if (saved?.code && saved?.token && saved?.memberId) {
      try {
        await this.net.resumeHost(saved);
        this.room = this.net.room;
        this.enterLobby();
        return;
      } catch (err) {
        console.warn('[app] host resume failed', err);
        this.net.clearSavedRoom();
      }
    }
    this.enterMenu();
    this._maybeQaAuto();
  }

  // Auto-reconnect resume was rejected because the in-memory room is gone
  // (relay restart) or the saved token is invalid. Stop the resume cycle and
  // return to the menu with a notice instead of looping host.resume forever
  // (review R2#8).
  onResumeFailed(detail = {}) {
    const code = detail.code || '';
    if (!['ROOM_NOT_FOUND', 'BAD_TOKEN', 'PROTOCOL_VERSION'].includes(code)) return;
    console.warn('[app] host resume failed after reconnect:', code);
    this.net.clearSavedRoom();
    this.net.room = null;
    this.room = null;
    this.engine = null;
    this.inRound = false;
    this.summaryOpen = false;
    this.paused = false;
    this.ui.setPaused(false);
    this.ui.hideSummary();
    this.ui.showHud(false);
    this.enterMenu();
    this.ui.toast(this.t('net.resumeFailed'), 'warn', 4200);
  }

  // ---- screens ------------------------------------------------------------

  enterMenu() {
    this.ui.showScreen('menu');
    this.ui.syncMenuConfig(this.config);
    this.ui.setXRStatus(this.xrMode === 'immersive-ar' ? 'mr' : this.xrMode === 'immersive-vr' ? 'vr' : 'desktop');
    this.ui.showHud(false);
  }

  lobbyView() {
    const r = this.net.room || this.room;
    if (!r) return null;
    return {
      code: r.code,
      pairCode: r.pairCode,
      memberId: r.memberId,
      qrSrc: this.net.qrSrc(),
      joinURL: this.net.joinURL(),
    };
  }

  rosterView() {
    const hostId = this.net.room?.memberId || this.roster.hostId;
    return {
      ...this.roster,
      hostId,
      members: (this.roster.members || []).map((m) => m.id === hostId
        ? { ...m, name: this.config.playerName || m.name || 'Host', color: COLORS.accent }
        : m),
    };
  }

  enterLobby() {
    this.room = this.net.room;
    this.ui.showScreen('lobby');
    this.ui.showHud(false);
    this._renderLobby();
    this._maybeQaAuto();
  }

  _renderLobby() {
    const view = this.lobbyView();
    if (!view) return;
    const roster = this.rosterView();
    this._lastLobbyState = {
      room: view,
      roster,
      turnOrderIds: this.turnOrderIds,
      config: this.config,
      currentRunnerId: this.partyState.queue[this.partyState.cursor] || this.net.room?.memberId,
      turnNumber: Math.min(this.partyState.cursor + 1, Math.max(1, this.partyState.queue.length || 1)),
      totalTurns: this.partyState.queue.length || this.config.turnsPerPlayer * Math.max(1, this.turnOrderIds.length),
      ready: true,
    };
    this.ui.renderLobby(this._lastLobbyState);
  }

  _maybeQaAuto() {
    if (!QA || this._qaStarted) return;
    this._qaStarted = true;
    if (QA_STAGE === 'lobby') {
      // Screenshot target: lobby with QR + roster.
      if (!this.net.room) this.createRoom();
      return;
    }
    const runFlow = () => {
      const t1 = setTimeout(() => this.startTurnFromLobby(), 900);
      const t2 = setTimeout(() => { this.confirmCalibration().catch((e) => console.error('qa cal', e)); }, 1700);
      this._qaTimers.push(t1, t2);
    };
    if (this.net.room) runFlow();
    else this.createRoom().then(runFlow).catch((e) => console.error('qa create', e));
  }

  // ---- net roster ---------------------------------------------------------

  onRoster(payload) {
    if (!payload) return;
    this.roster = {
      hostId: payload.hostId || this.roster.hostId,
      phase: payload.phase || this.roster.phase,
      runnerId: payload.runnerId || '',
      members: Array.isArray(payload.members) ? payload.members : [],
    };
    // Reconcile turn order: preserve known order, append newcomers.
    const ids = this.roster.members.map((m) => m.id);
    const kept = this.turnOrderIds.filter((id) => ids.includes(id));
    for (const id of ids) if (!kept.includes(id)) kept.push(id);
    this.turnOrderIds = kept;
    // Party rows for every member.
    for (const m of this.roster.members) this.ensurePartyMember(m);
    if (!this.ui.el.lobby.hidden) this._renderLobby();
  }

  onPresence(payload) {
    if (!payload) return;
    const m = this.roster.members.find((x) => x.id === payload.memberId);
    if (m) { m.online = !!payload.online; if (!this.ui.el.lobby.hidden) this._renderLobby(); }
  }

  ensurePartyMember(m) {
    if (!this.party.has(m.id)) {
      this.party.set(m.id, {
        memberId: m.id,
        name: m.name || m.id,
        color: m.color || COLORS.runnerColors[this.party.size % COLORS.runnerColors.length],
        total: 0, maxCombo: 0, near: 0, close: 0, hits: 0, rounds: 0, bestRound: 0,
      });
    } else if (m.name) {
      const row = this.party.get(m.id);
      // Host display name is local config; relay calls the seat "Host".
      if (m.id !== this.net.room?.memberId) row.name = m.name;
      if (m.color) row.color = m.color;
    }
  }

  // ---- menu / lobby actions ---------------------------------------------

  async createRoom() {
    if (!this.net.connected) await this.net.waitOpen(8000);
    if (!this.net.connected) { this.ui.toast(this.t('boot.connecting'), 'warn'); return; }
    const form = this.ui.readMenuConfig();
    this.config = { ...this.config, ...form };
    this.saveSettings();
    audio.unlock().catch(() => {});
    audio.setVolume('sfx', this.config.sfxVolume);
    this.input?.setSensitivity(this.config.headSensitivity);
    document.body.classList.toggle('reduced-motion', !!this.config.reducedMotion);

    const payload = {
      difficulty: this.config.difficulty,
      duration: Number(this.config.duration),
      seated: !!this.config.seated,
      autoDirector: !!this.config.autoDirector,
      progressive: !!this.config.progressive,
      allPatterns: !!this.config.allPatterns,
      turnsPerPlayer: Number(this.config.turnsPerPlayer),
      lang: getLang(),
    };
    try {
      await this.net.createRoom(payload);
      this.room = this.net.room;
      this.turnOrderIds = [this.net.room.memberId];
      this.party.clear();
      this.directorTotals.clear();
      this.partyState = { queue: [], cursor: 0, started: false, finished: false };
      this.ensurePartyMember({ id: this.net.room.memberId, name: this.config.playerName || 'Host', color: COLORS.accent, role: 'host' });
      audio.play('ui_confirm');
      this.enterLobby();
    } catch (err) {
      console.error('createRoom failed', err);
      this.ui.toast(err?.message || 'create room failed', 'error', 4000);
      audio.play('error_deny');
    }
  }

  async enterXrFromMenu() {
    this.config.xrPreferred = true;
    this.saveSettings();
    await this.createRoom();
  }

  async copyInvite() {
    const url = this.net.joinURL();
    try {
      await navigator.clipboard.writeText(url);
      this.ui.toast(this.t('common.copied'), 'ok');
      audio.play('ui_tap');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); this.ui.toast(this.t('common.copied'), 'ok'); }
      catch { this.ui.toast(url, 'info', 5000); }
      ta.remove();
    }
  }

  closeRoom() {
    try { this.net.closeRoom(); } catch { /* socket gone */ }
    this.ui.toast(this.t('lobby.leave'), 'warn');
    setTimeout(() => location.reload(), 700);
  }

  _lobbyConfigPayload() {
    return {
      difficulty: this.config.difficulty, duration: Number(this.config.duration),
      seated: !!this.config.seated, autoDirector: !!this.config.autoDirector,
      progressive: !!this.config.progressive, allPatterns: !!this.config.allPatterns,
      turnsPerPlayer: Number(this.config.turnsPerPlayer), lang: getLang(),
    };
  }

  // Send lobby.config (which also carries the authoritative turn order and
  // makes the relay update Member.TurnIndex + broadcast roster). Debounced so
  // rapid up/down clicks produce one frame (review R0#10/R2#11).
  _sendLobbyConfigDebounced() {
    clearTimeout(this._lobbyConfigTimer);
    this._lobbyConfigTimer = setTimeout(() => {
      try { this.net.sendLobbyConfig(this._lobbyConfigPayload(), this.turnOrderIds); }
      catch { /* reconnect will resync via roster */ }
    }, 220);
  }

  lobbyConfigChange(patch) {
    this.config = { ...this.config, ...patch };
    this.saveSettings();
    if (patch.sfxVolume !== undefined) audio.setVolume('sfx', patch.sfxVolume);
    if (patch.headSensitivity !== undefined) this.input?.setSensitivity(patch.headSensitivity);
    if (patch.reducedMotion !== undefined) document.body.classList.toggle('reduced-motion', !!patch.reducedMotion);
    try {
      this.net.sendLobbyConfig(this._lobbyConfigPayload(), this.turnOrderIds);
    } catch { /* reconnect will resync via roster */ }
    this._renderLobby();
  }

  moveTurn(memberId, dir) {
    const ids = this.turnOrderIds.slice();
    const i = ids.indexOf(memberId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    this.turnOrderIds = ids;
    audio.play('ui_tap');
    this._renderLobby();
    // The relay/phones only learn the new order through lobby.config.
    this._sendLobbyConfigDebounced();
  }

  kickMember(memberId) {
    const m = this.roster.members.find((x) => x.id === memberId);
    if (!window.confirm(this.t('lobby.kickConfirm', { name: m?.name || memberId }))) return;
    try { this.net.kick(memberId); audio.play('ui_back'); } catch { /* ignore */ }
  }

  // ---- party queue / rounds ----------------------------------------------

  _buildQueue() {
    const rosterIds = new Set(this.roster.members.map((m) => m.id));
    let ids = this.turnOrderIds.filter((id) => rosterIds.has(id));
    if (!ids.length) ids = [this.net.room?.memberId].filter(Boolean);
    const per = Math.max(1, Number(this.config.turnsPerPlayer) || 1);
    const queue = [];
    for (const id of ids) for (let t = 0; t < per; t++) queue.push(id);
    return queue;
  }

  _runnerForSlot(memberId) {
    const m = this.roster.members.find((x) => x.id === memberId);
    const isHost = memberId === this.net.room?.memberId;
    return {
      memberId,
      name: isHost ? (this.config.playerName || m?.name || 'Host') : (m?.name || memberId),
      color: isHost ? COLORS.accent : (m?.color || this.party.get(memberId)?.color || COLORS.runnerColors[0]),
    };
  }

  startTurnFromLobby() {
    audio.unlock().catch(() => {});
    audio.play('ui_tap');
    if (!this.partyState.started || this.partyState.finished) {
      // Fresh party (or rematch): reset cumulative rows.
      for (const row of this.party.values()) {
        row.total = 0; row.maxCombo = 0; row.near = 0; row.close = 0; row.hits = 0; row.rounds = 0; row.bestRound = 0;
      }
      this.directorTotals.clear();
      this.partyState.queue = this._buildQueue();
      this.partyState.cursor = 0;
      this.partyState.started = true;
      this.partyState.finished = false;
    }
    this.ui.setCalibContext({ seated: !!this.config.seated, xr: !!this.xrMode });
    this.ui.showScreen('calib');
  }

  async confirmCalibration() {
    // Audio unlock is best-effort and must never block round start (the QA
    // auto flow runs without a user gesture; real clicks carry activation).
    audio.unlock().catch(() => {});
    audio.play('ui_confirm');
    // Enter WebXR when the runtime offers it (AR first, VR fallback). Desktop
    // browsers and headless QA stay on the mouse/keyboard stage.
    if (this.xrMode && !QA) {
      try {
        await this.input.startXR(this.xrMode, { onSessionEnd: () => this.onXRSessionEnded() });
        this.xrActive = true;
      } catch (err) {
        console.warn('[app] XR start failed, using desktop:', err?.message || err);
        this.ui.toast(getLang() === 'zh' ? 'XR 不可用，使用桌面模式' : 'XR unavailable — desktop mode', 'warn');
        this.xrMode = null;
      }
    }
    this.ui.showScreen(null);
    this.ui.showHud(true);
    this.ui.setPaused(false);
    this.ui.hideSummary();
    this.summaryOpen = false;
    this.paused = false;
    this.input?.resetPose();
    // Each hot-seat player may stand at a slightly different spot; re-run the
    // plane calibration from the next XR viewer pose.
    this.input?.resetXrCalibration?.();
    this.input?.setEnabled(true);
    this.beginRound();
  }

  calBack() {
    audio.play('ui_back');
    this.ui.showScreen('lobby');
    this._renderLobby();
  }

  beginRound() {
    const ps = this.partyState;
    const runnerId = ps.queue[ps.cursor] || this.net.room?.memberId;
    const runner = this._runnerForSlot(runnerId);

    // Current operator attribution: first online phone operator.
    const opMember = this.roster.members.find((m) => m.role === 'operator' && m.online !== false);
    const operator = opMember ? { memberId: opMember.id, name: opMember.name } : null;

    this.engine = new RoundEngine({
      roundId: `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      player: runner,
      config: {
        difficulty: this.config.difficulty,
        duration: Number(this.config.duration),
        seated: !!this.config.seated,
        autoDirector: !!this.config.autoDirector,
        progressive: !!this.config.progressive,
        allPatterns: !!this.config.allPatterns,
        lang: getLang(),
      },
      durationMs: QA ? QA_DURATION : undefined,
      seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
      settings: { headSensitivity: this.config.headSensitivity, reducedMotion: !!this.config.reducedMotion },
      turnIndex: ps.cursor + 1,
      operator,
      onEvent: (ev) => this.handleEngineEvent(ev),
      onHaptic: (h) => this.input?.pulseHaptic(h.type === 'hit' ? 0.85 : 0.4, h.type === 'hit' ? 180 : 90),
    });

    this.inRound = true;
    this.paused = false;
    this._hudAccum = 0;
    this._stateAccum = 0;
    this.ui.ensureShieldPips(this.engine.shieldsMax);
    this.ui.renderHud(this.engine.snapshot());

    try {
      this.net.sendRoundStart({ roundId: this.engine.roundId, playerId: runner.memberId });
    } catch { /* relay reconnect */ }
  }

  // ---- frame loop ---------------------------------------------------------

  frame(time, xrFrame) {
    const now = typeof time === 'number' ? time : performance.now();
    let dtMs = this._lastFrame ? now - this._lastFrame : 16.7;
    this._lastFrame = now;
    dtMs = Math.max(0, Math.min(100, dtMs));

    // Sample input every frame (not only inside a round) so XR pinch/trigger
    // rising edges can confirm the calibration card between turns.
    this.input?.sample(dtMs, xrFrame);

    if (this.inRound && this.engine) {
      if (!this.engine.paused && !this.engine.finished) {
        this.engine.tick(dtMs);
      }
      const view = this.engine.view();
      this.scene?.update(view, dtMs);

      this._hudAccum += dtMs;
      if (this._hudAccum >= 83) {
        this._hudAccum = 0;
        try { this.ui.renderHud(this.engine.snapshot()); } catch (e) { console.error('hud render', e); }
      }
      this._stateAccum += dtMs;
      if (this._stateAccum >= 83) {
        this._stateAccum = 0;
        this.broadcastState();
      }
    } else if (this.scene) {
      this.scene.update({ phase: 'idle', wave: null, pose: null }, dtMs);
    }
    this.scene?.render();
  }

  broadcastState() {
    if (!this.engine) return;
    try { this.net.sendState(this.engine.snapshot()); } catch { /* socket reconnecting */ }
  }

  // ---- engine events -> UI/audio/network ---------------------------------

  handleEngineEvent(ev) {
    // Local presentation + audio.
    switch (ev.kind) {
      case 'count':
        this.ui.showCountdown(ev.n);
        audio.play('ui_tap', { rate: 0.75 + ev.n * 0.18, gain: 0.8 });
        break;
      case 'go':
        this.ui.showGo();
        audio.play('count_go');
        audio.startAmbience();
        // Deterministic screenshot pattern for QA stages.
        if (QA && QA_PATTERN && this.engine) {
          try { this.engine.requestPattern(QA_PATTERN, { source: 'auto' }); } catch (e) { console.error('qa pattern', e); }
        }
        break;
      case 'warn':
        audio.play('warn');
        break;
      case 'wave':
        audio.play('pattern_activate', { rate: 0.92 + Math.random() * 0.16 });
        break;
      case 'near':
        audio.play('near_miss', { rate: 1 + Math.random() * 0.12, gain: 0.9 });
        this.ui.floatText(this.t('hud.near', { n: ev.points }), 'near');
        break;
      case 'close':
        audio.play('near_miss', { rate: 1.25, gain: 1 });
        this.ui.floatText(this.t('hud.close', { n: ev.points }), 'close');
        break;
      case 'hit':
        this.scene?.flashHit();
        this.ui.flashShield(ev.shieldsLeft);
        audio.play('hit_oooo');
        setTimeout(() => audio.play('shield_alarm', { gain: 0.9 }), 120);
        this.ui.floatText(`-${ev.penalty}`, 'hit');
        break;
      case 'combo':
        if (ev.milestone) {
          audio.play('combo_milestone');
          this.ui.floatText(this.t('hud.comboMilestone', { c: ev.combo, m: Number(ev.mult).toFixed(1) }), 'combo');
        } else if (ev.charge) {
          this.ui.toast(this.t('hud.chargeGain'), 'ok', 1800);
        }
        break;
      case 'slowmo':
        audio.play('slowmo');
        break;
      case 'wave-clear':
        audio.play(ev.flawless ? 'combo_milestone' : 'ui_confirm');
        this.ui.floatText(`${this.t('hud.waveClear')} +${ev.points}`, 'score');
        break;
      case 'round-end':
        this.handleRoundEnd(ev);
        break;
      default:
        break;
    }

    // Forward whitelisted events to phones (round-end is enriched in place).
    if (FORWARD_EVENT_KINDS.has(ev.kind)) {
      try { this.net.sendGameEvent(ev); } catch { /* reconnect */ }
    }
  }

  // ---- round end / party standings ---------------------------------------

  handleRoundEnd(ev) {
    const eng = this.engine;
    if (!eng) return;
    const result = eng.result || ev.summary?.results?.[0];
    if (!result) return;

    // Party cumulative accounting + records/ranks.
    const row = this.party.get(result.memberId) || this.ensurePartyMember({ id: result.memberId, name: result.name, color: result.color });
    const prevBest = row.bestRound || 0;
    result.newRecord = result.score > prevBest && result.score > 0;
    row.total += result.score;
    row.rounds += 1;
    row.maxCombo = Math.max(row.maxCombo, result.maxCombo || 0);
    row.near += result.near || 0;
    row.close += result.close || 0;
    row.hits += result.hits || 0;
    row.bestRound = Math.max(prevBest, result.score);
    if (result.name) row.name = result.name;
    if (result.color) row.color = result.color;

    const sorted = [...this.party.values()].sort((a, b) => (b.total - a.total) || (b.maxCombo - a.maxCombo) || (b.near - a.near));
    result.rank = sorted.findIndex((r) => r.memberId === result.memberId) + 1;

    // Director honor totals across the party.
    const dir = ev.summary?.operator;
    if (dir?.memberId) {
      const d = this.directorTotals.get(dir.memberId) || { memberId: dir.memberId, name: dir.name, score: 0 };
      d.score += dir.score || 0;
      d.name = dir.name || d.name;
      this.directorTotals.set(dir.memberId, d);
    }
    const bestDirector = [...this.directorTotals.values()].sort((a, b) => b.score - a.score)[0];
    const champion = sorted[0] || null;

    const ps = this.partyState;
    const isLast = ps.cursor >= ps.queue.length - 1;
    const nextId = !isLast ? ps.queue[ps.cursor + 1] : null;
    const nextRunner = nextId ? this._runnerForSlot(nextId) : null;

    ev.summary.results = [result];
    ev.summary.roundId = eng.roundId;
    ev.summary.roundNumber = ps.cursor + 1;
    ev.summary.nextPlayerId = nextId || '';
    ev.summary.nextPlayerName = nextRunner?.name || '';
    ev.summary.championId = champion?.memberId || '';
    ev.summary.bestDirectorId = bestDirector?.memberId || '';

    this.currentSummary = ev.summary;
    this.summaryOpen = true;
    this.input?.setEnabled(false);
    audio.play('round_end');
    if (isLast) setTimeout(() => audio.play('champion', { gain: 0.9 }), 900);

    const partyRows = sorted;
    this._lastSummaryData = {
      summary: ev.summary,
      result,
      partyRows,
      nextPlayer: nextRunner,
      isLastTurn: isLast,
      champion: isLast ? champion : null,
      director: dir || null,
      hostId: this.net.room?.memberId || this.roster.hostId || '',
      turnNumber: ps.cursor + 1,
    };
    this.ui.renderSummary(this._lastSummaryData);
  }

  // Share the round result from the headset summary card (review R0#13):
  // native share sheet where available, clipboard fallback with a bilingual
  // score text.
  async shareSummary() {
    const data = this._lastSummaryData;
    const sum = data?.summary || this.currentSummary;
    const me = data?.result;
    if (!sum || !me) return;
    const code = this.net.room?.code || '';
    const text = this.t('sum.shareText', {
      round: sum.roundNumber || data?.turnNumber || 1,
      score: me.score ?? 0,
      combo: me.maxCombo ?? 0,
      code: code || '----',
    });
    const title = this.t('sum.shareTitle');
    try { audio.unlock().catch(() => {}); } catch { /* ignore */ }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text });
        audio.play('ui_confirm');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch { /* fall through */ }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    this.ui.toast(ok ? this.t('sum.shareCopied') : this.t('toast.copyFailed') || 'Copy failed', ok ? 'ok' : 'error');
    audio.play(ok ? 'ui_confirm' : 'error_deny');
  }

  onSummaryAction(action) {
    if (action === 'share') { this.shareSummary(); return; }
    audio.play('ui_tap');
    this.ui.hideSummary();
    this.summaryOpen = false;
    const ps = this.partyState;
    if (action === 'standings') {
      ps.cursor = ps.queue.length;
      ps.finished = true;
      this._showStandings();
      return;
    }
    if (action === 'lobby') {
      ps.cursor = Math.min(ps.queue.length, ps.cursor + 1);
      this._teardownRound();
      if (ps.cursor >= ps.queue.length) { ps.finished = true; this._showStandings(); }
      else this.enterLobby();
      return;
    }
    // 'next'
    ps.cursor += 1;
    this._teardownRound();
    if (ps.cursor >= ps.queue.length) {
      ps.finished = true;
      this._showStandings();
    } else {
      this.ui.setCalibContext({ seated: !!this.config.seated, xr: !!this.xrMode });
      this.ui.showScreen('calib');
    }
  }

  _teardownRound() {
    this.engine = null;
    this.inRound = false;
    this.paused = false;
    this.ui.setPaused(false);
    this.ui.showHud(false);
    this.input?.setEnabled(false);
    audio.duckAmbience(false);
  }

  _showStandings() {
    const rows = [...this.party.values()].sort((a, b) => (b.total - a.total) || (b.maxCombo - a.maxCombo));
    const champion = rows[0] && this.partyState.started ? rows[0] : null;
    this._lastStandings = { rows, champion };
    this.ui.showHud(false);
    this.ui.renderStandings(this._lastStandings);
    audio.play('champion');
  }

  rematchParty() {
    audio.play('ui_confirm');
    for (const row of this.party.values()) {
      row.total = 0; row.maxCombo = 0; row.near = 0; row.close = 0; row.hits = 0; row.rounds = 0; row.bestRound = 0;
    }
    this.directorTotals.clear();
    this.partyState = { queue: [], cursor: 0, started: false, finished: false };
    this.enterLobby();
  }

  standingsLobby() {
    audio.play('ui_back');
    this.enterLobby();
  }

  // ---- pause / restart / quit --------------------------------------------

  togglePause() {
    if (!this.inRound || !this.engine || this.engine.finished) return;
    if (this.engine.paused) this.resumeGame();
    else this.pauseGame();
  }

  pauseGame() {
    if (!this.engine || this.engine.finished || this.engine.paused) return;
    if (this.engine.pause()) {
      this.paused = true;
      this.ui.setPaused(true);
      audio.duckAmbience(true);
      this.ui.renderHud(this.engine.snapshot());
      this.broadcastState();
    }
  }

  resumeGame() {
    if (!this.engine || !this.engine.paused) return;
    this.engine.resume();
    this.paused = false;
    this.ui.setPaused(false);
    audio.duckAmbience(false);
    audio.play('ui_confirm');
  }

  restartRound() {
    if (!this.inRound) return;
    audio.play('ui_confirm');
    this.ui.setPaused(false);
    this.paused = false;
    this.input?.resetPose();
    this.input?.setEnabled(true);
    this.beginRound();
  }

  quitToLobby() {
    if (!this.inRound) { this.ui.setPaused(false); this.ui.showScreen('lobby'); this._renderLobby(); return; }
    // Score-integrity fix (review R0#3): the pause "Back to lobby" action must
    // confirm first. On confirm the partial round is DISCARDED — no party ledger
    // mutation and no aborted summary forwarded to phones — matching the
    // existing pause.quitConfirm copy ("当前得分将不计入总榜"). The turn slot
    // is advanced so the hot-seat queue continues with the next player.
    if (!window.confirm(this.t('pause.quitConfirm'))) return;
    this.ui.setPaused(false);
    const ps = this.partyState;
    if (this.engine && !this.engine.finished) {
      this.engine.abort?.();
    }
    this.summaryOpen = false;
    ps.cursor = Math.min(ps.queue.length, ps.cursor + 1);
    this._teardownRound();
    if (ps.cursor >= ps.queue.length && ps.queue.length) {
      ps.finished = true;
      this._showStandings();
    } else {
      this.enterLobby();
    }
  }

  onXRSessionEnded() {
    this.xrActive = false;
    document.body.classList.remove('xr-active');
    if (this.inRound && this.engine && !this.engine.finished && !this.engine.paused) {
      this.pauseGame();
    }
    this.input?.resetPose();
  }

  // ---- phone intents / sync ----------------------------------------------

  handleOpIntent(env) {
    const p = env.payload || {};
    const eng = this.engine;
    const ackBase = { roundId: p.roundId || eng?.roundId || '', action: p.action || '', ok: false };
    if (!eng || eng.finished || p.roundId !== eng.roundId) {
      this.net.sendAck(env.from, { ...ackBase, reason: 'bad-state' });
      return;
    }
    const member = this.roster.members.find((m) => m.id === env.from);
    const name = member?.name || env.from;
    // Attribute the round's director honor to the first active operator.
    if (eng.operator && eng.director.triggers === 0) {
      eng.operator = { memberId: env.from, name };
      eng.director.memberId = env.from;
      eng.director.name = name;
    }

    let ack = { ...ackBase };
    try {
      switch (p.action) {
        case 'pattern': {
          const control = {};
          if (p.dir) control.dir = p.dir;
          if (p.preset) control.preset = p.preset;
          if (p.mode) control.mode = p.mode;
          const res = eng.requestPattern(p.patternId, { source: 'op', memberId: env.from, control });
          ack = { ...ack, ok: res.ok, reason: res.reason, fairnessFallback: !!res.fairnessFallback, waveId: res.waveId, patternId: p.patternId };
          // Acceptance is only a soft tick; the real pattern_activate cue plays
          // when the wave actually reaches activation (handleEngineEvent 'wave'),
          // so the sound no longer fires before the telegraph (review R0#12).
          if (res.ok) audio.play('ui_tap', { rate: 1.5, gain: 0.45 });
          else audio.play('error_deny');
          break;
        }
        case 'sweep':
          eng.setSweepBias(p.bias);
          ack.ok = true;
          break;
        case 'slowmo': {
          const res = eng.triggerSlowmo();
          ack = { ...ack, ok: res.ok, reason: res.reason };
          if (res.ok) audio.play('slowmo'); else audio.play('error_deny');
          break;
        }
        case 'phase': {
          let kind = 'angle';
          if (p.preset === 'boost') kind = 'boost';
          else if (p.dir) kind = 'dir';
          else if (p.preset === 'sync' || p.preset === 'interleave' || p.mode) kind = 'mode';
          const res = eng.applyControl(kind, {
            patternId: p.patternId, dir: p.dir, preset: p.preset, mode: p.mode,
          });
          ack = { ...ack, ok: res.ok, reason: res.reason };
          if (!res.ok) audio.play('error_deny');
          break;
        }
        case 'flip': {
          const res = eng.applyControl('flip', { patternId: p.patternId });
          ack = { ...ack, ok: res.ok, reason: res.reason };
          break;
        }
        default:
          ack.reason = 'bad-request';
      }
    } catch (err) {
      console.error('op intent failed', err);
      ack.reason = 'bad-request';
    }
    try { this.net.sendAck(env.from, ack); } catch { /* socket */ }
  }

  handleSyncRequest(env) {
    if (!this.engine) return;
    try {
      this.net.sendStateFull(env.from, {
        ...this.engine.snapshot(),
        eventLog: this.engine.eventLog,
        summary: this.currentSummary || null,
      });
    } catch { /* socket */ }
  }

  // ---- contextual confirm (click / Space) --------------------------------

  primaryConfirm() {
    if (!this.ui.el.calib.hidden) { this.confirmCalibration(); return; }
    if (!this.ui.el.summaryOverlay.hidden) {
      const btn = this.ui.el.summaryCard.querySelector('button[data-summary-action="next"], button[data-summary-action="standings"]');
      btn?.click();
      return;
    }
    if (!this.ui.el.pauseOverlay.hidden) { this.resumeGame(); return; }
    if (!this.ui.el.lobby.hidden) { this.startTurnFromLobby(); return; }
  }

  // ---- UI handler map -----------------------------------------------------

  _uiHandlers() {
    return {
      toggleLang: () => { toggleLang(); },
      toggleMute: async () => {
        await audio.unlock().catch(() => {});
        const muted = audio.toggleMute();
        this.ui.setMuted(muted);
      },
      retryConnect: () => { this.ui.setBootStatus({ textKey: 'boot.connecting' }); this.net.reconnect(); },
      createRoom: () => this.createRoom(),
      enterXrFromMenu: () => this.enterXrFromMenu(),
      copyInvite: () => this.copyInvite(),
      closeRoom: () => this.closeRoom(),
      startTurn: () => this.startTurnFromLobby(),
      calConfirm: () => this.confirmCalibration(),
      calSkip: () => this.confirmCalibration(),
      calBack: () => this.calBack(),
      configChange: (patch) => {
        this.config = { ...this.config, ...patch };
        this.saveSettings();
        if (patch.sfxVolume !== undefined) audio.setVolume('sfx', patch.sfxVolume);
        if (patch.headSensitivity !== undefined) this.input?.setSensitivity(patch.headSensitivity);
        if (patch.reducedMotion !== undefined) document.body.classList.toggle('reduced-motion', !!patch.reducedMotion);
      },
      lobbyConfigChange: (patch) => this.lobbyConfigChange(patch),
      moveTurn: (id, dir) => this.moveTurn(id, dir),
      kickMember: (id) => this.kickMember(id),
      pause: () => this.pauseGame(),
      resume: () => this.resumeGame(),
      restartRound: () => this.restartRound(),
      quitToLobby: () => this.quitToLobby(),
      summaryAction: (action) => this.onSummaryAction(action),
      rematchParty: () => this.rematchParty(),
      standingsLobby: () => this.standingsLobby(),
      langChanged: () => this._rerenderDynamic(),
    };
  }

  _rerenderDynamic() {
    if (!this.ui.el.lobby.hidden && this._lastLobbyState) this._renderLobby();
    if (this.inRound && this.engine) {
      try { this.ui.renderHud(this.engine.snapshot()); } catch { /* ignore */ }
    }
    if (!this.ui.el.summaryOverlay.hidden && this._lastSummaryData) {
      this.ui.renderSummary(this._lastSummaryData);
    }
    if (!this.ui.el.standings.hidden && this._lastStandings) {
      this.ui.renderStandings(this._lastStandings);
    }
  }
}

const app = new App();
app.init().catch((err) => {
  console.error('[app] init failed', err);
  const bootText = document.getElementById('boot-text');
  if (bootText) bootText.textContent = '启动失败：' + (err?.message || err);
});

// Expose for debugging / QA even when ?qa is absent (read-only handle).
window.__lpApp = app;
