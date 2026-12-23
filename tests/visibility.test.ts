import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV, cameraPositionsFor, fitCamera } from '../src/camera/fit';
import { TILE_TOP_Y, createBoard, type Board } from '../src/board/board';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from '../src/board/dimensions';
import { HEX_SIZE, axialToWorld, type Hex } from '../src/hex/hexMath';
import { boardOutline, createMountainField, type MountainField } from '../src/terrain/mountains';

/** Includes shapes between and beyond the ones the terrain cap was computed for. */
const TEST_ASPECTS = [0.25, 0.3, 0.42, 0.5, 0.62, 0.9, 1.2, 1.6, 2.1, 3.0, 3.5];

function camerasFor(board: Board, aspects: readonly number[]): THREE.PerspectiveCamera[] {
  return aspects.map((aspect) => {
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.01, 20);
    fitCamera(camera, board.boundsPoints);
    return camera;
  });
}

/** Points on a tile's top surface the player must be able to see: centre and (inset) corners. */
function tileTargets(h: Hex): THREE.Vector3[] {
  const c = axialToWorld(h);
  const targets = [new THREE.Vector3(c.x, TILE_TOP_Y, c.z)];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    const r = HEX_SIZE * 0.93; // just inside the drawn tile (scale 0.95)
    targets.push(new THREE.Vector3(c.x + r * Math.cos(a), TILE_TOP_Y, c.z + r * Math.sin(a)));
  }
  return targets;
}

/** Marches the sight line and returns the first point where the terrain is above it, or null. */
function firstBlockage(field: MountainField, from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 | null {
  const horizontal = Math.hypot(to.x - from.x, to.z - from.z);
  const steps = Math.ceil(horizontal / 0.0005); // every half millimetre
  const p = new THREE.Vector3();
  for (let i = 1; i < steps; i++) {
    p.lerpVectors(from, to, i / steps);
    if (p.y > PLINTH_TOP_Y + MOUNTAIN_MAX_HEIGHT) continue; // above anything the terrain can reach
    if (field.distanceFromBoard(p.x, p.z) === 0) continue; // over the tiles: flat floor below them
    if (field.heightAt(p.x, p.z) >= p.y) return p.clone();
  }
  return null;
}

describe('mountain ring', () => {
  it.each([1, 2, 3])('radius %i: outline has 6·(2R+1) edges', (radius) => {
    expect(boardOutline(radius)).toHaveLength(6 * (2 * radius + 1));
  });

  it.each([1, 2, 3])('radius %i: flat under the tiles, low at the front, tall at the back, never above the limit', (radius) => {
    const board = createBoard(radius);
    const field = board.mountains;
    const r = board.plinth.terrainRadius;
    const apothem = (r * Math.sqrt(3)) / 2;
    for (const tile of board.tiles.values()) {
      const c = axialToWorld(tile.userData.hex);
      expect(field.heightAt(c.x, c.z)).toBe(PLINTH_TOP_Y);
    }
    // Sample along the front and back edges of the plinth.
    let frontMax = 0;
    let backMax = 0;
    for (let i = -10; i <= 10; i++) {
      const x = (i / 10) * r * 0.5;
      frontMax = Math.max(frontMax, field.heightAt(x, apothem * 0.98) - PLINTH_TOP_Y);
      backMax = Math.max(backMax, field.heightAt(x, -apothem * 0.98) - PLINTH_TOP_Y);
    }
    expect(frontMax).toBeLessThan(0.012);
    expect(backMax).toBeGreaterThan(0.03);
    expect(backMax).toBeLessThanOrEqual(MOUNTAIN_MAX_HEIGHT);
    board.dispose();
  });
});

describe('visibility: nothing blocks the view of any tile', () => {
  it.each([1, 2, 3])('radius %i, every screen shape: all tile points are in clear view (height field)', (radius) => {
    const board = createBoard(radius);
    const blocked: string[] = [];
    for (const [k, camera] of camerasFor(board, TEST_ASPECTS).entries()) {
      for (const tile of board.tiles.values()) {
        for (const target of tileTargets(tile.userData.hex)) {
          const hit = firstBlockage(board.mountains, camera.position, target);
          if (hit) blocked.push(`aspect ${TEST_ASPECTS[k]} tile ${tile.name} at ${hit.toArray().map((v) => v.toFixed(3))}`);
        }
      }
    }
    expect(blocked).toEqual([]);
    board.dispose();
  });

  it.each([1, 3])('radius %i: the rendered terrain mesh doesn’t block the outer tiles either', (radius) => {
    const board = createBoard(radius);
    const raycaster = new THREE.Raycaster();
    const terrain = board.plinth.terrain;
    terrain.updateMatrixWorld(true);
    const blocked: string[] = [];
    for (const camera of camerasFor(board, [0.46, 1.78])) {
      for (const tile of board.tiles.values()) {
        const h: Hex = tile.userData.hex;
        if (Math.max(Math.abs(h.q), Math.abs(h.r), Math.abs(h.q + h.r)) !== radius) continue; // outer ring only
        for (const target of tileTargets(h)) {
          const dir = target.clone().sub(camera.position);
          const distance = dir.length();
          raycaster.set(camera.position, dir.normalize());
          raycaster.far = distance - 0.0005;
          if (raycaster.intersectObject(terrain, false).length > 0) blocked.push(tile.name);
        }
      }
    }
    expect(blocked).toEqual([]);
    board.dispose();
  });

  it.each([1, 3])('radius %i, worst case: maximum-height mountains all round block tiles uncapped, but not once capped', (radius) => {
    const board = createBoard(radius);
    const worst = { front: MOUNTAIN_MAX_HEIGHT, back: MOUNTAIN_MAX_HEIGHT };
    const terrainRadius = board.plinth.terrainRadius;
    const uncapped = createMountainField({ boardRadius: radius, terrainRadius, tileTopY: TILE_TOP_Y, cameras: [], heights: worst });
    const capped = createMountainField({
      boardRadius: radius,
      terrainRadius,
      tileTopY: TILE_TOP_Y,
      cameras: cameraPositionsFor(board.boundsPoints),
      heights: worst,
    });
    let blockedUncapped = 0;
    let blockedCapped = 0;
    for (const camera of camerasFor(board, TEST_ASPECTS)) {
      for (const tile of board.tiles.values()) {
        for (const target of tileTargets(tile.userData.hex)) {
          if (firstBlockage(uncapped, camera.position, target)) blockedUncapped++;
          if (firstBlockage(capped, camera.position, target)) blockedCapped++;
        }
      }
    }
    expect(blockedUncapped).toBeGreaterThan(0); // the test can detect blocked views...
    expect(blockedCapped).toBe(0); // ...and the cap removes every one of them
    board.dispose();
  });
});
