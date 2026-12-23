import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { axialToWorld, generateBoard } from '../hex/hexMath';
import { PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2, hash2, rng } from '../util/noise';
import { slopeAt } from './terrainMesh';
import type { MountainField } from './mountains';

/**
 * Landscape props, instanced (one draw call per kind):
 * - three kinds of snowy conifer (slim spruce, classic pine, broad fir) in
 *   groves on the foothills and small copses on the valley floor;
 * - boulders and flat slabs, in clusters and as single stones.
 * Off the board everything stays under the camera's sight lines; on the board
 * the cell centres (where the figure stands) are kept clear.
 */

export type TreeKind = 'spruce' | 'pine' | 'fir';
export type PropKind = TreeKind | 'boulder' | 'slab';
const TREE_KINDS: readonly TreeKind[] = ['spruce', 'pine', 'fir'];

export interface PropInstance {
  kind: PropKind;
  position: THREE.Vector3;
  scale: number;
  /** Non-uniform scale: [x, y, z]. */
  stretch?: [number, number, number];
  rotationY: number;
  color: THREE.Color;
}

/** Keep this much ground clear around each cell centre for the figure's base. */
const CELL_CLEARANCE = 0.0145;

// --- Geometry -------------------------------------------------------------------

function colorize(g: THREE.BufferGeometry, color: (i: number) => THREE.Color): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = color(i);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** Jitters a cone's rim vertices so tiers look bristly rather than machined. */
function raggedCone(radius: number, height: number, segments: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(radius, height, segments, 1, true).toNonIndexed();
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > -height / 2 + 1e-6) continue; // only the rim
    const key = Math.round(Math.atan2(pos.getZ(i), pos.getX(i)) * 1000);
    const k = 0.8 + 0.4 * hash2(key, seed, 5);
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) - hash2(key, seed, 6) * height * 0.14, pos.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

interface TreeShape {
  tiers: number;
  /** Foliage height, bottom radius and trunk height, metres. */
  height: number;
  radius: number;
  trunk: number;
  /** How quickly the tiers narrow towards the top (higher = more conical). */
  taper: number;
  needles: string;
  snow: number;
}

const TREE_SHAPES: Record<TreeKind, TreeShape> = {
  spruce: { tiers: 7, height: 0.021, radius: 0.0036, trunk: 0.004, taper: 1.0, needles: '#1c4a32', snow: 0.6 },
  pine: { tiers: 5, height: 0.0155, radius: 0.0047, trunk: 0.005, taper: 0.9, needles: '#22542f', snow: 0.55 },
  fir: { tiers: 4, height: 0.012, radius: 0.0058, trunk: 0.0035, taper: 0.75, needles: '#2a5e36', snow: 0.65 },
};

/** A snow-laden miniature conifer, base at y = 0. */
function treeGeometry(shape: TreeShape, seed: number): THREE.BufferGeometry {
  const trunkColor = new THREE.Color('#5e3f27');
  const needles = new THREE.Color(shape.needles);
  const needlesLight = needles.clone().lerp(new THREE.Color('#4f9a56'), 0.35);
  const snow = new THREE.Color('#f6faff');
  const parts: THREE.BufferGeometry[] = [];

  const stem = new THREE.CylinderGeometry(0.0005, 0.0008, shape.trunk, 6, 1, true).toNonIndexed();
  stem.translate(0, shape.trunk / 2, 0);
  parts.push(colorize(stem, () => trunkColor));

  const tierHeight = (shape.height / shape.tiers) * 1.7;
  for (let t = 0; t < shape.tiers; t++) {
    const f = t / shape.tiers;
    const r = shape.radius * (1 - f) ** shape.taper + 0.0007;
    const h = tierHeight * (1 - f * 0.35);
    const y = shape.trunk * 0.55 + f * (shape.height - tierHeight * 0.4);
    const cone = raggedCone(r, h, 10, seed * 31 + t);
    cone.translate(0, y + h / 2, 0);
    const pos = cone.getAttribute('position');
    const c = new THREE.Color();
    parts.push(
      colorize(cone, (i) => {
        const up = THREE.MathUtils.clamp((pos.getY(i) - y) / h, 0, 1); // 0 rim … 1 tip
        c.copy(needles).lerp(needlesLight, up * 0.5);
        // Snow sits on the upper surface of each tier, heaviest near the top of the tree.
        return c.lerp(snow, THREE.MathUtils.smoothstep(up, 0.3, 0.75) * (shape.snow + 0.15 * f));
      }),
    );
  }
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** Height of a tree of the given kind at scale 1. */
function treeHeight(kind: TreeKind): number {
  const s = TREE_SHAPES[kind];
  return s.trunk * 0.55 + s.height + (s.height / s.tiers) * 0.7;
}

/**
 * Irregular faceted stone, unit radius, with snow on its upward-facing facets.
 * `flatten` squashes it vertically before the snow is painted, so slabs get
 * snow caps that match their shape.
 */
function rockGeometry(seed: number, flatten = 1): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1, 1); // already non-indexed
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    const k = 0.78 + 0.4 * hash2(Math.round(v.x * 50) + seed, Math.round(v.y * 50) * 31 + Math.round(v.z * 50), 7);
    pos.setXYZ(i, v.x * k, v.y * k * flatten, v.z * k);
  }
  g.computeVertexNormals(); // flat: one normal per facet
  const rock = new THREE.Color('#66707f');
  const snow = new THREE.Color('#f6faff');
  const normal = g.getAttribute('normal');
  const c = new THREE.Color();
  return colorize(g, (i) => c.copy(rock).lerp(snow, THREE.MathUtils.smoothstep(normal.getY(i), 0.5, 0.75)));
}

let geometries: Record<PropKind, THREE.BufferGeometry> | undefined;
function baseGeometries(): Record<PropKind, THREE.BufferGeometry> {
  return (geometries ??= {
    spruce: treeGeometry(TREE_SHAPES.spruce, 1),
    pine: treeGeometry(TREE_SHAPES.pine, 2),
    fir: treeGeometry(TREE_SHAPES.fir, 3),
    boulder: rockGeometry(0),
    slab: rockGeometry(17, 0.45),
  });
}

// --- Scattering -----------------------------------------------------------------

export interface ScatterOptions {
  boardRadius: number;
  terrainRadius: number;
  field: MountainField;
  seed?: number;
}

/** Deterministic placement of trees and rocks over the landscape. */
export function scatterProps({ boardRadius, terrainRadius, field, seed = 3 }: ScatterOptions): PropInstance[] {
  const random = rng(seed * 977 + boardRadius);
  const cells = generateBoard(boardRadius).map(axialToWorld);
  const apothem = (terrainRadius * Math.sqrt(3)) / 2;
  const out: PropInstance[] = [];
  const tint = (lo: number) => new THREE.Color().setScalar(lo + random() * (1 - lo));
  const randomPoint = () => ({ x: (random() * 2 - 1) * terrainRadius, z: (random() * 2 - 1) * apothem });

  const insidePlinth = (x: number, z: number, margin: number) => {
    for (const deg of [30, 90, 150]) {
      const a = (deg * Math.PI) / 180;
      if (Math.abs(x * Math.cos(a) + z * Math.sin(a)) > apothem - margin) return false;
    }
    return true;
  };
  const clearOfCells = (x: number, z: number) => cells.every((c) => Math.hypot(x - c.x, z - c.z) > CELL_CLEARANCE);
  const clearOf = (x: number, z: number, gap: number) => out.every((p) => Math.hypot(x - p.position.x, z - p.position.z) > gap * 0.5 + p.scale * 0.003);
  /** Off the board, the prop's top must stay under every camera→grid sight line. */
  const visibleOk = (x: number, z: number, top: number, onBoard: boolean) => onBoard || top < field.sightCapAt(x, z, 0.002);
  const nearIce = (x: number, z: number, r: number) =>
    field.iceAt(x, z) > 0.01 || field.iceAt(x + r, z) > 0.01 || field.iceAt(x - r, z) > 0.01 || field.iceAt(x, z + r) > 0.01 || field.iceAt(x, z - r) > 0.01;

  const addTree = (x: number, z: number, scale: number, kind: TreeKind) => {
    const onBoard = field.distanceFromBoard(x, z) === 0;
    if (!insidePlinth(x, z, 0.005) || (onBoard && !clearOfCells(x, z)) || nearIce(x, z, 0.003)) return false;
    if (slopeAt(field.heightAt, x, z) > 0.25) return false;
    const y = field.heightAt(x, z);
    if (!visibleOk(x, z, y + treeHeight(kind) * scale, onBoard) || !clearOf(x, z, 0.007 * scale)) return false;
    const w = 0.85 + random() * 0.3;
    out.push({ kind, position: new THREE.Vector3(x, y - 0.0004, z), scale, stretch: [w, 1, w], rotationY: random() * Math.PI * 2, color: tint(0.82) });
    return true;
  };
  /** Mostly spruce up high and in dense groves, firs lower down, pines everywhere. */
  const pickTree = (x: number, z: number): TreeKind => {
    const n = fbm2(x * 50 + 9, z * 50, 2, seed + 41) + (field.heightAt(x, z) - PLINTH_TOP_Y) * 12;
    return n > 0.62 ? 'spruce' : n < 0.42 ? 'fir' : TREE_KINDS[Math.floor(random() * 3)];
  };

  // Foothill groves all around the valley (sight lines keep the camera's view open).
  const groveTarget = 50 + boardRadius * 35;
  for (let tries = 0, n = 0; tries < groveTarget * 50 && n < groveTarget; tries++) {
    const { x, z } = randomPoint();
    const d = field.distanceFromBoard(x, z);
    if (d < 0.003 || d > 0.045 || fbm2(x * 32, z * 32, 2, seed + 40) < 0.45) continue;
    if (field.heightAt(x, z) - PLINTH_TOP_Y > 0.03) continue;
    if (addTree(x, z, 0.5 + random() * 0.6, pickTree(x, z))) n++;
  }

  // Small copses on the valley floor, between the cells.
  const copseTarget = Math.round(generateBoard(boardRadius).length * 1.1);
  for (let tries = 0, n = 0; tries < copseTarget * 60 && n < copseTarget; tries++) {
    const { x, z } = randomPoint();
    if (field.distanceFromBoard(x, z) > 0 || fbm2(x * 40 + 3, z * 40, 2, seed + 42) < 0.56) continue;
    if (addTree(x, z, 0.35 + random() * 0.35, pickTree(x, z))) n++;
  }

  // Rocks: clusters (outcrops, often on hilltops and at the foot of slopes) plus single stones.
  const addRock = (x: number, z: number, size: number) => {
    const onBoard = field.distanceFromBoard(x, z) === 0;
    if (!insidePlinth(x, z, 0.003) || (onBoard && !clearOfCells(x, z)) || field.iceAt(x, z) > 0.01) return false;
    if (slopeAt(field.heightAt, x, z) > 0.35) return false;
    const slab = random() < 0.35;
    const stretch: [number, number, number] = slab
      ? [1 + random() * 0.5, 0.8 + random() * 0.4, 0.8 + random() * 0.4]
      : [0.8 + random() * 0.5, 0.55 + random() * 0.4, 0.8 + random() * 0.5];
    const y = field.heightAt(x, z);
    if (!visibleOk(x, z, y + size * stretch[1], onBoard) || !clearOf(x, z, size * 1.5)) return false;
    out.push({ kind: slab ? 'slab' : 'boulder', position: new THREE.Vector3(x, y, z), scale: size, stretch, rotationY: random() * Math.PI * 2, color: tint(0.8) });
    return true;
  };
  const clusterTarget = 8 + boardRadius * 7;
  // Every other hill gets an outcrop on its crown; the rest of the clusters land anywhere.
  const crowns = field.hills.filter((_, i) => i % 2 === 0);
  for (let tries = 0, n = 0; tries < clusterTarget * 40 && n < clusterTarget; tries++) {
    const crown = crowns[tries]; // each crown gets one attempt, then random spots
    const { x, z } = crown
      ? { x: crown.x + (random() - 0.5) * crown.r * 0.4, z: crown.z + (random() - 0.5) * crown.r * 0.4 }
      : randomPoint();
    if (field.distanceFromBoard(x, z) > 0.035) continue;
    const big = 0.0015 + random() * 0.0015;
    if (!addRock(x, z, big)) continue;
    n++;
    const members = 2 + Math.floor(random() * 5);
    for (let m = 0; m < members; m++) {
      const a = random() * Math.PI * 2;
      const r = big * (1.4 + random() * 2.2);
      addRock(x + r * Math.cos(a), z + r * Math.sin(a), big * (0.3 + random() * 0.6));
    }
  }
  const stoneTarget = 25 + boardRadius * 20;
  for (let tries = 0, n = 0; tries < stoneTarget * 30 && n < stoneTarget; tries++) {
    const { x, z } = randomPoint();
    if (field.distanceFromBoard(x, z) > 0.035) continue;
    if (addRock(x, z, 0.0005 + random() * 0.0012)) n++;
  }
  return out;
}

// --- Meshes ---------------------------------------------------------------------

export interface PropMeshes {
  readonly group: THREE.Group;
  dispose(): void;
}

export function createPropMeshes(props: readonly PropInstance[]): PropMeshes {
  const group = new THREE.Group();
  group.name = 'props';
  const geos = baseGeometries();
  const treeMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const rockMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const kind of Object.keys(geos) as PropKind[]) {
    const list = props.filter((x) => x.kind === kind);
    if (list.length === 0) continue;
    const isRock = kind === 'boulder' || kind === 'slab';
    const mesh = new THREE.InstancedMesh(geos[kind], isRock ? rockMaterial : treeMaterial, list.length);
    mesh.name = `props-${kind}`;
    list.forEach((prop, i) => {
      q.setFromAxisAngle(up, prop.rotationY);
      const [sx, sy, sz] = prop.stretch ?? [1, 1, 1];
      s.set(prop.scale * sx, prop.scale * sy, prop.scale * sz);
      p.copy(prop.position);
      if (isRock) p.y += prop.scale * sy * 0.25; // half-buried in the snow
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, prop.color);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  return {
    group,
    dispose() {
      group.removeFromParent();
      treeMaterial.dispose();
      rockMaterial.dispose();
      for (const child of group.children) (child as THREE.InstancedMesh).dispose();
    },
  };
}
