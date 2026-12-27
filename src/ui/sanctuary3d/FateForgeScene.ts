/**
 * FateForgeScene — Interactive Optical GLSL Nebula + 6-Axis Crystalline Astrolabe
 * for the 4-Step Transmigration Launch Wizard (`StoryLaunchWizard`).
 *
 * Craft principles (ZERO plastic low-poly furniture):
 * - Smooth GLSL FBM aurora nebula backdrop (warm parchment jade/gold in `paper`,
 *   deep obsidian luminous gold/jade/cinnabar in `ink-night`).
 * - Refractive faceted icosahedron core with precision gilded wireframe edges.
 * - Three concentric metallic astrolabe torus rings + an expanding shockwave pulse ring.
 * - 6-axis luminous meridian constellation (6 radial spokes + 6 glowing vertices + loop)
 *   that smoothly morphs per wizard step:
 *     - Step 0 (Identity): Star-Gate Portal (cool jade `canon` vs cinnabar-gold `original`,
 *       orbital scan sweep while `isDeconstructing`).
 *     - Step 1 (Compass): 6-Axis Soul Polarity Astrolabe (nodes shift with `-2..+2` dial).
 *     - Step 2 (Lineage & Realm): Ascending celestial halo planes scaled by `realmTier`.
 *     - Step 3 (Build & Forge): 3D Crystalline 6-Axis Attribute Core scaled by `attributeScores`.
 * - 72 custom GLSL circular-sprite constellation motes.
 * - Event-driven idle sleep: returns `false` once settled (~1.8s after interaction/change)
 *   so resting GPU usage is 0% (stays live only during `isDeconstructing`).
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
  Line,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  Mesh,
  MeshPhysicalMaterial,
  NormalBlending,
  OctahedronGeometry,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  PerspectiveCamera,
  TorusGeometry,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { SanctuarySceneFactory } from './SanctuaryViewport.js';

export type FateForgeAccent = 'jade' | 'gold' | 'cinnabar' | 'amethyst';

export interface FateForgeParams {
  step: 0 | 1 | 2 | 3;
  roleKind: 'canon' | 'original';
  isDeconstructing: boolean;
  compassValues: [number, number, number, number, number, number];
  /** 0..4 derived from selected realm cost tier. */
  realmTier: number;
  attributeScores: [number, number, number, number, number, number];
  pulseKey: number;
  pulseAccent?: FateForgeAccent;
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
uniform float uStep;
uniform float uEnergy;
uniform float uDark;
uniform vec3 uAccent;
uniform vec3 uAccentAlt;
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
    p *= 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 p = vUv - 0.5 - uParallax * 0.05;
  p.x *= 2.6;
  float dist = length(p);

  float flow = fbm(p * (1.8 + uStep * 0.35) + vec2(uTime * 0.14, -uTime * 0.08));
  float haloR = 0.38 + uStep * 0.06;
  float ring = exp(-pow(abs(dist - haloR) * 4.2, 2.0));
  float core = exp(-dist * dist * (3.4 - uEnergy * 0.65));

  vec3 baseLight = vec3(0.955, 0.938, 0.898);
  vec3 baseDark = vec3(0.055, 0.072, 0.098);
  vec3 base = mix(baseLight, baseDark, uDark);

  vec3 tint = mix(uAccent, uAccentAlt, smoothstep(0.25, 0.85, flow + uStep * 0.08));
  float glow = core * (0.28 + flow * 0.28) + ring * (0.24 + uEnergy * 0.22);
  float strength = mix(0.38, 0.92, uDark);
  vec3 col = mix(base, tint, clamp(glow * strength, 0.0, 0.72));

  float vig = smoothstep(1.9, 0.28, dist);
  col = mix(base, col, 0.32 + 0.68 * vig);
  gl_FragColor = vec4(col, 1.0);
}
`;

const STAR_VERT = `
attribute float aScale;
attribute float aSeed;
uniform float uTime;
uniform float uSpread;
uniform float uEnergy;
varying float vAlpha;
void main() {
  vec3 pos = position;
  float ang = uTime * (0.16 + uEnergy * 0.26) + aSeed * 6.2831;
  float c = cos(ang * 0.32);
  float s = sin(ang * 0.32);
  pos.xz = mat2(c, -s, s, c) * pos.xz * uSpread;
  pos.y += sin(uTime * 1.1 + aSeed * 15.0) * 0.05;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = aScale * (120.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
  vAlpha = 0.4 + 0.48 * sin(uTime * 1.5 + aSeed * 21.0);
}
`;

const STAR_FRAG = `
precision mediump float;
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float alpha = smoothstep(1.0, 0.14, r) * vAlpha;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(uColor, alpha);
}
`;

const ACCENT_HEX: Record<FateForgeAccent, number> = {
  jade: 0x227861,
  gold: 0xd9a95b,
  cinnabar: 0xc85644,
  amethyst: 0x9b6ed4,
};

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createFateForgeScene(
  paramsRef: { current: FateForgeParams },
): SanctuarySceneFactory {
  return ({ themeId, invalidate }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(34, 3.2, 0.1, 32);
    camera.position.set(0, 0.14, 4.35);

    const initDark = themeId === 'ink-night' ? 1 : 0;
    const initAccent =
      paramsRef.current.roleKind === 'original' ? ACCENT_HEX.cinnabar : ACCENT_HEX.jade;

    // 1. Optical FBM aurora nebula backdrop
    const bgGeo = new PlaneGeometry(2, 2);
    const bgMat = new ShaderMaterial({
      vertexShader: AURORA_VERT,
      fragmentShader: AURORA_FRAG,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uTime: { value: 0 },
        uStep: { value: paramsRef.current.step },
        uEnergy: { value: 0.45 },
        uDark: { value: initDark },
        uAccent: { value: new Color(initAccent) },
        uAccentAlt: { value: new Color(ACCENT_HEX.gold) },
        uParallax: { value: [0, 0] },
      },
    });
    const bgMesh = new Mesh(bgGeo, bgMat);
    bgMesh.frustumCulled = false;
    bgMesh.renderOrder = -10;
    scene.add(bgMesh);

    // 2. Crisp specular lighting for crystal facets & precision brass rings
    const amb = new AmbientLight(0xffffff, initDark ? 0.52 : 0.92);
    scene.add(amb);
    const keyLight = new DirectionalLight(0xfff4dd, 1.9);
    keyLight.position.set(3.4, 3.8, 3.6);
    scene.add(keyLight);
    const rimLight = new DirectionalLight(0x52c7a8, 1.35);
    rimLight.position.set(-3.2, -1.8, 2.4);
    scene.add(rimLight);

    const rig = new Group();
    scene.add(rig);

    // 3. Faceted optical crystal core + gilded wireframe edges
    const crystalGeo = new IcosahedronGeometry(0.5, 0);
    const crystalMat = new MeshPhysicalMaterial({
      color: initAccent,
      emissive: initAccent,
      emissiveIntensity: 0.34,
      metalness: 0.14,
      roughness: 0.13,
      transparent: true,
      opacity: initDark ? 0.7 : 0.54,
      flatShading: true,
    });
    const crystalMesh = new Mesh(crystalGeo, crystalMat);
    rig.add(crystalMesh);

    const edgeGeo = new EdgesGeometry(crystalGeo);
    const edgeMat = new LineBasicMaterial({
      color: initDark ? 0xe9c983 : 0xa67a2e,
      transparent: true,
      opacity: 0.92,
    });
    crystalMesh.add(new LineSegments(edgeGeo, edgeMat));

    // 4. Three concentric hairline astrolabe torus rings + shockwave pulse ring
    const ringGeo1 = new TorusGeometry(1.42, 0.014, 14, 96);
    const ringGeo2 = new TorusGeometry(1.08, 0.011, 14, 84);
    const ringGeo3 = new TorusGeometry(0.8, 0.009, 12, 72);
    const shockGeo = new TorusGeometry(0.75, 0.018, 12, 72);

    const goldRingMat = new MeshPhysicalMaterial({
      color: initDark ? 0xe6c179 : 0xb28232,
      metalness: 0.86,
      roughness: 0.22,
    });
    const jadeRingMat = new MeshPhysicalMaterial({
      color: initDark ? 0x62cbb0 : 0x1f6b57,
      metalness: 0.7,
      roughness: 0.26,
    });
    const accentRingMat = new MeshPhysicalMaterial({
      color: initAccent,
      metalness: 0.65,
      roughness: 0.28,
    });
    const shockMat = new MeshPhysicalMaterial({
      color: ACCENT_HEX.gold,
      emissive: ACCENT_HEX.gold,
      emissiveIntensity: 0.7,
      transparent: true,
      opacity: 0,
      metalness: 0.3,
      roughness: 0.2,
    });

    const ring1 = new Mesh(ringGeo1, goldRingMat);
    ring1.rotation.x = Math.PI * 0.38;
    rig.add(ring1);

    const ring2 = new Mesh(ringGeo2, jadeRingMat);
    ring2.rotation.x = Math.PI * 0.56;
    ring2.rotation.y = Math.PI * 0.22;
    rig.add(ring2);

    const ring3 = new Mesh(ringGeo3, accentRingMat);
    ring3.rotation.x = Math.PI * 0.22;
    ring3.rotation.y = -Math.PI * 0.35;
    rig.add(ring3);

    const shockRing = new Mesh(shockGeo, shockMat);
    rig.add(shockRing);

    // 5. 6-Axis Luminous Meridian Constellation (reacts to compass in Step 1 & attributes in Step 3)
    const meridianGroup = new Group();
    rig.add(meridianGroup);

    const nodeGeo = new OctahedronGeometry(0.068, 0);
    const nodeMat = new MeshPhysicalMaterial({
      color: initDark ? 0xf2d493 : 0xa6751d,
      emissive: initDark ? 0xd9a95b : 0x227861,
      emissiveIntensity: 0.5,
      metalness: 0.4,
      roughness: 0.2,
      flatShading: true,
    });
    const nodes: Mesh[] = [];
    for (let i = 0; i < 6; i += 1) {
      const m = new Mesh(nodeGeo, nodeMat);
      meridianGroup.add(m);
      nodes.push(m);
    }

    const loopPositions = new Float32Array(6 * 3);
    const loopGeo = new BufferGeometry();
    loopGeo.setAttribute('position', new BufferAttribute(loopPositions, 3));
    const loopMat = new LineBasicMaterial({
      color: initDark ? 0xe7c57c : 0x1f6b57,
      transparent: true,
      opacity: 0.72,
    });
    const meridianLoop = new LineLoop(loopGeo, loopMat);
    meridianGroup.add(meridianLoop);

    const spokePositions = new Float32Array(6 * 2 * 3);
    const spokeGeo = new BufferGeometry();
    spokeGeo.setAttribute('position', new BufferAttribute(spokePositions, 3));
    const spokeMat = new LineBasicMaterial({
      color: initDark ? 0xd9a95b : 0x8f6b2e,
      transparent: true,
      opacity: 0.36,
    });
    const meridianSpokes = new Line(spokeGeo, spokeMat);
    meridianGroup.add(meridianSpokes);

    // 6. Custom GLSL circular-sprite constellation motes
    const starCount = 72;
    const starPos = new Float32Array(starCount * 3);
    const starScales = new Float32Array(starCount);
    const starSeeds = new Float32Array(starCount);
    for (let i = 0; i < starCount; i += 1) {
      const theta = (i * 2.399963) % (Math.PI * 2);
      const r = 0.78 + ((i * 0.173) % 1) * 1.45;
      const y = (((i * 0.317) % 1) - 0.5) * 1.1;
      starPos[i * 3] = Math.cos(theta) * r;
      starPos[i * 3 + 1] = y;
      starPos[i * 3 + 2] = Math.sin(theta) * r;
      starScales[i] = 0.08 + ((i * 0.419) % 1) * 0.1;
      starSeeds[i] = (i * 0.6180339) % 1;
    }
    const ptsGeo = new BufferGeometry();
    ptsGeo.setAttribute('position', new BufferAttribute(starPos, 3));
    ptsGeo.setAttribute('aScale', new BufferAttribute(starScales, 1));
    ptsGeo.setAttribute('aSeed', new BufferAttribute(starSeeds, 1));
    const ptsMat = new ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: initDark ? AdditiveBlending : NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uSpread: { value: 1 },
        uEnergy: { value: 0.45 },
        uColor: { value: new Color(initDark ? 0xf2d390 : 0x1f6b57) },
      },
    });
    const stars = new Points(ptsGeo, ptsMat);
    rig.add(stars);

    // Smooth animation state
    let simTime = 0;
    let smoothStep: number = paramsRef.current.step;
    let smoothDark = initDark;
    let targetDark = initDark;
    let smoothEnergy = 0.5;
    let shockPhase = 1; // 1 = finished, 0..1 = expanding pulse
    let lastPulseKey = paramsRef.current.pulseKey;
    let lastStep: number = paramsRef.current.step;
    let awakeUntil = performance.now() + 2000;
    let dragRotY = 0;
    let dragRotX = 0;
    const smoothRadii = [0.95, 0.95, 0.95, 0.95, 0.95, 0.95];
    const targetAccentColor = new Color(initAccent);
    const currentAccentColor = new Color(initAccent);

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
        amb.intensity = targetDark ? 0.52 : 0.92;
        edgeMat.color.setHex(targetDark ? 0xe9c983 : 0xa67a2e);
        goldRingMat.color.setHex(targetDark ? 0xe6c179 : 0xb28232);
        jadeRingMat.color.setHex(targetDark ? 0x62cbb0 : 0x1f6b57);
        loopMat.color.setHex(targetDark ? 0xe7c57c : 0x1f6b57);
        spokeMat.color.setHex(targetDark ? 0xd9a95b : 0x8f6b2e);
        ptsMat.uniforms.uColor.value.setHex(targetDark ? 0xf2d390 : 0x1f6b57);
        awakeUntil = performance.now() + 1200;
        invalidate();
      },
      onDragDelta(dx, dy) {
        dragRotY += dx * 0.008;
        dragRotX = Math.max(-0.5, Math.min(0.5, dragRotX + dy * 0.006));
        awakeUntil = performance.now() + 1400;
        invalidate();
      },
      update(ctx) {
        const now = performance.now();
        const p = paramsRef.current;

        if (p.pulseKey !== lastPulseKey || p.step !== lastStep) {
          lastPulseKey = p.pulseKey;
          lastStep = p.step;
          shockPhase = 0;
          awakeUntil = now + 2100;
          const pulseHex = p.pulseAccent
            ? ACCENT_HEX[p.pulseAccent]
            : p.step === 2
              ? ACCENT_HEX.gold
              : p.roleKind === 'original'
                ? ACCENT_HEX.cinnabar
                : ACCENT_HEX.jade;
          shockMat.color.setHex(pulseHex);
          shockMat.emissive.setHex(pulseHex);
        }

        const baseAccent = p.pulseAccent
          ? ACCENT_HEX[p.pulseAccent]
          : p.step === 2
            ? ACCENT_HEX.gold
            : p.roleKind === 'original'
              ? ACCENT_HEX.cinnabar
              : ACCENT_HEX.jade;
        targetAccentColor.setHex(baseAccent);

        const dt = Math.min(0.05, Math.max(0.001, ctx.dtSeconds));
        const k = 1 - Math.exp(-dt * 5.2);

        smoothStep = mixNum(smoothStep, p.step, k);
        smoothDark = mixNum(smoothDark, targetDark, k);
        const targetEnergy = p.isDeconstructing ? 1.0 : shockPhase < 1 ? 0.85 : 0.35;
        smoothEnergy = mixNum(smoothEnergy, targetEnergy, k);
        currentAccentColor.lerp(targetAccentColor, k);

        // Update 6-axis vertex targets per step
        let maxRadiusDelta = 0;
        const loopAttr = loopGeo.getAttribute('position') as BufferAttribute;
        const spokeAttr = spokeGeo.getAttribute('position') as BufferAttribute;
        for (let i = 0; i < 6; i += 1) {
          const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
          let targetR = 0.92;
          let yOffset = 0;
          if (p.step === 1) {
            const val = p.compassValues[i] ?? 0;
            targetR = 0.88 + val * 0.17;
            yOffset = val * 0.08;
          } else if (p.step === 2) {
            targetR = 0.82 + p.realmTier * 0.12 + (i % 2) * 0.14;
            yOffset = ((i % 3) - 1) * (0.14 + p.realmTier * 0.04);
          } else if (p.step === 3) {
            const score = p.attributeScores[i] ?? 5;
            targetR = 0.56 + (score / 10) * 0.78;
            yOffset = ((score - 5) / 5) * 0.12;
          }
          maxRadiusDelta = Math.max(maxRadiusDelta, Math.abs(smoothRadii[i] - targetR));
          smoothRadii[i] = mixNum(smoothRadii[i], targetR, k);
          const x = Math.cos(angle) * smoothRadii[i] * 1.18;
          const z = Math.sin(angle) * smoothRadii[i] * 0.62;
          const y = Math.sin(angle) * smoothRadii[i] * 0.42 + yOffset;
          nodes[i].position.set(x, y, z);
          nodes[i].scale.setScalar(p.step === 3 ? 0.85 + (p.attributeScores[i] / 10) * 0.6 : 1);
          loopAttr.setXYZ(i, x, y, z);
          spokeAttr.setXYZ(i * 2, 0, 0, 0);
          spokeAttr.setXYZ(i * 2 + 1, x, y, z);
        }
        loopAttr.needsUpdate = true;
        spokeAttr.needsUpdate = true;

        // Shockwave expansion
        if (shockPhase < 1) {
          shockPhase = Math.min(1, shockPhase + dt * 1.45);
          const eased = 1 - Math.pow(1 - shockPhase, 3);
          shockRing.scale.setScalar(0.65 + eased * 2.15);
          shockMat.opacity = (1 - eased) * 0.78;
        } else {
          shockMat.opacity = 0;
        }

        const active =
          p.isDeconstructing ||
          now < awakeUntil ||
          shockPhase < 1 ||
          maxRadiusDelta > 0.004 ||
          Math.abs(smoothStep - p.step) > 0.005 ||
          Math.abs(smoothDark - targetDark) > 0.005;

        const spinRate = p.isDeconstructing ? 1.85 : active ? 0.55 + smoothStep * 0.12 : 0;
        simTime += dt * (p.isDeconstructing ? 2.1 : active ? 1.0 : 0);

        bgMat.uniforms.uTime.value = simTime;
        bgMat.uniforms.uStep.value = smoothStep;
        bgMat.uniforms.uEnergy.value = smoothEnergy;
        bgMat.uniforms.uDark.value = smoothDark;
        bgMat.uniforms.uAccent.value.copy(currentAccentColor);
        bgMat.uniforms.uParallax.value = [ctx.parallaxX, ctx.parallaxY];

        ptsMat.uniforms.uTime.value = simTime;
        ptsMat.uniforms.uEnergy.value = smoothEnergy;
        ptsMat.uniforms.uSpread.value = 0.92 + smoothStep * 0.08 + p.realmTier * 0.04;

        crystalMat.color.copy(currentAccentColor);
        crystalMat.emissive.copy(currentAccentColor).multiplyScalar(0.35 + smoothEnergy * 0.2);
        accentRingMat.color.copy(currentAccentColor);

        if (active) {
          crystalMesh.rotation.y += dt * (0.48 + spinRate * 0.7);
          crystalMesh.rotation.x += dt * (0.22 + spinRate * 0.28);
          ring1.rotation.z += dt * (0.24 + spinRate * 0.45);
          ring2.rotation.z -= dt * (0.36 + spinRate * 0.65);
          ring3.rotation.y += dt * (0.42 + spinRate * 0.75);
          meridianGroup.rotation.y += dt * (p.isDeconstructing ? 1.15 : 0.18);
        }

        // Step-reactive geometric framing
        const realmLift = p.step === 2 ? p.realmTier * 0.09 : 0;
        ring1.position.y = mixNum(ring1.position.y, -realmLift * 0.6, k);
        ring2.position.y = mixNum(ring2.position.y, realmLift * 0.35, k);
        ring3.position.y = mixNum(ring3.position.y, realmLift * 1.15, k);
        ring1.rotation.x = mixNum(ring1.rotation.x, Math.PI * (0.38 + (p.step === 2 ? 0.08 : 0)), k);
        ring2.rotation.x = mixNum(ring2.rotation.x, Math.PI * (0.56 - (p.step === 1 ? 0.14 : 0)), k);

        rig.rotation.y = dragRotY + ctx.parallaxX * 0.28;
        rig.rotation.x = dragRotX + ctx.parallaxY * 0.18;

        return active;
      },
      dispose() {
        bgGeo.dispose();
        bgMat.dispose();
        crystalGeo.dispose();
        crystalMat.dispose();
        edgeGeo.dispose();
        edgeMat.dispose();
        ringGeo1.dispose();
        ringGeo2.dispose();
        ringGeo3.dispose();
        shockGeo.dispose();
        goldRingMat.dispose();
        jadeRingMat.dispose();
        accentRingMat.dispose();
        shockMat.dispose();
        nodeGeo.dispose();
        nodeMat.dispose();
        loopGeo.dispose();
        loopMat.dispose();
        spokeGeo.dispose();
        spokeMat.dispose();
        ptsGeo.dispose();
        ptsMat.dispose();
      },
    };
  };
}
