import * as THREE from 'three';
import { axialToWorld, generateBoard, hexCorners, type Hex } from '../hex/hexMath';
import { createPlinth, plinthCorner, terrainRadiusFor, woodRadiusFor, type Plinth } from './plinth';
import { MOUNTAIN_MAX_HEIGHT, PLINTH_TOP_Y } from './dimensions';
import { cameraPositionsFor } from '../camera/fit';
import { VALLEY_BASE, createMountainField, type MountainField } from '../terrain/mountains';
import { createPropMeshes, scatterProps } from '../terrain/props';
import { installHexGrid } from './hexGrid';

/**
 * The game board: a diorama of a snowy valley ringed by mountains, with the hex
 * grid projected onto the snow. Cells have no physical tiles; the figure stands
 * directly on the landscape.
 */

/** Nominal height of the valley's snow surface (the drag plane). */
export const VALLEY_Y = PLINTH_TOP_Y + VALLEY_BASE;

/**
 * Space framed above the plinth top: the tallest mountain, which also covers
 * a lifted figure on the snow (valley + figure + lift ≈ 5.2 cm).
 */
const FRAME_HEADROOM = MOUNTAIN_MAX_HEIGHT + 0.004;
/** Radius of the figure's base, for settling it into the snow. */
const BASE_RADIUS = 0.0115;

export interface Board {
  readonly radius: number;
  readonly group: THREE.Group;
  /** All grid cells. */
  readonly cells: readonly Hex[];
  readonly plinth: Plinth;
  readonly mountains: MountainField;
  /**
   * Points enclosing the whole model plus head-room for mountains and a lifted
   * figure, used to frame the camera. Independent of the actual terrain.
   */
  readonly boundsPoints: readonly THREE.Vector3[];
  /** Height of the landscape surface at a point. */
  surfaceAt(x: number, z: number): number;
  /**
   * Height at which the figure's base rests at (x, z): the lowest snow under the
   * base, so on a slope it settles into the snow instead of floating.
   */
  standAt(x: number, z: number): number;
  /** Where the figure stands on a cell: its centre, at `standAt` height. */
  cellCentre(h: Hex): THREE.Vector3;
  /**
   * Outlines the `legal` cells; if `hovered` is one of them it is filled in.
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

export function createBoard(radius: number): Board {
  const group = new THREE.Group();
  group.name = `board-r${radius}`;
  const cells = generateBoard(radius);

  const innerRadius = enclosingHexRadius(cells.flatMap((h) => hexCorners(h)));
  const terrainRadius = terrainRadiusFor(innerRadius);
  const woodRadius = woodRadiusFor(innerRadius);
  const boundsPoints: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const c = plinthCorner(woodRadius, i);
    boundsPoints.push(new THREE.Vector3(c.x, 0, c.y), new THREE.Vector3(c.x, PLINTH_TOP_Y + FRAME_HEADROOM, c.y));
  }

  // Mountains are capped against every camera position the game can use.
  const mountains = createMountainField({ boardRadius: radius, terrainRadius, cameras: cameraPositionsFor(boundsPoints) });
  const plinth = createPlinth({
    innerRadius,
    heightAt: mountains.heightAt,
    colorAt: mountains.colorAt,
    roughnessAt: mountains.roughnessAt,
  });
  group.add(plinth.group);
  const grid = installHexGrid(plinth.terrain.material, radius);

  const props = createPropMeshes(scatterProps({ boardRadius: radius, terrainRadius, field: mountains }));
  group.add(props.group);

  const standAt = (x: number, z: number) => {
    let y = mountains.heightAt(x, z);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      y = Math.min(y, mountains.heightAt(x + BASE_RADIUS * Math.cos(a), z + BASE_RADIUS * Math.sin(a)));
    }
    return y;
  };

  return {
    radius,
    group,
    cells,
    plinth,
    mountains,
    boundsPoints,
    surfaceAt: mountains.heightAt,
    standAt,
    cellCentre(h) {
      const { x, z } = axialToWorld(h);
      return new THREE.Vector3(x, standAt(x, z), z);
    },
    setHighlights: grid.setHighlights,
    dispose() {
      group.removeFromParent();
      props.dispose();
      plinth.dispose();
    },
  };
}
