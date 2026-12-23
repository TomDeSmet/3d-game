import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2 } from '../util/noise';

/**
 * Triangle subdivisions per side of each of the plinth's six triangular sectors.
 * The strata walls sample each edge with the same count, so wall tops and
 * terrain edges share exactly the same points.
 */
export const TERRAIN_SUBDIVISIONS = 96;
/** World size of one repeat of the terrain detail texture. */
export const TERRAIN_DETAIL_METRES = 0.06;

export type HeightFn = (x: number, z: number) => number;

/** Corner i (0..5) of a flat-edged hexagon with corners on ±x, as (x, z). */
export function plinthCorner(radius: number, i: number): THREE.Vector2 {
  const a = (Math.PI / 3) * i;
  return new THREE.Vector2(radius * Math.cos(a), radius * Math.sin(a));
}

const MEADOW = new THREE.Color('#5f6d34');
const DIRT = new THREE.Color('#7a6d5a');
const ROCK = new THREE.Color('#615c57');
const ROCK_DARK = new THREE.Color('#3b3836');
const SNOW = new THREE.Color('#eef3f8');
const tmp = new THREE.Color();

/**
 * Painted-model colouring by height above the valley floor and steepness
 * (slope = 1 − normal.y: 0 flat, ~0.3 at 45°, ~0.5 at 60°).
 */
export function surfaceColor(x: number, z: number, height: number, slope: number, out: THREE.Color): THREE.Color {
  const h = height - PLINTH_TOP_Y;
  const n = fbm2(x * 70, z * 70, 3, 77);
  out.copy(MEADOW);
  out.lerp(DIRT, THREE.MathUtils.smoothstep(h + (n - 0.5) * 0.006, 0.003, 0.012));
  const rock = THREE.MathUtils.smoothstep(slope + (n - 0.5) * 0.25, 0.28, 0.5);
  out.lerp(tmp.copy(ROCK).lerp(ROCK_DARK, n), rock);
  // Snow settles above the snow line, but slides off steep faces, leaving them bare rock.
  const snowLine = 0.022 + (n - 0.5) * 0.012;
  const snow = THREE.MathUtils.smoothstep(h, snowLine, snowLine + 0.008) * (1 - THREE.MathUtils.smoothstep(slope, 0.3, 0.52));
  return out.lerp(SNOW, snow);
}

/** Slope (1 − normal.y) of a height field by central differences. */
export function slopeAt(heightAt: HeightFn, x: number, z: number, eps = 0.0008): number {
  const dx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
  const dz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
}

/** Hexagonal terrain surface over the whole plinth top, with vertex colours. */
export function buildTerrainGeometry(radius: number, heightAt: HeightFn, subdivisions = TERRAIN_SUBDIVISIONS): THREE.BufferGeometry {
  const n = subdivisions;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let sector = 0; sector < 6; sector++) {
    const a = plinthCorner(radius, sector);
    const b = plinthCorner(radius, sector + 1);
    const base = positions.length / 3;
    const index = (i: number, j: number) => base + (i * (2 * n + 3 - i)) / 2 + j; // row i holds n−i+1 points
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n - i; j++) {
        // Barycentric point: (n−i−j)/n of the centre, ... arranged so i + j = n is the outer edge.
        const u = j / n;
        const w = (n - i - j) / n; // weight of corner a
        const x = w * a.x + u * b.x;
        const z = w * a.y + u * b.y;
        positions.push(x, heightAt(x, z), z);
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        indices.push(index(i, j), index(i, j + 1), index(i + 1, j));
        if (j < n - i - 1) indices.push(index(i, j + 1), index(i + 1, j + 1), index(i + 1, j));
      }
    }
  }

  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry = mergeVertices(geometry, 1e-5); // weld the sectors' shared spokes
  geometry.computeVertexNormals();

  // Make sure the surface faces up (winding depends on corner order).
  const normal = geometry.getAttribute('normal');
  let up = 0;
  for (let i = 0; i < normal.count; i++) up += normal.getY(i);
  if (up < 0) {
    const idx = geometry.getIndex()!;
    for (let t = 0; t < idx.count; t += 3) {
      const tmpIndex = idx.getX(t + 1);
      idx.setX(t + 1, idx.getX(t + 2));
      idx.setX(t + 2, tmpIndex);
    }
    geometry.computeVertexNormals();
  }

  const pos = geometry.getAttribute('position');
  const nrm = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const uvs = new Float32Array(pos.count * 2);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    surfaceColor(x, z, pos.getY(i), 1 - nrm.getY(i), c);
    colors.set([c.r, c.g, c.b], i * 3);
    uvs.set([x / TERRAIN_DETAIL_METRES, z / TERRAIN_DETAIL_METRES], i * 2);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}
