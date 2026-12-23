import * as THREE from 'three';
import { CAMERA_FOV, fitCamera } from './camera/fit';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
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
  /** Renders a frame with depth of field focused on the framed board. */
  render(): void;
  dispose(): void;
}

/**
 * Depth of field: the framed board stays sharp and the table and room beyond
 * soften. Blur grows with distance from the focus plane (world metres).
 */
const DOF_APERTURE = 0.004;
const DOF_MAX_BLUR = 0.008;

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

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bokeh = new BokehPass(scene, camera, { focus: 1, aperture: DOF_APERTURE, maxblur: DOF_MAX_BLUR });
  composer.addPass(bokeh);
  composer.addPass(new OutputPass());
  function refit(): void {
    const { distance } = fitCamera(camera, framedPoints);
    (bokeh.uniforms as Record<string, THREE.IUniform>).focus.value = distance;
  }

  let framedPoints: readonly THREE.Vector3[] = [new THREE.Vector3()];
  function frame(points: readonly THREE.Vector3[]): void {
    framedPoints = points;
    refit();
  }

  function resize(): void {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    camera.aspect = width / height;
    refit();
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
    render: () => composer.render(),
    dispose() {
      composer.dispose();
      bokeh.dispose();
      observer.disconnect();
      environment.dispose();
      renderer.dispose();
    },
  };
}
