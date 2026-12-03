// js/scene.js — three.js r174 laser stage for Laser Party.
//
// Coordinate contract: the pure logic kernel works in 2D "dodge coordinates"
// (metres on the fixed laser plane, origin at the neutral head projection).
// The whole laser wall is built inside `planeGroup`, whose local XY axes are
// the dodge axes (u = plane-right, v = up) and whose local +Z points back at
// the player. A calibrated PlaneFrame (logic/collision.mjs) orients the group
// in world/XR space. Beams are instanced cylinders: a white-hot core plus a
// saturated core and three normal-blended soft glow layers (bloom-lite) —
// five draw calls for the whole grid, safe at 72/90 Hz.

import * as THREE from '../vendor/three.module.min.js';
import { FIELD, COLORS } from '../logic/constants.mjs';
import { makePlaneFrame } from '../logic/collision.mjs';

const MAX_INSTANCES = 512; // dashed telegraphs expand each segment into sub-segments
const MAX_EMITTERS = 160;
const EYE_HEIGHT = 1.55; // desktop neutral eye height (metres)
const TAU = Math.PI * 2;
const DASH_ON = 0.12; // telegraph ghost dash length (m)
const DASH_OFF = 0.08; // telegraph ghost gap (m)
// Shared empty endpoint list for idle frames (avoids a fresh [] per frame).
const NO_EMITTER_POINTS = [];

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
    // Reused per-frame beam item slots (no per-beam object/Color churn).
    this._beamItemPool = Array.from({ length: MAX_INSTANCES }, () => ({
      ax: 0, ay: 0, bx: 0, by: 0,
      coreR: 0.014, glowR: 0.03, haloR: 0.058, halo2R: 0.115, intensity: 1,
      color: new THREE.Color(),
    }));
    // Scratch beam style reused by styleFor() on the per-frame path: it is
    // overwritten in place and every field is copied into a pooled item by
    // addItem() before the next beam, so no style object/Color is allocated
    // per source segment at 72/90 Hz.
    this._beamStyle = {
      color: new THREE.Color(),
      coreR: 0, glowR: 0, haloR: 0, halo2R: 0, intensity: 0,
    };
    this._emitterMap = new Map();
    this._emitterCore = null;
    this._emitterRing = null;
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
    this._buildEmitters();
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
    // Bloom-lite stacked tubes tuned for the near-white MR studio: a
    // white-hot center, a saturated core and three soft layers with growing
    // radius and falling alpha. Normal blending (additive red clamps to
    // invisible over the white background) still reads as a luminous beam;
    // the widest layer costs one extra instanced draw call for the whole grid.
    const layers = [
      { radius: 0.0055, opacity: 1.0, order: 8, white: true },  // white-hot core
      { radius: 0.013, opacity: 0.98, order: 7 },               // saturated colored core
      { radius: 0.028, opacity: 0.42, order: 6 },                // inner glow
      { radius: 0.058, opacity: 0.17, order: 5 },               // mid glow
      { radius: 0.115, opacity: 0.06, order: 4 },               // wide outer halo
    ];
    for (const layer of layers) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: layer.opacity,
        blending: THREE.NormalBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.InstancedMesh(cyl, mat, MAX_INSTANCES);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = layer.order;
      mesh.userData.baseRadius = layer.radius;
      mesh.userData.whiteCore = !!layer.white;
      this.planeGroup.add(mesh);
      this._beamMeshes.push(mesh);
    }
  }

  // Laser anchor emitters: white liquid-glass nodes + red/amber emissive rings
  // at unique beam endpoints/junctions (GDD §3.1, review R1#6).
  _buildEmitters() {
    const coreGeo = new THREE.SphereGeometry(0.032, 14, 10);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.18, metalness: 0.05,
      emissive: 0xdce7ff, emissiveIntensity: 0.55,
    });
    this._emitterCore = new THREE.InstancedMesh(coreGeo, coreMat, MAX_EMITTERS);
    this._emitterCore.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._emitterCore.count = 0;
    this._emitterCore.frustumCulled = false;
    this._emitterCore.renderOrder = 8;
    this.planeGroup.add(this._emitterCore);

    const ringGeo = new THREE.TorusGeometry(0.052, 0.008, 8, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.95, toneMapped: false,
    });
    this._emitterRing = new THREE.InstancedMesh(ringGeo, ringMat, MAX_EMITTERS);
    this._emitterRing.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._emitterRing.count = 0;
    this._emitterRing.frustumCulled = false;
    this._emitterRing.renderOrder = 9;
    this.planeGroup.add(this._emitterRing);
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
        color: d.tone, transparent: true, opacity: 0.32,
        // Normal blending (not additive): additive over the near-white studio
        // clamps to a pure-white vertical seam (review R1#1).
        blending: THREE.NormalBlending, depthWrite: false, toneMapped: false,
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

    const wv = view?.wave;
    let count = 0;
    if (wv?.sample) {
      count = this._collectBeamItems(wv, view);
      this.setIdleVisible(false);
    } else {
      this.setIdleVisible(true);
      this._writeEmitters(NO_EMITTER_POINTS, 'idle', 1);
    }
    this._writeBeamInstances(count);
    this._updateProxies(view?.pose, view);
    this._updateTracker(wv?.sample?.tracker, wv && wv.rtPhase === 'active');
    this._updateIdle(wv ? 0 : dt);
  }

  // Collects render items into the fixed pool and returns the count. Also
  // updates the emitter endpoint set as a side effect.
  _collectBeamItems(wv, view) {
    const pool = this._beamItemPool;
    let n = 0;
    const phase = wv.rtPhase;
    const t = wv.phaseT || 0;
    const graceK = phase === 'grace' ? Math.max(0, Math.min(1, t / Math.max(0.01, wv.graceSec))) : 1;
    // All breathing stays inside the GDD <= 2 Hz comfort budget: the normal
    // pulse is ~1.43 Hz (time*9 rad/s), slow-mo uses a slower ~0.67 Hz.
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 9);
    const slowPulse = 0.5 + 0.5 * Math.sin(this.time * 4.2);
    const slow = !!view?.slowmoActive;
    this._emitterMap.clear();
    const style = this._beamStyle;

    const styleFor = (b) => {
      const warn = b.lethal === false;
      if (phase === 'telegraph') {
        // Warning phase: amber dashed ghosts, low brightness and thin glow —
        // clearly distinct from the solid full-bright active beams.
        style.color.copy(C_AMBER);
        style.coreR = 0.008; style.glowR = 0.018;
        style.haloR = 0.036; style.halo2R = 0.068;
        style.intensity = 0.34 + 0.26 * pulse;
        return style;
      }
      if (warn) {
        style.color.copy(toneColor(b.tone));
        style.coreR = 0.01; style.glowR = 0.022;
        style.haloR = 0.044; style.halo2R = 0.08;
        style.intensity = 0.55 + 0.35 * pulse;
        return style;
      }
      if (phase === 'grace') {
        style.color.copy(C_RED).lerp(C_AMBER, 1 - graceK);
        style.coreR = 0.012 + 0.004 * graceK;
        style.glowR = 0.026 + 0.012 * graceK;
        style.haloR = 0.05 + 0.018 * graceK;
        style.halo2R = 0.09 + 0.03 * graceK;
        style.intensity = 0.55 + 0.45 * graceK + 0.08 * pulse;
        return style;
      }
      const col = toneColor(b.tone);
      if (slow && b.tone !== 'amber' && b.tone !== 'cyan') {
        // Slow-motion: beams shift toward cyan and breathe on the slower pulse
        // with a slightly wider halo, so the time warp reads at a glance.
        style.color.copy(col).lerp(C_CYAN, 0.6);
        style.coreR = 0.014; style.glowR = 0.034;
        style.haloR = 0.066; style.halo2R = 0.125;
        style.intensity = 0.95 + 0.05 * slowPulse;
        return style;
      }
      style.color.copy(col);
      style.coreR = 0.014; style.glowR = 0.03;
      style.haloR = 0.058; style.halo2R = 0.115;
      style.intensity = 0.92 + 0.08 * pulse;
      return style;
    };

    const addItem = (ax, ay, bx, by, s) => {
      if (n >= MAX_INSTANCES) return;
      const it = pool[n++];
      it.ax = ax; it.ay = ay; it.bx = bx; it.by = by;
      it.coreR = s.coreR; it.glowR = s.glowR; it.haloR = s.haloR; it.halo2R = s.halo2R;
      it.intensity = s.intensity;
      it.color.copy(s.color);
    };
    const addEndpoint = (x, y) => {
      // 5 cm quantization dedupes shared grid junctions. Pack the integer
      // quantized pair into one numeric key (biased stride packing is
      // collision-free for coordinates within +/-204 m, far beyond the
      // metre-scale laser field) instead of allocating a template string per
      // endpoint on every frame.
      const qx = Math.round(x * 20);
      const qy = Math.round(y * 20);
      const key = (qx + 4096) * 8192 + (qy + 4096);
      if (!this._emitterMap.has(key)) this._emitterMap.set(key, { x, y });
    };

    const emitSegment = (ax, ay, bx, by, b) => {
      const s = styleFor(b);
      addEndpoint(ax, ay);
      addEndpoint(bx, by);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) return;
      // Telegraph layouts and non-lethal preview edges are dashed ghosts
      // (shape redundancy per GDD §10.1): solid = lethal, dashed = warning.
      const ghost = phase === 'telegraph' || b.lethal === false;
      if (!ghost) {
        addItem(ax, ay, bx, by, s);
        return;
      }
      const period = DASH_ON + DASH_OFF;
      const dashes = Math.max(1, Math.ceil(len / period));
      for (let i = 0; i < dashes; i++) {
        const s0 = i * period;
        if (s0 >= len) break;
        const s1 = Math.min(len, s0 + DASH_ON);
        if (s1 - s0 < 1e-4) continue;
        const t0 = s0 / len;
        const t1 = s1 / len;
        addItem(ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1, s);
      }
      // Direction chevron at 62% along each telegraph segment.
      if (phase === 'telegraph' && n < MAX_INSTANCES - 4) {
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;
        const px = ax + dx * 0.62;
        const py = ay + dy * 0.62;
        const tipX = px + ux * 0.05;
        const tipY = py + uy * 0.05;
        const wing = 0.075;
        addItem(px - ux * wing + nx * 0.05, py - uy * wing + ny * 0.05, tipX, tipY, s);
        addItem(tipX, tipY, px - ux * wing - nx * 0.05, py - uy * wing - ny * 0.05, s);
      }
    };

    for (const b of wv.sample.beams || []) emitSegment(b.ax, b.ay, b.bx, b.by, b);

    // Ring (P12) -> 56 short cylinder segments sharing the beam pool.
    const ring = wv.sample.ring;
    if (ring) {
      const N = 56;
      const rb = { id: ring.id || 'ring', lethal: ring.lethal !== false, tone: ring.tone || 'red' };
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * TAU;
        const a1 = ((i + 1) / N) * TAU;
        emitSegment(
          ring.cx + Math.cos(a0) * ring.r, ring.cy + Math.sin(a0) * ring.r,
          ring.cx + Math.cos(a1) * ring.r, ring.cy + Math.sin(a1) * ring.r,
          rb,
        );
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        addEndpoint(ring.cx + Math.cos(a) * ring.r, ring.cy + Math.sin(a) * ring.r);
      }
    }

    // Pass the Map iterator directly: _writeEmitters iterates it, so no
    // per-frame [...map.values()] array is allocated.
    this._writeEmitters(this._emitterMap.values(), phase, pulse);
    return n;
  }

  _writeBeamInstances(n) {
    const [whiteCore, core, glow, halo, outer] = this._beamMeshes;
    const items = this._beamItemPool;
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
      const sy = len < 1e-5 ? 0.0001 : len;
      mat.compose(pos, quat, scl.set(0.0055, sy, 0.0055));
      whiteCore.setMatrixAt(i, mat);
      mat.compose(pos, quat, scl.set(it.coreR, sy, it.coreR));
      core.setMatrixAt(i, mat);
      scl.set(it.glowR, sy, it.glowR);
      mat.compose(pos, quat, scl);
      glow.setMatrixAt(i, mat);
      scl.set(it.haloR, sy, it.haloR);
      mat.compose(pos, quat, scl);
      halo.setMatrixAt(i, mat);
      scl.set(it.halo2R, sy, it.halo2R);
      mat.compose(pos, quat, scl);
      outer.setMatrixAt(i, mat);
      this._tmpColor.copy(it.color).multiplyScalar(Math.min(1.6, it.intensity));
      core.setColorAt(i, this._tmpColor);
      glow.setColorAt(i, this._tmpColor);
      halo.setColorAt(i, this._tmpColor);
      outer.setColorAt(i, this._tmpColor);
    }
    for (const mesh of this._beamMeshes) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  _writeEmitters(points, phase, pulse) {
    const core = this._emitterCore;
    const ring = this._emitterRing;
    if (!core || !ring) return;
    const pos = this._instPos || (this._instPos = new THREE.Vector3());
    const quat = this._instQuat || (this._instQuat = new THREE.Quaternion());
    const scl = this._instScale || (this._instScale = new THREE.Vector3());
    const mat = this._instMat || (this._instMat = new THREE.Matrix4());
    const ringColor = phase === 'telegraph' ? C_AMBER : C_RED;
    let n = 0;
    // Accepts both arrays (idle path) and the emitter Map's value iterator
    // (active path) without materializing a temporary array.
    for (const p of points) {
      if (n >= MAX_EMITTERS) break;
      pos.set(p.x, p.y, 0.02);
      quat.identity();
      mat.compose(pos, quat, scl.setScalar(1));
      core.setMatrixAt(n, mat);
      const rs = 1 + (phase === 'telegraph' ? 0.18 * pulse : 0.06 * pulse);
      mat.compose(pos, quat, scl.setScalar(rs));
      ring.setMatrixAt(n, mat);
      ring.setColorAt(n, ringColor);
      n += 1;
    }
    core.count = n;
    ring.count = n;
    core.instanceMatrix.needsUpdate = true;
    ring.instanceMatrix.needsUpdate = true;
    if (ring.instanceColor) ring.instanceColor.needsUpdate = true;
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
      // Cylinder axis is Y and we scale Y by the horizontal field width; rotate
      // Z by 90° so the stretched cylinder lies along X (a drifting horizontal
      // laser instead of a full-height vertical seam).
      b.mesh.scale.set(1, len, 1);
      b.mesh.rotation.z = Math.PI / 2;
      b.mesh.material.opacity = 0.18 + 0.16 * (0.5 + 0.5 * Math.sin(this.time * 1.4 + b.phase));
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
