import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { axialToWorld, generateBoard } from '../hex/hexMath';
import { PLINTH_TOP_Y } from '../board/dimensions';
import { fbm2, hash2, rng } from '../util/noise';
import { slopeAt } from './terrainMesh';
import type { MountainField } from './mountains';

/**
 * Landscape props: snowy miniature pines in groves on the side and back
 * foothills, and snow-capped boulders scattered over the valley. Instanced,
 * one draw call per kind. Nothing is placed where it would block the camera's
 * view of the grid, and the cell centres (where the figure stands) stay clear.
 */

export type PropKind = 'pine' | 'rock';

export interface PropInstance {
  kind: PropKind;
  position: THREE.Vector3;
  scale: number;
  /** Non-uniform squash for rocks: [x, y, z]. */
  stretch?: [number, number, number];
  rotationY: number;
  color: THREE.Color;
}

/** Height of a pine at scale 1, metres. */
export const PINE_HEIGHT = 0.0184;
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
    const k = 0.82 + 0.36 * hash2(key, seed, 5);
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) - hash2(key, seed, 6) * height * 0.12, pos.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

/** A snow-laden miniature pine, base at y = 0. */
function pineGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.Color('#4a3526');
  const needles = new THREE.Color('#1f3326');
  const needlesLight = new THREE.Color('#2b4331');
  const snow = new THREE.Color('#e9eff5');
  const parts: THREE.BufferGeometry[] = [];

  const stem = new THREE.CylinderGeometry(0.00055, 0.0008, 0.005, 6, 1, true).toNonIndexed();
  stem.translate(0, 0.0025, 0);
  parts.push(colorize(stem, () => trunk));

  const tiers: [number, number, number][] = [
    // radius, height, base y
    [0.0047, 0.0072, 0.0028],
    [0.0039, 0.0064, 0.0062],
    [0.003, 0.0056, 0.0094],
    [0.002, 0.0048, 0.0123],
    [0.0011, 0.0036, 0.0148],
  ];
  tiers.forEach(([r, h, y], t) => {
    const cone = raggedCone(r, h, 10, t);
    cone.translate(0, y + h / 2, 0);
    const pos = cone.getAttribute('position');
    const c = new THREE.Color();
    parts.push(
      colorize(cone, (i) => {
        const up = THREE.MathUtils.clamp((pos.getY(i) - y) / h, 0, 1); // 0 rim … 1 tip
        c.copy(needles).lerp(needlesLight, up * 0.5);
        // Snow sits on the upper surface of each tier, heaviest near the top of the tree.
        return c.lerp(snow, THREE.MathUtils.smoothstep(up, 0.3, 0.75) * (0.55 + 0.1 * t));
      }),
    );
  });
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** Irregular faceted boulder, unit radius, with snow on its upward-facing facets. */
function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1, 1); // already non-indexed
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    const k = 0.8 + 0.35 * hash2(Math.round(v.x * 50), Math.round(v.y * 50) * 31 + Math.round(v.z * 50), 7);
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeVertexNormals(); // flat: one normal per facet
  const rock = new THREE.Color('#62656b');
  const snow = new THREE.Color('#eef3f9');
  const normal = g.getAttribute('normal');
  const c = new THREE.Color();
  return colorize(g, (i) => c.copy(rock).lerp(snow, THREE.MathUtils.smoothstep(normal.getY(i), 0.45, 0.7)));
}

let geometries: Record<PropKind, THREE.BufferGeometry> | undefined;
function baseGeometries(): Record<PropKind, THREE.BufferGeometry> {
  return (geometries ??= { pine: pineGeometry(), rock: rockGeometry() });
}

// --- Scattering -----------------------------------------------------------------

export interface ScatterOptions {
  boardRadius: number;
  terrainRadius: number;
  field: MountainField;
  seed?: number;
}

/** Deterministic placement of pines and boulders over the landscape. */
export function scatterProps({ boardRadius, terrainRadius, field, seed = 3 }: ScatterOptions): PropInstance[] {
  const random = rng(seed * 977 + boardRadius);
  const cells = generateBoard(boardRadius).map(axialToWorld);
  const apothem = (terrainRadius * Math.sqrt(3)) / 2;
  const out: PropInstance[] = [];
  const tint = (k: number) => new THREE.Color().setScalar(k);

  const insidePlinth = (x: number, z: number, margin: number) => {
    for (const deg of [30, 90, 150]) {
      const a = (deg * Math.PI) / 180;
      if (Math.abs(x * Math.cos(a) + z * Math.sin(a)) > apothem - margin) return false;
    }
    return true;
  };
  const clearOfCells = (x: number, z: number) => cells.every((c) => Math.hypot(x - c.x, z - c.z) > CELL_CLEARANCE);
  const clearOf = (x: number, z: number, gap: number) => out.every((p) => Math.hypot(x - p.position.x, z - p.position.z) > gap);
  /** The prop's top must stay under every camera→grid sight line. */
  const belowSightLines = (x: number, z: number, top: number) => top < field.sightCapAt(x, z, 0.002);

  // Pines: groves on gentle foothill slopes at the sides and back.
  const pineTarget = 26 + boardRadius * 14;
  for (let tries = 0; tries < pineTarget * 40 && out.length < pineTarget; tries++) {
    const x = (random() * 2 - 1) * terrainRadius;
    const z = (random() * 2 - 1) * apothem;
    if (!insidePlinth(x, z, 0.006)) continue;
    const d = field.distanceFromBoard(x, z);
    if (d < 0.004 || d > 0.04) continue;
    const back = (1 - z / Math.max(1e-9, Math.hypot(x, z))) / 2;
    if (back < 0.3) continue; // keep the camera side open
    if (fbm2(x * 35, z * 35, 2, seed + 40) < 0.5) continue; // groves, not an even spread
    const y = field.heightAt(x, z);
    if (y - PLINTH_TOP_Y > 0.022 || slopeAt(field.heightAt, x, z) > 0.18 || field.iceAt(x, z) > 0.01) continue;
    const scale = 0.55 + random() * 0.55;
    if (!belowSightLines(x, z, y + PINE_HEIGHT * scale) || !clearOf(x, z, 0.0045 * scale + 0.002)) continue;
    out.push({ kind: 'pine', position: new THREE.Vector3(x, y - 0.0004, z), scale, rotationY: random() * Math.PI * 2, color: tint(0.88 + random() * 0.12) });
  }

  // Boulders: a few on the valley floor between cells, more at the foot of the slopes.
  const rockTarget = 20 + boardRadius * 22;
  for (let tries = 0, placed = 0; tries < rockTarget * 40 && placed < rockTarget; tries++) {
    const x = (random() * 2 - 1) * terrainRadius;
    const z = (random() * 2 - 1) * apothem;
    if (!insidePlinth(x, z, 0.003)) continue;
    const d = field.distanceFromBoard(x, z);
    if (d === 0 ? random() > 0.35 || !clearOfCells(x, z) : d > 0.03) continue;
    if (field.iceAt(x, z) > 0.01 || slopeAt(field.heightAt, x, z) > 0.3) continue;
    const size = (d === 0 ? 0.0008 : 0.0012) + random() * (d === 0 ? 0.0012 : 0.0022);
    const stretch: [number, number, number] = [0.8 + random() * 0.5, 0.45 + random() * 0.35, 0.8 + random() * 0.5];
    const y = field.heightAt(x, z);
    if (!belowSightLines(x, z, y + size * stretch[1]) || !clearOf(x, z, size * 1.6)) continue;
    out.push({ kind: 'rock', position: new THREE.Vector3(x, y, z), scale: size, stretch, rotationY: random() * Math.PI * 2, color: tint(0.85 + random() * 0.15) });
    placed++;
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
  const materials: Record<PropKind, THREE.Material> = {
    pine: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
    rock: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }),
  };

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const kind of Object.keys(geos) as PropKind[]) {
    const list = props.filter((x) => x.kind === kind);
    if (list.length === 0) continue;
    const mesh = new THREE.InstancedMesh(geos[kind], materials[kind], list.length);
    mesh.name = `props-${kind}`;
    list.forEach((prop, i) => {
      q.setFromAxisAngle(up, prop.rotationY);
      const [sx, sy, sz] = prop.stretch ?? [1, 1, 1];
      s.set(prop.scale * sx, prop.scale * sy, prop.scale * sz);
      p.copy(prop.position);
      if (kind === 'rock') p.y += prop.scale * sy * 0.25; // half-buried in the snow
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
      for (const mat of Object.values(materials)) mat.dispose();
      for (const child of group.children) (child as THREE.InstancedMesh).dispose();
    },
  };
}
