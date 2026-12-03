// tilt.js — optional gyro tilt control for the sweep pad (GDD §2.3.6, §7.1).
//
// iOS 13+ requires DeviceOrientationEvent.requestPermission() inside a user
// gesture; the caller invokes TiltController.enable() from a button click.
// Android Chrome fires deviceorientation directly. The normalized tilt value
// is gamma (left-right tilt, -90..90 deg) mapped to [-1, 1] with a small
// dead zone and clamp. Permission denial is reported so the UI keeps the
// slider/pad working.

export class TiltController {
  constructor({ onValue, onStatus } = {}) {
    this.onValue = onValue || (() => {});
    this.onStatus = onStatus || (() => {});
    this.active = false;
    this._handler = (e) => this._handle(e);
    this._last = 0;
  }

  static isSupported() {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  static needsPermission() {
    return typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function';
  }

  // Must be called from a user gesture on iOS. Returns 'on' | 'denied' |
  // 'unsupported'.
  async enable() {
    if (!TiltController.isSupported()) {
      this.onStatus('unsupported');
      return 'unsupported';
    }
    try {
      if (TiltController.needsPermission()) {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          this.onStatus('denied');
          return 'denied';
        }
      }
      window.addEventListener('deviceorientation', this._handler, true);
      this.active = true;
      this.onStatus('on');
      return 'on';
    } catch (err) {
      this.onStatus('denied');
      return 'denied';
    }
  }

  disable() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this._handler, true);
    }
    this.active = false;
    this.onStatus('off');
    this.onValue(0);
  }

  _handle(e) {
    // gamma: left-to-right tilt in degrees [-90, 90]. Fall back to beta when
    // gamma is unavailable (some desktop/tablet orientations).
    let gamma = Number.isFinite(e.gamma) ? e.gamma : null;
    if (gamma === null && Number.isFinite(e.beta)) gamma = e.beta - 45;
    if (gamma === null) return;
    // Dead zone ±4°, full deflection around ±28°.
    const DEAD = 4;
    const FULL = 28;
    let v = (gamma - Math.sign(gamma) * DEAD) / (FULL - DEAD);
    if (Math.abs(gamma) <= DEAD) v = 0;
    v = Math.max(-1, Math.min(1, v));
    // Throttle to ~20 Hz to match the sweep intent rate cap.
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now - this._last < 50 && v !== 0) return;
    this._last = now;
    this.onValue(Math.round(v * 100) / 100);
  }
}
