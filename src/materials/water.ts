import type * as THREE from 'three';
import { after, patchShader } from './shaderPatch';

/** Shared clock for every animated-water material; advance it once per frame. */
const uWaterTime = { value: 0 };

export function updateWater(dt: number): void {
  uWaterTime.value += dt;
}

/**
 * Animates the stream on a terrain material that uses vertex roughness: glossy
 * vertices (the stream) get flowing ripples, moving glints and a rippled normal.
 * Must be applied after `useVertexRoughness`.
 */
export function useFlowingWater(material: THREE.MeshStandardMaterial): void {
  patchShader(material, 'flowing-water', (shader) => {
    shader.uniforms.uWaterTime = uWaterTime;
    shader.vertexShader = after(
      `varying vec3 vWaterWorld;\n${shader.vertexShader}`,
      '#include <worldpos_vertex>',
      'vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    const common = /* glsl */ `
uniform float uWaterTime;
varying vec3 vWaterWorld;
float waterHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float waterNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1, 0)), f.x), mix(waterHash(i + vec2(0, 1)), waterHash(i + vec2(1, 1)), f.x), f.y);
}
// Two layers drifting downstream (+x) at different speeds.
float waterHeight(vec2 p) {
  float t = uWaterTime;
  return waterNoise(p * vec2(900.0, 1500.0) - vec2(t * 2.2, t * 0.3)) * 0.6
       + waterNoise(p * vec2(2200.0, 3200.0) - vec2(t * 3.6, -t * 0.5)) * 0.4;
}`;
    shader.fragmentShader = after(
      `${common}\n${shader.fragmentShader}`,
      '#include <color_fragment>',
      `
  // --- flowing water --- (stream vertices have roughness ~0.1, snow ~0.82)
  float waterMask = 1.0 - smoothstep(0.15, 0.6, vVertexRoughness);
  float waterH = waterHeight(vWaterWorld.xz);
  float waterGlint = smoothstep(0.72, 0.9, waterH);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.85 + 0.3 * waterH) + vec3(0.55, 0.8, 1.0) * waterGlint * 0.5, waterMask);
`,
    );
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <normal_fragment_maps>',
      `
  {
    float e = 0.00025;
    vec2 p = vWaterWorld.xz;
    vec2 grad = vec2(waterHeight(p + vec2(e, 0.0)) - waterHeight(p - vec2(e, 0.0)), waterHeight(p + vec2(0.0, e)) - waterHeight(p - vec2(0.0, e)));
    vec3 tilt = (viewMatrix * vec4(-grad.x, 0.0, -grad.y, 0.0)).xyz * 0.35;
    normal = normalize(normal + tilt * waterMask);
  }`,
    );
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance += vec3(0.35, 0.6, 0.85) * waterGlint * waterMask * 0.25;',
    );
  });
}
