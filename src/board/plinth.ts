import * as THREE from 'three';
import { GEOLOGY_SPAN_METRES, geologyTexture, terrainDetailTexture, walnutTexture } from '../materials/textures';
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
import { PLINTH_TOP_Y, TERRAIN_MARGIN, WOOD_HEIGHT, WOOD_LIP } from './dimensions';

export { PLINTH_TOP_Y, STRATA_HEIGHT, WOOD_HEIGHT } from './dimensions';
export { plinthCorner } from '../terrain/terrainMesh';

/**
 * The diorama's plinth: a bevelled walnut base with a block of "cut-away"
 * terrain on top. The block's side walls show the geology up to the terrain
 * surface, which carries the valley floor (under the tiles) and the mountains.
 *
 * Outline: flat-edged hexagon with corners on ±x and edges facing ±z, matching
 * the board outline (the camera looks at the +z edge).
 */

const BEVEL = 0.0025;
/** Height of the painted surface band along the top of the walls (grass/snow lip). */
const FRINGE_HEIGHT = 0.003;
/** Approximate size of one horizontal texture repeat on the walls, in metres. */
const WALL_REPEAT_METRES = 0.22;
const WALNUT_REPEAT_METRES = 0.3;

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

function scaleUVs(geometry: THREE.BufferGeometry, k: number): THREE.BufferGeometry {
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  uv.needsUpdate = true;
  return geometry;
}

/**
 * Side walls of the terrain block, flat-shaded per hexagon edge, sampled at the
 * same points as the terrain's outer edge so the wall top meets it exactly.
 * Returns the geology wall and the thin painted fringe along its top.
 */
function wallGeometries(
  radius: number,
  heightAt: HeightFn,
  colorAt: ColorFn,
): { geology: THREE.BufferGeometry; fringe: THREE.BufferGeometry } {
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
      geo.uvs.push(u, 0, u, (fringeBottom - WOOD_HEIGHT) / GEOLOGY_SPAN_METRES);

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
  return { geology: build(geo), fringe: build(fr) };
}

function nameplateTexture(text: string): THREE.Texture | null {
  if (typeof document === 'undefined') return null; // tests run without a DOM
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#5a4526';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
  ctx.fillStyle = '#3d2e18';
  ctx.font = '600 46px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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
  title?: string;
}

const SNOW = new THREE.Color('#f3f7fd');

export function createPlinth({
  innerRadius,
  heightAt = () => PLINTH_TOP_Y,
  colorAt = (_x, _z, _h, _s, out) => out.copy(SNOW),
  roughnessAt,
  title = 'Frostpeak Vale',
}: PlinthOptions): Plinth {
  const group = new THREE.Group();
  group.name = 'plinth';
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  const terrainRadius = terrainRadiusFor(innerRadius);
  const woodRadius = woodRadiusFor(innerRadius);

  // Wooden base: extruded hexagon with a rounded bevel.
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
  scaleUVs(woodGeometry, 1 / WALNUT_REPEAT_METRES);
  const wood = new THREE.Mesh(
    woodGeometry,
    own(new THREE.MeshPhysicalMaterial({ map: walnutTexture(), roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.25 })),
  );
  wood.name = 'plinth-wood';

  const detail = terrainDetailTexture();
  const walls = wallGeometries(terrainRadius, heightAt, colorAt);
  const geologyWall = new THREE.Mesh(
    own(walls.geology),
    own(new THREE.MeshStandardMaterial({ map: geologyTexture(), bumpMap: geologyTexture(), bumpScale: 1.5, roughness: 0.95 })),
  );
  geologyWall.name = 'plinth-geology';
  const fringe = new THREE.Mesh(
    own(walls.fringe),
    own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.95 })),
  );
  fringe.name = 'plinth-fringe';

  const terrainMaterial = own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, bumpMap: detail, bumpScale: 1.5, roughness: 1 }));
  useVertexRoughness(terrainMaterial);
  const terrain = new THREE.Mesh(own(buildTerrainGeometry(terrainRadius, heightAt, colorAt, roughnessAt)), terrainMaterial);
  terrain.name = 'terrain';

  for (const m of [wood, geologyWall, fringe, terrain]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // Brass nameplate on the front (+z) face of the wooden base.
  const apothem = (woodRadius * Math.sqrt(3)) / 2;
  const plateTexture = nameplateTexture(title);
  if (plateTexture) own(plateTexture);
  const brass = own(new THREE.MeshStandardMaterial({ color: '#c9a160', metalness: 1, roughness: 0.32 }));
  const engraved = own(new THREE.MeshStandardMaterial({ color: '#c9a160', map: plateTexture, metalness: 1, roughness: 0.32 }));
  const plate = new THREE.Mesh(
    own(new THREE.BoxGeometry(Math.min(0.08, woodRadius * 0.55), WOOD_HEIGHT * 0.5, 0.0008)),
    // Box face order: +x, −x, +y, −y, +z (front, engraved), −z.
    [brass, brass, brass, brass, engraved, brass],
  );
  plate.position.set(0, WOOD_HEIGHT / 2, apothem + 0.0004);
  plate.castShadow = true;
  plate.name = 'nameplate';
  group.add(plate);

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
