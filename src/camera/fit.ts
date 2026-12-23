import * as THREE from 'three';

/** Fixed viewing angle: 45° above the board, behind the near (+z) edge. */
export const CAMERA_ELEVATION_DEG = 45;

/** Fraction of the viewport kept free around the model (in NDC units, 0..1). */
export const FRAME_MARGIN = 0.1;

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

/**
 * Moves the camera along the fixed 45° direction to the closest distance at
 * which all points fit on screen. Uses the camera's current aspect ratio, so
 * call again after a resize. Returns the chosen distance.
 */
export function fitCamera(
  camera: THREE.PerspectiveCamera,
  points: readonly THREE.Vector3[],
  target = new THREE.Vector3(),
  margin = FRAME_MARGIN,
): number {
  camera.updateProjectionMatrix();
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
