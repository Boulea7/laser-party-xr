// haptics.js — thin navigator.vibrate wrapper (GDD: haptics where available).
// All calls are no-ops on unsupported devices (iOS Safari does not expose
// vibrate at all) and when the user disables haptics in settings.

let enabled = true;

export function setHapticsEnabled(on) {
  enabled = Boolean(on);
}

export function hapticsEnabled() {
  return enabled;
}

export function canVibrate() {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

// pattern: number | number[] (ms on/off). Never throws.
export function vibrate(pattern = 12) {
  if (!enabled || !canVibrate()) return false;
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

// Semantic cues used by the phone UI.
export const HAPTIC_CUES = {
  tap: 8,
  confirm: [12, 40, 18],
  deny: [30, 40, 30],
  pattern: [10, 30, 10],
  slowmo: [20, 60, 20],
  reaction: 10,
  hit: [40, 30, 60],
};

export function cue(name) {
  return vibrate(HAPTIC_CUES[name] ?? 10);
}
