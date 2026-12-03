// js/audio.js — WebAudio cue engine for Laser Party.
//
// All cues are local CC0 files under /audio/cues (see /audio/CREDITS.json and
// docs/AUDIO_CREDITS.md). Buffers are decoded once and shaped per playback
// (playback rate, detune, gain, low-pass). If a file fails to load/decode,
// a small synthesized fallback keeps the game fully audible with no network.

const SETTINGS_KEY = 'lp.audio';

// Cue families used by the synthesized fallback when a file is unavailable.
const SYNTH_FAMILY = {
  ui_tap: 'tap', ui_back: 'back', ui_confirm: 'confirm',
  count_go: 'go', pattern_activate: 'laser', warn: 'warn',
  sweep_whoosh: 'whoosh', slowmo: 'slowmo', near_miss: 'near',
  combo_milestone: 'combo', hit_oooo: 'hit', shield_alarm: 'alarm',
  crowd_shout: 'crowd', round_end: 'end', champion: 'champion',
  error_deny: 'deny', ambience: 'ambience',
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.ambBus = null;
    this.buffers = new Map(); // cueId -> AudioBuffer
    this.credits = null;
    this.ready = false;
    this.loading = null;
    this.ambienceNode = null;
    this.ambienceGain = null;
    this.settings = { master: 0.9, sfx: 0.9, ambience: 0.5, muted: false };
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (saved && typeof saved === 'object') this.settings = { ...this.settings, ...saved };
    } catch { /* ignore */ }
  }

  persist() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* ignore */ }
  }

  // Must be called from a user gesture at least once.
  async unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.ambBus = this.ctx.createGain();
      this.sfxBus.connect(this.master);
      this.ambBus.connect(this.master);
      this.master.connect(this.ctx.destination);
      this._applyGains();
      this.loading = this._loadAll();
    }
    if (this.ctx.state === 'suspended') {
      // Never let a pending resume (e.g. gesture-less headless QA) block the
      // game flow; playback retries resume on each cue.
      try {
        await Promise.race([
          this.ctx.resume(),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      } catch { /* gesture retry later */ }
    }
    if (this.loading) await this.loading.catch(() => {});
    this.ready = true;
    return true;
  }

  _applyGains() {
    if (!this.ctx) return;
    const s = this.settings;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, this.ctx.currentTime, 0.02);
    this.sfxBus.gain.setTargetAtTime(s.sfx, this.ctx.currentTime, 0.02);
    this.ambBus.gain.setTargetAtTime(s.ambience * 0.5, this.ctx.currentTime, 0.05);
  }

  setVolume(channel, value) {
    this.settings[channel] = Math.max(0, Math.min(1, value));
    this._applyGains();
    this.persist();
  }
  setMuted(muted) {
    this.settings.muted = !!muted;
    this._applyGains();
    this.persist();
  }
  toggleMute() { this.setMuted(!this.settings.muted); return this.settings.muted; }

  async _loadAll() {
    try {
      const res = await fetch('audio/CREDITS.json', { cache: 'force-cache' });
      if (res.ok) this.credits = await res.json();
    } catch { /* credits optional */ }
    const cues = this.credits?.cues || [];
    await Promise.allSettled(cues.map((c) => this._loadCue(c.cueId, c.file)));
  }

  async _loadCue(cueId, file) {
    try {
      const res = await fetch(`audio/${file.replace(/^\/?/, '')}`, { cache: 'force-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const buf = await this.ctx.decodeAudioData(arr);
      this.buffers.set(cueId, buf);
    } catch (err) {
      // Decode failures (e.g. codec) are non-fatal: synth fallback covers it.
      console.warn(`[audio] cue ${cueId} unavailable:`, err?.message || err);
    }
  }

  // Play a cue. opts: { rate, gain, detune (cents), lowpass (Hz), bus }
  play(cueId, opts = {}) {
    if (!this.ctx || this.settings.muted) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const buf = this.buffers.get(cueId);
    if (buf) this._playBuffer(buf, opts);
    else this._synth(SYNTH_FAMILY[cueId] || 'tap', opts);
  }

  _playBuffer(buf, opts) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    src.detune.value = opts.detune ?? 0;
    const g = ctx.createGain();
    g.gain.value = opts.gain ?? 1;
    let node = src;
    if (opts.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lowpass;
      src.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(opts.bus === 'amb' ? this.ambBus : this.sfxBus);
    const t = ctx.currentTime + (opts.delay ?? 0);
    src.start(t);
    src.stop(t + buf.duration / (opts.rate ?? 1) + 0.05);
  }

  startAmbience() {
    if (!this.ctx || this.ambienceNode) return;
    const buf = this.buffers.get('ambience');
    if (!buf) return; // synth ambience omitted; room tone is silence-safe
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.5;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900;
    src.connect(lp); lp.connect(g); g.connect(this.ambBus);
    src.start();
    this.ambienceNode = src;
    this.ambienceGain = g;
  }

  stopAmbience() {
    try { this.ambienceNode?.stop(); } catch { /* already stopped */ }
    this.ambienceNode = null;
    this.ambienceGain = null;
  }

  duckAmbience(ducked) {
    if (!this.ctx || !this.ambienceGain) return;
    this.ambienceGain.gain.setTargetAtTime(ducked ? 0.12 : 0.5, this.ctx.currentTime, 0.15);
  }

  // ---- synthesized fallback ------------------------------------------------
  _tone({ freq = 440, to = null, dur = 0.12, type = 'sine', gain = 0.2, delay = 0, attack = 0.005 }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.sfxBus);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  _noise({ dur = 0.3, gain = 0.18, freq = 1200, q = 1, delay = 0, sweepTo = null }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(this.sfxBus);
    src.start(t0);
  }

  _synth(family, opts = {}) {
    const g = (opts.gain ?? 1) * 0.9;
    const rate = opts.rate ?? 1;
    switch (family) {
      case 'tap': this._tone({ freq: 660 * rate, to: 520, dur: 0.07, type: 'triangle', gain: 0.16 * g }); break;
      case 'back': this._tone({ freq: 420 * rate, to: 300, dur: 0.09, type: 'triangle', gain: 0.15 * g }); break;
      case 'confirm':
        this._tone({ freq: 523, dur: 0.1, type: 'sine', gain: 0.2 * g });
        this._tone({ freq: 784, dur: 0.16, type: 'sine', gain: 0.2 * g, delay: 0.09 });
        break;
      case 'go':
        this._tone({ freq: 523, dur: 0.12, type: 'triangle', gain: 0.22 * g });
        this._tone({ freq: 659, dur: 0.12, type: 'triangle', gain: 0.22 * g, delay: 0.1 });
        this._tone({ freq: 1046, dur: 0.34, type: 'triangle', gain: 0.24 * g, delay: 0.2 });
        break;
      case 'laser':
        this._tone({ freq: 1400 * rate, to: 180, dur: 0.32, type: 'sawtooth', gain: 0.12 * g });
        this._noise({ dur: 0.25, gain: 0.08 * g, freq: 2400, sweepTo: 300 });
        break;
      case 'warn':
        this._tone({ freq: 880, dur: 0.16, type: 'square', gain: 0.1 * g });
        this._tone({ freq: 880, dur: 0.16, type: 'square', gain: 0.1 * g, delay: 0.22 });
        break;
      case 'whoosh': this._noise({ dur: 0.4, gain: 0.14 * g, freq: 500, sweepTo: 2600, q: 0.8 }); break;
      case 'slowmo':
        this._tone({ freq: 900, to: 180, dur: 0.9, type: 'sine', gain: 0.2 * g });
        this._tone({ freq: 1350, to: 270, dur: 0.9, type: 'triangle', gain: 0.08 * g });
        break;
      case 'near': this._tone({ freq: 1200, to: 1800, dur: 0.12, type: 'sine', gain: 0.14 * g }); break;
      case 'combo':
        [660, 880, 1320].forEach((f, i) => this._tone({ freq: f, dur: 0.14, type: 'triangle', gain: 0.18 * g, delay: i * 0.07 }));
        break;
      case 'hit':
        this._tone({ freq: 300, to: 70, dur: 0.4, type: 'sawtooth', gain: 0.22 * g });
        this._noise({ dur: 0.3, gain: 0.2 * g, freq: 700, sweepTo: 120 });
        break;
      case 'alarm':
        this._tone({ freq: 620, dur: 0.18, type: 'square', gain: 0.14 * g });
        this._tone({ freq: 460, dur: 0.18, type: 'square', gain: 0.14 * g, delay: 0.2 });
        break;
      case 'crowd': this._noise({ dur: 1.1, gain: 0.16 * g, freq: 1000, q: 0.4 }); break;
      case 'end':
        [523, 659, 784, 1046].forEach((f, i) => this._tone({ freq: f, dur: 0.3, type: 'triangle', gain: 0.2 * g, delay: i * 0.12 }));
        break;
      case 'champion':
        [523, 659, 784, 1046, 1318].forEach((f, i) => this._tone({ freq: f, dur: 0.4, type: 'triangle', gain: 0.2 * g, delay: i * 0.13 }));
        this._noise({ dur: 1.4, gain: 0.12 * g, freq: 1200, q: 0.3, delay: 0.2 });
        break;
      case 'deny': this._tone({ freq: 220, to: 160, dur: 0.18, type: 'square', gain: 0.12 * g }); break;
      default: this._tone({ freq: 440, dur: 0.1, type: 'sine', gain: 0.15 * g });
    }
  }
}

export const audio = new AudioEngine();
