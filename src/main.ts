import * as THREE from 'three';
import { createStage } from './scene';
import { bindSizeSelect, type BoardRadius } from './ui/sizeSelect';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const sizeSelect = document.querySelector<HTMLSelectElement>('#board-size')!;

const stage = createStage(canvas);

// Placeholder footprint until the real hex board lands in milestone 3.
const TILE_ACROSS = 0.05; // 5 cm flat-to-flat
const footprintMaterial = new THREE.MeshStandardMaterial({ color: '#d9d4c7', roughness: 0.9 });
let footprint: THREE.Mesh | undefined;

function buildBoard(radius: BoardRadius): void {
  if (footprint) {
    stage.scene.remove(footprint);
    footprint.geometry.dispose();
  }
  const outerRadius = (radius + 0.6) * TILE_ACROSS;
  footprint = new THREE.Mesh(new THREE.CylinderGeometry(outerRadius, outerRadius, 0.02, 6), footprintMaterial);
  footprint.position.y = 0.01;
  footprint.rotation.y = Math.PI / 6; // an edge, not a corner, faces the camera

  footprint.castShadow = true;
  footprint.receiveShadow = true;
  stage.scene.add(footprint);
  stage.setCameraDistance(0.25 + radius * 0.15);
}

bindSizeSelect(sizeSelect, buildBoard);

stage.renderer.setAnimationLoop(() => {
  stage.renderer.render(stage.scene, stage.camera);
});
