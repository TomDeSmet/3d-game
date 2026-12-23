import * as THREE from 'three';

/** Paper confetti popping above a tile: tumbling coloured flakes that flutter down. */

const MAX = 600;
const LIFETIME_S = 2.2;
const GRAVITY = 0.35;
const COLORS = ['#ff4d6d', '#ffd23f', '#3bceac', '#4d96ff', '#ff8c42', '#c77dff', '#ffffff'];

interface Flake {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  age: number;
  floor: number;
}

export interface Confetti {
  /** Pops `count` flakes from `at` (world space). */
  burst(at: THREE.Vector3, count?: number, power?: number): void;
  update(dt: number): void;
  dispose(): void;
}

export function createConfetti(scene: THREE.Scene, random: () => number = Math.random): Confetti {
  const geometry = new THREE.PlaneGeometry(0.0034, 0.002);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.InstancedMesh(geometry, material, MAX);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  const flakes: Flake[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const color = new THREE.Color();

  return {
    burst(at, count = 70, power = 1) {
      for (let i = 0; i < count && flakes.length < MAX; i++) {
        const a = random() * Math.PI * 2;
        const out = (0.02 + random() * 0.07) * power;
        flakes.push({
          pos: at.clone(),
          vel: new THREE.Vector3(Math.cos(a) * out, (0.12 + random() * 0.12) * power, Math.sin(a) * out),
          rot: new THREE.Euler(random() * 6, random() * 6, random() * 6),
          spin: new THREE.Vector3(random() * 14 - 7, random() * 14 - 7, random() * 14 - 7),
          age: 0,
          floor: at.y - 0.03,
        });
        mesh.setColorAt(flakes.length - 1, color.set(COLORS[Math.floor(random() * COLORS.length)]));
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    update(dt) {
      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i];
        f.age += dt;
        if (f.age >= LIFETIME_S) {
          // Keep instance colours aligned with the flakes array.
          const last = flakes.length - 1;
          if (i !== last && mesh.instanceColor) {
            mesh.getColorAt(last, color);
            mesh.setColorAt(i, color);
            mesh.instanceColor.needsUpdate = true;
          }
          flakes[i] = flakes[last];
          flakes.pop();
          continue;
        }
        const air = Math.exp(-3.5 * dt);
        f.vel.x *= air;
        f.vel.z *= air;
        f.vel.y = Math.max(f.vel.y - GRAVITY * dt, -0.03); // paper flutters at a slow terminal speed
        f.pos.addScaledVector(f.vel, dt);
        f.pos.x += Math.sin(f.age * 9 + i) * 0.004 * dt;
        f.pos.y = Math.max(f.floor, f.pos.y);
        f.rot.x += f.spin.x * dt;
        f.rot.y += f.spin.y * dt;
        f.rot.z += f.spin.z * dt;
      }
      flakes.forEach((f, i) => {
        const shrink = Math.min(1, (LIFETIME_S - f.age) / 0.3);
        mesh.setMatrixAt(i, m.compose(f.pos, q.setFromEuler(f.rot), one.setScalar(shrink)));
      });
      mesh.count = flakes.length;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
