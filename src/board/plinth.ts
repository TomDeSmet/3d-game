import * as THREE from 'three';
import { groundTexture, strataTexture, walnutTexture } from '../materials/textures';

/**
 * The diorama's plinth: a bevelled walnut base with a block of "cut-away"
 * terrain on top. The block's side walls show earth strata; its top is open
 * ground on which the tiles (and later the mountain ring) sit.
 *
 * Outline: flat-edged hexagon with corners on ±x and edges facing ±z, matching
 * the board outline (the camera looks at the +z edge).
 */

export const WOOD_HEIGHT = 0.018;
export const STRATA_HEIGHT = 0.032;
export const PLINTH_TOP_Y = WOOD_HEIGHT + STRATA_HEIGHT;
/** Open ground between the outermost tiles and the plinth edge (room for the mountains). */
export const TERRAIN_MARGIN = 0.045;
/** How far the wooden base sticks out beyond the terrain block. */
export const WOOD_LIP = 0.007;
const BEVEL = 0.0025;
/** Wall samples per hexagon edge (lets milestone 6 give the wall a mountain profile). */
const SAMPLES_PER_EDGE = 32;
/** Approximate size of one texture repeat on the walls / ground, in metres. */
const STRATA_REPEAT_METRES = 0.22;
const GROUND_REPEAT_METRES = 0.12;
const WALNUT_REPEAT_METRES = 0.3;

export interface Plinth {
  readonly group: THREE.Group;
  /** Circumradius of the terrain block. */
  readonly terrainRadius: number;
  /** Circumradius of the wooden base, bevel included. */
  readonly woodRadius: number;
  readonly boundsPoints: readonly THREE.Vector3[];
  dispose(): void;
}

/** Corner i (0..5) of a flat-edged hexagon with corners on ±x. */
export function plinthCorner(radius: number, i: number): THREE.Vector2 {
  const a = (Math.PI / 3) * i;
  return new THREE.Vector2(radius * Math.cos(a), radius * Math.sin(a));
}

function hexShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const c = plinthCorner(radius, i);
    // Shape space (x, y) maps to world (x, -z) after rotateX(-π/2); the hexagon is symmetric, so fine.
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
 * Side walls of the terrain block, one flat-shaded quad strip per hexagon edge.
 * u runs along the perimeter (wrapping seamlessly), v from 0 at the bottom to 1 at the top.
 */
function strataWallGeometry(radius: number, bottomY: number, topY: (x: number, z: number) => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const edgeLength = radius; // a regular hexagon's edge equals its circumradius
  const repeats = Math.max(1, Math.round((6 * edgeLength) / STRATA_REPEAT_METRES));
  for (let e = 0; e < 6; e++) {
    const a = plinthCorner(radius, e);
    const b = plinthCorner(radius, e + 1);
    const mid = a.clone().add(b).multiplyScalar(0.5).normalize();
    const start = positions.length / 3;
    for (let s = 0; s <= SAMPLES_PER_EDGE; s++) {
      const t = s / SAMPLES_PER_EDGE;
      const x = THREE.MathUtils.lerp(a.x, b.x, t);
      const z = THREE.MathUtils.lerp(a.y, b.y, t);
      const top = topY(x, z);
      const u = ((e + t) / 6) * repeats;
      positions.push(x, bottomY, z, x, top, z);
      normals.push(mid.x, 0, mid.y, mid.x, 0, mid.y);
      // v is measured in strata heights, so a taller (mountain) wall shows more rock above.
      uvs.push(u, 0, u, (top - bottomY) / STRATA_HEIGHT);
      if (s > 0) {
        const i = start + s * 2;
        // Counter-clockwise when seen from outside.
        indices.push(i - 2, i - 1, i, i - 1, i + 1, i);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  return g;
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

/**
 * @param innerRadius circumradius of the smallest plinth-oriented hexagon that encloses all tiles.
 */
export function createPlinth(innerRadius: number, title = 'Frostpeak Vale'): Plinth {
  const group = new THREE.Group();
  group.name = 'plinth';
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  const terrainRadius = innerRadius + TERRAIN_MARGIN;
  const woodRadius = terrainRadius + WOOD_LIP;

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
    own(
      new THREE.MeshPhysicalMaterial({
        map: walnutTexture(),
        roughness: 0.45,
        clearcoat: 0.6,
        clearcoatRoughness: 0.25,
      }),
    ),
  );
  wood.name = 'plinth-wood';

  // Terrain block: strata walls + flat ground on top (sculpted into mountains in milestone 6).
  const walls = new THREE.Mesh(
    own(strataWallGeometry(terrainRadius, WOOD_HEIGHT, () => PLINTH_TOP_Y)),
    own(new THREE.MeshStandardMaterial({ map: strataTexture(), bumpMap: strataTexture(), bumpScale: 1.5, roughness: 0.95 })),
  );
  walls.name = 'plinth-strata';

  const groundGeometry = own(new THREE.ShapeGeometry(hexShape(terrainRadius)));
  groundGeometry.rotateX(-Math.PI / 2).translate(0, PLINTH_TOP_Y, 0);
  scaleUVs(groundGeometry, 1 / GROUND_REPEAT_METRES);
  const ground = new THREE.Mesh(
    groundGeometry,
    own(new THREE.MeshStandardMaterial({ map: groundTexture(), bumpMap: groundTexture(), bumpScale: 1, roughness: 1 })),
  );
  ground.name = 'plinth-ground';

  for (const m of [wood, walls, ground]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // Brass nameplate on the front (+z) face of the wooden base.
  const apothem = (woodRadius * Math.sqrt(3)) / 2;
  const plateTexture = nameplateTexture(title);
  if (plateTexture) own(plateTexture);
  const plateWidth = Math.min(0.08, woodRadius * 0.55);
  const plate = new THREE.Mesh(
    own(new THREE.BoxGeometry(plateWidth, WOOD_HEIGHT * 0.5, 0.0008)),
    own(
      new THREE.MeshStandardMaterial({
        color: '#c9a160',
        map: plateTexture,
        metalness: 1,
        roughness: 0.32,
      }),
    ),
  );
  plate.position.set(0, WOOD_HEIGHT / 2, apothem + 0.0004);
  plate.castShadow = true;
  plate.name = 'nameplate';
  group.add(plate);

  const boundsPoints: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const c = plinthCorner(woodRadius, i);
    boundsPoints.push(new THREE.Vector3(c.x, 0, c.y), new THREE.Vector3(c.x, PLINTH_TOP_Y, c.y));
  }

  return {
    group,
    terrainRadius,
    woodRadius,
    boundsPoints,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
