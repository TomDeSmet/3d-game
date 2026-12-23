import * as THREE from 'three';
import { VALLEY_Y, type Board } from '../board/board';
import { hexEquals, isLegalMove, isOnBoard, neighbors, worldToAxial, type Hex } from '../hex/hexMath';
import { FIGURE_HEIGHT, type Figure } from '../piece/figure';
import { easeInQuad, easeOutCubic, type Tween, type Tweens } from '../anim/tween';

/** How high the figure is lifted while carried, in metres. */
export const LIFT_HEIGHT = 0.014;
/** Grab tolerance around the figure on screen, in CSS pixels. Fingers get more. */
const GRAB_RADIUS_PX = { mouse: 14, touch: 30 } as const;
/**
 * For touch, the carried figure floats this far "up the board" (towards −z, i.e. up
 * on screen) from the finger, so the finger doesn't hide it or the tile it's over.
 */
const TOUCH_FLOAT_Z = 0.028;
const LIFT_MS = 90;
const SETTLE_MS = 170;
const RETURN_MS = 260;

/** Where the figure ends up when released over `hovered` (null = off the board). */
export function resolveDrop(from: Hex, hovered: Hex | null, radius: number): Hex {
  return hovered && isLegalMove(from, hovered, radius) ? hovered : from;
}

/** Distance from point p to segment ab in 2D. */
export function distanceToSegment(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const ab = b.clone().sub(a);
  const lengthSq = ab.lengthSq();
  const t = lengthSq === 0 ? 0 : THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / lengthSq, 0, 1);
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}

export interface DragOptions {
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  figure: Figure;
  board(): Board | undefined;
  tweens: Tweens;
  onMove?(from: Hex, to: Hex): void;
}

export interface DragController {
  /** Aborts any drag or settle animation without moving the figure (e.g. before rebuilding the board). */
  cancel(): void;
  dispose(): void;
}

interface DragState {
  pointerId: number;
  board: Board;
  /** Figure position minus the grab point on the ground plane, so the figure doesn't jump to the pointer. */
  offset: THREE.Vector3;
  /** Latest pointer position on the ground plane. */
  ground: THREE.Vector3;
  /** Extra −z float for touch, eased in together with the lift. */
  floatZ: number;
  legal: Hex[];
  hovered: Hex | null;
  lift: number;
  liftTween: Tween;
}

export function createDragController(o: DragOptions): DragController {
  const { canvas, camera, figure, tweens } = o;
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -VALLEY_Y);
  let drag: DragState | null = null;
  let settle: Tween | undefined;

  function toNdc(e: PointerEvent): THREE.Vector2 {
    const rect = canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  function groundPoint(e: PointerEvent): THREE.Vector3 | null {
    raycaster.setFromCamera(toNdc(e), camera);
    return raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
  }

  function toScreen(world: THREE.Vector3): THREE.Vector2 {
    const rect = canvas.getBoundingClientRect();
    const ndc = world.clone().project(camera);
    return new THREE.Vector2(((ndc.x + 1) / 2) * rect.width, ((1 - ndc.y) / 2) * rect.height);
  }

  /** Hit if the ray touches the figure, or the pointer is near the figure's on-screen axis. */
  function hitsFigure(e: PointerEvent): boolean {
    raycaster.setFromCamera(toNdc(e), camera);
    if (raycaster.intersectObject(figure.object, true).length > 0) return true;
    const rect = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(e.clientX - rect.left, e.clientY - rect.top);
    const base = figure.object.position.clone();
    const top = base.clone().add(new THREE.Vector3(0, FIGURE_HEIGHT, 0));
    const tolerance = e.pointerType === 'mouse' ? GRAB_RADIUS_PX.mouse : GRAB_RADIUS_PX.touch;
    return distanceToSegment(pointer, toScreen(base), toScreen(top)) <= tolerance;
  }

  /** Positions the carried figure from the pointer, grab offset, touch float and lift. */
  function updateCarried(state: DragState): void {
    const x = state.ground.x + state.offset.x;
    const z = state.ground.z + state.offset.z - state.floatZ;
    figure.object.position.set(x, state.board.surfaceAt(x, z) + state.lift, z);
    const under = worldToAxial(x, z);
    state.hovered = isOnBoard(under, state.board.radius) ? under : null;
    state.board.setHighlights(state.legal, state.hovered);
  }

  function onPointerDown(e: PointerEvent): void {
    if (drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const board = o.board();
    if (!board || !hitsFigure(e)) return;
    const ground = groundPoint(e);
    if (!ground) return;

    // Finish any in-flight settle instantly so we pick up from a resting position.
    settle?.cancel();
    figure.placeOn(figure.tile, board.cellCentre(figure.tile));

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture can fail for synthetic or already-released pointers; dragging still works without it.
    }
    canvas.style.cursor = 'grabbing';

    const offset = figure.object.position.clone().sub(ground);
    offset.y = 0;
    const legal = neighbors(figure.tile, board.radius);
    board.setHighlights(legal, null);

    const touch = e.pointerType !== 'mouse';
    const state: DragState = {
      pointerId: e.pointerId,
      board,
      offset,
      ground,
      floatZ: 0,
      legal,
      hovered: figure.tile,
      lift: 0,
      liftTween: tweens.add(LIFT_MS, (t) => {
        const k = easeOutCubic(t);
        state.lift = LIFT_HEIGHT * k;
        state.floatZ = touch ? TOUCH_FLOAT_Z * k : 0;
        updateCarried(state);
      }),
    };
    drag = state;
  }

  function onPointerMove(e: PointerEvent): void {
    if (!drag) {
      if (e.pointerType === 'mouse') canvas.style.cursor = hitsFigure(e) ? 'grab' : '';
      return;
    }
    if (e.pointerId !== drag.pointerId) return;
    const ground = groundPoint(e);
    if (!ground) return; // pointer above the horizon: keep the last position

    drag.ground = ground;
    updateCarried(drag);
  }

  function endDrag(allowMove: boolean): void {
    if (!drag) return;
    const { board, hovered, pointerId, liftTween } = drag;
    drag = null;
    liftTween.cancel();
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    canvas.style.cursor = '';
    board.setHighlights([], null);

    const from = figure.tile;
    const to = allowMove ? resolveDrop(from, hovered, board.radius) : from;
    const moved = !hexEquals(from, to);
    figure.setTile(to);

    // Glide to the target tile and drop onto it.
    const start = figure.object.position.clone();
    const end = board.cellCentre(to);
    const startLift = start.y - board.surfaceAt(start.x, start.z);
    settle = tweens.add(moved ? SETTLE_MS : RETURN_MS, (t) => {
      const k = easeOutCubic(t);
      const x = THREE.MathUtils.lerp(start.x, end.x, k);
      const z = THREE.MathUtils.lerp(start.z, end.z, k);
      // Glide over the snow, dropping the lift as it lands.
      const ground = t < 1 ? board.surfaceAt(x, z) : end.y;
      figure.object.position.set(x, ground + startLift * (1 - easeInQuad(t)), z);
    });
    if (moved) o.onMove?.(from, to);
  }

  const onPointerUp = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
  };
  const onPointerCancel = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(false);
  };
  const onLostCapture = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(false);
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('lostpointercapture', onLostCapture);

  return {
    cancel() {
      settle?.cancel();
      if (drag) {
        drag.liftTween.cancel();
        if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
        drag.board.setHighlights([], null);
        drag = null;
      }
      canvas.style.cursor = '';
    },
    dispose() {
      this.cancel();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onLostCapture);
    },
  };
}
