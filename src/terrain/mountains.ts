import * as THREE from 'three';
import { axialToWorld, generateBoard, hexCorners, isOnBoard, worldToAxial, type Point2 } from '../hex/hexMath';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2, ridged2, rng } from '../util/noise';
import { dropletErosion, thermalErosion } from './erosion';

/**
 * The winter landscape on the plinth top: a snowy valley (drifts, wind ripples,
 * a frozen stream) under the hex grid, ringed by mountains — low foothills on
 * the camera (+z) side, high peaks along the back — capped so they never block
 * the camera's view of any grid cell.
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
/** Snow depth of the valley floor above the plinth top, and how much drifts vary it. */
export const VALLEY_BASE = 0.005;
const DRIFT_HEIGHT = 0.0024;
/** Broad rise and fall of the valley floor. */
const UNDULATION = 0.0015;
/** The frozen stream's ice lies this far below the valley floor. */
const ICE_DEPTH = 0.0012;
/** Lowest the valley surface gets (the ice); sight lines are aimed this low, conservatively. */
export const VALLEY_MIN = Math.max(0, VALLEY_BASE - ICE_DEPTH - DRIFT_HEIGHT - UNDULATION);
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
  /** Height the sight lines aim at on the board (defaults to the lowest valley surface). */
  sightTargetY?: number;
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
  /**
   * Highest something may reach at (x, z) without blocking any sight line, keeping
   * `clearance` below them (Infinity if unconstrained).
   */
  sightCapAt(x: number, z: number, clearance?: number): number;
  /** Distance from (x, z) to the nearest tile, 0 on the board. */
  distanceFromBoard(x: number, z: number): number;
  /** 1 on the frozen stream's ice, 0 elsewhere (smooth at the banks). */
  iceAt(x: number, z: number): number;
  /** Material roughness: glossy ice, soft snow, rough rock. */
  roughnessAt(x: number, z: number): number;
  /** The valley's scattered hills (centre, radius, height), e.g. for placing outcrops on top. */
  readonly hills: readonly { x: number; z: number; r: number; h: number }[];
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

interface PathPoint {
  x: number;
  z: number;
  /** Half-width of the stream here. */
  w: number;
}
interface Hill {
  x: number;
  z: number;
  r: number;
  h: number;
}
interface Valley {
  /** Signed distance to the nearest stream bank per grid cell (negative on the ice). */
  streamSD: Float32Array;
  hills: Hill[];
}
const valleyCache = new Map<string, Valley>();
function cachedValley(key: string, make: () => Valley): Valley {
  let v = valleyCache.get(key);
  if (!v) valleyCache.set(key, (v = make()));
  return v;
}

export function createMountainField(o: MountainFieldOptions): MountainField {
  const outline = boardOutline(o.boardRadius);
  const seed = o.seed ?? 7;
  const { front: heightFront, back: heightBack } = o.heights ?? { front: HEIGHT_FRONT, back: HEIGHT_BACK };
  const erosion = o.erosion ?? true;
  const targetY = o.sightTargetY ?? PLINTH_TOP_Y + VALLEY_MIN;
  const extent = Math.max(1, o.boardRadius) * 0.05; // ≈ board radius in metres

  // Simulation grid layout (shared by every map below).
  const pad = 8 * CELL;
  const x0 = -o.terrainRadius - pad;
  const z0 = -(o.terrainRadius * Math.sqrt(3)) / 2 - pad;
  const nx = Math.ceil((2 * (o.terrainRadius + pad)) / CELL) + 1;
  const nz = Math.ceil((-2 * z0) / CELL) + 1;

  function sampleGrid(map: Float32Array, x: number, z: number): number {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - x0) / CELL));
    const fz = Math.min(nz - 1.001, Math.max(0, (z - z0) / CELL));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * nx + ix;
    return map[i] * (1 - tx) * (1 - tz) + map[i + 1] * tx * (1 - tz) + map[i + nx] * (1 - tx) * tz + map[i + nx + 1] * tx * tz;
  }

  const valley = cachedValley(JSON.stringify([o.boardRadius, o.terrainRadius, seed]), () => buildValley());

  /** 1 on the streams' ice, 0 outside, with a crisp edge (colour and gloss). */
  function iceAt(x: number, z: number): number {
    return 1 - smoothstep(sampleGrid(valley.streamSD, x, z), -0.0005, 0);
  }

  /**
   * How far a channel is cut in (0..1). Wider and softer than the ice edge so
   * the banks slope gently: no bank is steep enough to hide the ice behind it.
   */
  function channelAt(x: number, z: number): number {
    return 1 - smoothstep(sampleGrid(valley.streamSD, x, z), -0.0008, 0.004);
  }

  /** Scattered snowy hills: smooth bumps that add up. */
  function hillsAt(x: number, z: number): number {
    let h = 0;
    for (const hill of valley.hills) {
      const d2 = ((x - hill.x) ** 2 + (z - hill.z) ** 2) / (hill.r * hill.r);
      if (d2 < 1) h += hill.h * (1 - d2) ** 2;
    }
    return h;
  }

  /** Snowy valley surface (metres above the plinth top): undulation, hills, drifts, ripples, streams. */
  function valleyHeight(x: number, z: number): number {
    const undulation = (fbm2(x * 9 + 40, z * 9, 3, seed + 23) - 0.5) * 2 * UNDULATION;
    const drifts =
      ((fbm2(x * 22 + 3, z * 22, 3, seed + 20) - 0.5) * 1.5 + (fbm2(x * 70, z * 70, 2, seed + 22) - 0.5) * 0.5) * DRIFT_HEIGHT;
    // Wind ripples (sastrugi), stretched across the prevailing wind.
    const ripples = (fbm2(x * 80 + z * 30, z * 220 - x * 50, 2, seed + 21) - 0.5) * 0.0007;
    const snow = VALLEY_BASE + undulation + hillsAt(x, z) + drifts + ripples;
    // The channel flattens everything and dips to the ice, which lies in the lowest ground.
    return THREE.MathUtils.lerp(snow, VALLEY_BASE - ICE_DEPTH, channelAt(x, z));
  }

  /** Stream paths, their distance map, and the hills (which keep clear of the streams). */
  function buildValley(): Valley {
    const random = rng(seed * 4093 + o.boardRadius);
    const r = o.terrainRadius;
    const apothem = (r * Math.sqrt(3)) / 2;
    const step = 0.0012;

    // Main stream: an irregular meander from the left side to the right, behind the centre,
    // narrowing and widening, with a few frozen pools.
    const zBase = -0.28 * extent + 0.12 * extent * (random() - 0.5);
    const mainZ = (x: number) =>
      zBase + 0.5 * extent * (fbm2(x * 9, 1.3, 3, seed + 31) - 0.5) + 0.22 * extent * (fbm2(x * 26, 5.1, 2, seed + 33) - 0.5);
    const main: PathPoint[] = [];
    for (let x = -r - 0.01; x <= r + 0.01; x += step) {
      const narrow = 0.0013 + 0.0022 * fbm2(x * 30, 2.2, 2, seed + 34);
      const pool = 0.0045 * smoothstep(fbm2(x * 11, 7.7, 2, seed + 35), 0.6, 0.72);
      main.push({ x, z: mainZ(x), w: narrow + pool });
    }

    // Side stream: from a gully in the back-right mountains down to the main stream.
    const joinX = (0.15 + 0.3 * random()) * extent;
    const start = { x: (0.55 + 0.25 * random()) * r, z: -apothem * 0.92 };
    const end = { x: joinX, z: mainZ(joinX) };
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const perp = { x: -(end.z - start.z) / length, z: (end.x - start.x) / length };
    const side: PathPoint[] = [];
    for (let t = 0; t <= 1; t += step / length) {
      const wiggle = 0.35 * extent * (fbm2(t * 4, 3.3, 3, seed + 36) - 0.5) * Math.sin(Math.PI * t);
      side.push({
        x: THREE.MathUtils.lerp(start.x, end.x, t) + perp.x * wiggle,
        z: THREE.MathUtils.lerp(start.z, end.z, t) + perp.z * wiggle,
        w: THREE.MathUtils.lerp(0.0007, 0.0014, t),
      });
    }

    // Signed distance to the nearest stream bank (negative on the ice), rasterised per segment.
    const streamSD = new Float32Array(nx * nz).fill(1);
    const reach = 0.009;
    for (const path of [main, side]) {
      for (let k = 1; k < path.length; k++) {
        const a = path[k - 1];
        const b = path[k];
        const ix0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - x0) / CELL));
        const ix1 = Math.min(nx - 1, Math.ceil((Math.max(a.x, b.x) + reach - x0) / CELL));
        const iz0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - z0) / CELL));
        const iz1 = Math.min(nz - 1, Math.ceil((Math.max(a.z, b.z) + reach - z0) / CELL));
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const len2 = ex * ex + ez * ez;
        for (let iz = iz0; iz <= iz1; iz++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const px = x0 + ix * CELL;
            const pz = z0 + iz * CELL;
            const t = Math.max(0, Math.min(1, ((px - a.x) * ex + (pz - a.z) * ez) / len2));
            const d = Math.hypot(px - (a.x + t * ex), pz - (a.z + t * ez)) - THREE.MathUtils.lerp(a.w, b.w, t);
            const i = iz * nx + ix;
            if (d < streamSD[i]) streamSD[i] = d;
          }
        }
      }
    }

    // Hills: gentle snowy mounds anywhere in the valley, never on a stream.
    const hills: Hill[] = [];
    const target = 6 + 6 * o.boardRadius;
    for (let tries = 0; tries < target * 30 && hills.length < target; tries++) {
      const x = (random() * 2 - 1) * r;
      const z = (random() * 2 - 1) * apothem;
      const hr = 0.015 + 0.022 * random();
      if (sampleGrid(streamSD, x, z) < hr * 0.8) continue;
      // Height ≤ 0.35·radius keeps the steepest slope under ~28°. Hills reaching into the
      // grid stay gentler (≤ 0.2·radius, ~17°) so the figure never stands on a steep slope.
      const onGrid = distanceFromBoard(x, z) < hr;
      const h = (onGrid ? 0.1 + 0.1 * random() : 0.15 + 0.2 * random()) * hr;
      hills.push({ x, z, r: hr, h: Math.min(onGrid ? 0.004 : 0.0065, h) });
    }
    return { streamSD, hills };
  }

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
  function sightCapAt(x: number, z: number, clearance = 0): number {
    let cap = Infinity;
    for (const c of o.cameras) {
      const dx = x - c.x;
      const dz = z - c.z;
      const s = Math.hypot(dx, dz);
      if (s < 1e-9) continue;
      const t = rayEntry(x, z, dx / s, dz / s, outline);
      if (t === Infinity) continue; // no cell behind this point as seen from this camera
      // Aim at the snow where the line reaches the board (never lower than the given target).
      const ex = x + (dx / s) * t;
      const ez = z + (dz / s) * t;
      const target = Math.max(targetY, PLINTH_TOP_Y + valleyHeight(ex, ez) - 0.0005);
      // The line ends on the surface, so the clearance shrinks to nothing at the board edge.
      cap = Math.min(cap, c.y + (target - c.y) * (s / (s + t)) - Math.min(clearance, t * 0.3));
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

    // Back to metres; fade fans out before the board; lay the mountains on the snowy
    // valley; apply the sight-line cap around the board.
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        const x = x0 + ix * CELL;
        const z = z0 + iz * CELL;
        let m = valleyHeight(x, z) + Math.max(0, h[i] * MOUNTAIN_MAX_HEIGHT) * smoothstep(dist[i], 0, FAN_FADE);
        if (dist[i] > 0 && PLINTH_TOP_Y + m > targetY - SIGHT_CLEARANCE - 0.004) {
          // Sight lines always end at the target height, so only taller terrain can reach one.
          const cap = sightCapAt(x, z, SIGHT_CLEARANCE) - PLINTH_TOP_Y;
          // Gentle snow can't hide the board; the cap only ever trims what rises above it.
          if (cap < Infinity) m = Math.max(valleyHeight(x, z), smoothMin(m, cap, 0.004));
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

  const key = JSON.stringify([o.boardRadius, o.terrainRadius, targetY, seed, heightFront, heightBack, erosion, o.cameras.map((c) => c.toArray())]);
  let grids = cache.get(key);
  if (!grids) cache.set(key, (grids = buildGrids()));
  const g = grids;

  const bilinear = sampleGrid;

  function heightAt(x: number, z: number): number {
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
          ice: iceAt(x, z),
        },
        out,
      ),
    sightCapAt,
    distanceFromBoard,
    iceAt,
    hills: valley.hills,
    roughnessAt: (x, z) => THREE.MathUtils.lerp(0.82, 0.1, iceAt(x, z)),
  };
}

// --- Painting ---------------------------------------------------------------

const C = {
  snow: new THREE.Color('#e9eef6'),
  snowWarm: new THREE.Color('#ece8e2'),
  snowShade: new THREE.Color('#b9c8e0'),
  dryGrass: new THREE.Color('#7b6c4c'),
  scree: new THREE.Color('#8a8c90'),
  rock: new THREE.Color('#585b61'),
  rockWarm: new THREE.Color('#6b6560'),
  rockDark: new THREE.Color('#2a2b2f'),
  iceDeep: new THREE.Color('#6f98b8'),
  iceLight: new THREE.Color('#c4dcec'),
};
const tmp = new THREE.Color();

interface PaintInputs {
  ao: number;
  convexity: number;
  /** Metres of sediment deposited here. */
  deposit: number;
  /** Water that ran through here. */
  flow: number;
  /** 0..1 on the frozen stream. */
  ice: number;
}

/**
 * Winter painting by height above the plinth top (h, metres), steepness
 * (slope = 1 − normal.y: 0 flat, ~0.3 at 45°, ~0.5 at 60°) and the erosion
 * maps: snow everywhere it can lie, shaded blue in hollows; bare banded rock on
 * faces too steep to hold it (gullies hold snow longer: couloirs); dry grass
 * and stones poking out on wind-scoured knolls; scree dusted with snow where
 * sediment settled; clear blue ice on the frozen stream.
 */
function paint(x: number, z: number, h: number, slope: number, p: PaintInputs, out: THREE.Color): THREE.Color {
  const n = fbm2(x * 70, z * 70, 3, 77);
  const fine = fbm2(x * 300, z * 300, 2, 78);
  const gully = smoothstep(Math.log1p(p.flow), 1.6, 4);
  const ridge = smoothstep(p.convexity, 0.08, 0.35);

  // Snow, faintly warmer where the wind has crusted it, blue-shaded in hollows.
  out.copy(C.snow).lerp(C.snowWarm, smoothstep(n, 0.5, 0.8) * 0.5);
  out.lerp(C.snowShade, Math.min(1, (1 - p.ao) * 2.2 + fine * 0.12));
  // Painted relief: snow on a flank is shaded softly by its steepness, so hills read.
  const steepness = Math.sqrt(Math.min(1, slope * 2)); // ≈ sin(slope angle)
  out.multiplyScalar(1 - Math.min(0.22, steepness * 0.4));

  // Wind-scoured knolls on the lower slopes: dry grass and stones show through.
  const scoured = smoothstep(p.convexity + (fine - 0.5) * 0.15, 0.12, 0.3) * (1 - smoothstep(h, 0.012, 0.022));
  out.lerp(tmp.copy(C.dryGrass).lerp(C.rockDark, smoothstep(fine, 0.55, 0.8) * 0.6), scoured * 0.8);

  // Snow-dusted scree where sediment came to rest.
  out.lerp(tmp.copy(C.scree).lerp(C.snow, 0.45), smoothstep(p.deposit, 0.0003, 0.0016) * (1 - smoothstep(slope, 0.35, 0.55)) * 0.7);

  // Bare rock where it's too steep for snow; gullies hold snow on steeper faces.
  const edge = (fine - 0.5) * 0.08; // crisp but ragged snow edges
  const rock = smoothstep(slope + edge + ridge * 0.06, 0.27 + gully * 0.16, 0.35 + gully * 0.16);
  const bands = 0.5 + 0.5 * Math.sin(h * 1800 + n * 5);
  tmp.copy(C.rock).lerp(C.rockWarm, bands * 0.45 * smoothstep(n, 0.3, 0.7)).lerp(C.rockDark, smoothstep(fine, 0.55, 0.9) * 0.5);
  out.lerp(tmp, rock);

  // Frozen stream: deep blue in the middle, pale at the edges, with frosty streaks.
  if (p.ice > 0) {
    tmp.copy(C.iceLight).lerp(C.iceDeep, smoothstep(p.ice, 0.6, 1) * (0.6 + 0.4 * fine));
    tmp.lerp(C.iceLight, smoothstep(fbm2(x * 500, z * 120, 2, 79), 0.6, 0.8) * 0.6);
    out.lerp(tmp, p.ice);
  }

  // Occlusion: snow keeps its brightness better than rock.
  const ao = THREE.MathUtils.lerp(p.ao, 1, 0.4 * (1 - rock));
  return out.multiplyScalar(ao);
}
