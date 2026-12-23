import * as THREE from 'three';
import { CAMERA_FOV, fitCamera } from './camera/fit';
import { createEnvironment, type Environment } from './env/environment';

export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  environment: Environment;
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
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in r18x

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.01, 20);
  const environment = createEnvironment(scene, renderer);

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
    environment,
    frame,
    dispose() {
      observer.disconnect();
      environment.dispose();
      renderer.dispose();
    },
  };
}
