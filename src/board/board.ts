import * as THREE from 'three';
import { HEX_SIZE, axialToWorld, generateBoard, hexCorners, hexKey, type Hex } from '../hex/hexMath';
import { createPlinth, terrainRadiusFor, woodRadiusFor, plinthCorner, type Plinth } from './plinth';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from './dimensions';
import { cameraPositionsFor } from '../camera/fit';
import { createMountainField, type MountainField } from '../terrain/mountains';

const TILE_HEIGHT = 0.008;
/**
 * Space framed above the valley floor: the tallest mountain, which also covers
 * a lifted figure (tile + figure + lift ≈ 5.6 cm).
 */
const FRAME_HEADROOM = MOUNTAIN_MAX_HEIGHT + 0.004;
/** Tiles are drawn slightly smaller than their cell so thin seams show between them. */
const TILE_SCALE = 0.95;

export const TILE_TOP_Y = PLINTH_TOP_Y + TILE_HEIGHT;

// Placeholder palette (muted terrain-like tones) until real tile types land.
const PALETTE = ['#cfd6d9', '#b9c4a3', '#a7b0a8', '#d8d2c4', '#9fb1bd'];

export interface Board {
  readonly radius: number;
  readonly group: THREE.Group;
  readonly tiles: ReadonlyMap<string, THREE.Mesh>;
  readonly plinth: Plinth;
  readonly mountains: MountainField;
  /**
   * Points enclosing the whole model plus head-room for mountains and a lifted
   * figure, used to frame the camera. Independent of the actual terrain.
   */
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
    mesh.position.set(x, PLINTH_TOP_Y + TILE_HEIGHT / 2, z);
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

  const innerRadius = enclosingHexRadius(board.flatMap((h) => hexCorners(h)));
  const woodRadius = woodRadiusFor(innerRadius);
  const boundsPoints: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const c = plinthCorner(woodRadius, i);
    boundsPoints.push(new THREE.Vector3(c.x, 0, c.y), new THREE.Vector3(c.x, PLINTH_TOP_Y + FRAME_HEADROOM, c.y));
  }
  // Mountains are capped against every camera position the game can use.
  const mountains = createMountainField({
    boardRadius: radius,
    terrainRadius: terrainRadiusFor(innerRadius),
    tileTopY: TILE_TOP_Y,
    cameras: cameraPositionsFor(boundsPoints),
  });
  const plinth = createPlinth({ innerRadius, heightAt: mountains.heightAt, colorAt: mountains.colorAt });
  group.add(plinth.group);

  return {
    radius,
    group,
    tiles,
    plinth,
    mountains,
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
      plinth.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

/** World position of a tile's top surface centre. */
export function tileTop(h: Hex): THREE.Vector3 {
  const { x, z } = axialToWorld(h);
  return new THREE.Vector3(x, TILE_TOP_Y, z);
}
