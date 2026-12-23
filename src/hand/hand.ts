import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * The pointer: a 3D human hand reaching over the diorama from the player's side
 * of the table. Built procedurally (rounded palm, three-jointed fingers, thumb,
 * no arm) so its poses are joint angles that blend smoothly:
 * - `open`: relaxed, hovering over the table;
 * - `ready`: over the adventurer, thumb and index apart ready to pinch;
 * - `pinch`: holding the adventurer by his backpack loop.
 *
 * The hand is placed so the point between thumb and index tips sits exactly on
 * the target, whatever the pose. It casts a real shadow onto the board.
 */

export type HandPose = 'open' | 'ready' | 'pinch';

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
type Finger = (typeof FINGERS)[number];

interface PoseAngles {
  palmPitch: number;
  /** Per finger: base spread (y) and the three joint curls (negative curls down). */
  fingers: Record<Finger, [number, number, number, number]>;
  /** Thumb: base yaw, base pitch, base roll, then two joint curls. */
  thumb: [number, number, number, number, number];
}

const POSES: Record<HandPose, PoseAngles> = {
  open: {
    palmPitch: -0.18,
    fingers: {
      index: [0.14, -0.22, -0.18, -0.1],
      middle: [0.04, -0.2, -0.16, -0.1],
      ring: [-0.06, -0.24, -0.2, -0.12],
      pinky: [-0.17, -0.3, -0.22, -0.14],
    },
    thumb: [0.75, -0.25, -0.5, -0.15, -0.1],
  },
  ready: {
    palmPitch: -0.3,
    fingers: {
      index: [0.1, -0.55, -0.55, -0.35],
      middle: [0.0, -1.25, -1.35, -0.9],
      ring: [-0.05, -1.3, -1.4, -0.9],
      pinky: [-0.1, -1.35, -1.4, -0.9],
    },
    thumb: [0.45, -0.55, -0.7, -0.3, -0.2],
  },
  pinch: {
    palmPitch: -0.3,
    fingers: {
      index: [0.02, -0.8, -0.75, -0.45],
      middle: [-0.02, -1.4, -1.5, -1.0],
      ring: [-0.06, -1.45, -1.5, -1.0],
      pinky: [-0.1, -1.5, -1.5, -1.0],
    },
    thumb: [0.2, -0.7, -0.8, -0.35, -0.25],
  },
};

/** Knuckle x position, finger radius and segment lengths (metres). */
const FINGER_SHAPE: Record<Finger, { x: number; y: number; z: number; r: number; seg: [number, number, number] }> = {
  index: { x: -0.0105, y: 0, z: 0.0005, r: 0.0041, seg: [0.0115, 0.0075, 0.0062] },
  middle: { x: -0.0025, y: 0.0003, z: -0.001, r: 0.0042, seg: [0.0125, 0.0082, 0.0065] },
  ring: { x: 0.0055, y: 0, z: 0, r: 0.004, seg: [0.0118, 0.0076, 0.0062] },
  pinky: { x: 0.0128, y: -0.001, z: 0.0025, r: 0.0034, seg: [0.0092, 0.006, 0.0052] },
};
const THUMB_SHAPE = { r: 0.0046, seg: [0.012, 0.0085, 0.0075] as const };

const PALM = { w: 0.031, h: 0.012, d: 0.032 };
/** Hand yaw (wrist towards the right of the player) and a slight pitch; the hand is held roughly level. */
const YAW = 0.75;
const PITCH = -0.1;
/** Overall size of the hand model. */
const SCALE = 0.5;

export interface Hand {
  readonly object: THREE.Group;
  setPose(pose: HandPose): void;
  /** World position of the pinch point (between thumb and index tips). */
  setTarget(world: THREE.Vector3): void;
  setVisible(visible: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

function lerpAngles(a: PoseAngles, b: PoseAngles, t: number): PoseAngles {
  const l = (x: number, y: number) => x + (y - x) * t;
  const fingers = {} as PoseAngles['fingers'];
  for (const f of FINGERS) fingers[f] = a.fingers[f].map((v, i) => l(v, b.fingers[f][i])) as PoseAngles['fingers'][Finger];
  return {
    palmPitch: l(a.palmPitch, b.palmPitch),
    fingers,
    thumb: a.thumb.map((v, i) => l(v, b.thumb[i])) as PoseAngles['thumb'],
  };
}

export function createHand(): Hand {
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  const skin = own(new THREE.MeshPhysicalMaterial({ color: '#e7b08f', roughness: 0.55, sheen: 0.4, sheenColor: new THREE.Color('#ffcfb8') }));
  const nail = own(new THREE.MeshStandardMaterial({ color: '#f4d3c6', roughness: 0.25 }));

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) => {
    const m = new THREE.Mesh(own(geometry), material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  /** A segment of length `len` pointing along −z from its joint. */
  const segment = (parent: THREE.Object3D, r: number, len: number) => {
    const m = mesh(new THREE.CapsuleGeometry(r, Math.max(0.0005, len), 6, 14), skin, parent);
    m.rotation.x = Math.PI / 2;
    m.position.z = -len / 2;
    return m;
  };

  const object = new THREE.Group();
  object.name = 'hand';
  object.rotation.order = 'YXZ';
  object.rotation.set(PITCH, YAW, 0);
  object.scale.setScalar(SCALE);
  /** Offset so the pinch point lands on the object origin. */
  const model = new THREE.Group();
  object.add(model);
  const palm = new THREE.Group();
  model.add(palm);

  // Palm: front (knuckle) edge at z = 0, wrist edge at z = +d.
  const palmMesh = mesh(new RoundedBoxGeometry(PALM.w, PALM.h, PALM.d, 4, 0.0055), skin, palm);
  palmMesh.position.set(0.001, 0, PALM.d / 2);
  // Rounded heel of the hand where the wrist would start.
  const heel = mesh(new THREE.SphereGeometry(0.0125, 20, 14), skin, palm);
  heel.position.set(0.002, -0.0005, PALM.d - 0.004);
  heel.scale.set(1.25, 0.5, 0.75);
  // Fleshy pad under the thumb.
  const pad = mesh(new THREE.SphereGeometry(0.0075, 16, 12), skin, palm);
  pad.position.set(-0.009, -0.002, 0.021);
  pad.scale.set(1, 0.8, 1.4);

  // Fingers: knuckle → three segments, a nail on the last.
  const fingerJoints = {} as Record<Finger, THREE.Group[]>;
  const tips = {} as Record<Finger, THREE.Object3D>;
  for (const f of FINGERS) {
    const s = FINGER_SHAPE[f];
    const knuckle = new THREE.Group();
    knuckle.position.set(s.x, s.y, s.z);
    palm.add(knuckle);
    mesh(new THREE.SphereGeometry(s.r * 1.12, 14, 10), skin, knuckle);
    const joints = [knuckle];
    let parent: THREE.Group = knuckle;
    s.seg.forEach((len, i) => {
      const r = s.r * (1 - i * 0.07);
      segment(parent, r, len);
      if (i < 2) {
        const j = new THREE.Group();
        j.position.z = -len;
        parent.add(j);
        joints.push(j);
        parent = j;
      } else {
        const n = mesh(new THREE.SphereGeometry(r * 0.78, 12, 8), nail, parent);
        n.position.set(0, r * 0.62, -len * 0.78);
        n.scale.set(1, 0.32, 1.25);
        const tip = new THREE.Object3D();
        tip.position.set(0, -r * 0.35, -len - r * 0.7);
        parent.add(tip);
        tips[f] = tip;
      }
    });
    fingerJoints[f] = joints;
  }

  // Thumb: base on the side of the palm, two joints.
  const thumbBase = new THREE.Group();
  thumbBase.rotation.order = 'YXZ';
  thumbBase.position.set(-0.0135, -0.0035, 0.019);
  palm.add(thumbBase);
  const thumbJoints = [thumbBase];
  let thumbParent = thumbBase;
  let thumbTip!: THREE.Object3D;
  THUMB_SHAPE.seg.forEach((len, i) => {
    const r = THUMB_SHAPE.r * (1 - i * 0.06);
    segment(thumbParent, r, len);
    if (i < 2) {
      const j = new THREE.Group();
      j.position.z = -len;
      thumbParent.add(j);
      thumbJoints.push(j);
      thumbParent = j;
    } else {
      const n = mesh(new THREE.SphereGeometry(r * 0.8, 12, 8), nail, thumbParent);
      n.position.set(-r * 0.62, 0, -len * 0.75);
      n.scale.set(0.32, 1, 1.25);
      thumbTip = new THREE.Object3D();
      thumbTip.position.set(r * 0.35, 0, -len - r * 0.7);
      thumbParent.add(thumbTip);
    }
  });

  function apply(p: PoseAngles): void {
    palm.rotation.x = p.palmPitch;
    for (const f of FINGERS) {
      const [spread, a, b, c] = p.fingers[f];
      const [k, j1, j2] = fingerJoints[f];
      k.rotation.set(a, spread, 0);
      j1.rotation.x = b;
      j2.rotation.x = c;
    }
    const [yaw, pitch, roll, j1, j2] = p.thumb;
    thumbBase.rotation.set(pitch, yaw, roll);
    // Thumb joints bend towards the index (inwards, around the thumb's own y).
    thumbJoints[1].rotation.set(0, j1, 0);
    thumbJoints[2].rotation.set(0, j2, 0);

    // Re-centre: the point between the index and thumb tips goes to the origin.
    model.position.set(0, 0, 0);
    object.updateMatrixWorld(true);
    const a = tips.index.getWorldPosition(new THREE.Vector3());
    const b = thumbTip.getWorldPosition(new THREE.Vector3());
    const mid = a.add(b).multiplyScalar(0.5);
    model.worldToLocal(mid); // model-space point (model has no offset yet)
    model.position.copy(mid).negate();
  }

  let from = POSES.open;
  let to = POSES.open;
  let shown = POSES.open;
  let blend = 1;
  apply(shown);
  object.visible = false;

  return {
    object,
    setPose(p) {
      if (POSES[p] === to) return;
      from = shown;
      to = POSES[p];
      blend = 0;
    },
    setTarget(world) {
      object.position.copy(world);
    },
    setVisible(v) {
      object.visible = v;
    },
    update(dt) {
      if (blend >= 1) return;
      blend = Math.min(1, blend + dt / 0.11);
      shown = lerpAngles(from, to, blend * blend * (3 - 2 * blend));
      apply(shown);
    },
    dispose() {
      object.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
