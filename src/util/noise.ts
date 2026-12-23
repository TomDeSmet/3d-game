/**
 * Small deterministic noise toolkit (no DOM, no dependencies) used for procedural
 * textures and terrain. All functions are pure: same inputs → same outputs.
 */

/** Integer hash → [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * 2D value noise in [0, 1). If periods are given, the noise tiles seamlessly
 * every `periodX` / `periodY` units (use integers), which keeps textures wrap-free of seams.
 */
export function valueNoise2(x: number, y: number, seed = 0, periodX = 0, periodY = 0): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const wrapX = (v: number) => (periodX > 0 ? mod(v, periodX) : v);
  const wrapY = (v: number) => (periodY > 0 ? mod(v, periodY) : v);
  const ax = wrapX(x0);
  const bx = wrapX(x0 + 1);
  const ay = wrapY(y0);
  const by = wrapY(y0 + 1);
  const a = hash2(ax, ay, seed);
  const b = hash2(bx, ay, seed);
  const c = hash2(ax, by, seed);
  const d = hash2(bx, by, seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Fractal (fBm) value noise in [0, 1). Periods double with each octave so tiling is preserved. */
export function fbm2(x: number, y: number, octaves = 4, seed = 0, periodX = 0, periodY = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + i * 101, periodX * freq, periodY * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** Small seeded PRNG (mulberry32) for scattering things deterministically. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GRADIENTS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
];
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2D gradient (Perlin) noise, roughly in [-1, 1]. Smoother than value noise, so better for terrain. */
export function perlin2(x: number, y: number, seed = 0): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const dot = (ix: number, iy: number, dx: number, dy: number) => {
    const g = GRADIENTS[Math.floor(hash2(ix, iy, seed) * 8)];
    return g[0] * dx + g[1] * dy;
  };
  const u = fade(fx);
  const v = fade(fy);
  const n00 = dot(x0, y0, fx, fy);
  const n10 = dot(x0 + 1, y0, fx - 1, fy);
  const n01 = dot(x0, y0 + 1, fx, fy - 1);
  const n11 = dot(x0 + 1, y0 + 1, fx - 1, fy - 1);
  const nx0 = n00 + u * (n10 - n00);
  const nx1 = n01 + u * (n11 - n01);
  return (nx0 + v * (nx1 - nx0)) * Math.SQRT2;
}

/**
 * Ridged multifractal noise in [0, 1]: sharp crests where the noise crosses zero,
 * with each octave weighted by the previous one so detail gathers on the ridges.
 */
export function ridged2(x: number, y: number, octaves = 5, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(perlin2(x * freq, y * freq, seed + i * 31));
    n = n * n * weight;
    weight = Math.min(1, Math.max(0, n * 1.8));
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return Math.min(1, sum / norm);
}
