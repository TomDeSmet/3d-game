import * as THREE from 'three';

/** Little bursts of powder snow where the adventurer lands or belly-flops. */

const PARTICLES = 18;
const LIFETIME_S = 0.7;
const GRAVITY = 0.22;

interface Puff {
  points: THREE.Points;
  velocities: Float32Array;
  floor: number;
  age: number;
}

export interface SnowPuffs {
  /** strength 0..1: a soft landing is ~0.4, a belly flop 1. */
  burst(at: THREE.Vector3, strength: number): void;
  update(dt: number): void;
  dispose(): void;
}

function flakeTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createSnowPuffs(scene: THREE.Scene, random: () => number = Math.random): SnowPuffs {
  const texture = flakeTexture();
  const puffs: Puff[] = [];

  return {
    burst(at, strength) {
      const positions = new Float32Array(PARTICLES * 3);
      const velocities = new Float32Array(PARTICLES * 3);
      for (let i = 0; i < PARTICLES; i++) {
        const a = random() * Math.PI * 2;
        const r = 0.002 + random() * 0.004 * strength;
        positions.set([at.x + Math.cos(a) * r, at.y + 0.001, at.z + Math.sin(a) * r], i * 3);
        const speed = (0.02 + random() * 0.05) * strength;
        velocities.set([Math.cos(a) * speed, (0.02 + random() * 0.05) * strength, Math.sin(a) * speed], i * 3);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const material = new THREE.PointsMaterial({
        map: texture,
        size: 0.0035 + 0.002 * strength,
        transparent: true,
        depthWrite: false,
        color: '#f4f8ff',
      });
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      scene.add(points);
      puffs.push({ points, velocities, floor: at.y, age: 0 });
    },
    update(dt) {
      for (let p = puffs.length - 1; p >= 0; p--) {
        const puff = puffs[p];
        puff.age += dt;
        const material = puff.points.material as THREE.PointsMaterial;
        if (puff.age >= LIFETIME_S) {
          scene.remove(puff.points);
          puff.points.geometry.dispose();
          material.dispose();
          puffs.splice(p, 1);
          continue;
        }
        const attr = puff.points.geometry.getAttribute('position') as THREE.BufferAttribute;
        const pos = attr.array as Float32Array;
        const v = puff.velocities;
        const drag = Math.exp(-4 * dt);
        for (let i = 0; i < PARTICLES; i++) {
          v[i * 3] *= drag;
          v[i * 3 + 2] *= drag;
          v[i * 3 + 1] -= GRAVITY * dt;
          pos[i * 3] += v[i * 3] * dt;
          pos[i * 3 + 1] = Math.max(puff.floor, pos[i * 3 + 1] + v[i * 3 + 1] * dt);
          pos[i * 3 + 2] += v[i * 3 + 2] * dt;
        }
        attr.needsUpdate = true;
        material.opacity = 1 - (puff.age / LIFETIME_S) ** 2;
      }
    },
    dispose() {
      for (const puff of puffs) {
        scene.remove(puff.points);
        puff.points.geometry.dispose();
        (puff.points.material as THREE.Material).dispose();
      }
      puffs.length = 0;
      texture.dispose();
    },
  };
}
