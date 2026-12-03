// js/input.js — unified player input for Laser Party.
//
// Desktop fallback (GDD §9.2):
//   - mouse position -> smoothed head-proxy target in dodge coordinates
//   - WASD / arrow keys -> velocity-driven head target at 1.1 m/s
//   - click / Space / Enter -> contextual confirm
//   - Esc / P -> pause toggle; R -> restart current round
//
// WebXR (GDD §9.1):
//   - immersive-ar first (passthrough MR), immersive-vr fallback (bright studio)
//   - viewer head pose and hand/controller poses are projected through the
//     calibrated PlaneFrame into the same 2D dodge coordinates the kernel
//     and collision use; controller menu button and haptics are wired.

import * as THREE from '../vendor/three.module.min.js';
import { FIELD, COLLISION } from '../logic/constants.mjs';
import { projectToPlane } from '../logic/collision.mjs';

const KEY_SPEED = 1.1; // m/s desktop keyboard
const SMOOTH_RATE = 14; // mouse smoothing (1/s)
const MOUSE_RANGE_X = 1.55;
const MOUSE_RANGE_Y = 0.92;

const MOVEMENT_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

export class InputManager {
  constructor({ canvas, scene, onPose, onConfirm, onPauseToggle, onRestart, onXRChange }) {
    this.canvas = canvas;
    this.scene = scene;
    this.onPose = onPose || (() => {});
    this.onConfirm = onConfirm || (() => {});
    this.onPauseToggle = onPauseToggle || (() => {});
    this.onRestart = onRestart || (() => {});
    this.onXRChange = onXRChange || (() => {});

    this.sensitivity = 1;
    this.enabled = false; // only sample gameplay input during a round

    // Desktop state.
    this.keys = new Set();
    this.mouseTarget = { x: 0, y: 0 };
    this.smooth = { x: 0, y: 0 };
    this.keyPos = { x: 0, y: 0 };
    this._pointerSeen = false;

    // XR state.
    this.xrSession = null;
    this.xrActive = false;
    this.xrFrame = null;
    this._menuPrev = new Map(); // inputSource index -> menu button pressed
    this._confirmPrev = new Map(); // inputSource index -> pinch/trigger pressed
    this._handPose = {
      head: { x: 0, y: 0 },
      handL: null, handR: null,
      pinchL: false, pinchR: false, ctrlL: false, ctrlR: false,
    };

    this._bindDesktop();
  }

  setSensitivity(v) { this.sensitivity = Math.max(0.7, Math.min(1.3, Number(v) || 1)); }
  setEnabled(on) {
    this.enabled = !!on;
    if (!on) this.keys.clear();
  }

  // ---- capability detection ---------------------------------------------

  static async detectXR() {
    if (typeof navigator === 'undefined' || !navigator.xr) return null;
    try {
      if (await navigator.xr.isSessionSupported('immersive-ar')) return 'immersive-ar';
    } catch { /* AR unsupported */ }
    try {
      if (await navigator.xr.isSessionSupported('immersive-vr')) return 'immersive-vr';
    } catch { /* VR unsupported */ }
    return null;
  }

  // ---- desktop listeners -------------------------------------------------

  _bindDesktop() {
    window.addEventListener('pointermove', (e) => this._onPointerMove(e), { passive: true });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.enabled) this.onConfirm({ source: 'pointer', x: e.clientX, y: e.clientY });
    });
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => this._onKeyUp(e));
    window.addEventListener('blur', () => this.keys.clear());
  }

  _isTypingTarget(e) {
    const t = e.target;
    if (!t || !t.tagName) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  _onPointerMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    const sens = this.sensitivity;
    this.mouseTarget.x = Math.max(-FIELD.xMax, Math.min(FIELD.xMax, nx * MOUSE_RANGE_X * sens));
    this.mouseTarget.y = Math.max(FIELD.yMin, Math.min(FIELD.yMax, -ny * MOUSE_RANGE_Y * sens));
    this._pointerSeen = true;
  }

  _onKeyDown(e) {
    if (this._isTypingTarget(e)) return;
    if (MOVEMENT_CODES.has(e.code)) {
      this.keys.add(e.code);
      if (this.enabled) e.preventDefault();
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.enabled) { e.preventDefault(); this.onPauseToggle({ source: 'key' }); }
    } else if (e.code === 'KeyR') {
      if (this.enabled) { e.preventDefault(); this.onRestart({ source: 'key' }); }
    } else if (e.code === 'Space' || e.code === 'Enter') {
      // Avoid re-triggering a focused HUD/menu button via Space.
      const tag = e.target?.tagName;
      if (tag === 'BUTTON') return;
      if (this.enabled || document.getElementById('screen-calib') && !document.getElementById('screen-calib').hidden) {
        e.preventDefault();
        this.onConfirm({ source: 'key', code: e.code });
      }
    }
  }

  _onKeyUp(e) { this.keys.delete(e.code); }

  // ---- per-frame sampling -------------------------------------------------

  // Called from the renderer animation loop with (timeMs, xrFrame?).
  sample(dtMs, xrFrame) {
    this.xrFrame = xrFrame || null;
    if (this.xrActive && xrFrame) {
      this._sampleXR(xrFrame);
      return;
    }
    this._sampleDesktop(dtMs || 16);
  }

  _sampleDesktop(dtMs) {
    const dt = Math.min(0.05, (dtMs || 16) / 1000);
    let desired;
    const kx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0)
      - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const ky = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0)
      - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    if (kx !== 0 || ky !== 0) {
      const len = Math.hypot(kx, ky) || 1;
      this.keyPos.x += (kx / len) * KEY_SPEED * dt;
      this.keyPos.y += (ky / len) * KEY_SPEED * dt;
      this.keyPos.x = Math.max(FIELD.xMin + 0.15, Math.min(FIELD.xMax - 0.15, this.keyPos.x));
      this.keyPos.y = Math.max(FIELD.yMin + 0.1, Math.min(FIELD.yMax - 0.1, this.keyPos.y));
      desired = this.keyPos;
    } else {
      desired = this.mouseTarget;
    }
    const k = 1 - Math.exp(-dt * SMOOTH_RATE);
    this.smooth.x += (desired.x - this.smooth.x) * k;
    this.smooth.y += (desired.y - this.smooth.y) * k;

    this._handPose.head.x = this.smooth.x;
    this._handPose.head.y = this.smooth.y;
    // Desktop has no hand tracking: leave hands null so the kernel applies the
    // GDD default palm projections.
    this._handPose.handL = null;
    this._handPose.handR = null;
    this._handPose.pinchL = this._handPose.pinchR = false;
    this._handPose.ctrlL = this._handPose.ctrlR = false;
    this.onPose(this._handPose);
  }

  // ---- WebXR --------------------------------------------------------------

  async startXR(mode, { onSessionEnd } = {}) {
    // The session stays alive across hot-seat turns; the calibration/summary
    // cards live in the same #app dom-overlay root. Reusing the session avoids
    // requesting a second XR session while one is active (review R0#2).
    if (this.xrSession && this.xrSession.ended === false) {
      return this.xrSession;
    }
    const baseInit = {
      optionalFeatures: ['local-floor', 'hand-tracking'],
    };
    let session;
    try {
      session = await this.scene.enterXR(mode, {
        ...baseInit,
        optionalFeatures: [...baseInit.optionalFeatures, 'dom-overlay'],
        // #app wraps stage + topbar + screens + HUD, so calibration and
        // summary remain visible in-headset between rounds.
        domOverlay: { root: document.getElementById('app') || document.body },
      });
    } catch (err) {
      // dom-overlay / feature negotiation can fail on some runtimes; retry bare.
      console.warn('[input] XR session with overlay failed, retrying bare:', err?.message || err);
      session = await this.scene.enterXR(mode, baseInit);
    }
    this.xrSession = session;
    this.xrActive = true;
    session.addEventListener('end', () => {
      this.xrActive = false;
      this.xrSession = null;
      this.scene.exitXR();
      this.onXRChange({ active: false });
      try { onSessionEnd?.(); } catch (e) { console.error(e); }
    });
    this.onXRChange({ active: true, mode });
    return session;
  }

  async endXR() {
    try { await this.xrSession?.end(); } catch { /* already ended */ }
  }

  _xrWorldPose(pose) {
    const t = pose.transform;
    return {
      pos: { x: t.position.x, y: t.position.y, z: t.position.z },
      quat: t.orientation,
    };
  }

  _sampleXR(frame) {
    const session = this.xrSession;
    const refSpace = this.scene.xr.getReferenceSpace?.();
    if (!refSpace) return;
    const viewer = frame.getViewerPose?.(refSpace);
    if (viewer) {
      const vp = viewer.transform;
      const head = { x: vp.position.x, y: vp.position.y, z: vp.position.z };
      // Calibrate the fixed plane from the first tracked viewer pose.
      if (!this.scene.frame?._xrCalibrated) {
        const q = new THREE.Quaternion(vp.orientation.x, vp.orientation.y, vp.orientation.z, vp.orientation.w);
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        this.scene.calibrateFromViewer(head, { x: fwd.x, y: fwd.y, z: fwd.z });
        this.scene.frame._xrCalibrated = true;
      }
      const p = projectToPlane(head, this.scene.frame);
      this._handPose.head.x = p.x;
      this._handPose.head.y = p.y;
    }

    // Hands / controllers.
    this._handPose.handL = null; this._handPose.handR = null;
    this._handPose.pinchL = false; this._handPose.pinchR = false;
    this._handPose.ctrlL = false; this._handPose.ctrlR = false;

    const sources = session?.inputSources || [];
    let idx = 0;
    for (const src of sources) {
      const side = src.handedness === 'left' ? 'L' : 'R';
      const menuPressed = this._pollMenuButton(src, idx);
      if (menuPressed) this.onPauseToggle({ source: 'xr-menu' });

      let confirmPressed = false;
      if (src.hand) {
        this._sampleHandTracking(src, frame, refSpace, side);
        // Hand pinch (thumb-index distance) is the confirm gesture.
        confirmPressed = Boolean(this._handPose[`pinch${side}`]);
      } else if (src.gripSpace) {
        try {
          const grip = frame.getPose(src.gripSpace, refSpace);
          if (grip) {
            const p = projectToPlane(grip.transform.position, this.scene.frame);
            this._setHand(side, { x: p.x, y: p.y });
            this._handPose[`ctrl${side}`] = true;
            const trigger = src.gamepad?.buttons?.[0]?.pressed;
            this._handPose[`pinch${side}`] = !!trigger;
            confirmPressed = !!trigger;
          }
        } catch { /* pose unavailable this frame */ }
      }
      // Rising edge of pinch/trigger drives the contextual confirm (calibration,
      // summary Next, resume) — review R0#2.
      if (this._pollConfirm(idx, confirmPressed)) {
        this.onConfirm({ source: 'xr-pinch', handedness: side });
      }
      idx++;
    }
    this.onPose(this._handPose);
  }

  // Rising edge on pinch distance / controller trigger.
  _pollConfirm(sourceIndex, pressed) {
    const prev = this._confirmPrev.get(sourceIndex) || false;
    this._confirmPrev.set(sourceIndex, Boolean(pressed));
    return Boolean(pressed) && !prev;
  }

  // Force the next XR frame to re-run plane calibration (new hot-seat player).
  resetXrCalibration() {
    if (this.scene?.frame) this.scene.frame._xrCalibrated = false;
  }

  _setHand(side, xy) {
    if (side === 'L') this._handPose.handL = xy;
    else this._handPose.handR = xy;
  }

  _sampleHandTracking(src, frame, refSpace, side) {
    const hand = src.hand;
    const jointPos = (name) => {
      const space = hand.get?.(name);
      if (!space) return null;
      try {
        const jp = frame.getJointPose?.(space, refSpace);
        return jp?.transform?.position || null;
      } catch { return null; }
    };
    // Palm proxy: midpoint of wrist and middle-finger knuckle (robust across runtimes).
    const wrist = jointPos('wrist');
    const knuckle = jointPos('middle-finger-metacarpal') || jointPos('index-finger-metacarpal');
    let palm = null;
    if (wrist && knuckle) {
      palm = {
        x: (wrist.x + knuckle.x) / 2, y: (wrist.y + knuckle.y) / 2, z: (wrist.z + knuckle.z) / 2,
      };
    } else if (knuckle) palm = knuckle;
    else if (wrist) palm = wrist;
    if (palm) {
      const p = projectToPlane(palm, this.scene.frame);
      this._setHand(side, { x: p.x, y: p.y });
    }
    // Pinch: thumb-tip to index-tip distance.
    const thumb = jointPos('thumb-tip');
    const index = jointPos('index-finger-tip');
    if (thumb && index) {
      const d = Math.hypot(thumb.x - index.x, thumb.y - index.y, thumb.z - index.z);
      this._handPose[`pinch${side}`] = d < 0.035;
    }
  }

  // Rising edge on the XR-standard menu button (index 3/4 depending on runtime).
  _pollMenuButton(src, sourceIndex) {
    const buttons = src.gamepad?.buttons;
    if (!buttons) return false;
    let pressed = false;
    for (const i of [3, 4, 5]) {
      if (buttons[i]?.pressed) { pressed = true; break; }
    }
    const prev = this._menuPrev.get(sourceIndex) || false;
    this._menuPrev.set(sourceIndex, pressed);
    return pressed && !prev;
  }

  pulseHaptic(strength = 0.6, durationMs = 120) {
    const sources = this.xrSession?.inputSources || [];
    for (const src of sources) {
      const actuators = src.gamepad?.hapticActuators;
      const act = actuators?.[0] || actuators?.['0'];
      try { act?.pulse?.(Math.max(0, Math.min(1, strength)), durationMs / 1000); } catch { /* haptics optional */ }
    }
  }

  // Reset the smoothed proxy to center (new round / restart).
  resetPose() {
    this.smooth.x = 0; this.smooth.y = 0;
    this.keyPos.x = 0; this.keyPos.y = 0;
    this.mouseTarget.x = 0; this.mouseTarget.y = 0;
    this.keys.clear();
    this._handPose.head = { x: 0, y: 0 };
  }
}

export { COLLISION };
