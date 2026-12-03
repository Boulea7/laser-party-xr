// collision.test.js — GDD §3.2 / §8 collision model boundaries and sweeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  pointSegmentDistance,
  segmentSegmentDistance,
  colliderBeamGap,
  colliderRingGap,
  collisionStep,
  buildColliders,
  makePlaneFrame,
  projectToPlane,
  dodgeToWorld,
} from '../web/logic/collision.mjs';
import { COLLISION } from '../web/logic/constants.mjs';

const beam = (id, ax, ay, bx, by) => ({ id, ax, ay, bx, by });
const head = (x, y) => ({ id: 'head', kind: 'head', x, y, r: COLLISION.rHead, axisLen: COLLISION.lHead });
const hand = (id, x, y, r = COLLISION.rHand) => ({ id, kind: 'hand', x, y, r });

test('point-segment distance: projection, endpoints and outside cases', () => {
  const s = beam('b', 0, 0, 2, 0);
  assert.equal(pointSegmentDistance(1, 0, s.ax, s.ay, s.bx, s.by).d, 0);
  assert.equal(pointSegmentDistance(1, 0.3, s.ax, s.ay, s.bx, s.by).d, 0.3);
  // Beyond the endpoint clamps to the endpoint.
  const beyond = pointSegmentDistance(3, 0, s.ax, s.ay, s.bx, s.by);
  assert.ok(Math.abs(beyond.d - 1) < 1e-9);
  assert.equal(beyond.t, 1);
});

test('circle vs beam: hit / near band / close band boundaries', () => {
  const b = beam('P01:b0', -1.7, 0, 1.7, 0); // horizontal at y=0
  const rBody = COLLISION.rHand; // 0.085
  const rBeam = COLLISION.rBeam; // 0.030
  const touch = rBody + rBeam; // 0.115 surface-centre distance
  // Centre exactly on the beam -> deep hit.
  assert.ok(colliderBeamGap(hand('handL', 0, 0), b) <= 0);
  // At the contact radius gap == 0 -> hit.
  assert.ok(Math.abs(colliderBeamGap(hand('handL', 0, touch), b)) < 1e-9);
  assert.ok(colliderBeamGap(hand('handL', 0, touch), b) <= 0);
  // Just outside contact: near-miss band (surface gap 0.05 <= 0.12).
  const nearGap = colliderBeamGap(hand('handL', 0, touch + 0.05), b);
  assert.ok(nearGap > 0 && nearGap <= COLLISION.nearBand, `near gap ${nearGap}`);
  // Inside the close-call band (surface gap 0.02 <= 0.04).
  const closeGap = colliderBeamGap(hand('handR', 0, touch + 0.02), b);
  assert.ok(closeGap > 0 && closeGap <= COLLISION.closeBand);
  // Outside the near band: no classification.
  const farGap = colliderBeamGap(hand('handL', 0, touch + 0.13), b);
  assert.ok(farGap > COLLISION.nearBand);
});

test('head capsule vs horizontal beam uses the downward axis', () => {
  const b = beam('P01:b0', -1.7, 0, 1.7, 0);
  // Head centre at y=0: capsule axis crosses the beam -> hit.
  assert.ok(colliderBeamGap(head(0, 0), b) <= 0);
  // Head raised so the capsule bottom (y - L) clears the beam plus radii.
  const safeY = COLLISION.lHead + COLLISION.rHead + COLLISION.rBeam + 0.05;
  assert.ok(colliderBeamGap(head(0, safeY), b) > 0);
  // Head only slightly raised still overlaps the capsule.
  assert.ok(colliderBeamGap(head(0, 0.1), b) <= 0);
});

test('segment-segment distance for parallel and crossing axes', () => {
  // Crossing segments -> 0.
  const dCross = segmentSegmentDistance(
    { x: 0, y: -0.2 }, { x: 0, y: 0.2 },
    { x: -1, y: 0 }, { x: 1, y: 0 },
  );
  assert.ok(dCross < 1e-9);
  // Parallel vertical segments 0.2 apart.
  const dPar = segmentSegmentDistance(
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 0.2, y: 0 }, { x: 0.2, y: 1 },
  );
  assert.ok(Math.abs(dPar - 0.2) < 1e-9);
});

test('ring circumference collision (P12)', () => {
  const ring = { id: 'P12:ring', cx: 0, cy: 0.1, r: 0.5 };
  // Hand on the circumference -> contact.
  assert.ok(colliderRingGap(hand('handL', 0.5, 0.1), ring) <= 0);
  // Hand at the centre is inside the ring, far from the line.
  assert.ok(colliderRingGap(hand('handL', 0, 0.1), ring) > 0.3);
  // Head capsule near the ring.
  const h = head(0, 0.1 + 0.5); // head centre on ring top
  assert.ok(colliderRingGap(h, ring) <= 0);
});

test('collisionStep classifies worst contact and reports min gaps', () => {
  const b = beam('P01:b0', -1.7, 0.5, 1.7, 0.5);
  const prev = [hand('handL', 0, 0.2)];
  const curr = [hand('handL', 0, 0.5)]; // moves onto the beam
  const res = collisionStep(prev, curr, { beams: [b] }, { substeps: 2 });
  assert.ok(res.contacts.some((c) => c.colliderId === 'handL' && c.type === 'hit'));
  const key = 'handL|P01:b0';
  assert.ok(res.minGaps.has(key));
  assert.ok(res.minGaps.get(key) <= 0);
});

test('swept substeps prevent high-speed tunnelling', () => {
  // A small sphere moving fast across a thin beam in one 1/60 step would
  // tunnel a single endpoint test; the 2 sub-steps + swept path catch it.
  const b = beam('P05:b0', -0.2, 0, 0.2, 0);
  const prev = [hand('handL', -0.5, 0)];
  const curr = [hand('handL', 0.5, 0)]; // crosses the beam in one step
  const res = collisionStep(prev, curr, { beams: [b] }, { substeps: 2 });
  assert.ok(res.contacts.some((c) => c.type === 'hit'), 'swept crossing must hit');
});

test('near miss is counted from min gap even if endpoints are far', () => {
  const b = beam('P01:b0', -1.7, 0, 1.7, 0);
  // Path passes 0.09 m surface gap away (within the 0.12 band).
  const prev = [hand('handL', -0.4, 0.09 + COLLISION.rHand + COLLISION.rBeam)];
  const curr = [hand('handL', 0.4, 0.09 + COLLISION.rHand + COLLISION.rBeam)];
  const res = collisionStep(prev, curr, { beams: [b] }, { substeps: 2 });
  assert.ok(res.contacts.some((c) => c.type === 'near' || c.type === 'close'));
});

test('buildColliders uses defaults for missing hands and pinch radii', () => {
  const c = buildColliders({ head: { x: 0.1, y: -0.2 } });
  assert.equal(c.length, 3);
  const h = c.find((x) => x.id === 'head');
  assert.equal(h.r, COLLISION.rHead);
  assert.equal(h.axisLen, COLLISION.lHead);
  const l = c.find((x) => x.id === 'handL');
  assert.deepEqual({ x: l.x, y: l.y }, COLLISION.defaultHandL);
  // Pinch switches to the finer pinch radius.
  const pinched = buildColliders({ head: { x: 0, y: 0 }, handL: { x: 0.2, y: 0.2 }, pinchL: true });
  assert.equal(pinched.find((x) => x.id === 'handL').r, COLLISION.rPinch);
  // Controller pose uses the controller radius.
  const ctrl = buildColliders({ head: { x: 0, y: 0 }, handR: { x: 0.3, y: 0.3 }, ctrlR: true });
  assert.equal(ctrl.find((x) => x.id === 'handR').r, COLLISION.rCtrl);
});

test('plane frame projection is 1:1 at the neutral head and maps axes', () => {
  // Desktop-style frame: H0 at (0, 1.55, 0), facing -Z.
  const frame = makePlaneFrame({ x: 0, y: 1.55, z: 0 }, { x: 0, y: 0, z: -1 });
  assert.ok(Math.abs(frame.C.z - -2) < 1e-9);
  assert.ok(Math.abs(frame.C.y - 1.55) < 1e-9);
  // Neutral head projects to (0, 0).
  const q0 = projectToPlane({ x: 0, y: 1.55, z: 0 }, frame);
  assert.ok(Math.abs(q0.x) < 1e-9 && Math.abs(q0.y) < 1e-9);
  // Moving right in world +X maps to +dodge x (frame.u is +X for -Z facing).
  const qx = projectToPlane({ x: 0.3, y: 1.55, z: 0 }, frame);
  assert.ok(Math.abs(qx.x - 0.3) < 1e-9, `qx.x=${qx.x}`);
  // Moving the head up maps to +dodge y.
  const qy = projectToPlane({ x: 0, y: 1.8, z: 0 }, frame);
  assert.ok(Math.abs(qy.y - 0.25) < 1e-9);
  // Round trip dodge -> world -> project.
  const w = dodgeToWorld(0.4, -0.3, frame);
  const back = projectToPlane(w, frame);
  assert.ok(Math.abs(back.x - 0.4) < 1e-9 && Math.abs(back.y + 0.3) < 1e-9);
});

test('plane frame follows an angled forward direction', () => {
  // Facing rotated 90 degrees to face +X. With right = cross(f, up), u = +Z.
  const frame = makePlaneFrame({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 });
  assert.ok(Math.abs(frame.C.x - 2) < 1e-9);
  const q = projectToPlane({ x: 0, y: 1.2, z: -0.2 }, frame);
  assert.ok(Math.abs(q.x + 0.2) < 1e-9, `angled right mapping q.x=${q.x}`);
});
