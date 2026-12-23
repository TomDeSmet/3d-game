import * as THREE from 'three';
import { fitCamera } from './camera/fit';

export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /**
   * Frames the fixed 45° camera so all points are on screen. The points are
   * kept and the camera is refitted automatically when the viewport resizes.
   */
  frame(points: readonly THREE.Vector3[]): void;
  dispose(): void;
}

/** World units are metres: the diorama is a real-scale tabletop model. */
export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in r18x

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1b1714');

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 20);

  // Temporary lighting; replaced by the indoor "desk lamp" setup in milestone 5.
  scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a2a1e', 1.2));
  const key = new THREE.DirectionalLight('#ffe2c0', 2.5);
  key.position.set(-0.6, 1.2, 0.4);
  key.castShadow = true;
  key.shadow.camera.left = key.shadow.camera.bottom = -0.5;
  key.shadow.camera.right = key.shadow.camera.top = 0.5;
  key.shadow.normalBias = 0.002;
  scene.add(key);

  // Temporary tabletop so the scene isn't empty.
  const table = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 4),
    new THREE.MeshStandardMaterial({ color: '#5a3d28', roughness: 0.8 }),
  );
  table.rotation.x = -Math.PI / 2;
  table.receiveShadow = true;
  scene.add(table);

  let framedPoints: readonly THREE.Vector3[] = [new THREE.Vector3()];
  function frame(points: readonly THREE.Vector3[]): void {
    framedPoints = points;
    fitCamera(camera, framedPoints);
  }

  function resize(): void {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    fitCamera(camera, framedPoints);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    renderer,
    scene,
    camera,
    frame,
    dispose() {
      observer.disconnect();
      renderer.dispose();
    },
  };
}
