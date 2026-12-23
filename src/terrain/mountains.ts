import * as THREE from 'three';
import { axialToWorld, generateBoard, hexCorners, isOnBoard, worldToAxial, type Point2 } from '../hex/hexMath';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2, ridged2 } from '../util/noise';

/**
 * The mountain ring: a height field over the plinth top that is flat under the
 * tiles and rises into mountains in the margin — low foothills on the camera
 * (+z) side, high peaks along the back — and is capped so it never blocks the
 * camera's view of any tile.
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

// Shape of the ring.
const HEIGHT_FRONT = 0.007;
const HEIGHT_BACK = MOUNTAIN_MAX_HEIGHT * 0.97;
/** Distance from the tiles over which the foothills rise to full height. */
const RISE_DISTANCE = 0.03;
/** Typical width of a mountain, in metres. */
const FEATURE_SIZE = 0.06;
/** Clearance kept below every camera→tile sight line. */
const SIGHT_CLEARANCE = 0.002;

export interface MountainFieldOptions {
  boardRadius: number;
  /** Tile-top height the sight lines aim at. */
  tileTopY: number;
  /** Every camera position the game may use (one per screen shape, see fit.ts). */
  cameras: readonly THREE.Vector3[];
  seed?: number;
  /** Peak heights above the valley floor at the front (+z) and back; defaults give low foothills in front. */
  heights?: { front: number; back: number };
}

export interface MountainField {
  /** Absolute surface height (world y) at a point on the plinth top. */
  heightAt(x: number, z: number): number;
  /** Highest the surface may be at (x, z) without blocking any sight line (Infinity if unconstrained). */
  sightCapAt(x: number, z: number): number;
  /** Distance from (x, z) to the nearest tile, 0 on the board. */
  distanceFromBoard(x: number, z: number): number;
}

export function createMountainField(o: MountainFieldOptions): MountainField {
  const outline = boardOutline(o.boardRadius);
  const seed = o.seed ?? 7;
  const { front: heightFront, back: heightBack } = o.heights ?? { front: HEIGHT_FRONT, back: HEIGHT_BACK };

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

  function heightAt(x: number, z: number): number {
    const d = distanceFromBoard(x, z);
    if (d === 0) return PLINTH_TOP_Y;

    // 0 at the front (+z, towards the camera), 1 at the back.
    const back = (1 - z / Math.max(1e-9, Math.hypot(x, z))) / 2;
    const amplitude = THREE.MathUtils.lerp(heightFront, heightBack, THREE.MathUtils.smoothstep(back, 0.12, 0.92));
    const rise = THREE.MathUtils.smoothstep(d, 0, RISE_DISTANCE);
    const k = 1 / FEATURE_SIZE;
    const ridges = ridged2(x * k, z * k, 4, seed);
    const massif = fbm2(x * k * 0.6 + 20, z * k * 0.6 + 20, 2, seed + 2); // broad groups of peaks
    const bumps = fbm2(x * k * 3 + 50, z * k * 3 + 50, 3, seed + 1);
    let h = rise * amplitude * (0.2 + 0.8 * ridges ** 1.3) * (0.6 + 0.8 * massif) + rise * 0.0025 * bumps;

    const cap = sightCapAt(x, z) - SIGHT_CLEARANCE - PLINTH_TOP_Y;
    if (cap < Infinity) h = smoothMin(h, Math.max(0, cap), 0.004);
    return PLINTH_TOP_Y + Math.max(0, Math.min(h, MOUNTAIN_MAX_HEIGHT));
  }

  return { heightAt, sightCapAt, distanceFromBoard };
}
