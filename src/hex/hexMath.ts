/**
 * Pure hex-grid math (no Three.js). Axial coordinates (q, r), with s = -q - r.
 *
 * Layout: pointy-top tiles on the x/z ground plane. With this orientation the
 * board's edge midpoints lie on the ±z axis, so the camera sits on +z and the
 * near edge is the row r = R.
 */

export interface Hex {
  readonly q: number;
  readonly r: number;
}

export interface Point2 {
  readonly x: number;
  readonly z: number;
}

/** Tile width flat-to-flat in metres (5 cm), which is also the centre-to-centre distance of neighbours. */
export const TILE_ACROSS = 0.05;
/** Centre-to-corner radius of one tile. */
export const HEX_SIZE = TILE_ACROSS / Math.sqrt(3);

const SQRT3 = Math.sqrt(3);

/** Creates a hex, normalising -0 to 0 so keys and equality behave. */
export function hex(q: number, r: number): Hex {
  return { q: q || 0, r: r || 0 };
}

export const DIRECTIONS: readonly Hex[] = [
  hex(1, 0),
  hex(1, -1),
  hex(0, -1),
  hex(-1, 0),
  hex(-1, 1),
  hex(0, 1),
];

export function hexKey(h: Hex): string {
  return `${h.q},${h.r}`;
}

export function hexEquals(a: Hex, b: Hex): boolean {
  return a.q === b.q && a.r === b.r;
}

export function hexDistance(a: Hex, b: Hex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** Board of radius R = R rings around the centre tile. */
export function isOnBoard(h: Hex, radius: number): boolean {
  return Math.max(Math.abs(h.q), Math.abs(h.r), Math.abs(h.q + h.r)) <= radius;
}

export function tileCount(radius: number): number {
  return 3 * radius * (radius + 1) + 1;
}

/** All tiles of a board, ordered far row to near row, left to right. */
export function generateBoard(radius: number): Hex[] {
  const tiles: Hex[] = [];
  for (let r = -radius; r <= radius; r++) {
    const qMin = Math.max(-radius, -radius - r);
    const qMax = Math.min(radius, radius - r);
    for (let q = qMin; q <= qMax; q++) tiles.push(hex(q, r));
  }
  return tiles;
}

/** Adjacent tiles that lie on the board. */
export function neighbors(h: Hex, radius: number): Hex[] {
  return DIRECTIONS.map((d) => hex(h.q + d.q, h.r + d.r)).filter((n) => isOnBoard(n, radius));
}

/** The figure may only step to an adjacent tile inside the board. */
export function isLegalMove(from: Hex, to: Hex, radius: number): boolean {
  return isOnBoard(from, radius) && isOnBoard(to, radius) && hexDistance(from, to) === 1;
}

export function axialToWorld(h: Hex, size = HEX_SIZE): Point2 {
  return {
    x: size * SQRT3 * (h.q + h.r / 2),
    z: size * 1.5 * h.r,
  };
}

/** The tile containing a ground-plane point (may be off the board; check with isOnBoard). */
export function worldToAxial(x: number, z: number, size = HEX_SIZE): Hex {
  const q = ((SQRT3 / 3) * x - z / 3) / size;
  const r = ((2 / 3) * z) / size;
  return cubeRound(q, r);
}

function cubeRound(fq: number, fr: number): Hex {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return hex(q, r);
}

/** The six corners of a pointy-top tile, counter-clockwise starting at the lower-right corner. */
export function hexCorners(h: Hex, size = HEX_SIZE): Point2[] {
  const c = axialToWorld(h, size);
  return Array.from({ length: 6 }, (_, i) => {
    const angle = (Math.PI / 180) * (60 * i - 30);
    return { x: c.x + size * Math.cos(angle), z: c.z + size * Math.sin(angle) };
  });
}

/**
 * The near-edge tile closest to the camera (which sits on +z). The near edge
 * has R+1 tiles; when that is even, the two middle tiles tie and the left one
 * (from the player's view, i.e. smaller x) wins.
 */
export function startTile(radius: number): Hex {
  return hex(-Math.ceil(radius / 2), radius);
}
