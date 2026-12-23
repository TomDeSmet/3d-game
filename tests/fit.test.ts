import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ELEVATION_DEG, FRAME_MARGIN, fitCamera, placeCamera, pointsFit } from '../src/camera/fit';
import { createBoard } from '../src/board/board';

const ASPECTS = { landscape: 16 / 9, square: 1, portrait: 9 / 19.5 };

function cameraWithAspect(aspect: number): THREE.PerspectiveCamera {
  return new THREE.PerspectiveCamera(35, aspect, 0.01, 20);
}

describe('fitCamera', () => {
  for (const [name, aspect] of Object.entries(ASPECTS)) {
    for (const radius of [1, 2, 3]) {
      it(`${name}, radius ${radius}: whole board fits, and the fit is tight`, () => {
        const camera = cameraWithAspect(aspect);
        const board = createBoard(radius);
        const distance = fitCamera(camera, board.boundsPoints);

        expect(pointsFit(camera, board.boundsPoints)).toBe(true);
        // 2 mm closer and something would be cut off (or squeezed into the margin).
        placeCamera(camera, new THREE.Vector3(), distance - 0.002);
        expect(pointsFit(camera, board.boundsPoints)).toBe(false);
        board.dispose();
      });
    }
  }

  it('keeps the camera at exactly 45° above the near (+z) side, looking at the centre', () => {
    const camera = cameraWithAspect(1);
    const board = createBoard(2);
    fitCamera(camera, board.boundsPoints);
    const { x, y, z } = camera.position;
    expect(x).toBeCloseTo(0, 12);
    expect(z).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(y, z))).toBeCloseTo(CAMERA_ELEVATION_DEG, 9);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    expect(forward.dot(camera.position.clone().normalize())).toBeCloseTo(-1, 9);
    board.dispose();
  });

  it('portrait screens need the camera further away than landscape', () => {
    const board = createBoard(3);
    const landscape = fitCamera(cameraWithAspect(ASPECTS.landscape), board.boundsPoints);
    const portrait = fitCamera(cameraWithAspect(ASPECTS.portrait), board.boundsPoints);
    expect(portrait).toBeGreaterThan(landscape);
    board.dispose();
  });

  it('bigger boards push the camera back', () => {
    const camera = cameraWithAspect(1);
    const distances = [1, 2, 3].map((r) => {
      const board = createBoard(r);
      const d = fitCamera(camera, board.boundsPoints);
      board.dispose();
      return d;
    });
    expect(distances[0]).toBeLessThan(distances[1]);
    expect(distances[1]).toBeLessThan(distances[2]);
  });

  it('respects the frame margin', () => {
    expect(FRAME_MARGIN).toBeGreaterThan(0);
    const camera = cameraWithAspect(1);
    const points = [new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(-0.1, 0, 0)];
    fitCamera(camera, points);
    const ndc = points[0].clone().project(camera);
    expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1 - FRAME_MARGIN);
    expect(Math.abs(ndc.x)).toBeGreaterThan(1 - FRAME_MARGIN - 0.01);
  });
});

describe('board', () => {
  it.each([
    [1, 7],
    [2, 19],
    [3, 37],
  ])('radius %i builds %i tile meshes, each sitting inside the base outline', (radius, count) => {
    const board = createBoard(radius);
    expect(board.tiles.size).toBe(count);
    const baseRadius = Math.max(...board.boundsPoints.map((p) => Math.hypot(p.x, p.z)));
    for (const tile of board.tiles.values()) {
      expect(Math.hypot(tile.position.x, tile.position.z)).toBeLessThan(baseRadius);
    }
    board.dispose();
  });
});
