import * as THREE from 'three';
import { HEX_SIZE, type Hex } from '../hex/hexMath';
import { after, patchShader } from '../materials/shaderPatch';

/**
 * The hex grid, drawn by the terrain's own shader: each fragment finds its hex
 * cell from its world position and its distance to the nearest cell edge, so
 * lines lie exactly on the snow, stay crisp at any zoom, and are lit and
 * shadowed like the surface they're painted on. Legal-move outlines and the
 * hovered cell are drawn the same way, with a faint glow so they read in shadow.
 */

const MAX_LEGAL = 6;
/** Grid line width on the terrain, metres. */
const LINE_WIDTH = 0.0006;

export interface HexGridOverlay {
  /** Outlines the legal cells; fills `hovered` if it is one of them. Empty list clears. */
  setHighlights(legal: readonly Hex[], hovered: Hex | null): void;
}

export function installHexGrid(material: THREE.MeshStandardMaterial, radius: number): HexGridOverlay {
  const uniforms = {
    uHexSize: { value: HEX_SIZE },
    uBoardRadius: { value: radius },
    uLineWidth: { value: LINE_WIDTH },
    uLineColor: { value: new THREE.Color('#3d5068') },
    uRingColor: { value: new THREE.Color('#fff1d2') },
    uFillColor: { value: new THREE.Color('#ffc861') },
    /** (q, r, active) per legal cell. */
    uLegal: { value: Array.from({ length: MAX_LEGAL }, () => new THREE.Vector3()) },
    /** (q, r, active) for the hovered cell. */
    uHover: { value: new THREE.Vector3() },
  };

  patchShader(material, 'hex-grid', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = after(
      `varying vec3 vGridWorld;\n${shader.vertexShader}`,
      '#include <project_vertex>',
      'vGridWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = after(
      `varying vec3 vGridWorld;
uniform float uHexSize;
uniform float uBoardRadius;
uniform float uLineWidth;
uniform vec3 uLineColor;
uniform vec3 uRingColor;
uniform vec3 uFillColor;
uniform vec3 uLegal[${MAX_LEGAL}];
uniform vec3 uHover;

vec2 gridCubeRound(vec2 qr) {
  vec3 c = vec3(qr.x, qr.y, -qr.x - qr.y);
  vec3 rc = floor(c + 0.5);
  vec3 d = abs(rc - c);
  if (d.x > d.y && d.x > d.z) rc.x = -rc.y - rc.z;
  else if (d.y > d.z) rc.y = -rc.x - rc.z;
  return rc.xy;
}
bool gridOnBoard(vec2 h) {
  return max(max(abs(h.x), abs(h.y)), abs(h.x + h.y)) < uBoardRadius + 0.5;
}
bool gridSame(vec2 a, vec3 b) {
  return b.z > 0.5 && abs(a.x - b.x) < 0.5 && abs(a.y - b.y) < 0.5;
}
${shader.fragmentShader}`,
      '#include <color_fragment>',
      `
  // --- hex grid ---
  vec2 gp = vGridWorld.xz;
  vec2 cell = gridCubeRound(vec2((sqrt(3.0) / 3.0 * gp.x - gp.y / 3.0) / uHexSize, (2.0 / 3.0 * gp.y) / uHexSize));
  vec2 centre = vec2(uHexSize * sqrt(3.0) * (cell.x + cell.y * 0.5), uHexSize * 1.5 * cell.y);
  vec2 local = gp - centre;
  // Pointy-top cell: edge normals at 0°, 60°, 120°.
  float d0 = dot(local, vec2(1.0, 0.0));
  float d1 = dot(local, vec2(0.5, 0.8660254));
  float d2 = dot(local, vec2(-0.5, 0.8660254));
  float m = max(max(abs(d0), abs(d1)), abs(d2));
  float apothem = uHexSize * 0.8660254;
  float edgeDist = apothem - m;
  // Neighbour across the nearest edge, so the board's outer boundary is drawn full width.
  vec2 across = abs(d0) >= m ? vec2(sign(d0), 0.0) : abs(d1) >= m ? vec2(0.0, sign(d1)) : vec2(-sign(d2), sign(d2));
  bool inside = gridOnBoard(cell);
  bool drawn = inside || gridOnBoard(cell + across);
  float aa = fwidth(edgeDist) * 1.2;
  float gridLine = drawn ? 1.0 - smoothstep(uLineWidth * 0.5 - aa, uLineWidth * 0.5 + aa, edgeDist) : 0.0;
  diffuseColor.rgb = mix(diffuseColor.rgb, uLineColor, gridLine * 0.5);

  float legal = 0.0;
  for (int i = 0; i < ${MAX_LEGAL}; i++) if (inside && gridSame(cell, uLegal[i])) legal = 1.0;
  float ring = legal * smoothstep(apothem * 0.1 - aa, apothem * 0.1 + aa, edgeDist) * (1.0 - smoothstep(apothem * 0.24 - aa, apothem * 0.24 + aa, edgeDist));
  float fill = legal * (gridSame(cell, uHover) ? 1.0 : 0.0) * smoothstep(apothem * 0.1 - aa, apothem * 0.1 + aa, edgeDist);
  diffuseColor.rgb = mix(diffuseColor.rgb, uRingColor, ring * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, uFillColor, fill * 0.45);
`,
    );
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance += uRingColor * ring * 0.35 + uFillColor * fill * 0.18;',
    );
  });

  return {
    setHighlights(legal, hovered) {
      uniforms.uLegal.value.forEach((v, i) => {
        const h = legal[i];
        v.set(h?.q ?? 0, h?.r ?? 0, h ? 1 : 0);
      });
      uniforms.uHover.value.set(hovered?.q ?? 0, hovered?.r ?? 0, hovered ? 1 : 0);
    },
  };
}
