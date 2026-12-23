import * as THREE from 'three';

/** A glittering glass pot full of sweets: the treasure at the end of the hidden path. */

export interface CandyPot {
  readonly object: THREE.Group;
  /** Stands the pot on the snow at `at`. */
  placeAt(at: THREE.Vector3): void;
  /** Lid pops off (true) or back on (false). */
  open(open: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

const MM = 0.001;
const CANDY_COLORS = ['#ff3b5c', '#ffd400', '#28d17c', '#3fa9ff', '#ff7ae0', '#ff8a00', '#ffffff'];

export function createCandyPot(random: () => number = Math.random): CandyPot {
  const object = new THREE.Group();
  object.name = 'candy-pot';
  const body = new THREE.Group();
  object.add(body);
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // Glass jar, slightly bulging.
  const profile = [
    [0, 0], [6.5, 0], [8.5, 3], [9, 8], [8, 13], [6, 15], [6, 17],
  ].map(([x, y]) => new THREE.Vector2(x * MM, y * MM));
  const glass = new THREE.Mesh(
    keep(new THREE.LatheGeometry(profile, 32)),
    keep(new THREE.MeshPhysicalMaterial({
      color: '#e8f6ff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.32,
      clearcoat: 1, side: THREE.DoubleSide, depthWrite: false,
    })),
  );
  glass.renderOrder = 2;
  body.add(glass);

  // Sweets heaped inside.
  const candyGeo = keep(new THREE.SphereGeometry(1.7 * MM, 10, 8));
  for (let i = 0; i < 26; i++) {
    const mat = keep(new THREE.MeshStandardMaterial({
      color: CANDY_COLORS[i % CANDY_COLORS.length], roughness: 0.25,
      emissive: CANDY_COLORS[i % CANDY_COLORS.length], emissiveIntensity: 0.15,
    }));
    const candy = new THREE.Mesh(candyGeo, mat);
    const layer = Math.floor(i / 7);
    const a = random() * Math.PI * 2;
    const r = random() * (6 - layer * 0.6) * MM;
    candy.position.set(Math.cos(a) * r, (2 + layer * 3 + random()) * MM, Math.sin(a) * r);
    candy.scale.set(1, 0.8 + random() * 0.3, 1);
    body.add(candy);
  }

  // Golden lid with a knob.
  const gold = keep(new THREE.MeshStandardMaterial({ color: '#ffcf4a', metalness: 1, roughness: 0.25, emissive: '#ffae00', emissiveIntensity: 0.2 }));
  const lid = new THREE.Group();
  const cap = new THREE.Mesh(keep(new THREE.CylinderGeometry(7 * MM, 7 * MM, 2.5 * MM, 32)), gold);
  const knob = new THREE.Mesh(keep(new THREE.SphereGeometry(2 * MM, 16, 12)), gold);
  knob.position.y = 2.2 * MM;
  lid.add(cap, knob);
  lid.position.y = 18 * MM;
  body.add(lid);
  // A red ribbon round the neck.
  const ribbon = new THREE.Mesh(
    keep(new THREE.TorusGeometry(6.3 * MM, 0.8 * MM, 8, 32)),
    keep(new THREE.MeshStandardMaterial({ color: '#d6223a', roughness: 0.5 })),
  );
  ribbon.rotation.x = Math.PI / 2;
  ribbon.position.y = 15.5 * MM;
  body.add(ribbon);

  body.traverse((o) => {
    if (o instanceof THREE.Mesh && o !== glass) o.castShadow = true;
  });

  // Glint: a warm light and star sprites twinkling around the jar.
  const light = new THREE.PointLight('#ffd27a', 0.002, 0.08, 2);
  light.position.y = 12 * MM;
  object.add(light);
  const starTex = keep(starTexture());
  const stars: { sprite: THREE.Sprite; phase: number; speed: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: starTex, transparent: true, depthWrite: false, toneMapped: false, color: '#fff4c2' })));
    stars.push({ sprite, phase: random() * Math.PI * 2, speed: 2 + random() * 2 });
    object.add(sprite);
  }

  // Golden pillar of light rising from the jar far beyond the top of the view.
  const beamHeight = 4;
  const beamMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ffc94a') }, uStrength: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormalV; varying vec3 vViewDir; varying float vY;
      void main() {
        vY = position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; uniform float uStrength;
      varying vec3 vNormalV; varying vec3 vViewDir; varying float vY;
      void main() {
        float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float core = pow(facing, 2.5);
        float base = smoothstep(0.0, 0.03, vY);
        float shimmer = 0.85 + 0.15 * sin(vY * 120.0 - uTime * 3.0);
        gl_FragColor = vec4(uColor * core * base * shimmer * uStrength, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, toneMapped: false,
  }));
  const beam = new THREE.Mesh(keep(new THREE.CylinderGeometry(7 * MM, 7 * MM, beamHeight, 32, 1, true)), beamMat);
  beam.geometry.translate(0, beamHeight / 2, 0); // vY measured from the beam's foot
  beam.position.y = 14 * MM;
  beam.renderOrder = 3;
  beam.frustumCulled = false;
  object.add(beam);

  let clock = 0;
  let lidOpen = 0;
  let lidTarget = 0;

  return {
    object,
    placeAt(at) {
      object.position.copy(at);
      object.visible = true;
    },
    open(o) {
      lidTarget = o ? 1 : 0;
    },
    update(dt) {
      clock += dt;
      lidOpen += (lidTarget - lidOpen) * (1 - Math.exp(-dt * 6));
      body.position.y = (1 + Math.sin(clock * 2.2)) * 0.6 * MM * (1 - lidOpen);
      body.rotation.y = clock * 0.4;
      lid.position.set(lidOpen * 9 * MM, 18 * MM + lidOpen * 6 * MM, 0);
      lid.rotation.z = -lidOpen * 1.1;
      const pulse = 0.5 + 0.5 * Math.sin(clock * 4);
      beamMat.uniforms.uTime.value = clock;
      beamMat.uniforms.uStrength.value = 0.75 + 0.25 * pulse + lidOpen * 0.5;
      gold.emissiveIntensity = 0.15 + 0.5 * pulse;
      light.intensity = 0.0015 + 0.002 * pulse + lidOpen * 0.004;
      stars.forEach((s, i) => {
        const a = clock * 0.7 + (i / stars.length) * Math.PI * 2;
        const tw = Math.max(0, Math.sin(clock * s.speed + s.phase));
        s.sprite.position.set(Math.cos(a) * 11 * MM, (6 + 10 * ((i * 0.37) % 1) + 3 * Math.sin(clock + i)) * MM, Math.sin(a) * 11 * MM);
        s.sprite.scale.setScalar((1.5 + 4 * tw ** 3) * MM);
        s.sprite.material.opacity = tw;
      });
    },
    dispose() {
      object.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}

function starTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, 'rgba(255,240,180,0.6)');
  grad.addColorStop(1, 'rgba(255,220,120,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  for (const [w, h] of [[3, 30], [30, 3]]) g.fillRect(32 - w, 32 - h, w * 2, h * 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
