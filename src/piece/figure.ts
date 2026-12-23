import * as THREE from 'three';
import type { Hex } from '../hex/hexMath';

/** Height of the placeholder pawn in metres (about a 28 mm wargaming miniature plus base). */
export const FIGURE_HEIGHT = 0.034;

export interface Figure {
  readonly object: THREE.Group;
  /** The tile the figure currently stands on. */
  readonly tile: Hex;
  /** Sets the tile and snaps the figure to `at` (the snow surface at the tile's centre). */
  placeOn(tile: Hex, at: THREE.Vector3): void;
  /** Sets the tile without moving the figure (the caller animates it there). */
  setTile(tile: Hex): void;
  dispose(): void;
}

/** Placeholder pawn on a round base; replaced by the lantern-bearer miniature in milestone 9. */
export function createFigure(): Figure {
  const object = new THREE.Group();
  object.name = 'figure';

  const baseGeometry = new THREE.CylinderGeometry(0.012, 0.0125, 0.003, 32);
  const baseMaterial = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.6 });
  const base = new THREE.Mesh(baseGeometry, baseMaterial);
  base.position.y = 0.0015;

  // Lathe profile: (radius, height) from the base up to the top of the head.
  const profile = [
    [0.0, 0.003],
    [0.0085, 0.003],
    [0.0085, 0.0045],
    [0.006, 0.006],
    [0.0045, 0.012],
    [0.0035, 0.02],
    [0.006, 0.022],
    [0.0035, 0.0235],
    [0.0, 0.0235],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const bodyGeometry = new THREE.LatheGeometry(profile, 32);
  const headGeometry = new THREE.SphereGeometry(0.0055, 24, 16);
  const pawnMaterial = new THREE.MeshStandardMaterial({ color: '#b8402e', roughness: 0.45 });
  const body = new THREE.Mesh(bodyGeometry, pawnMaterial);
  const head = new THREE.Mesh(headGeometry, pawnMaterial);
  head.position.y = FIGURE_HEIGHT - 0.0055;

  for (const mesh of [base, body, head]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    object.add(mesh);
  }

  let tile: Hex = { q: 0, r: 0 };

  return {
    object,
    get tile() {
      return tile;
    },
    placeOn(h: Hex, at: THREE.Vector3) {
      tile = h;
      object.position.copy(at);
    },
    setTile(h: Hex) {
      tile = h;
    },
    dispose() {
      object.removeFromParent();
      for (const d of [baseGeometry, baseMaterial, bodyGeometry, headGeometry, pawnMaterial]) d.dispose();
    },
  };
}
