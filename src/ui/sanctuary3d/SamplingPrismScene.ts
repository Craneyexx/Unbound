/**
 * SamplingPrismScene — Optical GLSL FBM Nebula + Precision Astrolabe Orrery for `TextParameters`.
 *
 * - Zero plastic low-poly furniture: pure mathematical optical crystal wireframe,
 *   hairline golden astrolabe rings, custom circular GLSL particle constellation,
 *   and smooth FBM aurora halo shader.
 * - Live coupling:
 *   - `temperature` (0..2) -> aurora warmth (cool jade -> antique gold -> luminous cinnabar) & turbulence speed
 *   - `topP` (0..1) -> astrolabe ring aperture & orbital spread
 *   - `presencePenalty` / `frequencyPenalty` -> particle radial drift & dispersion
 * - Demand-driven idle sleep: animates smoothly for ~1.8s on parameter change, theme switch,
 *   or pointer interaction, then settles and returns `false` (0% GPU idle usage).
 */

import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshPhysicalMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  TorusGeometry,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { SanctuarySceneFactory } from './SanctuaryViewport.js';

export interface SamplingPrismParams {
  temperature: number;
  topP: number;
  presencePenalty: number;
  frequencyPenalty: number;
  /** Monotonic pulse bumped whenever user clicks a preset or adjusts params to wake animation. */
  pulseKey: number;
}

const AURORA_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.99, 1.0);
}
`;

const AURORA_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform float uTime;
uniform float uTemp;
uniform float uTopP;
uniform float uDark;
uniform vec2 uParallax;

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
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 p = vUv - 0.5 - uParallax * 0.06;
  p.x *= 1.6;
  float dist = length(p);

  float flow = fbm(p * (2.2 + uTemp * 1.1) + vec2(uTime * (0.14 + uTemp * 0.16), -uTime * 0.09));
  float ring = exp(-pow(abs(dist - (0.34 + uTopP * 0.22)) * (5.2 - uTopP * 1.8), 2.0));
  float core = exp(-dist * dist * (4.6 - uTemp * 1.1));

  vec3 baseDark = vec3(0.065, 0.085, 0.108);
  vec3 baseLight = vec3(0.955, 0.942, 0.908);
  vec3 base = mix(baseLight, baseDark, uDark);

  vec3 coolCol = vec3(0.16, 0.56, 0.48);
  vec3 midCol = vec3(0.84, 0.67, 0.34);
  vec3 hotCol = vec3(0.82, 0.34, 0.27);

  vec3 tint = mix(coolCol, midCol, smoothstep(0.0, 0.55, uTemp));
  tint = mix(tint, hotCol, smoothstep(0.45, 1.0, uTemp));

  float glow = core * (0.28 + flow * 0.32) + ring * (0.22 + flow * 0.18);
  float strength = mix(0.42, 0.88, uDark);
  vec3 col = mix(base, tint, clamp(glow * strength, 0.0, 0.72));

  // Soft vignette around edges
  float vig = smoothstep(1.25, 0.32, dist);
  col = mix(base, col, 0.25 + 0.75 * vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

const STAR_VERT = `
attribute float aScale;
attribute float aSeed;
uniform float uTime;
uniform float uTemp;
uniform float uSpread;
varying float vAlpha;
void main() {
  vec3 pos = position;
  float angle = uTime * (0.18 + uTemp * 0.28) + aSeed * 6.2831;
  float c = cos(angle * 0.35);
  float s = sin(angle * 0.35);
  vec2 rot = mat2(c, -s, s, c) * pos.xz;
  pos.xz = rot * uSpread;
  pos.y += sin(uTime * 0.9 + aSeed * 12.0) * 0.06;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = aScale * (115.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
  vAlpha = 0.42 + 0.45 * sin(uTime * 1.4 + aSeed * 18.0);
}
`;

const STAR_FRAG = `
precision mediump float;
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float alpha = smoothstep(1.0, 0.12, r) * vAlpha;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(uColor, alpha);
}
`;

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createSamplingPrismScene(
  paramsRef: { current: SamplingPrismParams },
): SanctuarySceneFactory {
  return ({ themeId, invalidate }) => {
    // 1. Backdrop aurora scene (drawn via orthographic quad using same camera slot)
    const scene = new Scene();
    const camera = new PerspectiveCamera(36, 1.6, 0.1, 30);
    camera.position.set(0, 0.18, 4.3);

    // Subtle full-screen aurora plane locked to background depth via clip-space vertex shader
    const bgGeo = new PlaneGeometry(2, 2);
    const bgMat = new ShaderMaterial({
      vertexShader: AURORA_VERT,
      fragmentShader: AURORA_FRAG,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uTime: { value: 0 },
        uTemp: { value: clamp01(paramsRef.current.temperature / 2) },
        uTopP: { value: clamp01(paramsRef.current.topP) },
        uDark: { value: themeId === 'ink-night' ? 1 : 0 },
        uParallax: { value: [0, 0] },
      },
    });
    const bgMesh = new Mesh(bgGeo, bgMat);
    bgMesh.frustumCulled = false;
    bgMesh.renderOrder = -10;
    scene.add(bgMesh);

    // Lighting for crystal facets & metallic astrolabe rings
    const amb = new AmbientLight(0xffffff, themeId === 'ink-night' ? 0.55 : 0.9);
    scene.add(amb);
    const keyLight = new DirectionalLight(0xfff1d6, 1.8);
    keyLight.position.set(3.2, 4.2, 3.6);
    scene.add(keyLight);
    const rimLight = new DirectionalLight(0x52c7a8, 1.3);
    rimLight.position.set(-3.4, -2.1, 2.2);
    scene.add(rimLight);

    const rig = new Group();
    scene.add(rig);

    // 2. Faceted optical crystal core + crisp gilded wireframe edge
    const crystalGeo = new IcosahedronGeometry(0.62, 0);
    const crystalMat = new MeshPhysicalMaterial({
      color: themeId === 'ink-night' ? 0x1e5c4e : 0x2c836c,
      emissive: themeId === 'ink-night' ? 0x164438 : 0x103329,
      emissiveIntensity: 0.45,
      metalness: 0.12,
      roughness: 0.14,
      transparent: true,
      opacity: themeId === 'ink-night' ? 0.68 : 0.56,
      flatShading: true,
    });
    const crystalMesh = new Mesh(crystalGeo, crystalMat);
    rig.add(crystalMesh);

    const edgeGeo = new EdgesGeometry(crystalGeo);
    const edgeMat = new LineBasicMaterial({
      color: themeId === 'ink-night' ? 0xe7c57c : 0xa3782c,
      transparent: true,
      opacity: 0.92,
    });
    const crystalEdges = new LineSegments(edgeGeo, edgeMat);
    crystalMesh.add(crystalEdges);

    // 3. Concentric hairline astrolabe rings reacting to Top-P
    const outerRingGeo = new TorusGeometry(1.36, 0.015, 16, 96);
    const innerRingGeo = new TorusGeometry(1.02, 0.012, 16, 80);
    const ringMatGold = new LineBasicMaterial({ color: 0xd9a95b });
    const outerMat = new MeshPhysicalMaterial({
      color: themeId === 'ink-night' ? 0xe3bf76 : 0xb38434,
      metalness: 0.85,
      roughness: 0.24,
    });
    const innerMat = new MeshPhysicalMaterial({
      color: themeId === 'ink-night' ? 0x62cbb0 : 0x23725d,
      metalness: 0.72,
      roughness: 0.28,
    });
    const outerRing = new Mesh(outerRingGeo, outerMat);
    outerRing.rotation.x = Math.PI * 0.36;
    rig.add(outerRing);

    const innerRing = new Mesh(innerRingGeo, innerMat);
    innerRing.rotation.x = Math.PI * 0.56;
    innerRing.rotation.y = Math.PI * 0.28;
    rig.add(innerRing);

    // 4. Custom GLSL circular-sprite constellation particles
    const count = 68;
    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const theta = (i * 2.399963) % (Math.PI * 2);
      const r = 0.82 + ((i * 0.173) % 1) * 0.92;
      const y = (((i * 0.317) % 1) - 0.5) * 1.15;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * r;
      scales[i] = 0.08 + ((i * 0.419) % 1) * 0.11;
      seeds[i] = (i * 0.6180339) % 1;
    }
    const ptsGeo = new BufferGeometry();
    ptsGeo.setAttribute('position', new BufferAttribute(positions, 3));
    ptsGeo.setAttribute('aScale', new BufferAttribute(scales, 1));
    ptsGeo.setAttribute('aSeed', new BufferAttribute(seeds, 1));
    const ptsMat = new ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: themeId === 'ink-night' ? AdditiveBlending : undefined,
      uniforms: {
        uTime: { value: 0 },
        uTemp: { value: clamp01(paramsRef.current.temperature / 2) },
        uSpread: { value: 1 },
        uColor: { value: new Color(themeId === 'ink-night' ? 0xf0d28c : 0x1f6b57) },
      },
    });
    const stars = new Points(ptsGeo, ptsMat);
    rig.add(stars);

    let smoothTemp = clamp01(paramsRef.current.temperature / 2);
    let smoothTopP = clamp01(paramsRef.current.topP);
    let smoothSpread = 1;
    let simTime = 0;
    let lastPulseKey = paramsRef.current.pulseKey;
    let awakeUntil = performance.now() + 1800;
    let isDark = themeId === 'ink-night' ? 1 : 0;
    let targetDark = isDark;
    let dragRotY = 0;
    let dragRotX = 0;

    // Color interpolators
    const coolCrystal = new Color(0x1f6b57);
    const warmCrystal = new Color(0xc8933b);
    const hotCrystal = new Color(0xc44f3f);
    const tempCol = new Color();

    return {
      scene,
      camera,
      onResize(width, height) {
        if (height > 0) {
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
        }
      },
      onThemeChange(nextTheme: BuiltinThemeId) {
        targetDark = nextTheme === 'ink-night' ? 1 : 0;
        amb.intensity = nextTheme === 'ink-night' ? 0.55 : 0.9;
        edgeMat.color.setHex(nextTheme === 'ink-night' ? 0xe7c57c : 0xa3782c);
        outerMat.color.setHex(nextTheme === 'ink-night' ? 0xe3bf76 : 0xb38434);
        innerMat.color.setHex(nextTheme === 'ink-night' ? 0x62cbb0 : 0x23725d);
        ptsMat.uniforms.uColor.value.setHex(nextTheme === 'ink-night' ? 0xf0d28c : 0x1f6b57);
        awakeUntil = performance.now() + 1100;
        invalidate();
      },
      onDragDelta(dx, dy) {
        dragRotY += dx * 0.008;
        dragRotX = Math.max(-0.55, Math.min(0.55, dragRotX + dy * 0.006));
        awakeUntil = performance.now() + 1200;
        invalidate();
      },
      update(ctx) {
        const now = performance.now();
        const p = paramsRef.current;
        if (p.pulseKey !== lastPulseKey) {
          lastPulseKey = p.pulseKey;
          awakeUntil = now + 2200;
        }
        const targetTemp = clamp01(p.temperature / 2);
        const targetTopP = clamp01(p.topP);
        const targetSpread =
          0.86 +
          clamp01((Math.abs(p.presencePenalty) + Math.abs(p.frequencyPenalty)) / 4) * 0.34;

        const dt = Math.min(0.05, Math.max(0.001, ctx.dtSeconds));
        const k = 1 - Math.exp(-dt * 4.5);

        smoothTemp = mixNum(smoothTemp, targetTemp, k);
        smoothTopP = mixNum(smoothTopP, targetTopP, k);
        smoothSpread = mixNum(smoothSpread, targetSpread, k);
        isDark = mixNum(isDark, targetDark, k);

        const active =
          now < awakeUntil ||
          Math.abs(smoothTemp - targetTemp) > 0.002 ||
          Math.abs(smoothTopP - targetTopP) > 0.002 ||
          Math.abs(isDark - targetDark) > 0.005;

        const spinSpeed = active ? 0.55 + smoothTemp * 1.15 : 0;
        simTime += dt * (active ? 1.0 + smoothTemp * 0.8 : 0.0);

        bgMat.uniforms.uTime.value = simTime;
        bgMat.uniforms.uTemp.value = smoothTemp;
        bgMat.uniforms.uTopP.value = smoothTopP;
        bgMat.uniforms.uDark.value = isDark;
        bgMat.uniforms.uParallax.value = [ctx.parallaxX, ctx.parallaxY];

        ptsMat.uniforms.uTime.value = simTime;
        ptsMat.uniforms.uTemp.value = smoothTemp;
        ptsMat.uniforms.uSpread.value = smoothSpread;

        // Crystal color shifts cool jade -> antique gold -> luminous cinnabar with temperature
        if (smoothTemp < 0.5) {
          tempCol.copy(coolCrystal).lerp(warmCrystal, smoothTemp * 2);
        } else {
          tempCol.copy(warmCrystal).lerp(hotCrystal, (smoothTemp - 0.5) * 2);
        }
        crystalMat.color.copy(tempCol);
        crystalMat.emissive.copy(tempCol).multiplyScalar(0.35);

        if (active) {
          crystalMesh.rotation.y += dt * (0.45 + spinSpeed * 0.6);
          crystalMesh.rotation.x += dt * (0.22 + spinSpeed * 0.25);
          outerRing.rotation.z += dt * (0.28 + smoothTemp * 0.4);
          innerRing.rotation.z -= dt * (0.38 + smoothTemp * 0.55);
        }

        const ringAperture = 0.78 + smoothTopP * 0.34;
        outerRing.scale.setScalar(ringAperture);
        innerRing.scale.setScalar(0.84 + smoothTopP * 0.24);
        outerRing.rotation.x = Math.PI * (0.22 + smoothTopP * 0.26);
        innerRing.rotation.x = Math.PI * (0.64 - smoothTopP * 0.22);

        rig.rotation.y = dragRotY + ctx.parallaxX * 0.32;
        rig.rotation.x = dragRotX + ctx.parallaxY * 0.2;

        return active;
      },
      dispose() {
        bgGeo.dispose();
        bgMat.dispose();
        crystalGeo.dispose();
        crystalMat.dispose();
        edgeGeo.dispose();
        edgeMat.dispose();
        outerRingGeo.dispose();
        innerRingGeo.dispose();
        outerMat.dispose();
        innerMat.dispose();
        ringMatGold.dispose();
        ptsGeo.dispose();
        ptsMat.dispose();
        // Unused type guard helper to ensure tree-shaking keeps OrthographicCamera clean
        void OrthographicCamera;
      },
    };
  };
}
