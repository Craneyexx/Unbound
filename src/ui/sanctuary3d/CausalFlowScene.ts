/**
 * CausalFlowScene — Optical GLSL Dual-Current Ink-River Shader Backdrop for `CanonDivergenceSvg`.
 *
 * - Renders two soft flowing luminous currents (gilded canon upper current + jade branch lower river)
 *   whose separation tracks `divergenceRatio` (0..1) and ripples gently with pointer parallax.
 * - Strictly 2D-readable backdrop (zero 3D text or chunky geometry); crisp SVG vector curves & labels
 *   sit directly above it.
 * - Demand-driven idle sleep: wakes smoothly on divergence/theme/pointer changes, then rests at 0% GPU.
 */

import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { SanctuarySceneFactory } from './SanctuaryViewport.js';

export interface CausalFlowState {
  ratio: number;
  pulseKey: number;
}

const FLOW_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FLOW_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform float uTime;
uniform float uRatio;
uniform float uDark;
uniform vec2 uParallax;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = vUv;
  float drift = uTime * 0.35;

  // Two gentle ink currents separating smoothly right after x = 0.26
  float split = smoothstep(0.22, 0.92, uv.x);
  float waveA = sin(uv.x * 7.5 - drift * 1.4 + uParallax.x * 1.2) * 0.018;
  float waveB = cos(uv.x * 6.2 - drift * 1.9 + uParallax.y * 1.2) * 0.024;

  float canonY = 0.70 + waveA * 0.6;
  float branchY = 0.70 - split * (0.12 + uRatio * 0.34) + waveB * split;

  float mist = noise(vec2(uv.x * 4.5 - drift * 0.6, uv.y * 5.0));
  float ribbonCanon = exp(-pow((uv.y - canonY) * (10.5 - mist * 3.0), 2.0));
  float ribbonBranch = exp(-pow((uv.y - branchY) * (8.5 - mist * 2.6), 2.0));

  // Subtle glowing stardust flecks drifting along the branch current
  float dust = pow(noise(vec2(uv.x * 22.0 - drift * 2.2, uv.y * 16.0)), 6.0) * ribbonBranch;

  vec3 bgLight = vec3(0.968, 0.958, 0.935);
  vec3 bgDark = vec3(0.095, 0.118, 0.145);
  vec3 bg = mix(bgLight, bgDark, uDark);

  vec3 gold = vec3(0.84, 0.67, 0.34);
  vec3 jade = vec3(0.17, 0.61, 0.50);

  float inkWeight = mix(0.22, 0.38, uDark);
  vec3 col = bg;
  col = mix(col, gold, ribbonCanon * inkWeight * 0.85);
  col = mix(col, jade, ribbonBranch * inkWeight);
  col += (jade * 0.65 + gold * 0.35) * dust * mix(0.25, 0.75, uDark);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createCausalFlowScene(
  stateRef: { current: CausalFlowState },
): SanctuarySceneFactory {
  return ({ themeId, invalidate }) => {
    const scene = new Scene();
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new PlaneGeometry(2, 2);
    const mat = new ShaderMaterial({
      vertexShader: FLOW_VERT,
      fragmentShader: FLOW_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uRatio: { value: Math.max(0, Math.min(1, stateRef.current.ratio)) },
        uDark: { value: themeId === 'ink-night' ? 1 : 0 },
        uParallax: { value: [0, 0] },
      },
    });
    const quad = new Mesh(geo, mat);
    scene.add(quad);

    let smoothRatio = stateRef.current.ratio;
    let isDark = themeId === 'ink-night' ? 1 : 0;
    let targetDark = isDark;
    let simTime = 0;
    let lastPulse = stateRef.current.pulseKey;
    let awakeUntil = performance.now() + 1600;

    return {
      scene,
      camera,
      onThemeChange(nextTheme: BuiltinThemeId) {
        targetDark = nextTheme === 'ink-night' ? 1 : 0;
        awakeUntil = performance.now() + 900;
        invalidate();
      },
      update(ctx) {
        const now = performance.now();
        const st = stateRef.current;
        if (st.pulseKey !== lastPulse) {
          lastPulse = st.pulseKey;
          awakeUntil = now + 1800;
        }
        const dt = Math.min(0.05, Math.max(0.001, ctx.dtSeconds));
        const k = 1 - Math.exp(-dt * 4.0);
        smoothRatio += (st.ratio - smoothRatio) * k;
        isDark += (targetDark - isDark) * k;

        const active =
          now < awakeUntil ||
          Math.abs(smoothRatio - st.ratio) > 0.002 ||
          Math.abs(isDark - targetDark) > 0.005;

        if (active) {
          simTime += dt;
        }
        mat.uniforms.uTime.value = simTime;
        mat.uniforms.uRatio.value = Math.max(0, Math.min(1, smoothRatio));
        mat.uniforms.uDark.value = isDark;
        mat.uniforms.uParallax.value = [ctx.parallaxX, ctx.parallaxY];
        return active;
      },
      dispose() {
        geo.dispose();
        mat.dispose();
      },
    };
  };
}
