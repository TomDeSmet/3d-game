import * as THREE from 'three';
import { HEX_SIZE, axialToWorld, generateBoard, hexCorners, hexKey, type Hex } from '../hex/hexMath';

/** Thickness of the base slab the tiles sit on (placeholder for the plinth in milestone 5). */
const BASE_HEIGHT = 0.012;
const TILE_HEIGHT = 0.008;
/** Tiles are drawn slightly smaller than their cell so thin seams show between them. */
const TILE_SCALE = 0.95;
/** Extra rim of base around the outermost tiles, in metres. */
const BASE_RIM = 0.008;

export const TILE_TOP_Y = BASE_HEIGHT + TILE_HEIGHT;

// Placeholder palette (muted terrain-like tones) until real tile types land.
const PALETTE = ['#cfd6d9', '#b9c4a3', '#a7b0a8', '#d8d2c4', '#9fb1bd'];

export interface Board {
  readonly radius: number;
  readonly group: THREE.Group;
  readonly tiles: ReadonlyMap<string, THREE.Mesh>;
  /** Points enclosing the whole board, used to frame the camera. */
  readonly boundsPoints: readonly THREE.Vector3[];
  /**
   * Outlines the `legal` tiles; if `hovered` is one of them it is filled in.
   * Pass an empty list to clear all highlights.
   */
  setHighlights(legal: readonly Hex[], hovered: Hex | null): void;
  dispose(): void;
}

/**
 * Circumradius of the smallest flat-edged hexagon (corners on ±x, edges facing ±z,
 * matching the board outline) that contains all the given ground points.
 */
function enclosingHexRadius(points: readonly { x: number; z: number }[]): number {
  const normals = [90, 30, 150].map((deg) => {
    const a = THREE.MathUtils.degToRad(deg);
    return { x: Math.cos(a), z: Math.sin(a) };
  });
  let apothem = 0;
  for (const p of points) {
    for (const n of normals) apothem = Math.max(apothem, Math.abs(p.x * n.x + p.z * n.z));
  }
  return apothem / (Math.sqrt(3) / 2);
}

/** Small deterministic hash so the placeholder colours are stable per tile. */
function tileShade(h: Hex): string {
  const n = Math.abs((h.q * 73856093) ^ (h.r * 19349663));
  return PALETTE[n % PALETTE.length];
}

export function createBoard(radius: number): Board {
  const group = new THREE.Group();
  group.name = `board-r${radius}`;

  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  // CylinderGeometry with 6 segments has a corner on +z: exactly our pointy-top tile.
  const tileGeometry = own(new THREE.CylinderGeometry(HEX_SIZE * TILE_SCALE, HEX_SIZE * TILE_SCALE, TILE_HEIGHT, 6));
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (color: string) => {
    let m = materials.get(color);
    if (!m) materials.set(color, (m = own(new THREE.MeshStandardMaterial({ color, roughness: 0.85 }))));
    return m;
  };

  // Highlight overlays: a flat hex ring (legal target) and a filled hex (hovered target).
  // thetaStart π/2 + rotateX(-π/2) puts a corner on +z, matching the pointy-top tiles.
  const overlayRadius = HEX_SIZE * TILE_SCALE;
  const ringGeometry = own(
    new THREE.RingGeometry(overlayRadius * 0.76, overlayRadius * 0.9, 6, 1, Math.PI / 2).rotateX(-Math.PI / 2),
  );
  const fillGeometry = own(new THREE.CircleGeometry(overlayRadius * 0.9, 6, Math.PI / 2).rotateX(-Math.PI / 2));
  const overlayMaterial = (color: string, opacity: number) =>
    own(
      new THREE.MeshBasicMaterial({
        color,
        opacity,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
  const ringMaterial = overlayMaterial('#fff4dc', 0.75);
  const fillMaterial = overlayMaterial('#ffd37a', 0.5);
  const overlays = new Map<string, { ring: THREE.Mesh; fill: THREE.Mesh }>();

  const tiles = new Map<string, THREE.Mesh>();
  const board = generateBoard(radius);
  for (const h of board) {
    const { x, z } = axialToWorld(h);
    const mesh = new THREE.Mesh(tileGeometry, materialFor(tileShade(h)));
    mesh.position.set(x, BASE_HEIGHT + TILE_HEIGHT / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `tile ${hexKey(h)}`;
    mesh.userData.hex = h;
    tiles.set(hexKey(h), mesh);
    group.add(mesh);

    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    const fill = new THREE.Mesh(fillGeometry, fillMaterial);
    for (const o of [ring, fill]) {
      o.position.set(x, TILE_TOP_Y + 0.0002, z);
      o.visible = false;
      o.renderOrder = 1;
      group.add(o);
    }
    overlays.set(hexKey(h), { ring, fill });
  }

  const allCorners = board.flatMap((h) => hexCorners(h));
  const baseRadius = enclosingHexRadius(allCorners) + BASE_RIM;
  const base = new THREE.Mesh(
    own(new THREE.CylinderGeometry(baseRadius, baseRadius, BASE_HEIGHT, 6)),
    own(new THREE.MeshStandardMaterial({ color: '#2e2620', roughness: 0.7 })),
  );
  base.rotation.y = Math.PI / 6; // corners on ±x, flat edges facing ±z (towards the camera)
  base.position.y = BASE_HEIGHT / 2;
  base.castShadow = true;
  base.receiveShadow = true;
  base.name = 'base';
  group.add(base);

  // The base's six corners, bottom and top, enclose everything on the board.
  const boundsPoints: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const a = THREE.MathUtils.degToRad(60 * i);
    const x = baseRadius * Math.cos(a);
    const z = baseRadius * Math.sin(a);
    boundsPoints.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, TILE_TOP_Y, z));
  }

  return {
    radius,
    group,
    tiles,
    boundsPoints,
    setHighlights(legal, hovered) {
      for (const { ring, fill } of overlays.values()) ring.visible = fill.visible = false;
      for (const h of legal) {
        const o = overlays.get(hexKey(h));
        if (!o) continue;
        o.ring.visible = true;
        o.fill.visible = hovered !== null && hexKey(hovered) === hexKey(h);
      }
    },
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}

/** World position of a tile's top surface centre. */
export function tileTop(h: Hex): THREE.Vector3 {
  const { x, z } = axialToWorld(h);
  return new THREE.Vector3(x, TILE_TOP_Y, z);
}
