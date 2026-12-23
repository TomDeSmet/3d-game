import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TABLE_TEXTURE_METRES, tableWoodTexture } from '../materials/textures';

/**
 * "Photographing a model on a table" lighting:
 * - a warm desk-lamp spot light as the key, with soft shadows, falling off into a dark room;
 * - a cool, dim fill from above (window light) and a faint cool rim light from behind;
 * - a studio-style environment map for reflections on varnish, metal, ice and water.
 */

const TABLE_SIZE = 6;
const LAMP_POSITION = new THREE.Vector3(-0.85, 1.0, 0.5);

/** Radius of the lamp's light pool relative to the model's radius. */
const POOL_SCALE = 1.12;

export interface Environment {
  readonly lamp: THREE.SpotLight;
  /** Narrows the lamp's cone to a pool of light just wider than a model of this radius (metres). */
  aimLamp(modelRadius: number): void;
  dispose(): void;
}

export function createEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Environment {
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => (disposables.push(x), x);

  scene.background = new THREE.Color('#0d0a08');

  // Reflections only; kept dim so the lamp stays the dominant light.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = own(pmrem.fromScene(room, 0.04).texture);
  scene.environmentIntensity = 0.15;
  room.dispose();
  pmrem.dispose();

  const lamp = new THREE.SpotLight('#ffd3a0', 7.5, 0, 0.3, 0.55, 2);
  lamp.position.copy(LAMP_POSITION);
  lamp.target.position.set(0.02, 0, -0.02);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.camera.near = 0.3;
  lamp.shadow.camera.far = 3;
  lamp.shadow.radius = 5;
  lamp.shadow.bias = -0.0002;
  lamp.shadow.normalBias = 0.0008;
  scene.add(lamp, lamp.target);

  const fill = new THREE.HemisphereLight('#b9c9ee', '#3a281b', 0.1);
  scene.add(fill);

  const rim = new THREE.DirectionalLight('#9bb4ff', 0.35);
  rim.position.set(0.6, 0.5, -0.9);
  scene.add(rim);

  // Varnished oak tabletop.
  const tableGeometry = own(new THREE.PlaneGeometry(TABLE_SIZE, TABLE_SIZE));
  const uv = tableGeometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * TABLE_SIZE) / TABLE_TEXTURE_METRES, (uv.getY(i) * TABLE_SIZE) / TABLE_TEXTURE_METRES);
  const tableTexture = tableWoodTexture();
  tableTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const table = new THREE.Mesh(
    tableGeometry,
    own(
      new THREE.MeshPhysicalMaterial({
        map: tableTexture,
        roughness: 0.6,
        clearcoat: 0.35,
        clearcoatRoughness: 0.35,
      }),
    ),
  );
  table.rotation.x = -Math.PI / 2;
  table.receiveShadow = true;
  table.name = 'table';
  scene.add(table);

  return {
    lamp,
    aimLamp(modelRadius) {
      const distance = lamp.position.distanceTo(lamp.target.position);
      lamp.angle = Math.atan((modelRadius * POOL_SCALE) / distance);
      lamp.penumbra = 0.45;
    },
    dispose() {
      scene.remove(lamp, lamp.target, fill, rim, table);
      for (const d of disposables) d.dispose();
    },
  };
}
