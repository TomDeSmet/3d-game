import * as THREE from 'three';

/**
 * A grumpy brown bear that pops up out of the snow beside the adventurer,
 * winds up and gives him a whack, then burrows back down.
 */

export interface Bear {
  readonly object: THREE.Group;
  /**
   * Rises at `at`, facing `towards`, and swings; `onHit` fires at the moment the
   * paw connects, `onDone` when the bear is gone again.
   */
  attack(at: THREE.Vector3, towards: THREE.Vector3, onHit: () => void, onDone?: () => void): void;
  update(dt: number): void;
  dispose(): void;
}

const MM = 0.001;
/** Timeline, seconds. */
const T = { up: 0.45, windUp: 0.95, hit: 1.1, follow: 1.5, down: 2.1 } as const;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function createBear(): Bear {
  const object = new THREE.Group();
  object.name = 'bear';
  object.visible = false;
  const model = new THREE.Group();
  object.add(model);
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  const fur = keep(new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.95 }));
  const light = keep(new THREE.MeshStandardMaterial({ color: '#b98a5e', roughness: 0.9 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: '#1a1009', roughness: 0.4 }));
  const ball = keep(new THREE.SphereGeometry(1, 20, 14));
  const part = (mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, parent: THREE.Object3D = model) => {
    const m = new THREE.Mesh(ball, mat);
    m.scale.set(sx * MM, sy * MM, sz * MM);
    m.position.set(x * MM, y * MM, z * MM);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  // Body (model faces +z).
  part(fur, 8, 11, 7, 0, 10, 0);
  part(light, 5.5, 7, 3, 0, 9, 4.8);
  const head = new THREE.Group();
  head.position.set(0, 23 * MM, 1.5 * MM);
  head.scale.setScalar(MM);
  model.add(head);
  const headPart = (mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(ball, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    m.castShadow = true;
    head.add(m);
  };
  headPart(fur, 5.5, 5, 5, 0, 0, 0);
  headPart(light, 2.6, 2, 2.6, 0, -1.2, 4.2);
  headPart(dark, 1, 0.75, 0.8, 0, -0.4, 6.6);
  headPart(fur, 1.8, 1.8, 1.2, -4, 4, -0.5);
  headPart(fur, 1.8, 1.8, 1.2, 4, 4, -0.5);
  headPart(light, 1, 1, 0.6, -4, 4, 0.3);
  headPart(light, 1, 1, 0.6, 4, 4, 0.3);
  headPart(dark, 0.7, 0.7, 0.5, -2, 1.3, 4.5);
  headPart(dark, 0.7, 0.7, 0.5, 2, 1.3, 4.5);
  // Angry brows.
  const brow = keep(new THREE.BoxGeometry(2.6, 0.6, 0.6));
  for (const side of [-1, 1]) {
    const b = new THREE.Mesh(brow, dark);
    b.position.set(side * 2, 2.6, 4.3);
    b.rotation.z = side * -0.45;
    head.add(b);
  }

  // Arms; the one on +x does the swinging.
  const makeArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 7 * MM, 16 * MM, 1 * MM);
    model.add(shoulder);
    part(fur, 2.6, 7, 2.6, 0, -5, 0, shoulder);
    part(light, 2.4, 2, 2.6, 0, -11, 0.6, shoulder);
    return shoulder;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);
  armL.rotation.z = -0.3;

  let time = -1;
  let hit: (() => void) | null = null;
  let done: (() => void) | undefined;
  const base = new THREE.Vector3();

  return {
    object,
    attack(at, towards, onHit, onDone) {
      base.copy(at);
      object.position.copy(at);
      object.rotation.y = Math.atan2(towards.x - at.x, towards.z - at.z);
      object.visible = true;
      time = 0;
      hit = onHit;
      done = onDone;
    },
    update(dt) {
      if (time < 0) return;
      time += dt;
      // Rise out of the snow, then sink back.
      const rise = smooth(time / T.up) * (1 - smooth((time - T.follow) / (T.down - T.follow)));
      object.position.y = base.y - (1 - rise) * 36 * MM;
      // Wind up the right paw overhead, then swing it across.
      const wind = smooth((time - T.up) / (T.windUp - T.up));
      const swing = smooth((time - T.windUp) / (T.hit - T.windUp));
      armR.rotation.x = -wind * 2.6 + swing * 2.2;
      armR.rotation.z = 0.3 + wind * 0.4 - swing * 1.2;
      model.rotation.y = wind * 0.35 - swing * 0.7;
      model.rotation.x = swing * 0.2;
      head.rotation.z = Math.sin(time * 18) * 0.06 * (1 - wind);
      if (hit && time >= T.hit) {
        const h = hit;
        hit = null;
        h();
      }
      if (time >= T.down) {
        time = -1;
        object.visible = false;
        done?.();
      }
    },
    dispose() {
      object.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
