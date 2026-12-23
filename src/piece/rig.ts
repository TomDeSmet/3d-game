import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * The adventurer miniature: a little winter explorer with a wide-brimmed hat,
 * scarf, backpack and a lantern, built from primitives around a joint hierarchy
 * so it can be animated procedurally.
 *
 * Modelled in millimetres (the `model` group is scaled to metres). The figure
 * faces +z, its feet stand on y = 0 and its left hand (lantern) is on +x.
 */

const MM = 0.001;

/** Hip height above the soles. */
export const HIP_Y = 10.5;
const THIGH = 4.2;
const SHIN = 4.0;
/** Front edge of the boots, used as the pivot for falling flat on the belly. */
export const TOE_Z_MM = 2.9;

/** Total height (soles to hat crown) in metres. */
export const FIGURE_HEIGHT = 0.0275;
/**
 * The loop on top of the backpack that the hand pinches, in object space (metres)
 * when standing in the rest pose.
 */
export const GRAB_POINT = new THREE.Vector3(0, 20.7 * MM, -4.3 * MM);

export interface Joints {
  /** Pivot at the toes; rotating +x tips the whole figure forward onto its belly. */
  tumble: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  neck: THREE.Group;
  shoulderL: THREE.Group;
  shoulderR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  ankleL: THREE.Group;
  ankleR: THREE.Group;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
  eyes: THREE.Mesh[];
  mouth: THREE.Mesh;
  /** Kept upright in world space by the animator. */
  lantern: THREE.Group;
}

export interface Rig {
  readonly object: THREE.Group;
  readonly joints: Joints;
  readonly lanternLight: THREE.PointLight;
  dispose(): void;
}

const PALETTE = {
  coat: '#a3402c',
  coatTrim: '#e8dcc4',
  trousers: '#5b4b3c',
  boots: '#3a2416',
  skin: '#e7b08a',
  nose: '#e3907a',
  beard: '#b3582c',
  hat: '#6e4727',
  hatBand: '#2d1e13',
  feather: '#3f8f86',
  scarf: '#e2b136',
  mittens: '#4f7187',
  pack: '#7b532f',
  packFlap: '#664325',
  bedroll: '#557050',
  strap: '#3b2617',
  metal: '#2a2724',
  brass: '#c9a24a',
  eye: '#17110d',
};

export function createRig(): Rig {
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (color: string, roughness = 0.75, metalness = 0) => {
    const key = `${color}/${roughness}/${metalness}`;
    let m = materials.get(key);
    if (!m) materials.set(key, (m = own(new THREE.MeshStandardMaterial({ color, roughness, metalness }))));
    return m;
  };

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(own(geometry), material);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const group = (parent: THREE.Object3D, x = 0, y = 0, z = 0, name = '') => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  /** Capsule hanging down from its parent's origin. */
  const limb = (parent: THREE.Object3D, radius: number, length: number, material: THREE.Material) =>
    mesh(new THREE.CapsuleGeometry(radius, Math.max(0.01, length - 2 * radius), 4, 12), material, parent, 0, -length / 2, 0);

  const object = new THREE.Group();
  object.name = 'figure';
  const model = group(object);
  model.scale.setScalar(MM);

  const tumble = group(model, 0, 0, TOE_Z_MM, 'tumble');
  const body = group(tumble, 0, 0, -TOE_Z_MM);
  const hips = group(body, 0, HIP_Y, 0, 'hips');

  // --- Legs: thigh → knee → shin → ankle → boot.
  const legs = ([1, -1] as const).map((side) => {
    const leg = group(hips, side * 1.5, 0, 0);
    limb(leg, 1.35, THIGH + 0.6, mat(PALETTE.trousers, 0.85));
    const knee = group(leg, 0, -THIGH, 0);
    limb(knee, 1.15, SHIN, mat(PALETTE.trousers, 0.85));
    const ankle = group(knee, 0, -SHIN, 0);
    mesh(new THREE.CylinderGeometry(1.4, 1.35, 1.6, 14), mat(PALETTE.boots, 0.55), ankle, 0, -0.5, 0);
    mesh(new RoundedBoxGeometry(2.6, 1.5, 4.3, 2, 0.6), mat(PALETTE.boots, 0.55), ankle, 0, -1.55, 0.75);
    // Fur cuff on the boot.
    mesh(new THREE.TorusGeometry(1.35, 0.42, 8, 16), mat(PALETTE.coatTrim, 0.95), ankle, 0, 0.35, 0).rotation.x = Math.PI / 2;
    return { leg, knee, ankle };
  });

  // --- Torso: a flared winter coat.
  const spine = group(hips, 0, 0.5, 0, 'spine');
  const coatProfile = [
    [0, -3.6],
    [3.95, -3.6],
    [3.75, -1.5],
    [3.45, 0.5],
    [3.55, 3.5],
    [3.3, 6.0],
    [2.4, 7.1],
    [0, 7.4],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const coat = mesh(new THREE.LatheGeometry(coatProfile, 24), mat(PALETTE.coat, 0.8), spine);
  coat.scale.z = 0.82;
  const hem = mesh(new THREE.TorusGeometry(3.9, 0.45, 8, 24), mat(PALETTE.coatTrim, 0.95), spine, 0, -3.5, 0);
  hem.rotation.x = Math.PI / 2;
  hem.scale.y = 0.82;
  // Coat front: a trim stripe with buttons.
  mesh(new THREE.BoxGeometry(0.9, 9.5, 0.5), mat(PALETTE.coatTrim, 0.95), spine, 0, 1.3, 2.95);
  for (const y of [1.2, 3.4]) mesh(new THREE.SphereGeometry(0.42, 8, 6), mat(PALETTE.brass, 0.35, 0.8), spine, 0, y, 3.25);
  const belt = mesh(new THREE.TorusGeometry(3.5, 0.5, 8, 24), mat(PALETTE.strap, 0.6), spine, 0, -0.1, 0);
  belt.rotation.x = Math.PI / 2;
  belt.scale.y = 0.84;
  mesh(new RoundedBoxGeometry(1.5, 1.3, 0.6, 1, 0.2), mat(PALETTE.brass, 0.35, 0.8), spine, 0, -0.1, 2.95);

  // --- Backpack with a bedroll and the grab loop on top.
  mesh(new RoundedBoxGeometry(5.2, 6.4, 2.9, 2, 0.9), mat(PALETTE.pack, 0.7), spine, 0, 3.4, -4.1);
  mesh(new RoundedBoxGeometry(5.4, 2.6, 3.1, 2, 0.7), mat(PALETTE.packFlap, 0.7), spine, 0, 5.6, -4.1);
  mesh(new RoundedBoxGeometry(3.4, 2.2, 1.0, 2, 0.4), mat(PALETTE.packFlap, 0.7), spine, 0, 1.8, -5.8);
  const roll = mesh(new THREE.CylinderGeometry(1.35, 1.35, 6.6, 14), mat(PALETTE.bedroll, 0.9), spine, 0, 7.75, -4.0);
  roll.rotation.z = Math.PI / 2;
  for (const x of [-2, 2]) {
    const tie = mesh(new THREE.TorusGeometry(1.4, 0.22, 6, 14), mat(PALETTE.strap, 0.6), spine, x, 7.75, -4.0);
    tie.rotation.y = Math.PI / 2;
  }
  const loop = mesh(new THREE.TorusGeometry(0.85, 0.28, 6, 12, Math.PI), mat(PALETTE.strap, 0.6), spine, 0, 9.0, -4.3);
  loop.rotation.y = Math.PI / 2;
  // Shoulder straps.
  for (const x of [-1.9, 1.9]) {
    const strap = mesh(new THREE.BoxGeometry(0.8, 6.0, 0.4), mat(PALETTE.strap, 0.6), spine, x, 4.2, 2.75);
    strap.rotation.x = -0.12;
  }

  // --- Scarf: a wrap around the neck and a tail hanging over the chest.
  const wrap = mesh(new THREE.TorusGeometry(2.1, 1.0, 10, 18), mat(PALETTE.scarf, 0.95), spine, 0, 7.1, 0.1);
  wrap.rotation.x = Math.PI / 2;
  const tail = mesh(new RoundedBoxGeometry(1.5, 4.0, 0.6, 1, 0.25), mat(PALETTE.scarf, 0.95), spine, 1.3, 5.0, 3.1);
  tail.rotation.set(-0.15, 0, 0.18);

  // --- Arms: shoulder → upper arm → elbow → forearm → mitten.
  const arms = ([1, -1] as const).map((side) => {
    const shoulder = group(spine, side * 3.55, 6.1, 0);
    mesh(new THREE.SphereGeometry(1.35, 12, 10), mat(PALETTE.coat, 0.8), shoulder);
    limb(shoulder, 1.15, 3.8, mat(PALETTE.coat, 0.8));
    const elbow = group(shoulder, 0, -3.6, 0);
    limb(elbow, 1.0, 3.3, mat(PALETTE.coat, 0.8));
    const cuff = mesh(new THREE.TorusGeometry(1.0, 0.38, 8, 14), mat(PALETTE.coatTrim, 0.95), elbow, 0, -2.9, 0);
    cuff.rotation.x = Math.PI / 2;
    const mitten = mesh(new THREE.SphereGeometry(1.3, 12, 10), mat(PALETTE.mittens, 0.95), elbow, 0, -3.9, 0.15);
    mitten.scale.set(0.9, 1.1, 1);
    mesh(new THREE.SphereGeometry(0.55, 8, 6), mat(PALETTE.mittens, 0.95), elbow, -side * 0.9, -3.4, 0.6);
    return { shoulder, elbow };
  });

  // --- Lantern in the left mitten.
  const lantern = group(arms[0].elbow, 0, -4.2, 0.3, 'lantern');
  const handle = mesh(new THREE.TorusGeometry(0.75, 0.13, 6, 12, Math.PI), mat(PALETTE.metal, 0.4, 0.7), lantern, 0, -0.75, 0);
  handle.rotation.z = Math.PI;
  mesh(new THREE.ConeGeometry(1.05, 0.8, 8), mat(PALETTE.metal, 0.4, 0.7), lantern, 0, -1.9, 0);
  const glass = new THREE.MeshStandardMaterial({
    color: '#ffd9a0',
    emissive: '#ffa63d',
    emissiveIntensity: 2.6,
    roughness: 0.3,
  });
  own(glass);
  const flame = mesh(new THREE.CylinderGeometry(0.72, 0.72, 1.6, 10), glass, lantern, 0, -3.1, 0);
  flame.castShadow = false;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    mesh(new THREE.BoxGeometry(0.2, 1.7, 0.2), mat(PALETTE.metal, 0.4, 0.7), lantern, Math.cos(a) * 0.78, -3.1, Math.sin(a) * 0.78);
  }
  mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.45, 10), mat(PALETTE.metal, 0.4, 0.7), lantern, 0, -4.1, 0);
  const lanternLight = new THREE.PointLight('#ffad5c', 0.0009, 0.09, 2);
  lanternLight.position.set(0, -3.1, 0);
  lantern.add(lanternLight);

  // --- Head: a big round head with a ginger beard and an explorer's hat.
  const neck = group(spine, 0, 7.3, 0, 'neck');
  const head = group(neck, 0, 3.2, 0.2);
  mesh(new THREE.SphereGeometry(3.4, 24, 18), mat(PALETTE.skin, 0.6), head);
  mesh(new THREE.SphereGeometry(0.8, 12, 10), mat(PALETTE.nose, 0.55), head, 0, -0.35, 3.45);
  for (const side of [1, -1]) {
    const cheek = mesh(new THREE.SphereGeometry(0.75, 10, 8), mat('#e89a86', 0.7), head, side * 1.95, -0.6, 2.55);
    cheek.scale.set(1, 0.7, 0.5);
    mesh(new THREE.SphereGeometry(0.8, 10, 8), mat(PALETTE.skin, 0.6), head, side * 3.25, -0.2, 0.1); // ear
  }
  const eyes = [1, -1].map((side) => {
    const eye = mesh(new THREE.SphereGeometry(0.42, 10, 8), mat(PALETTE.eye, 0.25), head, side * 1.15, 0.55, 3.1);
    eye.scale.z = 0.6;
    return eye;
  });
  const [browL, browR] = [1, -1].map((side) => {
    const brow = mesh(new RoundedBoxGeometry(1.5, 0.45, 0.5, 1, 0.2), mat(PALETTE.beard, 0.9), head, side * 1.2, 1.45, 3.0);
    brow.rotation.x = -0.25;
    return brow;
  });
  const beard = mesh(new THREE.SphereGeometry(2.3, 18, 14), mat(PALETTE.beard, 0.95), head, 0, -1.9, 1.75);
  beard.scale.set(1.25, 1.0, 0.9);
  const moustache = mesh(new THREE.CapsuleGeometry(0.5, 1.9, 4, 8), mat(PALETTE.beard, 0.95), head, 0, -1.0, 3.3);
  moustache.rotation.z = Math.PI / 2;
  const mouth = mesh(new THREE.SphereGeometry(0.65, 10, 8), mat('#3a1410', 0.6), head, 0, -1.85, 3.62);
  mouth.scale.set(1.1, 0.15, 0.5);
  // Hat.
  const hat = group(head, 0, 2.0, -0.15);
  hat.rotation.set(-0.12, 0, 0.08);
  mesh(new THREE.CylinderGeometry(5.2, 5.3, 0.45, 28), mat(PALETTE.hat, 0.85), hat);
  mesh(new THREE.CylinderGeometry(2.55, 3.05, 3.1, 20), mat(PALETTE.hat, 0.85), hat, 0, 1.75, 0);
  mesh(new THREE.CylinderGeometry(3.08, 3.12, 0.75, 20), mat(PALETTE.hatBand, 0.6), hat, 0, 0.65, 0);
  const dent = mesh(new THREE.SphereGeometry(2.4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(PALETTE.hat, 0.85), hat, 0, 3.15, 0);
  dent.scale.y = 0.35;
  const feather = mesh(new THREE.SphereGeometry(0.75, 10, 8), mat(PALETTE.feather, 0.8), hat, 2.9, 1.9, -0.8);
  feather.scale.set(0.35, 3.0, 1.0);
  feather.rotation.set(-0.6, 0, -0.35);

  return {
    object,
    lanternLight,
    joints: {
      tumble,
      hips,
      spine,
      neck,
      shoulderL: arms[0].shoulder,
      shoulderR: arms[1].shoulder,
      elbowL: arms[0].elbow,
      elbowR: arms[1].elbow,
      legL: legs[0].leg,
      legR: legs[1].leg,
      kneeL: legs[0].knee,
      kneeR: legs[1].knee,
      ankleL: legs[0].ankle,
      ankleR: legs[1].ankle,
      browL,
      browR,
      eyes,
      mouth,
      lantern,
    },
    dispose() {
      object.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
