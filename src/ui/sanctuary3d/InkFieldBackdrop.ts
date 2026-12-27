/**
 * InkFieldBackdrop — Full-Bleed Ambient Reactive WebGL Ink-Wash & Gold-Leaf Field.
 *
 * Designed to sit silently behind editorial surfaces (`position: absolute; inset: 0; pointer-events: none`)
 * rather than occupying space as a detached floating 3D widget box.
 *
 * Zero polyhedra / zero rings / zero plastic geometry:
 * - Fluid Xuan-Paper watercolor / obsidian nebula GLSL shader with:
 *   - `rippleKey` / `rippleOrigin` / `rippleAccent` -> organic ink/gold wave expanding on interaction
 *   - `biasX` (-1..1) -> fluid current gently drifts with the Step 2 personality tension rails
 *   - `isDeconstructing` -> soft luminous breathing scan pulse
 * - 84 custom GLSL circular-sprite gold-leaf / ink-dust motes (`NormalBlending` in light mode,
 *   `AdditiveBlending` in dark mode) with radial burst flare on `burstKey`.
 * - Demand-driven idle sleep: settles smoothly ~1.6s after the last change (0% GPU idle cost).
 */

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  NormalBlending,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { SanctuarySceneFactory } from './SanctuaryViewport.js';

export type InkFieldAccent = 'jade' | 'gold' | 'cinnabar' | 'amethyst';

export interface InkFieldParams {
  roleKind: 'canon' | 'original';
  step: 0 | 1 | 2 | 3;
  isDeconstructing: boolean;
  /** Average polarity bias (-1 left .. +1 right) shifting the fluid ink current. */
  biasX: number;
  rippleKey: number;
  rippleX: number; // 0..1
  rippleY: number; // 0..1 (0 bottom, 1 top)
  rippleAccent?: InkFieldAccent;
  /** Bumped on high-energy events (random attr roll, blind-box reveal, role stamp). */
  burstKey: number;
  /** Optional pointer position in normalized UV space (0..1, y=0 bottom). */
  cursorX?: number;
  cursorY?: number;
  cursorActive?: boolean;
  cursorPulseKey?: number;
}

const ACCENT_HEX: Record<InkFieldAccent, number> = {
  jade: 0x1f735d,
  gold: 0xcf9b46,
  cinnabar: 0xbd4c3b,
  amethyst: 0x8d5cc9,
};

const BG_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.99, 1.0);
}
`;

const BG_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform float uTime;
uniform float uDark;
uniform float uBiasX;
uniform float uEnergy;
uniform vec2 uParallax;
uniform vec2 uRippleOrigin;
uniform float uRippleAge;
uniform vec2 uCursor;
uniform float uCursorStrength;
uniform vec3 uAccent;
uniform vec3 uRippleColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.02 + vec2(1.7, -1.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  vec2 aspect = vec2(1.0, 1.35);
  vec2 flowCoord = (uv - 0.5 - vec2(uBiasX * 0.14, 0.0) - uParallax * 0.03) * vec2(2.3, 2.0);

  float n1 = fbm(flowCoord + vec2(uTime * 0.075, -uTime * 0.045));
  float n2 = fbm(flowCoord * 1.35 - vec2(uTime * 0.055, uTime * 0.06) + n1 * 0.8);

  // Base parchment / deep obsidian ground
  vec3 lightBase = vec3(0.953, 0.929, 0.886);
  vec3 darkBase = vec3(0.043, 0.059, 0.082);
  vec3 base = mix(lightBase, darkBase, uDark);

  vec3 jadeLight = vec3(0.14, 0.45, 0.37);
  vec3 goldLight = vec3(0.79, 0.60, 0.25);
  vec3 cinnabarDark = vec3(0.74, 0.30, 0.23);

  // Corner watercolor wash pools (visibly alive behind translucent stationery)
  float cornerTop = smoothstep(1.05, 0.04, length((uv - vec2(0.12 + uBiasX * 0.12, 0.9)) * aspect));
  float cornerBot = smoothstep(1.06, 0.06, length((uv - vec2(0.9 - uBiasX * 0.12, 0.14)) * aspect));

  vec3 washA = mix(uAccent, jadeLight, 0.32);
  vec3 washB = mix(goldLight, cinnabarDark, uDark * 0.24);

  float washStrengthLight = 0.155 + uEnergy * 0.085;
  float washStrengthDark = 0.26 + uEnergy * 0.13;
  float strength = mix(washStrengthLight, washStrengthDark, uDark);

  vec3 col = base;
  col = mix(col, washA, clamp(cornerTop * (0.48 + n1 * 0.72) * strength, 0.0, 0.40));
  col = mix(col, washB, clamp(cornerBot * (0.46 + n2 * 0.78) * strength, 0.0, 0.42));

  // Subtle flowing silk veil ribbon
  float silk = smoothstep(0.50, 0.78, n2) * 0.56;
  col = mix(col, mix(washA, washB, n1), silk * strength * 0.65);

  // Subtle warm ink-lantern cursor wake spotlight
  if (uCursorStrength > 0.005) {
    float cDist = length((uv - uCursor) * aspect);
    float cHalo = exp(-pow(cDist * 3.2, 2.0));
    vec3 cursorTint = mix(mix(goldLight, uAccent, 0.35), mix(goldLight, vec3(0.95, 0.85, 0.62), 0.35), uDark);
    col = mix(col, cursorTint, clamp(cHalo * uCursorStrength * mix(0.13, 0.21, uDark), 0.0, 0.25));
  }

  // Organic interactive ripple ring expanding from user action point
  if (uRippleAge < 0.995) {
    vec2 rd = (uv - uRippleOrigin) * aspect;
    float dist = length(rd);
    float radius = 0.04 + uRippleAge * 1.05;
    float wave = exp(-pow(abs(dist - radius) * 12.5, 2.0));
    float fade = (1.0 - uRippleAge) * (1.0 - uRippleAge);
    float ringStrength = mix(0.24, 0.42, uDark) * wave * fade;
    col = mix(col, uRippleColor, clamp(ringStrength, 0.0, 0.42));
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

const MOTE_VERT = `
attribute float aScale;
attribute float aSeed;
uniform float uTime;
uniform float uBiasX;
uniform float uBurst;
uniform vec2 uRippleOrigin;
uniform vec2 uCursor;
uniform float uCursorStrength;
varying float vAlpha;
void main() {
  vec2 pos = position.xy;
  // Gentle fluid drift shifted by personality polarity bias
  pos.x += sin(uTime * 0.35 + aSeed * 12.5) * 0.06 + uBiasX * 0.11;
  pos.y += mod(uTime * (0.018 + aSeed * 0.018) + aSeed * 2.0, 2.0) - 1.0;

  // Soft cursor breeze deflection & sparkle near pointer
  float cursorGlow = 0.0;
  if (uCursorStrength > 0.01) {
    vec2 cursorNdc = uCursor * 2.0 - 1.0;
    vec2 cd = pos - cursorNdc;
    float cLen = max(0.06, length(cd));
    float near = smoothstep(0.62, 0.0, cLen) * uCursorStrength;
    pos += (cd / cLen) * near * 0.065;
    cursorGlow = near;
  }

  // Radial burst push on attribute roll / blind box / role stamp
  if (uBurst > 0.005) {
    vec2 originNdc = uRippleOrigin * 2.0 - 1.0;
    vec2 dir = pos - originNdc;
    float len = max(0.08, length(dir));
    pos += (dir / len) * (1.0 - uBurst) * 0.28 * (0.55 + aSeed * 0.85);
  }

  gl_Position = vec4(pos, 0.2, 1.0);
  gl_PointSize = aScale * (1.0 + uBurst * 1.15 + cursorGlow * 0.65);
  vAlpha = (0.24 + 0.30 * sin(uTime * 1.3 + aSeed * 18.0)) * (1.0 + uBurst * 0.95 + cursorGlow * 0.6);
}
`;

const MOTE_FRAG = `
precision mediump float;
uniform vec3 uColor;
uniform float uDark;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float alpha = smoothstep(1.0, 0.14, r) * vAlpha * mix(0.68, 1.0, uDark);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(uColor, alpha);
}
`;

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createInkFieldBackdropScene(
  paramsRef: { current: InkFieldParams },
): SanctuarySceneFactory {
  return ({ themeId, invalidate }) => {
    const scene = new Scene();
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
    camera.position.z = 1;

    const initDark = themeId === 'ink-night' ? 1 : 0;
    const initAccent =
      paramsRef.current.roleKind === 'original' ? ACCENT_HEX.cinnabar : ACCENT_HEX.jade;

    // Full-bleed ink-wash GLSL shader quad
    const bgGeo = new PlaneGeometry(2, 2);
    const bgMat = new ShaderMaterial({
      vertexShader: BG_VERT,
      fragmentShader: BG_FRAG,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uTime: { value: 0 },
        uDark: { value: initDark },
        uBiasX: { value: paramsRef.current.biasX },
        uEnergy: { value: 0.25 },
        uParallax: { value: [0, 0] },
        uRippleOrigin: { value: [paramsRef.current.rippleX, paramsRef.current.rippleY] },
        uRippleAge: { value: 1 },
        uCursor: { value: [paramsRef.current.cursorX ?? 0.5, paramsRef.current.cursorY ?? 0.5] },
        uCursorStrength: { value: 0 },
        uAccent: { value: new Color(initAccent) },
        uRippleColor: { value: new Color(initAccent) },
      },
    });
    const bgMesh = new Mesh(bgGeo, bgMat);
    bgMesh.frustumCulled = false;
    bgMesh.renderOrder = -10;
    scene.add(bgMesh);

    // 84 circular-sprite soft gold-leaf / ink-dust motes
    const moteCount = 84;
    const positions = new Float32Array(moteCount * 3);
    const scales = new Float32Array(moteCount);
    const seeds = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i += 1) {
      positions[i * 3] = (((i * 0.6180339) % 1) * 2 - 1) * 1.02;
      positions[i * 3 + 1] = (((i * 0.381966) % 1) * 2 - 1) * 0.6;
      positions[i * 3 + 2] = 0;
      scales[i] = 3.2 + ((i * 0.291) % 1) * 4.8;
      seeds[i] = (i * 0.754877) % 1;
    }
    const moteGeo = new BufferGeometry();
    moteGeo.setAttribute('position', new BufferAttribute(positions, 3));
    moteGeo.setAttribute('aScale', new BufferAttribute(scales, 1));
    moteGeo.setAttribute('aSeed', new BufferAttribute(seeds, 1));
    const moteMat = new ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: initDark ? AdditiveBlending : NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uBiasX: { value: paramsRef.current.biasX },
        uBurst: { value: 0 },
        uRippleOrigin: { value: [0.5, 0.5] },
        uCursor: { value: [0.5, 0.5] },
        uCursorStrength: { value: 0 },
        uColor: { value: new Color(initDark ? 0xe8c57d : 0x1f6b57) },
        uDark: { value: initDark },
      },
    });
    const motes = new Points(moteGeo, moteMat);
    motes.frustumCulled = false;
    scene.add(motes);

    let simTime = 0;
    let smoothDark = initDark;
    let targetDark = initDark;
    let smoothBias = paramsRef.current.biasX;
    let smoothEnergy = 0.28;
    let rippleAge = 1;
    let burstEnergy = 0;
    let smoothCursorX = paramsRef.current.cursorX ?? 0.5;
    let smoothCursorY = paramsRef.current.cursorY ?? 0.5;
    let smoothCursorStrength = 0;
    let lastRippleKey = paramsRef.current.rippleKey;
    let lastBurstKey = paramsRef.current.burstKey;
    let lastCursorPulseKey = paramsRef.current.cursorPulseKey ?? 0;
    let awakeUntil = performance.now() + 1400;
    const currentAccent = new Color(initAccent);
    const targetAccent = new Color(initAccent);

    return {
      scene,
      camera,
      onResize() {
        // Orthographic NDC quad fills any aspect ratio automatically.
      },
      onThemeChange(nextTheme: BuiltinThemeId) {
        targetDark = nextTheme === 'ink-night' ? 1 : 0;
        moteMat.blending = targetDark ? AdditiveBlending : NormalBlending;
        moteMat.needsUpdate = true;
        moteMat.uniforms.uColor.value.setHex(targetDark ? 0xe8c57d : 0x1f6b57);
        awakeUntil = performance.now() + 1100;
        invalidate();
      },
      update(ctx) {
        const now = performance.now();
        const p = paramsRef.current;

        if (p.rippleKey !== lastRippleKey) {
          lastRippleKey = p.rippleKey;
          rippleAge = 0;
          bgMat.uniforms.uRippleOrigin.value = [p.rippleX, p.rippleY];
          moteMat.uniforms.uRippleOrigin.value = [p.rippleX, p.rippleY];
          const rc = p.rippleAccent
            ? ACCENT_HEX[p.rippleAccent]
            : p.roleKind === 'original'
              ? ACCENT_HEX.cinnabar
              : ACCENT_HEX.jade;
          bgMat.uniforms.uRippleColor.value.setHex(rc);
          awakeUntil = now + 1500;
        }
        if (p.burstKey !== lastBurstKey) {
          lastBurstKey = p.burstKey;
          burstEnergy = 1;
          awakeUntil = now + 1700;
        }
        const curPulse = p.cursorPulseKey ?? 0;
        if (curPulse !== lastCursorPulseKey) {
          lastCursorPulseKey = curPulse;
          awakeUntil = Math.max(awakeUntil, now + 1200);
        }

        const accentHex =
          p.step === 2
            ? ACCENT_HEX.gold
            : p.roleKind === 'original'
              ? ACCENT_HEX.cinnabar
              : ACCENT_HEX.jade;
        targetAccent.setHex(accentHex);

        const dt = Math.min(0.05, Math.max(0.001, ctx.dtSeconds));
        const k = 1 - Math.exp(-dt * 4.5);
        const ck = 1 - Math.exp(-dt * 8.5);

        smoothDark = mixNum(smoothDark, targetDark, k);
        smoothBias = mixNum(smoothBias, p.biasX, k);
        smoothCursorX = mixNum(smoothCursorX, p.cursorX ?? 0.5, ck);
        smoothCursorY = mixNum(smoothCursorY, p.cursorY ?? 0.5, ck);
        const targetCursorStrength = p.cursorActive ? 1 : 0;
        smoothCursorStrength = mixNum(smoothCursorStrength, targetCursorStrength, k);
        const targetEnergy = p.isDeconstructing ? 0.95 : burstEnergy > 0.1 ? 0.85 : 0.28;
        smoothEnergy = mixNum(smoothEnergy, targetEnergy, k);
        currentAccent.lerp(targetAccent, k);

        if (rippleAge < 1) rippleAge = Math.min(1, rippleAge + dt * 0.9);
        if (burstEnergy > 0) burstEnergy = Math.max(0, burstEnergy - dt * 1.1);

        const active =
          p.isDeconstructing ||
          now < awakeUntil ||
          rippleAge < 1 ||
          burstEnergy > 0.01 ||
          smoothCursorStrength > 0.02 ||
          Math.abs(smoothBias - p.biasX) > 0.004 ||
          Math.abs(smoothDark - targetDark) > 0.005;

        simTime += dt * (p.isDeconstructing ? 2.2 : active ? 1.0 : 0.0);

        bgMat.uniforms.uTime.value = simTime;
        bgMat.uniforms.uDark.value = smoothDark;
        bgMat.uniforms.uBiasX.value = smoothBias;
        bgMat.uniforms.uEnergy.value = smoothEnergy;
        bgMat.uniforms.uParallax.value = [ctx.parallaxX, ctx.parallaxY];
        bgMat.uniforms.uRippleAge.value = rippleAge;
        bgMat.uniforms.uCursor.value = [smoothCursorX, smoothCursorY];
        bgMat.uniforms.uCursorStrength.value = smoothCursorStrength;
        bgMat.uniforms.uAccent.value.copy(currentAccent);

        moteMat.uniforms.uTime.value = simTime;
        moteMat.uniforms.uBiasX.value = smoothBias;
        moteMat.uniforms.uBurst.value = burstEnergy;
        moteMat.uniforms.uCursor.value = [smoothCursorX, smoothCursorY];
        moteMat.uniforms.uCursorStrength.value = smoothCursorStrength;
        moteMat.uniforms.uDark.value = smoothDark;

        return active;
      },
      dispose() {
        bgGeo.dispose();
        bgMat.dispose();
        moteGeo.dispose();
        moteMat.dispose();
      },
    };
  };
}
