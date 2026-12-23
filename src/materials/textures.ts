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

/**
 * Round pebbles scattered on a jittered grid. Returns the pebble's shading
 * (lit from the upper left) or null when (x, y) is not on a pebble.
 * Tiles horizontally with `periodCells` cells.
 */
function pebble(x: number, y: number, cell: number, density: number, seed: number, periodCells: number): number | null {
  const cx = Math.floor(x / cell);
  const cy = Math.floor(y / cell);
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const gx = cx + ox;
      const gy = cy + oy;
      const wx = ((gx % periodCells) + periodCells) % periodCells;
      if (hash2(wx, gy, seed) > density) continue;
      const px = (gx + 0.2 + 0.6 * hash2(wx, gy, seed + 1)) * cell;
      const py = (gy + 0.2 + 0.6 * hash2(wx, gy, seed + 2)) * cell;
      const radius = cell * (0.22 + 0.3 * hash2(wx, gy, seed + 3));
      const dx = (x - px) / radius;
      const dy = (y - py) / (radius * 0.75);
      const d2 = dx * dx + dy * dy;
      // Rows grow upwards (v), so +dy is the top of the pebble: lit from the upper left.
      if (d2 < 1) return 0.78 + 0.3 * (-dx * 0.6 + dy * 0.6) * (1 - d2) + 0.12 * (1 - d2);
    }
  }
  return null;
}

const cache = new Map<string, THREE.DataTexture>();
function cached(key: string, make: () => THREE.DataTexture): THREE.DataTexture {
  let t = cache.get(key);
  if (!t) cache.set(key, (t = make()));
  return t;
}

/** Light oak floorboard-style tabletop. One texture repeat = TABLE_TEXTURE_METRES. Planks run along x. */
export const TABLE_TEXTURE_METRES = 0.8;
export function tableWoodTexture(): THREE.DataTexture {
  return cached('table', () => {
    const size = 1024;
    const planks = 8;
    const plankPx = size / planks;
    const light = hex('#8f5f37');
    const dark = hex('#4f301a');
    return makeTexture(size, size, (x, y) => {
      const plank = Math.floor(y / plankPx);
      const inPlank = (y % plankPx) / plankPx;
      // Each plank: own tone, grain phase and a butt joint at a random position.
      const tone = 0.85 + 0.25 * hash2(plank, 0, 11);
      const joint = Math.floor(hash2(plank, 1, 11) * size);
      const u = x / size;
      const warp = fbm2(u * 4, inPlank * 2 + plank * 3.1, 3, 12 + plank, 4, 0);
      const rings = 0.5 + 0.5 * Math.sin((inPlank * 14 + warp * 4.5 + hash2(plank, 2, 11) * 6) * Math.PI * 2);
      const fine = valueNoise2(u * 512, y * 0.9, 13, 512, 0);
      let c = mix(light, dark, 0.32 + 0.22 * rings ** 4 + 0.12 * fine + 0.18 * warp);
      c = scale(c, tone);
      const edge = Math.min(y % plankPx, plankPx - (y % plankPx));
      const jointDist = Math.min(Math.abs(x - joint), size - Math.abs(x - joint));
      if (edge < 1.5 || jointDist < 1.2) c = scale(c, 0.45);
      return c;
    });
  });
}

/** Dark lacquered walnut for the plinth. */
export function walnutTexture(): THREE.DataTexture {
  return cached('walnut', () => {
    const size = 512;
    const light = hex('#5a3a24');
    const dark = hex('#24160d');
    return makeTexture(size, size, (x, y) => {
      const u = x / size;
      const v = y / size;
      const warp = fbm2(u * 3, v * 3, 4, 21, 3, 3);
      const rings = 0.5 + 0.5 * Math.sin((v * 22 + warp * 6) * Math.PI * 2);
      const fine = valueNoise2(u * 256, v * 6, 22, 256, 6);
      return mix(light, dark, 0.3 + 0.45 * rings ** 2 + 0.2 * fine);
    });
  });
}

/**
 * Cut-away earth strata for the plinth's side walls. v = 0 is the bottom of
 * the cut, v = 1 its top edge (with a fringe of grass). Tiles along u.
 */
export function strataTexture(): THREE.DataTexture {
  return cached('strata', () => {
    const width = 1024;
    const height = 256;
    // Top of each layer (in v), bottom-up, with its colour.
    const layers: { top: number; color: RGB; pebbles?: number }[] = [
      { top: 0.2, color: hex('#46413d') }, // bedrock
      { top: 0.44, color: hex('#7a736a'), pebbles: 0.55 }, // grey stone & gravel
      { top: 0.6, color: hex('#9b6c3f') }, // ochre clay
      { top: 0.84, color: hex('#6a4a30'), pebbles: 0.25 }, // brown soil
      { top: 0.94, color: hex('#3a291c') }, // dark humus
      { top: 1.01, color: hex('#5f6d38') }, // grass fringe
    ];
    const pebbleLight = hex('#b3aca1');
    const periodU = 16;
    return makeTexture(width, height, (x, y) => {
      const u = x / width;
      const v = y / height; // DataTexture row 0 is v = 0, the bottom of the wall
      let index = 0;
      for (; index < layers.length - 1; index++) {
        const wobble = (fbm2(u * periodU, index * 7.3, 3, 31, periodU, 0) - 0.5) * 0.07;
        const jag = index === layers.length - 2 ? (valueNoise2(u * 400, 0, 32, 400, 0) - 0.5) * 0.05 : 0;
        if (v < layers[index].top + wobble + jag) break;
      }
      const layer = layers[index];
      const grain = fbm2(u * 64, v * 16, 3, 33 + index, 64, 0);
      let c = scale(layer.color, 0.8 + 0.4 * grain);
      // Horizontal streaks in the rock layers.
      if (index <= 1) c = scale(c, 0.9 + 0.15 * valueNoise2(u * 8, v * 60, 34, 8, 0));
      if (layer.pebbles) {
        const p = pebble(x, y, 14, layer.pebbles, 35 + index, width / 14);
        if (p !== null) c = scale(mix(pebbleLight, layer.color, 0.55), p);
      }
      return c;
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
