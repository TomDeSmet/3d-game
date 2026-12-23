import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

/** The shader patches hook into these built-in chunks; fail loudly if a three.js update moves them. */
describe('shader patch anchors exist in the standard material', () => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  it.each(['#include <begin_vertex>', '#include <project_vertex>'])('vertex: %s', (anchor) => {
    expect(vertexShader).toContain(anchor);
  });
  it.each(['#include <color_fragment>', '#include <roughnessmap_fragment>', '#include <emissivemap_fragment>'])('fragment: %s', (anchor) => {
    expect(fragmentShader).toContain(anchor);
  });
  it('colour is applied before emissive, so grid values exist when the glow is added', () => {
    expect(fragmentShader.indexOf('#include <color_fragment>')).toBeLessThan(fragmentShader.indexOf('#include <emissivemap_fragment>'));
  });
});
