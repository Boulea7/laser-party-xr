// sfx.js — minimal synthesized UI cue engine for the phone PWA.
//
// The full CC0 cue library (GDD §11.2) is copied into assets/audio by the
// asset step and served at /audio/; the phone only needs UI/reaction feedback,
// so this tiny WebAudio synth provides dependency-free taps, confirms, deny
// buzzes and a cheer-ish blip. AudioContext is created/resumed on the first
// user gesture (autoplay policy) and everything is muted when the user toggles
// sound off. No network requests.

let ctx = null;
let master = null;
let muted = false;

function ensureCtx() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  const AC = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext));
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

// Call from a pointer/keyboard handler to unlock audio on iOS/Android.
export function unlockAudio() {
  ensureCtx();
}

export function setMuted(value) {
  muted = Boolean(value);
  if (master && ctx) {
    master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.01);
  }
}

export function isMuted() {
  return muted;
}

function tone({ freq = 440, to = null, dur = 0.08, type = 'sine', gain = 0.3, delay = 0 }) {
  const ac = ensureCtx();
  if (!ac || !master || muted) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// Noise burst for the cheer cue (very short, filtered).
function noiseBurst({ dur = 0.25, gain = 0.18, freq = 1200 }) {
  const ac = ensureCtx();
  if (!ac || !master || muted) return;
  const len = Math.floor(ac.sampleRate * dur);
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 0.8;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter);
  filter.connect(g);
  g.connect(master);
  src.start();
}

export const SFX = {
  tap() { tone({ freq: 660, to: 520, dur: 0.06, type: 'triangle', gain: 0.18 }); },
  back() { tone({ freq: 420, to: 300, dur: 0.09, type: 'triangle', gain: 0.16 }); },
  confirm() {
    tone({ freq: 523.25, dur: 0.1, type: 'sine', gain: 0.22 });
    tone({ freq: 783.99, dur: 0.16, type: 'sine', gain: 0.22, delay: 0.09 });
  },
  join() {
    tone({ freq: 587.33, dur: 0.1, type: 'triangle', gain: 0.2 });
    tone({ freq: 880, dur: 0.18, type: 'triangle', gain: 0.2, delay: 0.1 });
  },
  deny() { tone({ freq: 220, to: 140, dur: 0.18, type: 'sawtooth', gain: 0.12 }); },
  pattern() {
    tone({ freq: 300, to: 900, dur: 0.22, type: 'sawtooth', gain: 0.1 });
    tone({ freq: 1200, dur: 0.12, type: 'sine', gain: 0.12, delay: 0.05 });
  },
  slowmo() { tone({ freq: 900, to: 180, dur: 0.5, type: 'sine', gain: 0.2 }); },
  reaction() { tone({ freq: 880, to: 1174, dur: 0.1, type: 'triangle', gain: 0.16 }); },
  cheer() {
    noiseBurst({ dur: 0.5, gain: 0.14, freq: 1600 });
    tone({ freq: 660, dur: 0.12, type: 'triangle', gain: 0.16 });
    tone({ freq: 990, dur: 0.2, type: 'triangle', gain: 0.16, delay: 0.1 });
  },
  hit() { tone({ freq: 180, to: 60, dur: 0.25, type: 'sawtooth', gain: 0.2 }); },
  near() { tone({ freq: 1320, dur: 0.09, type: 'sine', gain: 0.14 }); },
};

export function play(cue) {
  if (muted) return;
  const fn = SFX[cue];
  if (typeof fn === 'function') {
    try { fn(); } catch { /* audio is best-effort */ }
  }
}
