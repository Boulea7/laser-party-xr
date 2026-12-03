// collision.mjs — 2D orthogonal-projection collision model (GDD §3.2, §8).
//
// The player's tracked head/hands are projected onto the fixed laser plane and
// tested against beam centre-lines. All math is plain 2D/3D vector code with no
// DOM or three dependency so node --test can cover boundaries and sweeps.

import { COLLISION, FIELD } from './constants.mjs';

const UP = { x: 0, y: 1, z: 0 };

function dot3(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
function sub3(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
function norm3(a) {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

// Build the fixed laser-plane frame from the calibrated neutral head pose and
// the horizontal facing direction (GDD §3.1). In three's right-handed coords the
// viewer faces -Z, so the plane-right axis is cross(f, up) (the GDD writes
// cross(up, n); that is the negated axis under this convention).
export function makePlaneFrame(H0, forward) {
  const f = norm3({ x: forward.x, y: 0, z: forward.z });
  const n = f;
  const u = norm3(cross3(f, UP));
  const v = { ...UP };
  // C = H0 + f * 2.0 m (f is horizontal, so C.y == H0.y).
  const d = FIELD.planeDistance;
  const C = {
    x: H0.x + f.x * d,
    y: H0.y + f.y * d,
    z: H0.z + f.z * d,
  };
  return { H0: { ...H0 }, n, u, v, C };
}

// Project a world point onto dodge coordinates (x = plane-right, y = plane-up).
export function projectToPlane(p, frame) {
  const d = sub3(p, frame.C);
  return { x: dot3(d, frame.u), y: dot3(d, frame.v) };
}

// Inverse mapping: dodge coords -> world point on the plane.
export function dodgeToWorld(x, y, frame) {
  return {
    x: frame.C.x + frame.u.x * x + frame.v.x * y,
    y: frame.C.y + frame.u.y * x + frame.v.y * y,
    z: frame.C.z + frame.u.z * x + frame.v.z * y,
  };
}

// ---- 2D geometry ----------------------------------------------------------

// Distance from point P to segment AB; returns distance and closest parameter.
export function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  let t = len2 > 1e-12 ? ((px - ax) * abx + (py - ay) * aby) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return { d: Math.hypot(px - cx, py - cy), t, cx, cy };
}

// Distance between two 2D segments (capsule axis vs beam segment).
export function segmentSegmentDistance(a1, a2, b1, b2) {
  // Closest points between segments via the standard clamped projection on the
  // pair of segments; sample-based refinement is unnecessary for these short
  // axis/beam pairs but we use the robust Ericson-style implementation.
  const d1 = { x: a2.x - a1.x, y: a2.y - a1.y };
  const d2 = { x: b2.x - b1.x, y: b2.y - b1.y };
  const r = { x: a1.x - b1.x, y: a1.y - b1.y };
  const a = d1.x * d1.x + d1.y * d1.y;
  const e = d2.x * d2.x + d2.y * d2.y;
  const f = d2.x * r.x + d2.y * r.y;
  let s, t;
  const EPS = 1e-12;
  if (a <= EPS && e <= EPS) {
    return Math.hypot(a1.x - b1.x, a1.y - b1.y);
  }
  if (a <= EPS) {
    s = 0;
    t = clamp01(f / e);
  } else {
    const c = d1.x * r.x + d1.y * r.y;
    if (e <= EPS) {
      t = 0;
      s = clamp01(-c / a);
    } else {
      const b = d1.x * d2.x + d1.y * d2.y;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  const cx = a1.x + d1.x * s;
  const cy = a1.y + d1.y * s;
  const qx = b1.x + d2.x * t;
  const qy = b1.y + d2.y * t;
  return Math.hypot(cx - qx, cy - qy);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

// Distance from a collider shape to a beam centre-line segment, returned as
// the surface gap (centreline distance minus body radius minus beam radius).
export function colliderBeamGap(collider, beam, rBeam = COLLISION.rBeam) {
  const rb = collider.r ?? COLLISION.rHand;
  if (collider.kind === 'head' && collider.axisLen) {
    // Vertical capsule axis from the head centre downward.
    const a1 = { x: collider.x, y: collider.y };
    const a2 = { x: collider.x, y: collider.y - collider.axisLen };
    const dAxis = segmentSegmentDistance(
      a1, a2,
      { x: beam.ax, y: beam.ay }, { x: beam.bx, y: beam.by },
    );
    return dAxis - rb - rBeam;
  }
  const { d } = pointSegmentDistance(collider.x, collider.y, beam.ax, beam.ay, beam.bx, beam.by);
  return d - rb - rBeam;
}

// Surface gap from a collider to a ring centre-line (circle circumference).
export function colliderRingGap(collider, ring) {
  const rb = collider.r ?? COLLISION.rHand;
  const rBeam = ring.rBeam ?? COLLISION.rBeam;
  if (collider.kind === 'head' && collider.axisLen) {
    // Min radial distance from the capsule axis to the ring circumference.
    let best = Infinity;
    const N = 12;
    for (let i = 0; i <= N; i++) {
      const yy = collider.y - (collider.axisLen * i) / N;
      const radial = Math.hypot(collider.x - ring.cx, yy - ring.cy);
      best = Math.min(best, Math.abs(radial - ring.r));
    }
    return best - rb - rBeam;
  }
  const radial = Math.hypot(collider.x - ring.cx, collider.y - ring.cy);
  return Math.abs(radial - ring.r) - rb - rBeam;
}

function classifyGap(gap) {
  if (gap <= 0) return 'hit';
  if (gap <= COLLISION.closeBand) return 'close';
  if (gap <= COLLISION.nearBand) return 'near';
  return null;
}

// Interpolate a collider pose between two fixed-step samples.
function lerpCollider(prev, curr, alpha) {
  return {
    ...curr,
    x: prev.x + (curr.x - prev.x) * alpha,
    y: prev.y + (curr.y - prev.y) * alpha,
  };
}

/**
 * Run collision for one fixed logic step with swept sub-steps.
 *
 * @param {Array} prevColliders collider poses at the previous step
 * @param {Array} currColliders collider poses at the current step
 * @param {Object} sample wave sample { beams: [...], ring?: {...} }
 * @param {Object} opts { substeps = 2 }
 * @returns {{ contacts: Array, minGaps: Map }} contacts are the worst
 *   classification per collider/beam pair across all sub-steps; minGaps maps
 *   `${colliderId}|${beamId}` -> smallest surface gap.
 */
export function collisionStep(prevColliders, currColliders, sample, opts = {}) {
  const substeps = Math.max(1, opts.substeps ?? COLLISION.collisionSubsteps);
  const beams = sample.beams || [];
  const ring = sample.ring || null;
  const contacts = [];
  const minGaps = new Map();

  const pairs = [];
  for (const curr of currColliders) {
    const prev = prevColliders.find((c) => c.id === curr.id) || curr;
    pairs.push({ prev, curr });
  }

  const consider = (collider, target, targetId, isRing) => {
    const gap = isRing ? colliderRingGap(collider, target) : colliderBeamGap(collider, target);
    const key = `${collider.id}|${targetId}`;
    const known = minGaps.get(key);
    if (known === undefined || gap < known) minGaps.set(key, gap);
    const cls = classifyGap(gap);
    if (cls) {
      contacts.push({ colliderId: collider.id, colliderKind: collider.kind, targetId, gap, type: cls });
    }
  };

  for (const { prev, curr } of pairs) {
    // Sub-step samples at alpha = k/substeps (includes the current pose).
    for (let k = 1; k <= substeps; k++) {
      const alpha = k / substeps;
      const c = alpha === 1 ? curr : lerpCollider(prev, curr, alpha);
      for (const b of beams) consider(c, b, b.id, false);
      if (ring) consider(c, ring, ring.id || 'ring', true);
    }
    // Continuous swept check for sphere colliders: the centre path segment vs
    // the beam segment catches tunnelling even between sub-step samples.
    if (curr.kind !== 'head') {
      for (const b of beams) {
        const dPath = segmentSegmentDistance(
          { x: prev.x, y: prev.y }, { x: curr.x, y: curr.y },
          { x: b.ax, y: b.ay }, { x: b.bx, y: b.by },
        );
        const gap = dPath - (curr.r ?? COLLISION.rHand) - COLLISION.rBeam;
        const key = `${curr.id}|${b.id}`;
        const known = minGaps.get(key);
        if (known === undefined || gap < known) minGaps.set(key, gap);
        const cls = classifyGap(gap);
        if (cls) contacts.push({ colliderId: curr.id, colliderKind: curr.kind, targetId: b.id, gap, type: cls, swept: true });
      }
    }
  }

  // Collapse contacts to the worst type per pair (hit > close > near).
  const rank = { hit: 3, close: 2, near: 1 };
  const worst = new Map();
  for (const c of contacts) {
    const key = `${c.colliderId}|${c.targetId}`;
    const existing = worst.get(key);
    if (!existing || rank[c.type] > rank[existing.type]) worst.set(key, c);
  }
  return { contacts: [...worst.values()], minGaps };
}

// Build the standard three-collider set from projected poses. A missing hand
// pose falls back to the body-side default (GDD §9.2: head alone must win).
export function buildColliders(poses = {}) {
  const head = poses.head || { x: 0, y: 0 };
  const colliders = [
    {
      id: 'head',
      kind: 'head',
      x: head.x ?? 0,
      y: head.y ?? 0,
      r: COLLISION.rHead,
      axisLen: COLLISION.lHead,
    },
  ];
  const handL = poses.handL || COLLISION.defaultHandL;
  const handR = poses.handR || COLLISION.defaultHandR;
  const pinchL = poses.pinchL;
  const pinchR = poses.pinchR;
  colliders.push({
    id: 'handL',
    kind: 'hand',
    x: handL.x,
    y: handL.y,
    r: pinchL ? COLLISION.rPinch : (poses.ctrlL ? COLLISION.rCtrl : COLLISION.rHand),
  });
  colliders.push({
    id: 'handR',
    kind: 'hand',
    x: handR.x,
    y: handR.y,
    r: pinchR ? COLLISION.rPinch : (poses.ctrlR ? COLLISION.rCtrl : COLLISION.rHand),
  });
  return colliders;
}
