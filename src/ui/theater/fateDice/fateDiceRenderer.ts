/**
 * Lazy-loaded Three.js WebGL renderer for the Slice 5C Universal 3D Physical Fate Dice.
 *
 * Strictly code-split via dynamic `import()` so zero Three.js bytes execute during
 * reading, bookshelf browsing, or idle theater usage.
 *
 * Lifecycle guarantee:
 * - Mounted ONLY during the ~2s active roll / interactive tabletop session.
 * - `dispose()` cancels rAF, disposes every GPU buffer/material/texture/PMREM target,
 *   invokes `WEBGL_lose_context.loseContext()`, and decrements active context metrics to 0.
 */

import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  SRGBColorSpace,
  ACESFilmicToneMapping,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import {
  buildBeveledD12Mesh,
  D12_INRADIUS,
  type BeveledD12MeshData,
} from '@core/theater/fateDiceGeometry.js';
import type { DicePhysicsState } from '@core/theater/fateDicePhysics.js';
import type { CausalGlowSpec, DiceMaterialPalette } from '@core/theater/fateDiceVisual.js';

export interface DiceWebGLMetrics {
  activeContexts: number;
  totalCreated: number;
  totalDisposed: number;
}

const metrics: DiceWebGLMetrics = {
  activeContexts: 0,
  totalCreated: 0,
  totalDisposed: 0,
};

function publishMetrics(): void {
  if (typeof window !== 'undefined') {
    (window as unknown as { __ubDiceMetrics?: DiceWebGLMetrics }).__ubDiceMetrics = {
      ...metrics,
    };
  }
}

export function getDiceWebGLMetrics(): DiceWebGLMetrics {
  return { ...metrics };
}

/** Deterministic PRNG for procedural ceramic/stone micro-grain (zero flicker across frames). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawRegularPentagonPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  for (let k = 0; k < 5; k++) {
    const angle = -Math.PI / 2 + (k * Math.PI * 2) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

interface FaceAtlasTextures {
  albedo: CanvasTexture;
  bump: CanvasTexture;
  emissiveMask: CanvasTexture;
}

/**
 * Generates synchronized 4x3 procedural PBR textures (albedo, engraved bump height, emissive mask)
 * for all 12 pentagonal faces of the beveled dodecahedron. Zero external image requests.
 */
function createFaceAtlasTextures(palette: DiceMaterialPalette): FaceAtlasTextures {
  const cell = 256;
  const cols = 4;
  const rows = 3;
  const width = cell * cols;
  const height = cell * rows;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const aCtx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d');

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = width;
  emissiveCanvas.height = height;
  const eCtx = emissiveCanvas.getContext('2d');

  if (!aCtx || !bCtx || !eCtx) {
    throw new Error('2D canvas unavailable for procedural dice textures');
  }

  // Base fills
  aCtx.fillStyle = palette.faceHex;
  aCtx.fillRect(0, 0, width, height);

  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, width, height);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, width, height);

  const rand = mulberry32(20260503);

  // Subtle organic porcelain / frosted jade / obsidian mineral micro-grain
  for (let i = 0; i < 4200; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const r = 0.6 + rand() * 1.4;
    aCtx.fillStyle = palette.grainRgba;
    aCtx.fillRect(x, y, r, r);

    const bShade = Math.round(126 + (rand() - 0.5) * 24);
    bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
    bCtx.fillRect(x, y, r, r);
  }

  const fontStack =
    '"Noto Serif SC Variable", "Noto Serif SC", "Songti SC", "STSong", Georgia, serif';

  for (let fIdx = 0; fIdx < 12; fIdx++) {
    const col = fIdx % cols;
    const row = Math.floor(fIdx / cols);
    const ox = col * cell;
    const oy = row * cell;
    const cx = ox + cell * 0.5;
    const cy = oy + cell * 0.5;
    const outerR = cell * 0.43;
    const innerR = cell * 0.345;
    const fineR = cell * 0.312;
    const label = String(fIdx + 1);

    // Soft sculptural radial depth across each pentagon face
    const grad = aCtx.createRadialGradient(cx, cy - 10, cell * 0.06, cx, cy, outerR * 1.06);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
    grad.addColorStop(0.7, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, palette.faceEdgeShadeRgba);
    aCtx.fillStyle = grad;
    aCtx.fillRect(ox, oy, cell, cell);

    // Outer recessed hairline pentagon engraving (universal sacred geometry, zero genre bias)
    drawRegularPentagonPath(aCtx, cx, cy, innerR);
    aCtx.strokeStyle = palette.engravingHex;
    aCtx.globalAlpha = 0.52;
    aCtx.lineWidth = 2.2;
    aCtx.stroke();

    // Inner whisper-thin secondary pentagon frame
    drawRegularPentagonPath(aCtx, cx, cy, fineR);
    aCtx.globalAlpha = 0.24;
    aCtx.lineWidth = 1.2;
    aCtx.stroke();

    // 5 crisp geometric corner ticks connecting outer & inner pentagon vertices
    aCtx.globalAlpha = 0.62;
    aCtx.lineWidth = 1.8;
    for (let k = 0; k < 5; k++) {
      const ang = -Math.PI / 2 + (k * Math.PI * 2) / 5;
      const x1 = cx + Math.cos(ang) * (innerR - 1);
      const y1 = cy + Math.sin(ang) * (innerR - 1);
      const x2 = cx + Math.cos(ang) * (innerR + 12);
      const y2 = cy + Math.sin(ang) * (innerR + 12);
      aCtx.beginPath();
      aCtx.moveTo(x1, y1);
      aCtx.lineTo(x2, y2);
      aCtx.stroke();

      bCtx.strokeStyle = '#303030';
      bCtx.lineWidth = 2.4;
      bCtx.beginPath();
      bCtx.moveTo(x1, y1);
      bCtx.lineTo(x2, y2);
      bCtx.stroke();

      eCtx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      eCtx.lineWidth = 2.0;
      eCtx.beginPath();
      eCtx.moveTo(x1, y1);
      eCtx.lineTo(x2, y2);
      eCtx.stroke();
    }
    aCtx.globalAlpha = 1;

    // Bump grooves for pentagon frame
    drawRegularPentagonPath(bCtx, cx, cy, innerR);
    bCtx.strokeStyle = '#2A2A2A';
    bCtx.lineWidth = 3.0;
    bCtx.stroke();

    drawRegularPentagonPath(bCtx, cx, cy, fineR);
    bCtx.strokeStyle = '#525252';
    bCtx.lineWidth = 1.6;
    bCtx.stroke();

    // Emissive mask for pentagon frame (soft luminous hairline when winning face settles)
    drawRegularPentagonPath(eCtx, cx, cy, innerR);
    eCtx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    eCtx.lineWidth = 2.6;
    eCtx.stroke();

    // Engraved serif numeral (1..12) centered harmoniously in the pentagon
    const fontSize = label.length > 1 ? 74 : 84;
    const textY = cy + 6;

    // Subtle lower bevel highlight beneath engraved numeral
    aCtx.font = `600 ${fontSize}px ${fontStack}`;
    aCtx.textAlign = 'center';
    aCtx.textBaseline = 'middle';
    aCtx.fillStyle = palette.engravingHighlightRgba;
    aCtx.fillText(label, cx, textY + 1.8);

    // Primary engraved numeral
    aCtx.fillStyle = palette.engravingHex;
    aCtx.fillText(label, cx, textY);

    // Delicate baseline mark under 6 and 9 so orientation is unmistakable at any angle
    if (fIdx + 1 === 6 || fIdx + 1 === 9) {
      aCtx.fillStyle = palette.engravingHex;
      aCtx.globalAlpha = 0.78;
      aCtx.fillRect(cx - 14, cy + 48, 28, 2.4);
      aCtx.globalAlpha = 1;

      bCtx.fillStyle = '#222222';
      bCtx.fillRect(cx - 14, cy + 48, 28, 3);

      eCtx.fillStyle = '#FFFFFF';
      eCtx.fillRect(cx - 14, cy + 48, 28, 2.6);
    }

    // Deep crisp bump groove for numeral
    bCtx.font = `600 ${fontSize}px ${fontStack}`;
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillStyle = '#1C1C1C';
    bCtx.fillText(label, cx, textY);

    // Emissive mask for numeral
    eCtx.font = `600 ${fontSize}px ${fontStack}`;
    eCtx.textAlign = 'center';
    eCtx.textBaseline = 'middle';
    eCtx.fillStyle = '#FFFFFF';
    eCtx.fillText(label, cx, textY);
  }

  const albedo = new CanvasTexture(albedoCanvas);
  albedo.colorSpace = SRGBColorSpace;
  albedo.anisotropy = 4;
  albedo.needsUpdate = true;

  const bump = new CanvasTexture(bumpCanvas);
  bump.anisotropy = 4;
  bump.needsUpdate = true;

  const emissiveMask = new CanvasTexture(emissiveCanvas);
  emissiveMask.anisotropy = 4;
  emissiveMask.needsUpdate = true;

  return { albedo, bump, emissiveMask };
}

/**
 * Generates an offline procedural studio lightbox environment texture for PMREM metallic reflections.
 */
function createProceduralStudioEnv(
  renderer: WebGLRenderer,
  isDark: boolean,
): { envTarget: WebGLRenderTarget; pmrem: PMREMGenerator; sourceTex: CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for studio PMREM');
  }

  // Smooth studio backdrop gradient (overhead warm diffuser -> neutral mid -> soft table bounce)
  const bg = ctx.createLinearGradient(0, 0, 0, c.height);
  if (isDark) {
    bg.addColorStop(0, '#3C362C');
    bg.addColorStop(0.35, '#1D222B');
    bg.addColorStop(0.62, '#10141A');
    bg.addColorStop(1, '#1C1914');
  } else {
    bg.addColorStop(0, '#FFFBF3');
    bg.addColorStop(0.42, '#EAE4DA');
    bg.addColorStop(0.65, '#C8C2B8');
    bg.addColorStop(1, '#E5DDD0');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);

  // Soft overhead rectangular key softbox
  const key = ctx.createRadialGradient(128, 22, 4, 128, 22, 68);
  key.addColorStop(0, isDark ? 'rgba(255, 240, 206, 0.95)' : 'rgba(255, 253, 248, 1)');
  key.addColorStop(0.55, isDark ? 'rgba(232, 200, 140, 0.35)' : 'rgba(255, 250, 240, 0.45)');
  key.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = key;
  ctx.fillRect(0, 0, c.width, c.height);

  // Crisp left-back rim light strip for bevel glints
  const rimL = ctx.createRadialGradient(44, 48, 2, 44, 48, 38);
  rimL.addColorStop(0, isDark ? 'rgba(242, 212, 152, 0.85)' : 'rgba(255, 255, 255, 0.9)');
  rimL.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rimL;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle cool right fill light for dimensional contrast
  const rimR = ctx.createRadialGradient(212, 54, 2, 212, 54, 44);
  rimR.addColorStop(0, isDark ? 'rgba(150, 186, 214, 0.55)' : 'rgba(220, 232, 246, 0.72)');
  rimR.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rimR;
  ctx.fillRect(0, 0, c.width, c.height);

  const sourceTex = new CanvasTexture(c);
  sourceTex.mapping = EquirectangularReflectionMapping;
  sourceTex.colorSpace = SRGBColorSpace;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTarget = pmrem.fromEquirectangular(sourceTex);
  return { envTarget, pmrem, sourceTex };
}

function createSoftRadialTexture(
  innerRgba: string,
  midRgba: string,
  outerRgba: string,
): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.48, midRgba);
    g.addColorStop(1, outerRgba);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface FateDiceRendererHandle {
  renderFrame: (
    state: DicePhysicsState,
    options?: {
      glowIntensity?: number;
      winningFaceIndex?: number;
      causalGlow?: CausalGlowSpec | null;
      chargeTilt?: { x: number; z: number };
    },
  ) => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

/**
 * Creates a self-contained WebGL Three.js renderer bound to `canvas`.
 * Throws cleanly if WebGL context creation fails so caller can fall back to 2D seal.
 */
export function createFateDiceRenderer(
  canvas: HTMLCanvasElement,
  palette: DiceMaterialPalette,
  onContextLost?: () => void,
): FateDiceRendererHandle {
  const isDark = palette.themeId === 'ink-night';
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });

  const gl = renderer.getContext();
  if (!gl) {
    renderer.dispose();
    throw new Error('WebGL context unavailable');
  }

  metrics.activeContexts += 1;
  metrics.totalCreated += 1;
  publishMetrics();

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = isDark ? 1.18 : 1.06;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, 0.1, 40);
  camera.position.set(0, 6.7, 4.6);
  camera.lookAt(0, 0.32, 0);

  // Studio environment + sculptural three-point light rig
  const studioEnv = createProceduralStudioEnv(renderer, isDark);
  scene.environment = studioEnv.envTarget.texture;

  const hemi = new HemisphereLight(
    isDark ? 0xd9d2c4 : 0xfffdf8,
    isDark ? 0x161a22 : 0xcabfae,
    isDark ? 0.65 : 0.9,
  );
  scene.add(hemi);

  const ambient = new AmbientLight(isDark ? 0x262c36 : 0xf5efe6, isDark ? 0.42 : 0.36);
  scene.add(ambient);

  const keyLight = new DirectionalLight(isDark ? 0xfff0d4 : 0xfffaf0, isDark ? 1.55 : 1.38);
  keyLight.position.set(3.8, 9.5, 4.4);
  scene.add(keyLight);

  const rimLight = new DirectionalLight(isDark ? 0xb4d2ee : 0xdde7f4, isDark ? 0.92 : 0.65);
  rimLight.position.set(-5.2, 4.6, -4.8);
  scene.add(rimLight);

  const causalPointLight = new PointLight(0xd4b06a, 0, 6.5, 2);
  causalPointLight.position.set(0, 2.2, 0.2);
  scene.add(causalPointLight);

  // Build exact watertight beveled D12 mesh
  const meshData: BeveledD12MeshData = buildBeveledD12Mesh(0.855);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(meshData.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(meshData.normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(meshData.uvs, 2));

  // Create 13 material groups: 0..11 for each individual face, 12 for chamfered bevel edges
  const atlas = createFaceAtlasTextures(palette);

  const baseFaceMat = new MeshPhysicalMaterial({
    map: atlas.albedo,
    bumpMap: atlas.bump,
    bumpScale: 0.022,
    roughness: palette.faceRoughness,
    metalness: palette.faceMetalness,
    clearcoat: palette.clearcoat,
    clearcoatRoughness: palette.clearcoatRoughness,
    sheen: palette.sheen,
    sheenColor: new Color(palette.sheenHex),
    envMapIntensity: isDark ? 1.28 : 1.05,
  });

  const winningFaceMat = new MeshPhysicalMaterial({
    map: atlas.albedo,
    bumpMap: atlas.bump,
    bumpScale: 0.024,
    emissive: new Color(palette.bevelHex),
    emissiveMap: atlas.emissiveMask,
    emissiveIntensity: 0,
    roughness: palette.faceRoughness * 0.92,
    metalness: palette.faceMetalness,
    clearcoat: Math.min(1, palette.clearcoat + 0.08),
    clearcoatRoughness: palette.clearcoatRoughness,
    sheen: palette.sheen,
    sheenColor: new Color(palette.sheenHex),
    envMapIntensity: isDark ? 1.38 : 1.12,
  });

  const bevelMat = new MeshStandardMaterial({
    color: new Color(palette.bevelHex),
    emissive: new Color(palette.bevelHex),
    emissiveIntensity: 0,
    roughness: palette.bevelRoughness,
    metalness: palette.bevelMetalness,
    envMapIntensity: isDark ? 1.45 : 1.18,
  });

  // Initialize groups: all 12 faces -> index 0 (baseFaceMat), bevels -> index 2 (bevelMat)
  // Winning face group swaps cleanly to index 1 (winningFaceMat) with zero geometry rebuild!
  for (const slice of meshData.faceSlices) {
    geometry.addGroup(slice.start, slice.count, 0);
  }
  geometry.addGroup(meshData.bevelSlice.start, meshData.bevelSlice.count, 2);

  const diceMaterials = [baseFaceMat, winningFaceMat, bevelMat];
  const diceMesh = new Mesh(geometry, diceMaterials);
  const diceGroup = new Group();
  diceGroup.add(diceMesh);
  scene.add(diceGroup);

  // Soft grounded contact shadow plane (scales & fades dynamically with altitude)
  const shadowTex = createSoftRadialTexture(
    palette.shadowCenterRgba,
    isDark ? 'rgba(0, 0, 0, 0.28)' : 'rgba(34, 26, 18, 0.14)',
    'rgba(0, 0, 0, 0)',
  );
  const shadowGeo = new PlaneGeometry(2.55, 2.55);
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
  });
  const shadowMesh = new Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.004;
  scene.add(shadowMesh);

  // Subtle tabletop causal halo (blooms softly only when settled)
  const haloTex = createSoftRadialTexture(
    'rgba(255, 255, 255, 0.62)',
    'rgba(255, 255, 255, 0.18)',
    'rgba(255, 255, 255, 0)',
  );
  const haloGeo = new PlaneGeometry(3.35, 3.35);
  const haloMat = new MeshBasicMaterial({
    map: haloTex,
    color: new Color(palette.bevelHex),
    transparent: true,
    depthWrite: false,
    opacity: 0,
  });
  const haloMesh = new Mesh(haloGeo, haloMat);
  haloMesh.rotation.x = -Math.PI / 2;
  haloMesh.position.y = 0.002;
  scene.add(haloMesh);

  let currentWinningFace = -1;
  let disposed = false;

  const handleContextLost = (ev: Event) => {
    ev.preventDefault();
    if (!disposed) {
      onContextLost?.();
    }
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  const resize = (width: number, height: number) => {
    if (disposed) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Slightly pull camera back on narrow portrait viewports so full bounce arc stays framed
    const distScale = w / h < 0.95 ? 1.12 : 1.0;
    camera.position.set(0, 6.7 * distScale, 4.6 * distScale);
    camera.lookAt(0, 0.32, 0);
    camera.updateProjectionMatrix();
  };

  const renderFrame: FateDiceRendererHandle['renderFrame'] = (state, options = {}) => {
    if (disposed) return;
    const glowIntensity = Math.max(0, Math.min(1.4, options.glowIntensity ?? 0));
    const winningFaceIndex = options.winningFaceIndex ?? state.targetFaceIndex;

    if (winningFaceIndex !== currentWinningFace && winningFaceIndex >= 0 && winningFaceIndex < 12) {
      currentWinningFace = winningFaceIndex;
      for (let i = 0; i < 12; i++) {
        geometry.groups[i].materialIndex = i === currentWinningFace ? 1 : 0;
      }
    }

    // Position & orient prism
    diceGroup.position.set(state.position.x, state.position.y, state.position.z);
    diceGroup.quaternion.set(
      state.quaternion.x,
      state.quaternion.y,
      state.quaternion.z,
      state.quaternion.w,
    );

    if (options.chargeTilt && state.phase === 'charging') {
      diceGroup.rotation.x += options.chargeTilt.z * 0.25;
      diceGroup.rotation.z -= options.chargeTilt.x * 0.25;
    }

    // Dynamic contact shadow tracking die height & position
    const altitude = Math.max(0, state.position.y - D12_INRADIUS);
    const shadowScale = 0.96 + altitude * 0.26;
    shadowMesh.position.set(state.position.x, 0.004, state.position.z);
    shadowMesh.scale.set(shadowScale, shadowScale, 1);
    shadowMat.opacity = Math.max(0.14, 0.92 / (1 + altitude * 0.52));

    // Restrained causal glow on settled face, bevel edges, and tabletop halo
    if (options.causalGlow && glowIntensity > 0.001) {
      const glowColor = new Color(options.causalGlow.glowHex);
      winningFaceMat.emissive.copy(glowColor);
      winningFaceMat.emissiveIntensity = glowIntensity * (isDark ? 1.25 : 0.95);
      bevelMat.emissive.copy(glowColor);
      bevelMat.emissiveIntensity = glowIntensity * (isDark ? 0.34 : 0.22);
      causalPointLight.color.copy(glowColor);
      causalPointLight.intensity = glowIntensity * (isDark ? 1.4 : 0.72);
      causalPointLight.position.set(state.position.x, state.position.y + 1.5, state.position.z + 0.3);

      haloMat.color.copy(glowColor);
      haloMat.opacity = glowIntensity * (isDark ? 0.36 : 0.26);
      haloMesh.position.set(state.position.x, 0.002, state.position.z);
      const haloScale = 0.88 + glowIntensity * 0.22;
      haloMesh.scale.set(haloScale, haloScale, 1);
    } else {
      winningFaceMat.emissiveIntensity = 0;
      bevelMat.emissiveIntensity = 0;
      causalPointLight.intensity = 0;
      haloMat.opacity = 0;
    }

    renderer.render(scene, camera);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', handleContextLost, false);

    scene.environment = null;
    geometry.dispose();
    shadowGeo.dispose();
    haloGeo.dispose();

    baseFaceMat.dispose();
    winningFaceMat.dispose();
    bevelMat.dispose();
    shadowMat.dispose();
    haloMat.dispose();

    atlas.albedo.dispose();
    atlas.bump.dispose();
    atlas.emissiveMask.dispose();
    shadowTex.dispose();
    haloTex.dispose();

    studioEnv.envTarget.dispose();
    studioEnv.sourceTex.dispose();
    studioEnv.pmrem.dispose();

    renderer.dispose();
    try {
      const loseExt = gl.getExtension('WEBGL_lose_context');
      loseExt?.loseContext();
    } catch {
      // Ignore if context already lost
    }

    metrics.activeContexts = Math.max(0, metrics.activeContexts - 1);
    metrics.totalDisposed += 1;
    publishMetrics();
  };

  return {
    renderFrame,
    resize,
    dispose,
  };
}
