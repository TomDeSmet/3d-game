import * as THREE from 'three';

/** Fixed viewing angle: 45° above the board, behind the near (+z) edge. */
export const CAMERA_ELEVATION_DEG = 45;

/** Fraction of the viewport kept free around the model (in NDC units, 0..1). */
export const FRAME_MARGIN = 0.01;

/** Vertical field of view of the game camera, in degrees. */
export const CAMERA_FOV = 35;

/**
 * Screen shapes (width / height) spanning everything from a tall phone held
 * upright to an ultra-wide monitor. Terrain is capped against the camera
 * positions for all of these, so it stays out of the way on any screen.
 */
export const SUPPORTED_ASPECTS = [0.25, 0.35, 0.46, 0.56, 0.75, 1, 1.33, 1.78, 2.4, 3.5] as const;

const elevation = THREE.MathUtils.degToRad(CAMERA_ELEVATION_DEG);
const direction = new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));

export function placeCamera(camera: THREE.PerspectiveCamera, target: THREE.Vector3, distance: number): void {
  camera.position.copy(target).addScaledVector(direction, distance);
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

const scratch = new THREE.Vector3();

/** True when every point projects inside the viewport minus the margin and in front of the camera. */
export function pointsFit(camera: THREE.PerspectiveCamera, points: readonly THREE.Vector3[], margin = FRAME_MARGIN): boolean {
  const limit = 1 - margin;
  for (const p of points) {
    // Behind or on the camera plane → doesn't fit.
    if (scratch.copy(p).applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return false;
    scratch.copy(p).project(camera);
    if (Math.abs(scratch.x) > limit || Math.abs(scratch.y) > limit) return false;
  }
  return true;
}

/** Closest distance along the fixed 45° direction, looking at `target`, at which all points fit. */
function fitDistance(camera: THREE.PerspectiveCamera, points: readonly THREE.Vector3[], target: THREE.Vector3, margin: number): number {
  let near = 0;
  let far = 1;
  placeCamera(camera, target, far);
  while (!pointsFit(camera, points, margin) && far < 1000) {
    near = far;
    far *= 2;
    placeCamera(camera, target, far);
  }
  // Binary search to sub-millimetre precision.
  for (let i = 0; i < 40 && far - near > 1e-4; i++) {
    const mid = (near + far) / 2;
    placeCamera(camera, target, mid);
    if (pointsFit(camera, points, margin)) far = mid;
    else near = mid;
  }
  placeCamera(camera, target, far);
  return far;
}

export interface CameraFit {
  distance: number;
  /** Point the camera looks at (slid up/down the screen so the model is vertically centred). */
  target: THREE.Vector3;
}

/**
 * Frames the points with the fixed 45° camera: as close as possible while
 * everything fits, and vertically centred on screen. The camera only slides
 * parallel to the screen; its angle never changes. Uses the camera's current
 * aspect ratio, so call again after a resize.
 */
export function fitCamera(camera: THREE.PerspectiveCamera, points: readonly THREE.Vector3[], margin = FRAME_MARGIN): CameraFit {
  camera.updateProjectionMatrix();
  const target = new THREE.Vector3();
  const screenUp = new THREE.Vector3();
  const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let distance = fitDistance(camera, points, target, margin);
  for (let i = 0; i < 6; i++) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      const y = scratch.copy(p).project(camera).y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const offset = (minY + maxY) / 2; // NDC; 0 = centred
    if (Math.abs(offset) < 0.002) break;
    screenUp.setFromMatrixColumn(camera.matrixWorld, 1);
    target.addScaledVector(screenUp, offset * distance * halfHeight);
    distance = fitDistance(camera, points, target, margin);
  }
  return { distance, target };
}

/** Camera positions the fitted camera takes for each screen shape (aspect ratio). */
export function cameraPositionsFor(points: readonly THREE.Vector3[], aspects: readonly number[] = SUPPORTED_ASPECTS): THREE.Vector3[] {
  return aspects.map((aspect) => {
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.01, 20);
    fitCamera(camera, points);
    return camera.position.clone();
  });
}
