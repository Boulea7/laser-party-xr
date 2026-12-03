// js/scene.js — three.js r174 laser stage for Laser Party.
//
// Coordinate contract: the pure logic kernel works in 2D "dodge coordinates"
// (metres on the fixed laser plane, origin at the neutral head projection).
// The whole laser wall is built inside `planeGroup`, whose local XY axes are
// the dodge axes (u = plane-right, v = up) and whose local +Z points back at
// the player. A calibrated PlaneFrame (logic/collision.mjs) orients the group
// in world/XR space. Beams are instanced thin cylinders with a bright core and
// two additive glow layers — at most a few draw calls for the whole grid.

import * as THREE from '../vendor/three.module.min.js';
import { FIELD, COLORS } from '../logic/constants.mjs';
import { makePlaneFrame } from '../logic/collision.mjs';

const MAX_INSTANCES = 220;
const EYE_HEIGHT = 1.55; // desktop neutral eye height (metres)
const TAU = Math.PI * 2;

const C_RED = new THREE.Color(COLORS.laserRed);
const C_AMBER = new THREE.Color(COLORS.laserAmber);
const C_CYAN = new THREE.Color(COLORS.slowCyan);
const C_DIM = new THREE.Color('#C3CCDC');
const C_ACCENT = new THREE.Color(COLORS.accent);
const C_WHITE = new THREE.Color('#ffffff');

function toneColor(tone) {
  if (tone === 'amber') return C_AMBER;
  if (tone === 'cyan') return C_CYAN;
  if (tone === 'dim') return C_DIM;
  return C_RED;
}

export class LaserScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.planeGroup = null;
    this.frame = null;
    this.mode = 'desktop'; // desktop | vr | ar
    this.time = 0;
    this.hitFlash = 0;
    this._trackerMark = null;
    this._proxies = {};
    this._beamMeshes = [];
    this._dummy = new THREE.Object3D();
    this._tmpColor = new THREE.Color();
    this._resizeObs = null;
    this._idleBeams = [];
  }

  init() {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.xr.enabled = true;
    try { renderer.xr.setReferenceSpaceType('local-floor'); } catch { /* default */ }
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(68, 1, 0.05, 60);
    // Desktop rig: neutral head at (0, EYE, 0), facing -Z; laser plane 2 m ahead.
    // The PlaneFrame transform is applied to planeGroup once it exists (below).
    this._desktopFrame = makePlaneFrame(
      { x: 0, y: EYE_HEIGHT, z: 0 },
      { x: 0, y: 0, z: -1 },
    );
    this.frame = this._desktopFrame;
    this.camera.position.set(0, EYE_HEIGHT, 0);
    this.camera.lookAt(0, EYE_HEIGHT, -FIELD.planeDistance);

    // Soft bright lighting for the white studio / glass proxies.
    const hemi = new THREE.HemisphereLight(0xffffff, 0xd8e1f4, 1.7);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(2.5, 4.5, 3);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe9ff, 0.7);
    fill.position.set(-3, 2, -2);
    this.scene.add(fill);

    this._buildStudio();
    this._buildPlane();
    // planeGroup now exists: apply the calibrated/desktop frame transform.
    this.setFrame(this._desktopFrame);
    this._buildBeamPool();
    this._buildProxies();
    this._buildTrackerMark();
    this._buildIdle();

    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObs = new ResizeObserver(() => this.resize());
      this._resizeObs.observe(this.canvas.parentElement || this.canvas);
    }
    window.addEventListener('resize', this._onWinResize = () => this.resize());
    return this;
  }

  // ---- environment --------------------------------------------------------

  _buildStudio() {
    this.studio = new THREE.Group();
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xf3f6fd, roughness: 0.95, metalness: 0 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    this.studio.add(floor);

    const grid = new THREE.GridHelper(16, 32, 0xb9c6e2, 0xd3dcf0);
    grid.position.y = 0.002;
    const gm = grid.material;
    gm.transparent = true;
    gm.opacity = 0.5;
    gm.depthWrite = false;
    this.studio.add(grid);

    // Soft bright back wall behind the laser plane (white studio).
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 9),
      new THREE.MeshBasicMaterial({ color: 0xf7f9ff, toneMapped: false }),
    );
    wall.position.set(0, 3.2, -6);
    this.studio.add(wall);
    this.scene.add(this.studio);
  }

  _buildPlane() {
    this.planeGroup = new THREE.Group();
    this.scene.add(this.planeGroup);

    // Liquid-glass laser wall panel spanning the dodge field with margin.
    const w = FIELD.xMax - FIELD.xMin + 0.55;
    const h = FIELD.yMax - FIELD.yMin + 0.55;
    const cy = (FIELD.yMax + FIELD.yMin) / 2; // -0.1
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.16,
        side: THREE.DoubleSide, depthWrite: false,
      }),
    );
    panel.position.set(0, cy, -0.01);
    panel.renderOrder = 1;
    this.planeGroup.add(panel);

    // Rounded-ish frame outline (four thin bars) in soft blue-white.
    const frameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.85, toneMapped: false,
    });
    const bar = (bw, bh, x, y) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), frameMat);
      m.position.set(x, y, 0.0);
      m.renderOrder = 2;
      this.planeGroup.add(m);
    };
    const fx0 = FIELD.xMin - 0.275, fx1 = FIELD.xMax + 0.275;
    // Frame in dodge coordinates directly (panel is centered at local y=cy).
    const top = FIELD.yMax + 0.275, bot = FIELD.yMin - 0.275;
    bar(fx1 - fx0, 0.022, (fx0 + fx1) / 2, top);
    bar(fx1 - fx0, 0.022, (fx0 + fx1) / 2, bot);
    bar(0.022, top - bot, fx0, (top + bot) / 2);
    bar(0.022, top - bot, fx1, (top + bot) / 2);

    // Faint center cross (neutral head origin).
    const crossMat = new THREE.MeshBasicMaterial({ color: COLORS.accent, transparent: true, opacity: 0.22, toneMapped: false });
    const ch = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.012), crossMat);
    ch.position.set(0, 0, 0.005); this.planeGroup.add(ch);
    const cv = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 0.5), crossMat);
    cv.position.set(0, 0, 0.005); this.planeGroup.add(cv);
  }

  _buildBeamPool() {
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    const layers = [
      { radius: 0.014, opacity: 1, additive: false, order: 6 },   // bright core
      { radius: 0.05, opacity: 0.30, additive: true, order: 5 },   // soft glow
      { radius: 0.10, opacity: 0.10, additive: true, order: 4 },   // wide halo
    ];
    for (const layer of layers) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: layer.opacity,
        blending: layer.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.InstancedMesh(cyl, mat, MAX_INSTANCES);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = layer.order;
      mesh.userData.baseRadius = layer.radius;
      this.planeGroup.add(mesh);
      this._beamMeshes.push(mesh);
    }
  }

  _buildProxies() {
    const glass = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.22, metalness: 0.0,
      transparent: true, opacity: 0.82, emissive: 0xdce7ff, emissiveIntensity: 0.35,
    });
    const rimMat = new THREE.MeshBasicMaterial({
      color: COLORS.accent, transparent: true, opacity: 0.4, side: THREE.BackSide, toneMapped: false,
    });
    const makeProxy = (geometry, rimScale = 1.12) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(geometry, glass);
      g.add(body);
      const rim = new THREE.Mesh(geometry, rimMat.clone());
      rim.scale.setScalar(rimScale);
      g.add(rim);
      g.userData.body = body;
      g.userData.rim = rim;
      this.planeGroup.add(g);
      return g;
    };
    // Head capsule: CapsuleGeometry(radius, cylinderMidLength) matches the
    // collision capsule axis (r=0.12, axis length 0.18 downward).
    this._proxies.head = makeProxy(new THREE.CapsuleGeometry(COLLISION_R.rHead, COLLISION_R.lHead, 8, 20), 1.1);
    // Hands.
    this._proxies.handL = makeProxy(new THREE.SphereGeometry(COLLISION_R.rHand, 20, 14), 1.14);
    this._proxies.handR = makeProxy(new THREE.SphereGeometry(COLLISION_R.rHand, 20, 14), 1.14);
  }

  _buildTrackerMark() {
    const mat = new THREE.MeshBasicMaterial({
      color: COLORS.laserRed, transparent: true, opacity: 0.9, toneMapped: false,
      side: THREE.DoubleSide, depthWrite: false,
    });
    const mark = new THREE.Mesh(new THREE.RingGeometry(0.09, 0.12, 32), mat);
    mark.position.z = 0.03;
    mark.visible = false;
    mark.renderOrder = 7;
    this.planeGroup.add(mark);
    this._trackerMark = mark;
  }

  // Decorative idle lasers behind menu/lobby cards.
  _buildIdle() {
    const defs = [
      { y: 0.55, speed: 0.18, phase: 0, tone: C_RED },
      { y: -0.15, speed: -0.14, phase: 2.1, tone: C_AMBER },
      { y: -0.72, speed: 0.11, phase: 4.0, tone: C_CYAN },
    ];
    this._idleBeams = defs.map((d) => {
      const mat = new THREE.MeshBasicMaterial({
        color: d.tone, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 8, 1, true), mat);
      mesh.renderOrder = 5;
      this.planeGroup.add(mesh);
      return { ...d, mesh };
    });
  }

  // ---- calibration / modes ----------------------------------------------

  _applyDesktopFrame() {
    const H0 = { x: 0, y: EYE_HEIGHT, z: 0 };
    const f = { x: 0, y: 0, z: -1 };
    this.setFrame(makePlaneFrame(H0, f));
  }

  // frame: logic PlaneFrame { H0, n, u, v, C } in world/XR-reference space.
  setFrame(frame) {
    this.frame = frame;
    if (!this.planeGroup) return;
    // Local axes: X -> u (right), Y -> v (up), Z -> -n (toward player).
    const m = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(frame.u.x, frame.u.y, frame.u.z),
      new THREE.Vector3(frame.v.x, frame.v.y, frame.v.z),
      new THREE.Vector3(-frame.n.x, -frame.n.y, -frame.n.z),
    );
    this.planeGroup.quaternion.setFromRotationMatrix(m);
    this.planeGroup.position.set(frame.C.x, frame.C.y, frame.C.z);
  }

  calibrateFromViewer(headWorld, forward) {
    const H0 = { x: headWorld.x, y: headWorld.y, z: headWorld.z };
    this.setFrame(makePlaneFrame(H0, forward));
  }

  setXRMode(mode) {
    this.mode = mode;
    const xr = this.renderer.xr;
    if (mode === 'ar') {
      this.renderer.setClearColor(0x000000, 0);
      this.scene.background = null;
      this.studio.visible = false;
      this.canvas.style.background = 'transparent';
    } else if (mode === 'vr') {
      this.renderer.setClearColor(0xf2f5fd, 1);
      this.scene.background = new THREE.Color(0xf2f5fd);
      this.studio.visible = true;
      this.scene.fog = new THREE.Fog(0xf2f5fd, 7, 18);
    } else {
      this.renderer.setClearColor(0x000000, 0);
      this.scene.background = null;
      this.studio.visible = true;
      this.scene.fog = null;
    }
    // Ensure the XR camera is used by the renderer loop.
    xr.enabled = true;
  }

  async enterXR(mode, sessionInit) {
    const nav = navigator.xr;
    if (!nav) throw new Error('webxr-unavailable');
    const session = await nav.requestSession(mode, sessionInit);
    await this.renderer.xr.setSession(session);
    this.setXRMode(mode === 'immersive-ar' ? 'ar' : 'vr');
    return session;
  }

  exitXR() {
    this.setXRMode('desktop');
    this._applyDesktopFrame();
  }

  // ---- per-frame update ---------------------------------------------------

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || window.innerHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  flashHit() { this.hitFlash = 1; }

  // view: RoundEngine.view(); pose is also inside view.pose.
  update(view, dtMs) {
    const dt = Math.min(0.05, (dtMs || 16) / 1000);
    this.time += dt;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 2.2);

    const items = [];
    const wv = view?.wave;
    if (wv?.sample) {
      this._collectBeamItems(wv, view, items);
      this.setIdleVisible(false);
    } else {
      this.setIdleVisible(true);
    }
    this._writeBeamInstances(items);
    this._updateProxies(view?.pose, view);
    this._updateTracker(wv?.sample?.tracker, wv && wv.rtPhase === 'active');
    this._updateIdle(wv ? 0 : dt);
  }

  _collectBeamItems(wv, view, out) {
    const phase = wv.rtPhase;
    const t = wv.phaseT || 0;
    const graceK = phase === 'grace' ? Math.max(0, Math.min(1, t / Math.max(0.01, wv.graceSec))) : 1;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 9);
    const slow = !!view?.slowmoActive;

    const styleFor = (b) => {
      const warn = b.lethal === false;
      if (phase === 'telegraph') {
        return { color: C_AMBER, coreR: 0.008, glowR: 0.028, haloR: 0.06, intensity: 0.3 + 0.22 * pulse };
      }
      if (warn) {
        return { color: toneColor(b.tone), coreR: 0.01, glowR: 0.034, haloR: 0.07, intensity: 0.55 + 0.35 * pulse };
      }
      if (phase === 'grace') {
        const c = new THREE.Color().copy(C_RED).lerp(C_AMBER, 1 - graceK);
        return {
          color: c, coreR: 0.012 + 0.004 * graceK,
          glowR: 0.04 + 0.02 * graceK, haloR: 0.08 + 0.03 * graceK,
          intensity: 0.55 + 0.45 * graceK + 0.08 * pulse,
        };
      }
      const col = toneColor(b.tone);
      if (slow && b.tone !== 'amber' && b.tone !== 'cyan') {
        const c = new THREE.Color().copy(col).lerp(C_CYAN, 0.45);
        return { color: c, coreR: 0.014, glowR: 0.052, haloR: 0.105, intensity: 0.92 + 0.08 * pulse };
      }
      return { color: col, coreR: 0.014, glowR: 0.05, haloR: 0.1, intensity: 0.92 + 0.08 * pulse };
    };

    const addSeg = (ax, ay, bx, by, b) => {
      const s = styleFor(b);
      out.push({ ax, ay, bx, by, ...s });
    };

    for (const b of wv.sample.beams || []) addSeg(b.ax, b.ay, b.bx, b.by, b);

    // Ring (P12) -> 56 short cylinder segments sharing the beam pool.
    const ring = wv.sample.ring;
    if (ring) {
      const N = 56;
      const rb = { id: ring.id || 'ring', lethal: ring.lethal !== false, tone: ring.tone || 'red' };
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * TAU;
        const a1 = ((i + 1) / N) * TAU;
        addSeg(
          ring.cx + Math.cos(a0) * ring.r, ring.cy + Math.sin(a0) * ring.r,
          ring.cx + Math.cos(a1) * ring.r, ring.cy + Math.sin(a1) * ring.r,
          rb,
        );
      }
    }
  }

  _writeBeamInstances(items) {
    const [core, glow, halo] = this._beamMeshes;
    const n = Math.min(items.length, MAX_INSTANCES);
    const pos = this._instPos || (this._instPos = new THREE.Vector3());
    const quat = this._instQuat || (this._instQuat = new THREE.Quaternion());
    const euler = this._instEuler || (this._instEuler = new THREE.Euler());
    const scl = this._instScale || (this._instScale = new THREE.Vector3());
    const mat = this._instMat || (this._instMat = new THREE.Matrix4());
    for (let i = 0; i < n; i++) {
      const it = items[i];
      const dx = it.bx - it.ax;
      const dy = it.by - it.ay;
      const len = Math.hypot(dx, dy);
      const rot = Math.atan2(dy, dx) - Math.PI / 2;
      pos.set((it.ax + it.bx) / 2, (it.ay + it.by) / 2, 0.012);
      euler.set(0, 0, rot);
      quat.setFromEuler(euler);
      if (len < 1e-5) {
        scl.set(0.0001, 0.0001, 0.0001);
      } else {
        scl.set(it.coreR, len, it.coreR);
      }
      mat.compose(pos, quat, scl);
      core.setMatrixAt(i, mat);
      scl.set(it.glowR, len < 1e-5 ? 0.0001 : len, it.glowR);
      mat.compose(pos, quat, scl);
      glow.setMatrixAt(i, mat);
      scl.set(it.haloR, len < 1e-5 ? 0.0001 : len, it.haloR);
      mat.compose(pos, quat, scl);
      halo.setMatrixAt(i, mat);
      this._tmpColor.copy(it.color).multiplyScalar(Math.min(1.6, it.intensity));
      core.setColorAt(i, this._tmpColor);
      glow.setColorAt(i, this._tmpColor);
      halo.setColorAt(i, this._tmpColor);
    }
    for (const mesh of this._beamMeshes) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  _updateProxies(pose, view) {
    if (!pose) return;
    const head = pose.head || { x: 0, y: 0 };
    const hp = this._proxies.head;
    hp.position.set(head.x, head.y - COLLISION_R.lHead / 2, 0.05);
    const flash = this.hitFlash;
    const headRim = hp.userData.rim.material;
    headRim.color.copy(flash > 0.01 ? C_RED : C_ACCENT);
    headRim.opacity = 0.35 + flash * 0.55;
    const headBody = hp.userData.body.material;
    headBody.emissive.setHex(flash > 0.01 ? 0xff5a52 : 0xdce7ff);
    headBody.emissiveIntensity = 0.35 + flash * 0.9;
    const pulse = view?.iframes ? 1 + 0.05 * Math.sin(this.time * 18) : 1;
    hp.scale.setScalar(pulse);

    this._placeHand(this._proxies.handL, pose.handL || COLLISION_DEFAULTS.handL, pose.pinchL, pose.ctrlL);
    this._placeHand(this._proxies.handR, pose.handR || COLLISION_DEFAULTS.handR, pose.pinchR, pose.ctrlR);
  }

  _placeHand(group, h, pinch, ctrl) {
    const r = pinch ? COLLISION_R.rPinch : ctrl ? COLLISION_R.rCtrl : COLLISION_R.rHand;
    group.position.set(h.x, h.y, 0.05);
    group.scale.setScalar(r / COLLISION_R.rHand);
    const rim = group.userData.rim.material;
    rim.color.set(pinch ? COLORS.laserAmber : COLORS.accent);
    rim.opacity = pinch ? 0.75 : 0.4;
  }

  _updateTracker(tracker, active) {
    if (!this._trackerMark) return;
    if (tracker && active) {
      this._trackerMark.visible = true;
      this._trackerMark.position.set(tracker.x, tracker.y, 0.03);
      const s = 1 + 0.12 * Math.sin(this.time * 10);
      this._trackerMark.scale.setScalar(s);
    } else {
      this._trackerMark.visible = false;
    }
  }

  _updateIdle(dt) {
    if (!dt) return;
    for (const b of this._idleBeams) {
      b.mesh.visible = true;
      const y = b.y + Math.sin(this.time * b.speed * TAU + b.phase) * 0.5;
      const len = FIELD.xMax - FIELD.xMin;
      b.mesh.position.set(0, y, 0.02);
      b.mesh.scale.set(1, len, 1);
      b.mesh.rotation.z = 0;
      b.mesh.material.opacity = 0.28 + 0.18 * (0.5 + 0.5 * Math.sin(this.time * 1.4 + b.phase));
    }
  }

  // Hide idle decoration once a round view is active; called from update with
  // dt=0 when a wave exists but idle meshes stay visible otherwise — manage:
  setIdleVisible(visible) {
    for (const b of this._idleBeams) b.mesh.visible = visible;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  get xr() { return this.renderer.xr; }
}

// Local copies of collision radii to avoid importing the frozen COLLISION in a
// way that could drift; these mirror web/logic/constants.mjs exactly.
const COLLISION_R = {
  rHead: 0.12, lHead: 0.18, rHand: 0.085, rPinch: 0.05, rCtrl: 0.09,
};
const COLLISION_DEFAULTS = {
  handL: { x: -0.42, y: -0.62 },
  handR: { x: 0.42, y: -0.62 },
};
