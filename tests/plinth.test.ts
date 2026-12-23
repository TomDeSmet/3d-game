import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fbm2, rng, valueNoise2 } from '../src/util/noise';
import { PLINTH_TOP_Y, STRATA_HEIGHT, WOOD_HEIGHT, createPlinth } from '../src/board/plinth';
import { TILE_TOP_Y, createBoard } from '../src/board/board';
import { axialToWorld, hexCorners } from '../src/hex/hexMath';

describe('noise', () => {
  it('is deterministic and stays in [0, 1)', () => {
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37;
      const y = i * 0.73;
      const n = fbm2(x, y, 4, 5);
      expect(n).toBe(fbm2(x, y, 4, 5));
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('tiles seamlessly with integer periods (so textures wrap without seams)', () => {
    for (let i = 0; i < 50; i++) {
      const x = i * 0.61;
      const y = i * 0.29;
      expect(valueNoise2(x + 8, y, 3, 8, 0)).toBeCloseTo(valueNoise2(x, y, 3, 8, 0), 12);
      expect(fbm2(x + 4, y + 4, 4, 3, 4, 4)).toBeCloseTo(fbm2(x, y, 4, 3, 4, 4), 12);
    }
  });

  it('seeded rng repeats for the same seed', () => {
    const a = rng(42);
    const b = rng(42);
    for (let i = 0; i < 10; i++) expect(a()).toBe(b());
  });
});

describe('plinth', () => {
  it('stacks wood and strata to the plinth top, with tiles resting on it', () => {
    expect(PLINTH_TOP_Y).toBeCloseTo(WOOD_HEIGHT + STRATA_HEIGHT, 12);
    expect(TILE_TOP_Y).toBeGreaterThan(PLINTH_TOP_Y);
  });

  it('walls face outwards and span from the wood to the terrain surface', () => {
    const plinth = createPlinth({ innerRadius: 0.2 });
    const walls = plinth.group.getObjectByName('plinth-geology') as THREE.Mesh;
    const fringe = plinth.group.getObjectByName('plinth-fringe') as THREE.Mesh;
    fringe.geometry.computeBoundingBox();
    expect(fringe.geometry.boundingBox!.max.y).toBeCloseTo(PLINTH_TOP_Y, 6);
    const pos = walls.geometry.getAttribute('position');
    const normal = walls.geometry.getAttribute('normal');
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getX(i) * normal.getX(i) + pos.getZ(i) * normal.getZ(i)).toBeGreaterThan(0);
      minY = Math.min(minY, pos.getY(i));
      maxY = Math.max(maxY, pos.getY(i));
    }
    expect(minY).toBeCloseTo(WOOD_HEIGHT, 6); // float32 positions
    expect(maxY).toBeCloseTo(fringe.geometry.boundingBox!.min.y, 6); // geology meets the fringe

    // Triangle winding agrees with the normals (front faces point outwards).
    const index = walls.geometry.getIndex()!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let t = 0; t < index.count; t += 3) {
      a.fromBufferAttribute(pos, index.getX(t));
      b.fromBufferAttribute(pos, index.getX(t + 1));
      c.fromBufferAttribute(pos, index.getX(t + 2));
      const faceNormal = b.clone().sub(a).cross(c.clone().sub(a));
      const centre = a.clone().add(b).add(c).divideScalar(3);
      expect(faceNormal.x * centre.x + faceNormal.z * centre.z).toBeGreaterThan(0);
    }
    plinth.dispose();
  });

  it.each([1, 2, 3])('radius %i: every tile corner lies inside the terrain block', (radius) => {
    const board = createBoard(radius);
    const r = board.plinth.terrainRadius;
    const apothem = (r * Math.sqrt(3)) / 2;
    // Plinth hexagon (corners on ±x) edge normals at 30°, 90°, 150°.
    const normals = [30, 90, 150].map((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]);
    for (const tile of board.tiles.values()) {
      const h = tile.userData.hex;
      for (const p of [axialToWorld(h), ...hexCorners(h)]) {
        for (const [nx, nz] of normals) expect(Math.abs(p.x * nx + p.z * nz)).toBeLessThan(apothem);
      }
    }
    expect(board.plinth.woodRadius).toBeGreaterThan(r);
    board.dispose();
  });
});
