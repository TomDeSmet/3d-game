import { describe, expect, it } from 'vitest';
import {
  HEX_SIZE,
  TILE_ACROSS,
  axialToWorld,
  generateBoard,
  hex,
  hexCorners,
  hexDistance,
  hexKey,
  isLegalMove,
  isOnBoard,
  neighbors,
  startTile,
  tileCount,
  worldToAxial,
  type Hex,
} from '../src/hex/hexMath';

const RADII = [1, 2, 3] as const;

describe('board generation', () => {
  it.each([
    [1, 7],
    [2, 19],
    [3, 37],
  ])('radius %i has %i tiles', (radius, count) => {
    const board = generateBoard(radius);
    expect(tileCount(radius)).toBe(count);
    expect(board).toHaveLength(count);
    expect(new Set(board.map(hexKey)).size).toBe(count);
    expect(board.every((h) => isOnBoard(h, radius))).toBe(true);
  });

  it('includes the centre and excludes tiles just outside', () => {
    expect(isOnBoard(hex(0, 0), 1)).toBe(true);
    expect(isOnBoard(hex(2, 0), 1)).toBe(false);
    expect(isOnBoard(hex(1, 1), 1)).toBe(false); // s = -2
  });
});

describe('neighbours and moves', () => {
  it('the centre tile has 6 neighbours, all one step away', () => {
    const ns = neighbors(hex(0, 0), 3);
    expect(ns).toHaveLength(6);
    expect(ns.every((n) => hexDistance(n, hex(0, 0)) === 1)).toBe(true);
  });

  it.each(RADII)('radius %i: corners have 3 neighbours, other edge tiles 4', (radius) => {
    for (const h of generateBoard(radius)) {
      const ring = hexDistance(h, hex(0, 0));
      if (ring < radius) {
        expect(neighbors(h, radius)).toHaveLength(6);
        continue;
      }
      const isCorner = [h.q, h.r, -h.q - h.r].filter((c) => Math.abs(c) === radius).length === 2;
      expect(neighbors(h, radius)).toHaveLength(isCorner ? 3 : 4);
    }
  });

  it('only allows single steps inside the board', () => {
    expect(isLegalMove(hex(0, 0), hex(1, 0), 1)).toBe(true);
    expect(isLegalMove(hex(0, 0), hex(0, 0), 1)).toBe(false); // no move
    expect(isLegalMove(hex(-1, 0), hex(1, 0), 1)).toBe(false); // two steps
    expect(isLegalMove(hex(1, 0), hex(2, 0), 1)).toBe(false); // off board
    expect(isLegalMove(hex(0, 1), hex(-1, 2), 3)).toBe(true);
  });
});

describe('world conversion', () => {
  it('neighbouring tile centres are exactly one tile width apart', () => {
    const a = axialToWorld(hex(0, 0));
    for (const n of neighbors(hex(0, 0), 1)) {
      const b = axialToWorld(n);
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(TILE_ACROSS, 12);
    }
  });

  it.each(RADII)('radius %i: every tile centre maps back to its own tile', (radius) => {
    for (const h of generateBoard(radius)) {
      const p = axialToWorld(h);
      expect(worldToAxial(p.x, p.z)).toEqual(h);
    }
  });

  it('points anywhere inside a tile map to that tile', () => {
    const inner = (HEX_SIZE * Math.sqrt(3)) / 2; // inscribed circle radius
    const h = hex(-1, 2);
    const c = axialToWorld(h);
    for (let i = 0; i < 36; i++) {
      const angle = (i / 36) * Math.PI * 2;
      const d = inner * 0.98;
      expect(worldToAxial(c.x + d * Math.cos(angle), c.z + d * Math.sin(angle))).toEqual(h);
    }
  });

  it('tile corners sit exactly HEX_SIZE from the centre', () => {
    const h = hex(2, -1);
    const c = axialToWorld(h);
    const corners = hexCorners(h);
    expect(corners).toHaveLength(6);
    for (const p of corners) expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeCloseTo(HEX_SIZE, 12);
  });

  it('the near edge (r = R) is the row closest to +z', () => {
    const board = generateBoard(3);
    const maxZ = Math.max(...board.map((h) => axialToWorld(h).z));
    const nearRow = board.filter((h) => axialToWorld(h).z === maxZ);
    expect(nearRow.every((h) => h.r === 3)).toBe(true);
    expect(nearRow).toHaveLength(4);
  });
});

describe('start tile', () => {
  /** Camera 45° above the board, on +z, at a realistic tabletop distance. */
  function closestToCamera(radius: number, distance: number): Hex[] {
    const camY = distance * Math.SQRT1_2;
    const camZ = distance * Math.SQRT1_2;
    const dist = (h: Hex) => {
      const p = axialToWorld(h);
      return Math.hypot(p.x, camY, p.z - camZ);
    };
    const board = generateBoard(radius);
    const best = Math.min(...board.map(dist));
    return board.filter((h) => Math.abs(dist(h) - best) < 1e-12);
  }

  it.each(RADII)('radius %i: start tile is on the near edge and closest to the camera', (radius) => {
    const start = startTile(radius);
    expect(isOnBoard(start, radius)).toBe(true);
    expect(start.r).toBe(radius);
    for (const distance of [0.3, 0.6, 1.2]) {
      const closest = closestToCamera(radius, distance);
      expect(closest).toContainEqual(start);
      // Tie-break: the left-most (smallest x) of the tied tiles.
      const leftmost = closest.reduce((a, b) => (axialToWorld(a).x <= axialToWorld(b).x ? a : b));
      expect(start).toEqual(leftmost);
    }
  });

  it('even near edges tie (radius 1 and 3), the odd one has a unique middle (radius 2)', () => {
    expect(closestToCamera(1, 0.6)).toHaveLength(2);
    expect(closestToCamera(2, 0.6)).toHaveLength(1);
    expect(closestToCamera(3, 0.6)).toHaveLength(2);
  });
});
