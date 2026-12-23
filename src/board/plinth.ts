import * as THREE from 'three';
import { STONE_PHOTO_ASPECT, stoneTexture, terrainDetailTexture } from '../materials/textures';
import {
  TERRAIN_DETAIL_METRES,
  buildTerrainGeometry,
  plinthCorner,
  slopeAt,
  terrainSubdivisionsFor,
  type ColorFn,
  type HeightFn,
  type ScalarFn,
} from '../terrain/terrainMesh';
import { useVertexRoughness } from '../materials/shaderPatch';
import { useFlowingWater } from '../materials/water';
import { PLINTH_TOP_Y, TERRAIN_MARGIN, WOOD_HEIGHT, WOOD_LIP } from './dimensions';

export { PLINTH_TOP_Y, STRATA_HEIGHT, WOOD_HEIGHT } from './dimensions';
export { plinthCorner } from '../terrain/terrainMesh';

/**
 * The diorama's plinth: a bevelled brass base with a block of terrain on top.
 * The block's side walls are plain grey stone up to the terrain surface, which carries the valley floor (under the tiles) and the mountains.
 *
 * Outline: flat-edged hexagon with corners on ±x and edges facing ±z, matching
 * the board outline (the camera looks at the +z edge).
 */

const BEVEL = 0.0025;
/** Height of the painted surface band along the top of the walls (grass/snow lip). */
const FRINGE_HEIGHT = 0.003;
/** Approximate size of one horizontal texture repeat on the walls, in metres. */
const WALL_REPEAT_METRES = 0.22;

export interface Plinth {
  readonly group: THREE.Group;
  /** Circumradius of the terrain block. */
  readonly terrainRadius: number;
  /** Circumradius of the wooden base, bevel included. */
  readonly woodRadius: number;
  readonly terrain: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  dispose(): void;
}

/** Terrain block circumradius for tiles that fit in a plinth-oriented hexagon of `innerRadius`. */
export function terrainRadiusFor(innerRadius: number): number {
  return innerRadius + TERRAIN_MARGIN;
}

export function woodRadiusFor(innerRadius: number): number {
  return terrainRadiusFor(innerRadius) + WOOD_LIP;
}

function hexShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const c = plinthCorner(radius, i);
    if (i === 0) shape.moveTo(c.x, c.y);
    else shape.lineTo(c.x, c.y);
  }
  shape.closePath();
  return shape;
}

/**
 * Side walls of the terrain block, flat-shaded per hexagon edge, sampled at the
 * same points as the terrain's outer edge so the wall top meets it exactly.
 * Returns the stone wall and the thin painted fringe along its top.
 */
function wallGeometries(
  radius: number,
  heightAt: HeightFn,
  colorAt: ColorFn,
): { stone: THREE.BufferGeometry; fringe: THREE.BufferGeometry } {
  const n = terrainSubdivisionsFor(radius);
  const repeats = Math.max(1, Math.round((6 * radius) / WALL_REPEAT_METRES)); // edge length = circumradius
  const geo = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], indices: [] as number[] };
  const fr = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], colors: [] as number[], indices: [] as number[] };
  const color = new THREE.Color();
  const dark = new THREE.Color();

  for (let e = 0; e < 6; e++) {
    const a = plinthCorner(radius, e);
    const b = plinthCorner(radius, e + 1);
    const out = a.clone().add(b).multiplyScalar(0.5).normalize();
    const geoStart = geo.positions.length / 3;
    const frStart = fr.positions.length / 3;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const x = THREE.MathUtils.lerp(a.x, b.x, t);
      const z = THREE.MathUtils.lerp(a.y, b.y, t);
      const top = heightAt(x, z);
      const fringeBottom = top - FRINGE_HEIGHT;
      const u = ((e + t) / 6) * repeats;

      geo.positions.push(x, WOOD_HEIGHT, z, x, fringeBottom, z);
      geo.normals.push(out.x, 0, out.y, out.x, 0, out.y);
      geo.uvs.push(u, 0, u, ((fringeBottom - WOOD_HEIGHT) * STONE_PHOTO_ASPECT) / WALL_REPEAT_METRES);

      colorAt(x, z, top, slopeAt(heightAt, x, z), color);
      dark.copy(color).multiplyScalar(0.55);
      fr.positions.push(x, fringeBottom, z, x, top, z);
      fr.normals.push(out.x, 0, out.y, out.x, 0, out.y);
      const um = (((e + t) / 6) * 6 * radius) / TERRAIN_DETAIL_METRES;
      fr.uvs.push(um, 0, um, FRINGE_HEIGHT / TERRAIN_DETAIL_METRES);
      fr.colors.push(dark.r, dark.g, dark.b, color.r, color.g, color.b);

      if (s > 0) {
        // Counter-clockwise when seen from outside.
        for (const [list, start] of [
          [geo.indices, geoStart],
          [fr.indices, frStart],
        ] as const) {
          const i = start + s * 2;
          list.push(i - 2, i - 1, i, i - 1, i + 1, i);
        }
      }
    }
  }

  const build = (d: { positions: number[]; normals: number[]; uvs: number[]; indices: number[]; colors?: number[] }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(d.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uvs, 2));
    if (d.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(d.colors, 3));
    g.setIndex(d.indices);
    return g;
  };
  return { stone: build(geo), fringe: build(fr) };
}

export interface PlinthOptions {
  /** Circumradius of the smallest plinth-oriented hexagon that encloses all tiles. */
  innerRadius: number;
  /** Terrain surface height; defaults to a flat valley floor. */
  heightAt?: HeightFn;
  /** Terrain surface colour; defaults to plain snow. */
  colorAt?: ColorFn;
  /** Terrain surface roughness (0 glossy … 1 matte); defaults to matte. */
  roughnessAt?: ScalarFn;
}

const SNOW = new THREE.Color('#f8fbff');

export function createPlinth({
  innerRadius,
  heightAt = () => PLINTH_TOP_Y,
  colorAt = (_x, _z, _h, _s, out) => out.copy(SNOW),
  roughnessAt,
}: PlinthOptions): Plinth {
  const group = new THREE.Group();
  group.name = 'plinth';
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  const terrainRadius = terrainRadiusFor(innerRadius);
  const woodRadius = woodRadiusFor(innerRadius);

  // Brass base: extruded hexagon with a rounded bevel.
  const woodGeometry = own(
    new THREE.ExtrudeGeometry(hexShape(woodRadius - BEVEL), {
      depth: WOOD_HEIGHT - 2 * BEVEL,
      bevelEnabled: true,
      bevelSize: BEVEL,
      bevelThickness: BEVEL,
      bevelSegments: 4,
      curveSegments: 1,
    }),
  );
  woodGeometry.rotateX(-Math.PI / 2).translate(0, BEVEL, 0);
  const wood = new THREE.Mesh(
    woodGeometry,
    own(new THREE.MeshStandardMaterial({ color: '#e0b25a', metalness: 1, roughness: 0.3 })),
  );
  wood.name = 'plinth-wood';

  const detail = terrainDetailTexture();
  const walls = wallGeometries(terrainRadius, heightAt, colorAt);
  const stoneWall = new THREE.Mesh(
    own(walls.stone),
    own(new THREE.MeshStandardMaterial({ map: stoneTexture(), bumpMap: stoneTexture(), bumpScale: 3, roughness: 0.9 })),
  );
  stoneWall.name = 'plinth-stone';
  const fringe = new THREE.Mesh(
    own(walls.fringe),
    own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.95 })),
  );
  fringe.name = 'plinth-fringe';

  const terrainMaterial = own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, bumpMap: detail, bumpScale: 1.5, roughness: 1 }));
  useVertexRoughness(terrainMaterial);
  useFlowingWater(terrainMaterial);
  const terrain = new THREE.Mesh(own(buildTerrainGeometry(terrainRadius, heightAt, colorAt, roughnessAt)), terrainMaterial);
  terrain.name = 'terrain';

  for (const m of [wood, stoneWall, fringe, terrain]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  return {
    group,
    terrainRadius,
    woodRadius,
    terrain,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
