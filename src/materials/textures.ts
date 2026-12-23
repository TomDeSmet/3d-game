import * as THREE from 'three';
import { fbm2, hash2, valueNoise2 } from '../util/noise';

/**
 * Procedural "hand-made model" textures, generated once into DataTextures.
 * No DOM needed, so they work in tests too. Textures are cached and shared:
 * never dispose them from a material owner.
 */

type RGB = [number, number, number];

function hex(c: string): RGB {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function scale(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function makeTexture(width: number, height: number, shade: (x: number, y: number) => RGB): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = shade(x, y);
      const i = (y * width + x) * 4;
      data[i] = Math.max(0, Math.min(255, r));
      data[i + 1] = Math.max(0, Math.min(255, g));
      data[i + 2] = Math.max(0, Math.min(255, b));
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

const cache = new Map<string, THREE.DataTexture>();
function cached(key: string, make: () => THREE.DataTexture): THREE.DataTexture {
  let t = cache.get(key);
  if (!t) cache.set(key, (t = make()));
  return t;
}

/** Aspect (width / height) of the stone photo, 960×640. */
export const STONE_PHOTO_ASPECT = 960 / 640;

let stone: THREE.Texture | null | undefined;
/**
 * Photo of grey rock (Texturelabs Stone 122) for the plinth's side walls,
 * repeating in both directions; doubles as its own bump map. Null without a
 * DOM (tests). Cached and shared: never dispose it from a material owner.
 */
export function stoneTexture(): THREE.Texture | null {
  if (stone === undefined) {
    if (typeof document === 'undefined') return (stone = null);
    stone = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/Texturelabs_Stone_122S.jpg`);
    stone.colorSpace = THREE.SRGBColorSpace;
    stone.wrapS = stone.wrapT = THREE.MirroredRepeatWrapping; // hides seams in the non-tiling photo
    stone.anisotropy = 8;
  }
  return stone;
}

/**
 * Neutral grey detail (0.7–1.0) multiplied over vertex-coloured terrain: grit,
 * small stones and flock, so painted colours read as textured model surfaces.
 */
export function terrainDetailTexture(): THREE.DataTexture {
  return cached('terrain-detail', () => {
    const size = 512;
    return makeTexture(size, size, (x, y) => {
      const u = x / size;
      const v = y / size;
      const coarse = fbm2(u * 8, v * 8, 4, 51, 8, 8);
      const grit = valueNoise2(u * 512, v * 512, 52, 512, 512);
      const speckle = valueNoise2(u * 128, v * 128, 54, 128, 128);
      const k = 0.8 + 0.1 * coarse + 0.06 * grit + 0.04 * speckle;
      const g = 255 * Math.min(1, k);
      return [g, g, g];
    });
  });
}

/** Mossy earth with static-grass flock for open ground around the tiles. */
export function groundTexture(): THREE.DataTexture {
  return cached('ground', () => {
    const size = 512;
    const moss = hex('#5b6a35');
    const earth = hex('#5e4630');
    const straw = hex('#8c8450');
    return makeTexture(size, size, (x, y) => {
      const u = x / size;
      const v = y / size;
      const patches = fbm2(u * 12, v * 12, 4, 41, 12, 12);
      let c = mix(earth, moss, 0.35 + 0.5 * THREE.MathUtils.smoothstep(patches, 0.3, 0.7));
      // Fine flock: per-pixel tufts of lighter straw and darker shadow.
      const tuft = fbm2(u * 128, v * 128, 2, 43, 128, 128);
      c = scale(c, 0.8 + 0.4 * tuft);
      const fleck = hash2(x, y, 42);
      if (fleck > 0.95) c = mix(c, straw, 0.5);
      else if (fleck < 0.04) c = scale(c, 0.65);
      return c;
    });
  });
}
