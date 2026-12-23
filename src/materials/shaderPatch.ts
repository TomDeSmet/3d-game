import type * as THREE from 'three';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/**
 * Adds a shader patch to a built-in material. Patches stack (each keeps the
 * previous onBeforeCompile) and get their own program-cache key.
 */
export function patchShader(material: THREE.Material, key: string, patch: (shader: Shader) => void): void {
  const previous = material.onBeforeCompile.bind(material);
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    patch(shader);
  };
  material.customProgramCacheKey = () => `${previousKey()}|${key}`;
}

/** Replaces `anchor` (which must exist) with `anchor` followed by `code`. */
export function after(source: string, anchor: string, code: string): string {
  if (!source.includes(anchor)) throw new Error(`Shader anchor not found: ${anchor}`);
  return source.replace(anchor, `${anchor}\n${code}`);
}

/** Per-vertex roughness: multiplies the material's roughness by a `roughness` vertex attribute. */
export function useVertexRoughness(material: THREE.MeshStandardMaterial): void {
  patchShader(material, 'vertex-roughness', (shader) => {
    shader.vertexShader = after(
      `attribute float roughness;\nvarying float vVertexRoughness;\n${shader.vertexShader}`,
      '#include <begin_vertex>',
      'vVertexRoughness = roughness;',
    );
    shader.fragmentShader = after(
      `varying float vVertexRoughness;\n${shader.fragmentShader}`,
      '#include <roughnessmap_fragment>',
      'roughnessFactor *= vVertexRoughness;',
    );
  });
}
