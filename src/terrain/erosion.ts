import { rng } from '../util/noise';

/**
 * Height-grid erosion. Heights are in "normalised" units (≈ 0..1 for the
 * tallest peak) and horizontal distances in grid cells, the scale these
 * parameters are tuned for.
 *
 * - Droplet (hydraulic) erosion after Hans Theobald Beyer's / Sebastian Lague's
 *   particle method: each raindrop runs downhill, picks up sediment while it
 *   speeds up and drops it when it slows down, carving gullies and building fans.
 * - Thermal erosion: material slides off slopes steeper than a talus angle.
 */

export interface Grid {
  readonly nx: number;
  readonly nz: number;
  readonly data: Float32Array;
}

export interface DropletParams {
  droplets: number;
  seed: number;
  maxSteps?: number;
  inertia?: number;
  capacity?: number;
  minCapacity?: number;
  erodeSpeed?: number;
  depositSpeed?: number;
  evaporate?: number;
  gravity?: number;
  /** Erosion brush radius, in cells. */
  radius?: number;
  /** Return false for cells where droplets must not start (e.g. the flat valley floor). */
  canSpawn?: (x: number, z: number) => boolean;
}

export interface ErosionMaps {
  /** Total sediment deposited per cell (normalised height units). */
  deposit: Float32Array;
  /** Droplet visits per cell: high in gullies and streams. */
  flow: Float32Array;
}

interface Brush {
  offsets: Int32Array;
  dx: Int32Array;
  dz: Int32Array;
  weights: Float32Array;
}

function makeBrush(radius: number, nx: number): Brush {
  const dx: number[] = [];
  const dz: number[] = [];
  const w: number[] = [];
  const r = Math.ceil(radius);
  let sum = 0;
  for (let z = -r; z <= r; z++) {
    for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, z);
      if (d >= radius) continue;
      const weight = 1 - d / radius;
      dx.push(x);
      dz.push(z);
      w.push(weight);
      sum += weight;
    }
  }
  return {
    dx: Int32Array.from(dx),
    dz: Int32Array.from(dz),
    offsets: Int32Array.from(dx.map((x, i) => dz[i] * nx + x)),
    weights: Float32Array.from(w.map((x) => x / sum)),
  };
}

export function dropletErosion(grid: Grid, p: DropletParams): ErosionMaps {
  const { nx, nz, data: h } = grid;
  const maxSteps = p.maxSteps ?? 48;
  const inertia = p.inertia ?? 0.05;
  const capacityFactor = p.capacity ?? 4;
  const minCapacity = p.minCapacity ?? 0.01;
  const erodeSpeed = p.erodeSpeed ?? 0.3;
  const depositSpeed = p.depositSpeed ?? 0.3;
  const evaporate = p.evaporate ?? 0.015;
  const gravity = p.gravity ?? 4;
  const brush = makeBrush(p.radius ?? 2.5, nx);
  const random = rng(p.seed);
  const deposit = new Float32Array(nx * nz);
  const flow = new Float32Array(nx * nz);

  // Bilinear height and gradient at a fractional cell position.
  let gx = 0;
  let gz = 0;
  const sample = (px: number, pz: number): number => {
    const ix = Math.floor(px);
    const iz = Math.floor(pz);
    const fx = px - ix;
    const fz = pz - iz;
    const i = iz * nx + ix;
    const a = h[i];
    const b = h[i + 1];
    const c = h[i + nx];
    const d = h[i + nx + 1];
    gx = (b - a) * (1 - fz) + (d - c) * fz;
    gz = (c - a) * (1 - fx) + (d - b) * fx;
    return a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz;
  };

  const margin = Math.ceil(p.radius ?? 2.5) + 1;
  for (let n = 0; n < p.droplets; n++) {
    let px = 0;
    let pz = 0;
    let tries = 0;
    do {
      px = margin + random() * (nx - 2 * margin - 1);
      pz = margin + random() * (nz - 2 * margin - 1);
    } while (p.canSpawn && !p.canSpawn(px, pz) && ++tries < 20);
    if (p.canSpawn && !p.canSpawn(px, pz)) continue;

    let dirX = 0;
    let dirZ = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;

    for (let step = 0; step < maxSteps; step++) {
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      const fx = px - ix;
      const fz = pz - iz;
      const cell = iz * nx + ix;
      const height = sample(px, pz);
      flow[cell] += water;

      dirX = dirX * inertia - gx * (1 - inertia);
      dirZ = dirZ * inertia - gz * (1 - inertia);
      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-9) break;
      dirX /= len;
      dirZ /= len;
      px += dirX;
      pz += dirZ;
      if (px < margin || pz < margin || px >= nx - margin - 1 || pz >= nz - margin - 1) break; // ran off the edge

      const dh = sample(px, pz) - height;
      const capacity = Math.max(-dh * speed * water * capacityFactor, minCapacity);

      if (sediment > capacity || dh > 0) {
        // Uphill: fill the pit behind; otherwise drop the surplus.
        const amount = dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * depositSpeed;
        sediment -= amount;
        const w00 = (1 - fx) * (1 - fz);
        const w10 = fx * (1 - fz);
        const w01 = (1 - fx) * fz;
        const w11 = fx * fz;
        h[cell] += amount * w00;
        h[cell + 1] += amount * w10;
        h[cell + nx] += amount * w01;
        h[cell + nx + 1] += amount * w11;
        deposit[cell] += amount * w00;
        deposit[cell + 1] += amount * w10;
        deposit[cell + nx] += amount * w01;
        deposit[cell + nx + 1] += amount * w11;
      } else {
        const amount = Math.min((capacity - sediment) * erodeSpeed, -dh);
        for (let b = 0; b < brush.weights.length; b++) {
          const j = cell + brush.offsets[b];
          const take = Math.min(h[j], amount * brush.weights[b]);
          h[j] -= take;
          sediment += take;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dh * gravity));
      water *= 1 - evaporate;
    }
  }
  return { deposit, flow };
}

/**
 * Moves material off any slope steeper than `talus` (height difference per
 * cell) towards its lower neighbours. Removes needle-like spikes while keeping
 * cliffs that are below the talus angle.
 */
export function thermalErosion(grid: Grid, talus: number, iterations: number, rate = 0.5): void {
  const { nx, nz, data: h } = grid;
  const neighbours = [1, -1, nx, -nx];
  for (let it = 0; it < iterations; it++) {
    for (let z = 1; z < nz - 1; z++) {
      for (let x = 1; x < nx - 1; x++) {
        const i = z * nx + x;
        for (const o of neighbours) {
          const diff = h[i] - h[i + o];
          if (diff > talus) {
            const move = (diff - talus) * 0.5 * rate;
            h[i] -= move;
            h[i + o] += move;
          }
        }
      }
    }
  }
}
