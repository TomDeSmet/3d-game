import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV, cameraPositionsFor, fitCamera } from '../src/camera/fit';
import { createBoard, type Board } from '../src/board/board';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from '../src/board/dimensions';
import { HEX_SIZE, axialToWorld, isOnBoard, worldToAxial, type Hex } from '../src/hex/hexMath';
import { VALLEY_BASE, boardOutline, createMountainField, type MountainField } from '../src/terrain/mountains';

/** Includes shapes between and beyond the ones the terrain cap was computed for. */
const TEST_ASPECTS = [0.25, 0.3, 0.42, 0.5, 0.62, 0.9, 1.2, 1.6, 2.1, 3.0, 3.5];

function camerasFor(board: Board, aspects: readonly number[]): THREE.PerspectiveCamera[] {
  return aspects.map((aspect) => {
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.01, 20);
    fitCamera(camera, board.boundsPoints);
    return camera;
  });
}

/** Points of a cell the player must be able to see, on the snow: centre and (inset) corners. */
function cellTargets(h: Hex, field: MountainField): THREE.Vector3[] {
  const c = axialToWorld(h);
  const points = [{ x: c.x, z: c.z }];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    const r = HEX_SIZE * 0.95;
    points.push({ x: c.x + r * Math.cos(a), z: c.z + r * Math.sin(a) });
  }
  return points.map((p) => new THREE.Vector3(p.x, field.heightAt(p.x, p.z), p.z));
}

/**
 * Marches the sight line and returns the first point where the terrain is above it,
 * or null. The last half millimetre before the target is skipped (that's the target).
 */
function firstBlockage(field: MountainField, from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 | null {
  const horizontal = Math.hypot(to.x - from.x, to.z - from.z);
  const steps = Math.ceil(horizontal / 0.0005);
  const p = new THREE.Vector3();
  for (let i = 1; i < steps - 1; i++) {
    p.lerpVectors(from, to, i / steps);
    if (p.y > PLINTH_TOP_Y + MOUNTAIN_MAX_HEIGHT) continue; // above anything the terrain can reach
    if (field.heightAt(p.x, p.z) >= p.y) return p.clone();
  }
  return null;
}

describe('winter landscape', () => {
  it.each([1, 2, 3])('radius %i: outline has 6·(2R+1) edges', (radius) => {
    expect(boardOutline(radius)).toHaveLength(6 * (2 * radius + 1));
  });

  it.each([1, 2, 3])('radius %i: gentle snow over the grid, low at the front, tall peaks at the back', (radius) => {
    const board = createBoard(radius);
    const field = board.mountains;
    // The valley under the grid is snow a few millimetres deep, rising into low hills here and there.
    for (const h of board.cells) {
      const c = axialToWorld(h);
      const y = field.heightAt(c.x, c.z) - PLINTH_TOP_Y;
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(VALLEY_BASE + 0.008);
    }
    const r = board.plinth.terrainRadius;
    const apothem = (r * Math.sqrt(3)) / 2;
    let frontMax = 0;
    let backMax = 0;
    for (let i = -10; i <= 10; i++) {
      const x = (i / 10) * r * 0.5;
      frontMax = Math.max(frontMax, field.heightAt(x, apothem * 0.98) - PLINTH_TOP_Y);
      backMax = Math.max(backMax, field.heightAt(x, -apothem * 0.98) - PLINTH_TOP_Y);
    }
    expect(frontMax).toBeLessThan(0.016);
    expect(backMax).toBeGreaterThan(0.03);
    expect(backMax).toBeLessThanOrEqual(MOUNTAIN_MAX_HEIGHT);
    board.dispose();
  });

  it('has a frozen stream crossing the valley', () => {
    const board = createBoard(3);
    let iceOnBoard = 0;
    for (let x = -0.15; x <= 0.15; x += 0.002) {
      for (let z = -0.15; z <= 0.15; z += 0.002) {
        if (isOnBoard(worldToAxial(x, z), 3) && board.mountains.iceAt(x, z) > 0.9) iceOnBoard++;
      }
    }
    expect(iceOnBoard).toBeGreaterThan(20);
    expect(board.mountains.roughnessAt(0, 0.2)).toBeGreaterThan(0.5); // snow is matte…
    board.dispose();
  });
});

describe('visibility: nothing blocks the view of any grid cell', () => {
  it.each([1, 2, 3])('radius %i, every screen shape: all cell points are in clear view (height field)', (radius) => {
    const board = createBoard(radius);
    const blocked: string[] = [];
    for (const [k, camera] of camerasFor(board, TEST_ASPECTS).entries()) {
      for (const h of board.cells) {
        for (const target of cellTargets(h, board.mountains)) {
          const hit = firstBlockage(board.mountains, camera.position, target);
          if (hit) blocked.push(`aspect ${TEST_ASPECTS[k]} cell ${h.q},${h.r} at ${hit.toArray().map((v) => v.toFixed(3))}`);
        }
      }
    }
    expect(blocked).toEqual([]);
    board.dispose();
  });

  it.each([1, 3])('radius %i: the rendered terrain mesh doesn’t block the outer cells either', (radius) => {
    const board = createBoard(radius);
    const raycaster = new THREE.Raycaster();
    const terrain = board.plinth.terrain;
    terrain.updateMatrixWorld(true);
    const blocked: string[] = [];
    for (const camera of camerasFor(board, [0.46, 1.78])) {
      for (const h of board.cells) {
        if (Math.max(Math.abs(h.q), Math.abs(h.r), Math.abs(h.q + h.r)) !== radius) continue; // outer ring only
        for (const target of cellTargets(h, board.mountains)) {
          const dir = target.clone().sub(camera.position);
          const distance = dir.length();
          raycaster.set(camera.position, dir.normalize());
          raycaster.far = distance - 0.001;
          if (raycaster.intersectObject(terrain, false).length > 0) blocked.push(`${h.q},${h.r}`);
        }
      }
    }
    expect(blocked).toEqual([]);
    board.dispose();
  });

  it.each([1, 3])('radius %i, worst case: maximum-height mountains all round block cells uncapped, but not once capped', (radius) => {
    const board = createBoard(radius);
    const worst = { front: MOUNTAIN_MAX_HEIGHT, back: MOUNTAIN_MAX_HEIGHT };
    const terrainRadius = board.plinth.terrainRadius;
    const uncapped = createMountainField({ boardRadius: radius, terrainRadius, cameras: [], heights: worst });
    const capped = createMountainField({ boardRadius: radius, terrainRadius, cameras: cameraPositionsFor(board.boundsPoints), heights: worst });
    let blockedUncapped = 0;
    let blockedCapped = 0;
    for (const camera of camerasFor(board, TEST_ASPECTS)) {
      for (const h of board.cells) {
        for (const target of cellTargets(h, capped)) {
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
