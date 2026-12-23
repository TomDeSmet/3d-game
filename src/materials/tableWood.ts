import * as THREE from 'three';
import { after, patchShader } from './shaderPatch';

/** Photo of real wood (Texturelabs Wood 189), downsized to 4096 px wide. */
const PHOTO_URL = `${import.meta.env.BASE_URL}textures/table-wood.jpg`;
/** Real-world size the photo represents, in metres (keeps its 4096×2892 aspect). Grain runs along x. */
const PHOTO_SIZE = new THREE.Vector2(1.0, 1.0 * (2892 / 4096));
/** Plank width (across the grain) and length (along it), in metres. */
const PLANK_WIDTH = 0.1;
const PLANK_LENGTH = 0.6;

/**
 * Tabletop made of planks cut from one wood photo. Each plank samples a random
 * patch of the photo, randomly mirrored and slightly re-toned, with dark seams
 * between them, so the photo never visibly repeats. Expects UVs in metres
 * (x along the planks).
 */
export function createTableMaterial(anisotropy: number): THREE.MeshPhysicalMaterial {
  const map = new THREE.TextureLoader().load(PHOTO_URL);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = anisotropy;

  const material = new THREE.MeshPhysicalMaterial({
    map,
    roughness: 0.55,
    clearcoat: 0.35,
    clearcoatRoughness: 0.35,
  });

  patchShader(material, 'table-planks', (shader) => {
    shader.uniforms.photoSize = { value: PHOTO_SIZE };
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <map_pars_fragment>',
      /* glsl */ `
uniform vec2 photoSize;
float plankHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`,
    ).replace(
      '#include <map_fragment>',
      /* glsl */ `
{
  const float PW = ${PLANK_WIDTH.toFixed(4)};
  const float PL = ${PLANK_LENGTH.toFixed(4)};
  vec2 m = vMapUv;
  float row = floor(m.y / PW);
  float along = m.x + plankHash(vec2(row, 1.0)) * PL; // stagger the joints per row
  float seg = floor(along / PL);
  vec2 id = vec2(row, seg);
  vec2 local = vec2(along - seg * PL, m.y - row * PW);
  float edge = min(min(local.x, PL - local.x), min(local.y, PW - local.y));
  if (plankHash(id + 0.31) > 0.5) local.x = PL - local.x;
  if (plankHash(id + 0.77) > 0.5) local.y = PW - local.y;
  vec2 offset = vec2(plankHash(id + 1.13), plankHash(id + 2.29)) * (photoSize - vec2(PL, PW));
  vec2 puv = (local + offset) / photoSize;
  // Continuous derivatives so mip selection doesn't break at plank borders.
  vec4 wood = textureGrad(map, puv, dFdx(m) / photoSize, dFdy(m) / photoSize);
  // Per-plank tone: a little lighter/darker and warmer/cooler.
  float tone = 0.86 + 0.28 * plankHash(id + 3.71);
  float warm = plankHash(id + 4.53) - 0.5;
  wood.rgb *= tone * vec3(1.0 + 0.08 * warm, 1.0, 1.0 - 0.1 * warm);
  // Seams: a thin dark gap with soft bevel shading, antialiased.
  float aa = max(fwidth(edge), 1e-5);
  float gap = smoothstep(0.0004, 0.0004 + aa, edge);
  float bevel = smoothstep(0.0004, 0.003, edge);
  wood.rgb *= mix(0.25, 1.0, gap) * mix(0.8, 1.0, bevel);
  diffuseColor *= wood;
}
`,
    );
  });
  return material;
}
