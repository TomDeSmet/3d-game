import * as THREE from 'three';
import { axialToWorld, generateBoard, hexCorners, isOnBoard, worldToAxial, type Point2 } from '../hex/hexMath';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2, ridged2 } from '../util/noise';
import { dropletErosion, thermalErosion } from './erosion';

/**
 * The mountain ring: a height field over the plinth top that is flat under the
 * tiles and rises into mountains in the margin — low foothills on the camera
 * (+z) side, high peaks along the back — and is capped so it never blocks the
 * camera's view of any tile.
 *
 * Pipeline, on a 1.5 mm grid: warped ridged-noise massifs → droplet erosion
 * (gullies, sediment fans) → light thermal erosion (no needle spikes) → fade to
 * the valley floor at the tiles → sight-line cap. Erosion by-products (where
 * water ran, where sediment settled) plus baked occlusion drive the colouring.
 */

export interface Segment {
  readonly a: Point2;
  readonly b: Point2;
}

/** Outer edges of the board (tile edges with no neighbouring tile). 6·(2R+1) segments. */
export function boardOutline(radius: number): Segment[] {
  const segments: Segment[] = [];
  for (const h of generateBoard(radius)) {
    const c = axialToWorld(h);
    const corners = hexCorners(h);
    for (let i = 0; i < 6; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 6];
      // The neighbour across this edge sits twice the centre→edge-midpoint distance away.
      const probeX = c.x + (a.x + b.x - 2 * c.x);
      const probeZ = c.z + (a.z + b.z - 2 * c.z);
      if (!isOnBoard(worldToAxial(probeX, probeZ), radius)) segments.push({ a, b });
    }
  }
  return segments;
}

function distanceToSegment(x: number, z: number, s: Segment): number {
  const ex = s.b.x - s.a.x;
  const ez = s.b.z - s.a.z;
  const t = Math.max(0, Math.min(1, ((x - s.a.x) * ex + (z - s.a.z) * ez) / (ex * ex + ez * ez)));
  return Math.hypot(x - (s.a.x + t * ex), z - (s.a.z + t * ez));
}

/** Smallest t > 0 at which the ray o + t·d crosses one of the segments, or Infinity. */
function rayEntry(ox: number, oz: number, dx: number, dz: number, segments: readonly Segment[]): number {
  let best = Infinity;
  for (const { a, b } of segments) {
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const wx = a.x - ox;
    const wz = a.z - oz;
    const t = (wx * ez - wz * ex) / denom;
    const s = (wx * dz - wz * dx) / denom;
    if (s >= 0 && s <= 1 && t > 1e-9 && t < best) best = t;
  }
  return best;
}

/** Smooth minimum: like min(a, b) but rounds the crease over a width k. Never exceeds min(a, b). */
function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}

const smoothstep = THREE.MathUtils.smoothstep;

// Shape of the ring.
const HEIGHT_FRONT = 0.007;
const HEIGHT_BACK = MOUNTAIN_MAX_HEIGHT * 0.97;
/** Distance from the tiles over which the foothills rise to full height. */
const RISE_DISTANCE = 0.03;
/** Typical width of a mountain, in metres. */
const FEATURE_SIZE = 0.06;
/** Clearance kept below every camera→tile sight line. */
const SIGHT_CLEARANCE = 0.002;
/** Simulation grid spacing. */
const CELL = 0.001;
/** Height of one rock terrace, and how strongly terraces are imposed (0..1). */
const TERRACE_STEP = 0.0035;
const TERRACE_STRENGTH = 0.45;
/** Sediment fans fade out over this distance before reaching the tiles. */
const FAN_FADE = 0.004;

export interface MountainFieldOptions {
  boardRadius: number;
  /** Circumradius of the terrain block (plinth top). */
  terrainRadius: number;
  /** Tile-top height the sight lines aim at. */
  tileTopY: number;
  /** Every camera position the game may use (one per screen shape, see fit.ts). */
  cameras: readonly THREE.Vector3[];
  seed?: number;
  /** Peak heights above the valley floor at the front (+z) and back; defaults give low foothills in front. */
  heights?: { front: number; back: number };
  /** Simulate erosion (default true). */
  erosion?: boolean;
}

export interface MountainField {
  /** Absolute surface height (world y) at a point on the plinth top. */
  heightAt(x: number, z: number): number;
  /** Painted-model surface colour at a point, given its height and slope (1 − normal.y). */
  colorAt(x: number, z: number, height: number, slope: number, out: THREE.Color): THREE.Color;
  /** Highest the surface may be at (x, z) without blocking any sight line (Infinity if unconstrained). */
  sightCapAt(x: number, z: number): number;
  /** Distance from (x, z) to the nearest tile, 0 on the board. */
  distanceFromBoard(x: number, z: number): number;
}

interface Grids {
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  /** Final height above the valley floor, metres. */
  height: Float32Array;
  deposit: Float32Array;
  flow: Float32Array;
  /** Baked ambient occlusion, 1 = open sky. */
  ao: Float32Array;
  /** Positive on ridges, negative in hollows. */
  convexity: Float32Array;
}

const cache = new Map<string, Grids>();

export function createMountainField(o: MountainFieldOptions): MountainField {
  const outline = boardOutline(o.boardRadius);
  const seed = o.seed ?? 7;
  const { front: heightFront, back: heightBack } = o.heights ?? { front: HEIGHT_FRONT, back: HEIGHT_BACK };
  const erosion = o.erosion ?? true;

  function distanceFromBoard(x: number, z: number): number {
    if (isOnBoard(worldToAxial(x, z), o.boardRadius)) return 0;
    let d = Infinity;
    for (const s of outline) d = Math.min(d, distanceToSegment(x, z, s));
    return d;
  }

  /**
   * For each camera, the sight line through (x, z) that hits the board first is
   * the lowest one passing overhead; the surface must stay under it.
   */
  function sightCapAt(x: number, z: number): number {
    let cap = Infinity;
    for (const c of o.cameras) {
      const dx = x - c.x;
      const dz = z - c.z;
      const s = Math.hypot(dx, dz);
      if (s < 1e-9) continue;
      const t = rayEntry(x, z, dx / s, dz / s, outline);
      if (t === Infinity) continue; // no tile behind this point as seen from this camera
      cap = Math.min(cap, c.y + (o.tileTopY - c.y) * (s / (s + t)));
    }
    return cap;
  }

  /** Mountain shape before erosion, metres above the valley floor. */
  function baseHeight(x: number, z: number, d: number): number {
    if (d === 0) return 0;
    const back = (1 - z / Math.max(1e-9, Math.hypot(x, z))) / 2; // 0 front, 1 back
    const amplitude = THREE.MathUtils.lerp(heightFront, heightBack, smoothstep(back, 0.12, 0.92));
    const rise = smoothstep(d, 0, RISE_DISTANCE);
    const k = 1 / FEATURE_SIZE;
    // Domain warp bends the ridge lines so they don't look like noise contours.
    const wx = x + 0.014 * (fbm2(x * k * 1.3 + 3, z * k * 1.3, 3, seed + 5) - 0.5);
    const wz = z + 0.014 * (fbm2(x * k * 1.3, z * k * 1.3 + 7, 3, seed + 6) - 0.5);
    const ridges = ridged2(wx * k, wz * k, 7, seed);
    const massif = fbm2(x * k * 0.6 + 20, z * k * 0.6 + 20, 2, seed + 2); // broad groups of peaks
    const bumps = fbm2(x * k * 3 + 50, z * k * 3 + 50, 3, seed + 1);
    // Sharper crests: a high power keeps valleys open and makes knife-edge ridges.
    let m = rise * amplitude * (0.12 + 0.88 * ridges ** 1.8) * (0.55 + 0.9 * massif) + rise * 0.0025 * bumps;
    // Rock strata: soft terraces give ledges (snow settles on them) and banded cliffs.
    const step = TERRACE_STEP * (0.8 + 0.4 * fbm2(x * k * 2, z * k * 2, 2, seed + 9));
    const t = m / step;
    const ledge = Math.floor(t) + smoothstep(t - Math.floor(t), 0.55, 1);
    m = THREE.MathUtils.lerp(m, ledge * step, TERRACE_STRENGTH * smoothstep(m, 0.006, 0.015));
    return m;
  }

  function buildGrids(): Grids {
    const r = o.terrainRadius;
    const pad = 8 * CELL;
    const x0 = -r - pad;
    const z0 = -(r * Math.sqrt(3)) / 2 - pad;
    const nx = Math.ceil((2 * (r + pad)) / CELL) + 1;
    const nz = Math.ceil((-2 * z0) / CELL) + 1;
    const count = nx * nz;
    const dist = new Float32Array(count);
    const h = new Float32Array(count);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        const x = x0 + ix * CELL;
        const z = z0 + iz * CELL;
        dist[i] = distanceFromBoard(x, z);
        h[i] = baseHeight(x, z, dist[i]) / MOUNTAIN_MAX_HEIGHT; // erosion works in normalised heights
      }
    }

    let deposit: Float32Array = new Float32Array(count);
    let flow: Float32Array = new Float32Array(count);
    if (erosion) {
      let mountainCells = 0;
      for (let i = 0; i < count; i++) if (h[i] > 0.03) mountainCells++;
      const grid = { nx, nz, data: h };
      ({ deposit, flow } = dropletErosion(grid, {
        droplets: Math.round(mountainCells * 0.9),
        seed: seed * 7919 + o.boardRadius,
        radius: 1.6, // small brush: narrow, crisp gullies
        erodeSpeed: 0.35,
        canSpawn: (px, pz) => h[Math.floor(pz) * nx + Math.floor(px)] > 0.03,
      }));
      // Slopes steeper than ~62° collapse a little: keeps cliffs, removes needles.
      thermalErosion(grid, (Math.tan(THREE.MathUtils.degToRad(62)) * CELL) / MOUNTAIN_MAX_HEIGHT, 4);
    }

    // Back to metres; fade fans out before the tiles; apply the sight-line cap.
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        let m = Math.max(0, h[i] * MOUNTAIN_MAX_HEIGHT) * smoothstep(dist[i], 0, FAN_FADE);
        if (m > 0 && PLINTH_TOP_Y + m > o.tileTopY - SIGHT_CLEARANCE - 0.004) {
          // Sight lines always end at tile-top height, so only taller terrain can reach one.
          const cap = sightCapAt(x0 + ix * CELL, z0 + iz * CELL) - SIGHT_CLEARANCE - PLINTH_TOP_Y;
          if (cap < Infinity) m = smoothMin(m, Math.max(0, cap), 0.004);
        }
        h[i] = Math.max(0, Math.min(m, MOUNTAIN_MAX_HEIGHT));
      }
    }

    // Baked occlusion and convexity: compare each cell with rings of neighbours.
    const ao = new Float32Array(count);
    const convexity = new Float32Array(count);
    const at = (x: number, z: number) => h[Math.min(nz - 1, Math.max(0, z)) * nx + Math.min(nx - 1, Math.max(0, x))];
    const dirs = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        let occlusion = 0;
        let convex = 0;
        for (const [radius, weight] of [
          [4, 0.55],
          [12, 0.35],
          [30, 0.25],
        ] as const) {
          let avg = 0;
          for (const [cx, cz] of dirs) avg += at(Math.round(ix + cx * radius), Math.round(iz + cz * radius));
          avg /= 8;
          const rise = (avg - h[i]) / (radius * CELL); // > 0: surrounded by higher ground
          occlusion += Math.max(0, rise) * weight;
          if (radius === 12) convex = -rise;
        }
        ao[i] = 1 - Math.min(0.55, occlusion * 0.9);
        convexity[i] = convex;
      }
    }
    return { nx, nz, x0, z0, height: h, deposit, flow, ao, convexity };
  }

  const key = JSON.stringify([o.boardRadius, o.terrainRadius, o.tileTopY, seed, heightFront, heightBack, erosion, o.cameras.map((c) => c.toArray())]);
  let grids = cache.get(key);
  if (!grids) cache.set(key, (grids = buildGrids()));
  const g = grids;

  function bilinear(map: Float32Array, x: number, z: number): number {
    const fx = Math.min(g.nx - 1.001, Math.max(0, (x - g.x0) / CELL));
    const fz = Math.min(g.nz - 1.001, Math.max(0, (z - g.z0) / CELL));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * g.nx + ix;
    return (
      map[i] * (1 - tx) * (1 - tz) + map[i + 1] * tx * (1 - tz) + map[i + g.nx] * (1 - tx) * tz + map[i + g.nx + 1] * tx * tz
    );
  }

  function heightAt(x: number, z: number): number {
    if (isOnBoard(worldToAxial(x, z), o.boardRadius)) return PLINTH_TOP_Y;
    return PLINTH_TOP_Y + bilinear(g.height, x, z);
  }

  return {
    heightAt,
    colorAt: (x, z, height, slope, out) =>
      paint(
        x,
        z,
        height - PLINTH_TOP_Y,
        slope,
        {
          ao: bilinear(g.ao, x, z),
          convexity: bilinear(g.convexity, x, z),
          deposit: bilinear(g.deposit, x, z) * MOUNTAIN_MAX_HEIGHT,
          flow: bilinear(g.flow, x, z),
        },
        out,
      ),
    sightCapAt,
    distanceFromBoard,
  };
}

// --- Painting ---------------------------------------------------------------

const C = {
  meadow: new THREE.Color('#58662f'),
  meadowDry: new THREE.Color('#7c7745'),
  shrub: new THREE.Color('#34432a'),
  dirt: new THREE.Color('#6b5e4c'),
  gravel: new THREE.Color('#74767a'),
  scree: new THREE.Color('#8a8c90'),
  rock: new THREE.Color('#585b61'),
  rockWarm: new THREE.Color('#6b6560'),
  rockDark: new THREE.Color('#2a2b2f'),
  snow: new THREE.Color('#f4f8ff'),
  snowShade: new THREE.Color('#bccbe3'),
};
const tmp = new THREE.Color();

interface PaintInputs {
  ao: number;
  convexity: number;
  /** Metres of sediment deposited here. */
  deposit: number;
  /** Water that ran through here. */
  flow: number;
}

/**
 * Painted-model colouring by height above the valley floor (h, metres),
 * steepness (slope = 1 − normal.y: 0 flat, ~0.3 at 45°, ~0.5 at 60°) and the
 * erosion maps: rock on cliffs with faint strata bands, scree where sediment
 * settled, snow on ledges and in gullies above the snow line but blown off
 * sharp ridges, and darkened crevices.
 */
function paint(x: number, z: number, h: number, slope: number, p: PaintInputs, out: THREE.Color): THREE.Color {
  const n = fbm2(x * 70, z * 70, 3, 77);
  const fine = fbm2(x * 300, z * 300, 2, 78);
  const gully = smoothstep(Math.log1p(p.flow), 1.6, 4);
  const ridge = smoothstep(p.convexity, 0.08, 0.35);

  // Valley floor and foothills: meadow with dry patches and dark shrubs on low slopes.
  out.copy(C.meadow).lerp(C.meadowDry, smoothstep(n, 0.45, 0.75) * 0.7);
  out.lerp(C.shrub, smoothstep(fine + slope, 0.75, 0.95) * (1 - smoothstep(h, 0.01, 0.02)));
  out.lerp(C.dirt, smoothstep(h + (n - 0.5) * 0.004, 0.002, 0.007));
  // Higher up, bare ground is grey gravel rather than soil.
  out.lerp(C.gravel, smoothstep(h + (n - 0.5) * 0.006, 0.009, 0.016));

  // Rock where it's steep, banded by height like layered sediment.
  const rockAmount = smoothstep(slope + (fine - 0.5) * 0.12 + ridge * 0.08, 0.24, 0.36);
  const bands = 0.5 + 0.5 * Math.sin(h * 1800 + n * 5);
  tmp.copy(C.rock).lerp(C.rockWarm, bands * 0.45 * smoothstep(n, 0.3, 0.7)).lerp(C.rockDark, smoothstep(fine, 0.55, 0.9) * 0.5);
  out.lerp(tmp, rockAmount);

  // Scree fans and talus where sediment came to rest.
  out.lerp(C.scree, smoothstep(p.deposit, 0.0002, 0.0014) * (1 - smoothstep(slope, 0.35, 0.55)) * smoothstep(h, 0.002, 0.006));

  // Snow: above a wavy snow line, on surfaces flat enough to hold it; gullies hold it on
  // steeper faces (couloirs), wind strips it from sharp ridges.
  const snowLine = 0.015 + (n - 0.5) * 0.01 - gully * 0.004;
  const edge = (fine - 0.5) * 0.08; // crisp but ragged snow edges
  const holds = 1 - smoothstep(slope + edge, 0.27 + gully * 0.16, 0.35 + gully * 0.16);
  const snow = smoothstep(h + edge * 0.05, snowLine, snowLine + 0.004) * holds * (1 - ridge * 0.5);
  tmp.copy(C.snow).lerp(C.snowShade, Math.min(1, (1 - p.ao) * 1.6 + fine * 0.15));
  out.lerp(tmp, Math.min(1, snow));

  // Crevices and gullies are darker; streams leave dark streaks below the snow.
  return out.multiplyScalar(p.ao * (1 - gully * 0.25 * (1 - snow)));
}
