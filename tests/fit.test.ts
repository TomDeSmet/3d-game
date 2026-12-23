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
        const { distance, target } = fitCamera(camera, board.boundsPoints);

        expect(pointsFit(camera, board.boundsPoints)).toBe(true);
        // 2 mm closer and something would be cut off (or squeezed into the margin).
        placeCamera(camera, target, distance - 0.002);
        expect(pointsFit(camera, board.boundsPoints)).toBe(false);
        board.dispose();
      });
    }
  }

  it.each(Object.entries(ASPECTS))('%s: camera looks down at exactly 45° from the near (+z) side, centred left-right', (_, aspect) => {
    const camera = cameraWithAspect(aspect);
    const board = createBoard(2);
    fitCamera(camera, board.boundsPoints);
    expect(camera.position.x).toBeCloseTo(0, 12);
    expect(camera.position.z).toBeGreaterThan(0);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    expect(forward.x).toBeCloseTo(0, 12);
    expect(THREE.MathUtils.radToDeg(Math.asin(-forward.y))).toBeCloseTo(CAMERA_ELEVATION_DEG, 9);
    expect(forward.z).toBeLessThan(0);
    board.dispose();
  });

  it.each(Object.entries(ASPECTS))('%s: the model is vertically centred on screen', (_, aspect) => {
    const camera = cameraWithAspect(aspect);
    const board = createBoard(3);
    fitCamera(camera, board.boundsPoints);
    const ys = board.boundsPoints.map((p) => p.clone().project(camera).y);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(0, 2);
    board.dispose();
  });

  it('portrait screens need the camera further away than landscape', () => {
    const board = createBoard(3);
    const landscape = fitCamera(cameraWithAspect(ASPECTS.landscape), board.boundsPoints).distance;
    const portrait = fitCamera(cameraWithAspect(ASPECTS.portrait), board.boundsPoints).distance;
    expect(portrait).toBeGreaterThan(landscape);
    board.dispose();
  });

  it('bigger boards push the camera back', () => {
    const camera = cameraWithAspect(1);
    const distances = [1, 2, 3].map((r) => {
      const board = createBoard(r);
      const d = fitCamera(camera, board.boundsPoints).distance;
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
  ])('radius %i has %i cells, each centred on the snow inside the base outline', (radius, count) => {
    const board = createBoard(radius);
    expect(board.cells).toHaveLength(count);
    const baseRadius = Math.max(...board.boundsPoints.map((p) => Math.hypot(p.x, p.z)));
    for (const h of board.cells) {
      const c = board.cellCentre(h);
      expect(Math.hypot(c.x, c.z)).toBeLessThan(baseRadius);
      expect(c.y).toBeLessThanOrEqual(board.surfaceAt(c.x, c.z)); // settled into the snow
      expect(c.y).toBeGreaterThan(board.surfaceAt(c.x, c.z) - 0.004);
    }
    board.dispose();
  });
});
