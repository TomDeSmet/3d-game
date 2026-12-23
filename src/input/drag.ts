import * as THREE from 'three';
import { VALLEY_Y, type Board } from '../board/board';
import { hexEquals, isLegalMove, isOnBoard, neighbors, worldToAxial, type Hex } from '../hex/hexMath';
import { FIGURE_HEIGHT, GRAB_POINT, type Figure } from '../piece/figure';
import { easeOutCubic, type Tween, type Tweens } from '../anim/tween';
import type { Hand } from '../hand/hand';

/** How high the adventurer's feet dangle above the snow while carried, in metres. */
export const DANGLE_HEIGHT = 0.017;
/** Height of the hand's pinch point above the snow while carrying. */
const ANCHOR_HEIGHT = DANGLE_HEIGHT + GRAB_POINT.length();
/** Grab tolerance around the figure on screen, in CSS pixels. Fingers get more. */
const GRAB_RADIUS_PX = { mouse: 28, touch: 60 } as const;
/**
 * For touch, the carried figure floats this far "up the board" (towards −z, i.e. up
 * on screen) from the finger, so the finger doesn't hide it or the tile it's over.
 */
const TOUCH_FLOAT_Z = 0.03;
/** Time for the adventurer to be snatched up into the hand. */
const LIFT_MS = 150;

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
  hand: Hand;
  onMove?(from: Hex, to: Hex): void;
  /** Tiles the figure may be dropped on (default: all neighbours). */
  targets?(from: Hex, board: Board): Hex[];
  /** Whether the figure may be picked up right now (default: always). */
  canGrab?(): boolean;
}

export interface DragController {
  /** Aborts any drag without moving the figure (e.g. before rebuilding the board). */
  cancel(): void;
  /** Per-frame upkeep of the hand; dt in seconds. */
  update(dt: number): void;
  dispose(): void;
}

interface DragState {
  pointerId: number;
  touch: boolean;
  board: Board;
  /** Backpack loop position at the moment of the grab; the lift starts here. */
  grabStart: THREE.Vector3;
  /** Where the hand holds the loop, following the pointer. */
  target: THREE.Vector3;
  /** Current pinch point: grabStart → target while lifting, then the target. */
  anchor: THREE.Vector3;
  legal: Hex[];
  hovered: Hex | null;
  lift: number;
  liftTween: Tween;
}

export function createDragController(o: DragOptions): DragController {
  const { canvas, camera, figure, tweens, hand } = o;
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let drag: DragState | null = null;
  /** Whether the mouse is over the canvas. */
  let mouseInside = false;
  let hideTouchHandAt = 0;
  let clock = 0;

  function toNdc(clientX: number, clientY: number): THREE.Vector2 {
    const rect = canvas.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  function toScreen(world: THREE.Vector3): THREE.Vector2 {
    const rect = canvas.getBoundingClientRect();
    const ndc = world.clone().project(camera);
    return new THREE.Vector2(((ndc.x + 1) / 2) * rect.width, ((1 - ndc.y) / 2) * rect.height);
  }

  /** Hit if the ray touches the figure, or the pointer is near the figure's on-screen axis. */
  function hitsFigure(e: PointerEvent): boolean {
    raycaster.setFromCamera(toNdc(e.clientX, e.clientY), camera);
    if (raycaster.intersectObject(figure.object, true).length > 0) return true;
    const rect = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(e.clientX - rect.left, e.clientY - rect.top);
    const base = figure.object.position.clone();
    const top = base.clone().add(new THREE.Vector3(0, FIGURE_HEIGHT, 0));
    const tolerance = e.pointerType === 'mouse' ? GRAB_RADIUS_PX.mouse : GRAB_RADIUS_PX.touch;
    return distanceToSegment(pointer, toScreen(base), toScreen(top)) <= tolerance;
  }

  /**
   * The pinch point under the pointer: on the pointer ray, at dangling height
   * above the snow below it (refined a few times, as the snow height depends on
   * where the ray lands). Touch shifts it up the board, away from the finger.
   */
  function anchorAt(e: PointerEvent, board: Board, touch: boolean): THREE.Vector3 | null {
    raycaster.setFromCamera(toNdc(e.clientX, e.clientY), camera);
    let height = VALLEY_Y + ANCHOR_HEIGHT;
    const point = new THREE.Vector3();
    for (let i = 0; i < 3; i++) {
      plane.constant = -height;
      if (!raycaster.ray.intersectPlane(plane, point)) return null;
      if (touch) point.z -= TOUCH_FLOAT_Z;
      height = Math.max(VALLEY_Y, board.standAt(point.x, point.z)) + ANCHOR_HEIGHT;
    }
    point.y = height;
    return point;
  }

  function updateCarried(state: DragState): void {
    state.anchor.lerpVectors(state.grabStart, state.target, easeOutCubic(state.lift));
    figure.carry(state.anchor);
    hand.setTarget(state.target);
    const under = worldToAxial(state.target.x, state.target.z);
    state.hovered = isOnBoard(under, state.board.radius) ? under : null;
    state.board.setHighlights(state.legal, state.hovered);
  }

  function onPointerDown(e: PointerEvent): void {
    if (drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const board = o.board();
    if (!board || o.canGrab?.() === false || !hitsFigure(e)) return;
    const touch = e.pointerType !== 'mouse';
    const target = anchorAt(e, board, touch);
    if (!target) return;

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture can fail for synthetic or already-released pointers; dragging still works without it.
    }

    const legal = o.targets?.(figure.tile, board) ?? neighbors(figure.tile, board.radius);
    board.setHighlights(legal, null);
    figure.pickUp();
    hand.setPose('pinch');
    hand.setTarget(target);
    if (touch) hand.setVisible(true);

    const grabStart = figure.grabPoint(new THREE.Vector3());
    const state: DragState = {
      pointerId: e.pointerId,
      touch,
      board,
      grabStart,
      target,
      anchor: grabStart.clone(),
      legal,
      hovered: figure.tile,
      lift: 0,
      liftTween: tweens.add(LIFT_MS, (t) => {
        state.lift = t;
        updateCarried(state);
      }),
    };
    drag = state;
    updateCarried(state);
  }

  function onPointerMove(e: PointerEvent): void {
    if (!drag) {
      if (e.pointerType !== 'mouse') return;
      mouseInside = true;
      const board = o.board();
      const target = board && anchorAt(e, board, false);
      if (target) {
        hand.setTarget(target);
        hand.setVisible(true);
      }
      hand.setPose(hitsFigure(e) ? 'ready' : 'open');
      return;
    }
    if (e.pointerId !== drag.pointerId) return;
    const target = anchorAt(e, drag.board, drag.touch);
    if (!target) return; // pointer above the horizon: keep the last position
    drag.target.copy(target);
    updateCarried(drag);
  }

  function endDrag(allowMove: boolean): void {
    if (!drag) return;
    const { board, hovered, pointerId, liftTween, touch, legal } = drag;
    drag = null;
    liftTween.cancel();
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    board.setHighlights([], null);
    hand.setPose('open');
    if (touch) hideTouchHandAt = clock + 0.35;

    const from = figure.tile;
    const target = hovered && legal.some((h) => hexEquals(h, hovered)) ? hovered : null;
    const to = allowMove ? resolveDrop(from, target, board.radius) : from;
    const moved = !hexEquals(from, to);
    // Dropped over its own tile: straight down. Anywhere illegal: tossed back home in a hop.
    const overHome = hovered !== null && hexEquals(hovered, from);
    figure.setTile(to);
    figure.drop(board.cellCentre(to), !moved && !overHome);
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
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || drag) return;
    mouseInside = false;
    hand.setVisible(false);
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('lostpointercapture', onLostCapture);
  canvas.addEventListener('pointerleave', onPointerLeave);
  hand.setVisible(false);


  return {
    cancel() {
      if (drag) {
        drag.liftTween.cancel();
        if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
        drag.board.setHighlights([], null);
        drag = null;
      }
      hand.setPose('open');
    },
    update(dt) {
      clock += dt;
      if (hideTouchHandAt && clock >= hideTouchHandAt) {
        hideTouchHandAt = 0;
        if (!mouseInside) hand.setVisible(false);
      }
      hand.update(dt);
    },
    dispose() {
      this.cancel();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onLostCapture);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    },
  };
}
