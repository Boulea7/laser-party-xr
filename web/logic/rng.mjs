// rng.mjs — deterministic seeded PRNG (mulberry32) so pattern generation and
// fairness matrices are reproducible in node --test and in the browser.

export function hashSeed(input) {
  if (typeof input === 'number' && Number.isFinite(input)) return input >>> 0;
  const s = String(input ?? 'laser-party');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Returns a function producing float in [0, 1).
export function mulberry32(seed) {
  let a = hashSeed(seed);
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  constructor(seed = 1) {
    this.next = mulberry32(seed);
    this.seed = hashSeed(seed);
  }
  float(min = 0, max = 1) {
    return min + (max - min) * this.next();
  }
  int(minInclusive, maxInclusive) {
    return Math.floor(this.float(minInclusive, maxInclusive + 1));
  }
  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }
  // Deterministic child stream (e.g. one wave's geometry from a round seed).
  child(salt) {
    return new Rng((this.seed ^ hashSeed(salt)) >>> 0);
  }
}

// Clamp helper shared by logic modules.
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}
