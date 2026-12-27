/**
 * SanctuaryMaterials (Stage 6A) — Museum-Grade Procedural PBR Material Library & Warm Indoor PMREM.
 *
 * Generates offline, deterministic 512x512 procedural Canvas textures (cached per material/theme)
 * with zero external image requests and full WebView 91 + iOS WKWebView compatibility:
 * - Walnut & White Oak timber (organic wood grain + roughness map + subtle bump)
 * - Archival linen bookcloth (woven warp/weft bump + subtle sheen)
 * - Stacked book page edges (fine horizontal paper strata)
 * - Brushed aged brass (directional metallic micro-brushing)
 * - Mutton-fat warm jade (羊脂玉 — translucent-feeling satin alabaster-jade PBR)
 * - Azure sky-glaze porcelain/glass (天青琉璃 — rich high-gloss ceramic/crystal glaze)
 * - Matte obsidian (黑曜石 — darkroom volcanic satin with subtle mineral sparkle)
 * - Warm indoor lamp PMREM environment map (key warm softbox + brass rim + cool gallery fill)
 */

import {
  CanvasTexture,
  Color,
  EquirectangularReflectionMapping,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';

export type SanctuaryMaterialKey =
  | 'walnut'
  | 'warmWalnut'
  | 'mapleWood'
  | 'whiteOak'
  | 'bookclothJade'
  | 'bookclothAzure'
  | 'bookclothCinnabar'
  | 'bookclothInk'
  | 'pageEdges'
  | 'endpaper'
  | 'vermilionSilk'
  | 'brushedBrass'
  | 'muttonFatJade'
  | 'skyGlaze'
  | 'obsidian';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for procedural Sanctuary PBR texture');
  }
  return { canvas, ctx };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  if (isColor) {
    tex.colorSpace = SRGBColorSpace;
  }
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

interface TexturePair {
  map: CanvasTexture;
  roughnessMap: CanvasTexture;
  bumpMap: CanvasTexture;
}

function buildWoodTextures(variant: 'walnut' | 'warmWalnut' | 'mapleWood' | 'whiteOak', size = 256): TexturePair {
  const albedo = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const seed =
    variant === 'walnut'
      ? 6011
      : variant === 'warmWalnut'
        ? 6017
        : variant === 'mapleWood'
          ? 6023
          : 6029;
  const rand = mulberry32(seed);

  const isWalnut = variant === 'walnut';
  const isWarmWalnut = variant === 'warmWalnut';
  const isMaple = variant === 'mapleWood';
  const baseGrad = albedo.ctx.createLinearGradient(0, 0, size, 0);
  if (isWalnut) {
    baseGrad.addColorStop(0, '#3B2519');
    baseGrad.addColorStop(0.5, '#4C3122');
    baseGrad.addColorStop(1, '#372116');
  } else if (isWarmWalnut) {
    // Soft warm honey-walnut / amber oak cabinet for Paper (柔雾) sanctuary
    baseGrad.addColorStop(0, '#8A6547');
    baseGrad.addColorStop(0.5, '#9A7454');
    baseGrad.addColorStop(1, '#845F41');
  } else if (isMaple) {
    // Refined pale blonde maple gallery cabinet for Clear (清朗) sanctuary
    baseGrad.addColorStop(0, '#C9B7A2');
    baseGrad.addColorStop(0.5, '#D7C8B5');
    baseGrad.addColorStop(1, '#C3B09A');
  } else {
    baseGrad.addColorStop(0, '#CCB596');
    baseGrad.addColorStop(0.5, '#D7C2A5');
    baseGrad.addColorStop(1, '#C7AE8D');
  }
  albedo.ctx.fillStyle = baseGrad;
  albedo.ctx.fillRect(0, 0, size, size);

  rough.ctx.fillStyle = isWalnut ? '#828282' : isWarmWalnut ? '#8C8C8C' : '#9C9C9C';
  rough.ctx.fillRect(0, 0, size, size);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Flowing longitudinal cathedral wood grain fibers
  const fiberCount = Math.round(size * 0.42);
  for (let i = 0; i < fiberCount; i++) {
    const yBase = (i / fiberCount) * size;
    const amp = (1.2 + rand() * 3.8) * (isWalnut || isWarmWalnut ? 1.12 : 0.82);
    const freq = (1 + Math.floor(rand() * 2)) * ((Math.PI * 2) / size);
    const phase = rand() * Math.PI * 2;
    const dark = rand() > 0.36;

    albedo.ctx.beginPath();
    rough.ctx.beginPath();
    bump.ctx.beginPath();

    for (let x = 0; x <= size; x += 8) {
      const y = yBase + Math.sin(x * freq + phase) * amp;
      if (x === 0) {
        albedo.ctx.moveTo(x, y);
        rough.ctx.moveTo(x, y);
        bump.ctx.moveTo(x, y);
      } else {
        albedo.ctx.lineTo(x, y);
        rough.ctx.lineTo(x, y);
        bump.ctx.lineTo(x, y);
      }
    }

    const lw = 0.75 + rand() * 1.9;
    albedo.ctx.lineWidth = lw;
    albedo.ctx.strokeStyle = isWalnut
      ? dark
        ? `rgba(24, 13, 8, ${0.16 + rand() * 0.24})`
        : `rgba(122, 82, 54, ${0.10 + rand() * 0.14})`
      : isWarmWalnut
        ? dark
          ? `rgba(68, 42, 24, ${0.15 + rand() * 0.20})`
          : `rgba(196, 156, 114, ${0.12 + rand() * 0.14})`
        : isMaple
          ? dark
            ? `rgba(128, 108, 84, ${0.11 + rand() * 0.15})`
            : `rgba(248, 242, 232, ${0.14 + rand() * 0.14})`
          : dark
            ? `rgba(132, 102, 68, ${0.12 + rand() * 0.18})`
            : `rgba(244, 232, 212, ${0.12 + rand() * 0.14})`;
    albedo.ctx.stroke();

    rough.ctx.lineWidth = lw;
    rough.ctx.strokeStyle = dark ? 'rgba(175, 175, 175, 0.28)' : 'rgba(105, 105, 105, 0.22)';
    rough.ctx.stroke();

    bump.ctx.lineWidth = lw * 0.85;
    bump.ctx.strokeStyle = dark ? 'rgba(72, 72, 72, 0.35)' : 'rgba(178, 178, 178, 0.25)';
    bump.ctx.stroke();
  }

  // Fine wood pores
  const poreCount = Math.round(size * 2.4);
  for (let i = 0; i < poreCount; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 3 + rand() * 10;
    albedo.ctx.fillStyle = isWalnut
      ? 'rgba(18, 9, 5, 0.18)'
      : isWarmWalnut
        ? 'rgba(62, 38, 22, 0.14)'
        : 'rgba(120, 92, 60, 0.11)';
    albedo.ctx.fillRect(x, y, len, 1);
    bump.ctx.fillStyle = 'rgba(54, 54, 54, 0.28)';
    bump.ctx.fillRect(x, y, len, 1);
  }

  return {
    map: finalizeTexture(albedo.canvas, true, 1, 1),
    roughnessMap: finalizeTexture(rough.canvas, false, 1, 1),
    bumpMap: finalizeTexture(bump.canvas, false, 1, 1),
  };
}

function buildBookclothTextures(hex: string, seed: number): TexturePair {
  const size = 512;
  const albedo = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const rand = mulberry32(seed);

  albedo.ctx.fillStyle = hex;
  albedo.ctx.fillRect(0, 0, size, size);

  rough.ctx.fillStyle = '#C8C8C8';
  rough.ctx.fillRect(0, 0, size, size);

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Fine linen warp & weft weave
  const step = 4;
  for (let y = 0; y < size; y += step) {
    const shade = 0.03 + rand() * 0.045;
    albedo.ctx.fillStyle = y % 8 === 0 ? `rgba(255,255,255,${shade})` : `rgba(0,0,0,${shade})`;
    albedo.ctx.fillRect(0, y, size, 1.5);
    bump.ctx.fillStyle = y % 8 === 0 ? 'rgba(176,176,176,0.45)' : 'rgba(92,92,92,0.42)';
    bump.ctx.fillRect(0, y, size, 1.6);
  }
  for (let x = 0; x < size; x += step) {
    const shade = 0.025 + rand() * 0.04;
    albedo.ctx.fillStyle = x % 8 === 0 ? `rgba(255,255,255,${shade})` : `rgba(0,0,0,${shade})`;
    albedo.ctx.fillRect(x, 0, 1.5, size);
    bump.ctx.fillStyle = x % 8 === 0 ? 'rgba(164,164,164,0.38)' : 'rgba(98,98,98,0.38)';
    bump.ctx.fillRect(x, 0, 1.6, size);
  }

  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.round(182 + (rand() - 0.5) * 44);
    rough.ctx.fillStyle = `rgb(${v},${v},${v})`;
    rough.ctx.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTexture(albedo.canvas, true, 2, 2),
    roughnessMap: finalizeTexture(rough.canvas, false, 2, 2),
    bumpMap: finalizeTexture(bump.canvas, false, 2, 2),
  };
}

function buildPageEdgesTextures(): TexturePair {
  const size = 512;
  const albedo = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const rand = mulberry32(6073);

  albedo.ctx.fillStyle = '#EFE7D6';
  albedo.ctx.fillRect(0, 0, size, size);
  rough.ctx.fillStyle = '#D4D4D4';
  rough.ctx.fillRect(0, 0, size, size);
  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 3) {
    const tone = rand();
    albedo.ctx.fillStyle =
      tone > 0.5 ? `rgba(148, 128, 98, ${0.12 + rand() * 0.16})` : `rgba(255, 252, 244, 0.24)`;
    albedo.ctx.fillRect(0, y, size, 1.2);
    bump.ctx.fillStyle = tone > 0.5 ? 'rgba(66,66,66,0.46)' : 'rgba(186,186,186,0.38)';
    bump.ctx.fillRect(0, y, size, 1.3);
  }

  return {
    map: finalizeTexture(albedo.canvas, true, 1, 1),
    roughnessMap: finalizeTexture(rough.canvas, false, 1, 1),
    bumpMap: finalizeTexture(bump.canvas, false, 1, 1),
  };
}

function buildBrushedBrassTextures(size = 256): TexturePair {
  const albedo = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const rand = mulberry32(6101);

  const grad = albedo.ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#D4AE62');
  grad.addColorStop(0.5, '#C4994B');
  grad.addColorStop(1, '#DFBE78');
  albedo.ctx.fillStyle = grad;
  albedo.ctx.fillRect(0, 0, size, size);

  rough.ctx.fillStyle = '#565656';
  rough.ctx.fillRect(0, 0, size, size);
  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Horizontal brushed hairline anisotropy
  for (let y = 0; y < size; y += 2) {
    const alpha = 0.04 + rand() * 0.08;
    const bright = rand() > 0.48;
    albedo.ctx.fillStyle = bright ? `rgba(255,244,210,${alpha})` : `rgba(92,66,24,${alpha})`;
    albedo.ctx.fillRect(0, y, size, 1);

    const rv = bright ? 66 : 108;
    rough.ctx.fillStyle = `rgba(${rv},${rv},${rv},0.45)`;
    rough.ctx.fillRect(0, y, size, 1);

    const bv = bright ? 156 : 102;
    bump.ctx.fillStyle = `rgba(${bv},${bv},${bv},0.35)`;
    bump.ctx.fillRect(0, y, size, 1);
  }

  return {
    map: finalizeTexture(albedo.canvas, true, 1, 1),
    roughnessMap: finalizeTexture(rough.canvas, false, 1, 1),
    bumpMap: finalizeTexture(bump.canvas, false, 1, 1),
  };
}

function buildMineralOrbTextures(kind: 'jade' | 'skyGlaze' | 'obsidian', size = 256): TexturePair {
  const albedo = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const rand = mulberry32(kind === 'jade' ? 6203 : kind === 'skyGlaze' ? 6217 : 6247);

  // Strictly vertical base gradient so horizontal UV wrap (u=0 -> u=1) has ZERO seam
  if (kind === 'jade') {
    const g = albedo.ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#F1F3EA');
    g.addColorStop(0.5, '#D9E4DA');
    g.addColorStop(1, '#B8CCB9');
    albedo.ctx.fillStyle = g;
    albedo.ctx.fillRect(0, 0, size, size);
    rough.ctx.fillStyle = '#383838';
    rough.ctx.fillRect(0, 0, size, size);
  } else if (kind === 'skyGlaze') {
    const g = albedo.ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#89C4EA');
    g.addColorStop(0.5, '#3E84BC');
    g.addColorStop(1, '#1A5488');
    albedo.ctx.fillStyle = g;
    albedo.ctx.fillRect(0, 0, size, size);
    rough.ctx.fillStyle = '#262626';
    rough.ctx.fillRect(0, 0, size, size);
  } else {
    const g = albedo.ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#27303E');
    g.addColorStop(0.5, '#161C25');
    g.addColorStop(1, '#0C1016');
    albedo.ctx.fillStyle = g;
    albedo.ctx.fillRect(0, 0, size, size);
    rough.ctx.fillStyle = '#4D4D4D';
    rough.ctx.fillRect(0, 0, size, size);
  }

  bump.ctx.fillStyle = '#808080';
  bump.ctx.fillRect(0, 0, size, size);

  // Horizontally wrapped internal clouds / glaze veins for seamless 360-degree rotation
  for (let i = 0; i < 18; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = (size / 512) * (34 + rand() * 88);
    for (const offsetX of [-size, 0, size]) {
      const x = cx + offsetX;
      if (x + r < 0 || x - r > size) continue;
      const rad = albedo.ctx.createRadialGradient(x, cy, 1, x, cy, r);
      if (kind === 'jade') {
        rad.addColorStop(0, 'rgba(31, 107, 87, 0.085)');
        rad.addColorStop(0.6, 'rgba(255, 252, 244, 0.08)');
        rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      } else if (kind === 'skyGlaze') {
        rad.addColorStop(0, 'rgba(218, 240, 255, 0.20)');
        rad.addColorStop(0.55, 'rgba(24, 91, 148, 0.11)');
        rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      } else {
        rad.addColorStop(0, 'rgba(217, 169, 91, 0.08)');
        rad.addColorStop(0.5, 'rgba(56, 74, 98, 0.11)');
        rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      albedo.ctx.fillStyle = rad;
      albedo.ctx.fillRect(0, 0, size, size);
    }
  }

  // Ultra-fine mineral grain
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 1.4;
    albedo.ctx.fillStyle =
      kind === 'obsidian'
        ? 'rgba(217, 169, 91, 0.055)'
        : kind === 'skyGlaze'
          ? 'rgba(255, 255, 255, 0.05)'
          : 'rgba(120, 110, 92, 0.04)';
    albedo.ctx.fillRect(x, y, w, w);

    const b = Math.round(128 + (rand() - 0.5) * 16);
    bump.ctx.fillStyle = `rgb(${b},${b},${b})`;
    bump.ctx.fillRect(x, y, w, w);
  }

  return {
    map: finalizeTexture(albedo.canvas, true, 1, 1),
    roughnessMap: finalizeTexture(rough.canvas, false, 1, 1),
    bumpMap: finalizeTexture(bump.canvas, false, 1, 1),
  };
}

/**
 * Generates a warm indoor studio / library lamp PMREM equirectangular environment texture
 * tailored to the current Unbound theme (`paper` | `clear` | `ink-night`).
 */
export function createSanctuaryEnvironment(
  renderer: WebGLRenderer,
  themeId: BuiltinThemeId,
): { envTarget: WebGLRenderTarget; sourceTex: CanvasTexture } {
  const { canvas, ctx } = makeCanvas(256, 128);
  const isDark = themeId === 'ink-night';
  const isClear = themeId === 'clear';

  // Vertical architectural room illumination
  const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
  if (isDark) {
    bg.addColorStop(0, '#3D3122');
    bg.addColorStop(0.32, '#1A2432');
    bg.addColorStop(0.6, '#0E141D');
    bg.addColorStop(1, '#1A1610');
  } else if (isClear) {
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.38, '#E4EFFA');
    bg.addColorStop(0.68, '#BFD4E8');
    bg.addColorStop(1, '#DCE6F0');
  } else {
    bg.addColorStop(0, '#FFFBF0');
    bg.addColorStop(0.38, '#EFE6D6');
    bg.addColorStop(0.66, '#CFC3AE');
    bg.addColorStop(1, '#E5DAC8');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Overhead warm library lamp key diffuser
  const key = ctx.createRadialGradient(128, 23, 5, 128, 23, 74);
  key.addColorStop(0, isDark ? 'rgba(255, 232, 184, 0.96)' : 'rgba(255, 252, 242, 1)');
  key.addColorStop(0.45, isDark ? 'rgba(232, 188, 114, 0.42)' : 'rgba(255, 244, 218, 0.56)');
  key.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = key;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Left-front warm brass window highlight
  const leftRim = ctx.createRadialGradient(46, 46, 3, 46, 46, 48);
  leftRim.addColorStop(
    0,
    isDark
      ? 'rgba(244, 206, 134, 0.88)'
      : isClear
        ? 'rgba(255, 255, 255, 0.94)'
        : 'rgba(255, 246, 224, 0.92)',
  );
  leftRim.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = leftRim;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Right cool sky/jade gallery bounce for crisp sculptural separation
  const rightFill = ctx.createRadialGradient(211, 54, 3, 211, 54, 54);
  rightFill.addColorStop(
    0,
    isDark
      ? 'rgba(126, 198, 184, 0.56)'
      : isClear
        ? 'rgba(176, 218, 252, 0.84)'
        : 'rgba(182, 218, 204, 0.66)',
  );
  rightFill.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rightFill;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Ground warm wood reflection band
  const floorBounce = ctx.createLinearGradient(0, 90, 0, 128);
  floorBounce.addColorStop(0, 'rgba(0, 0, 0, 0)');
  floorBounce.addColorStop(
    1,
    isDark ? 'rgba(92, 66, 36, 0.34)' : isClear ? 'rgba(154, 186, 216, 0.25)' : 'rgba(166, 136, 96, 0.26)',
  );
  ctx.fillStyle = floorBounce;
  ctx.fillRect(0, 90, canvas.width, 38);

  const sourceTex = new CanvasTexture(canvas);
  sourceTex.mapping = EquirectangularReflectionMapping;
  sourceTex.colorSpace = SRGBColorSpace;
  sourceTex.needsUpdate = true;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTarget = pmrem.fromEquirectangular(sourceTex);
  pmrem.dispose();

  return { envTarget, sourceTex };
}

/**
 * Lazily caches procedural PBR textures & materials for the lifetime of the shared
 * SanctuaryEngine, preventing redundant 512x512 Canvas generation across tabs and scenes.
 */
export class SanctuaryMaterialLibrary {
  private readonly textures = new Map<string, TexturePair>();
  private readonly materials = new Map<SanctuaryMaterialKey, MeshStandardMaterial | MeshPhysicalMaterial>();
  private readonly envCache = new Map<BuiltinThemeId, { envTarget: WebGLRenderTarget; sourceTex: CanvasTexture }>();

  getEnvironment(renderer: WebGLRenderer, themeId: BuiltinThemeId): Texture {
    const cached = this.envCache.get(themeId);
    if (cached) return cached.envTarget.texture;
    const built = createSanctuaryEnvironment(renderer, themeId);
    this.envCache.set(themeId, built);
    return built.envTarget.texture;
  }

  private getOrBuildTextures(key: string, builder: () => TexturePair): TexturePair {
    const existing = this.textures.get(key);
    if (existing) return existing;
    const built = builder();
    this.textures.set(key, built);
    return built;
  }

  get(key: SanctuaryMaterialKey): MeshStandardMaterial | MeshPhysicalMaterial {
    const existing = this.materials.get(key);
    if (existing) return existing;

    let mat: MeshStandardMaterial | MeshPhysicalMaterial;
    switch (key) {
      case 'walnut': {
        const tex = this.getOrBuildTextures('walnut', () => buildWoodTextures('walnut', 256));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.022,
          roughness: 0.54,
          metalness: 0.05,
          envMapIntensity: 0.92,
        });
        break;
      }
      case 'warmWalnut': {
        const tex = this.getOrBuildTextures('warmWalnut', () => buildWoodTextures('warmWalnut', 256));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.02,
          roughness: 0.56,
          metalness: 0.04,
          envMapIntensity: 0.86,
        });
        break;
      }
      case 'mapleWood': {
        const tex = this.getOrBuildTextures('mapleWood', () => buildWoodTextures('mapleWood', 256));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.016,
          roughness: 0.62,
          metalness: 0.02,
          envMapIntensity: 0.78,
        });
        break;
      }
      case 'whiteOak': {
        const tex = this.getOrBuildTextures('whiteOak', () => buildWoodTextures('whiteOak'));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.015,
          roughness: 0.68,
          metalness: 0.02,
          envMapIntensity: 0.72,
        });
        break;
      }
      case 'bookclothJade': {
        const tex = this.getOrBuildTextures('bookclothJade', () => buildBookclothTextures('#1F6B57', 6301));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.012,
          roughness: 0.84,
          metalness: 0.02,
          envMapIntensity: 0.55,
        });
        break;
      }
      case 'bookclothAzure': {
        const tex = this.getOrBuildTextures('bookclothAzure', () => buildBookclothTextures('#185B94', 6311));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.012,
          roughness: 0.82,
          metalness: 0.03,
          envMapIntensity: 0.58,
        });
        break;
      }
      case 'bookclothCinnabar': {
        const tex = this.getOrBuildTextures('bookclothCinnabar', () => buildBookclothTextures('#BD4738', 6323));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.012,
          roughness: 0.82,
          metalness: 0.02,
          envMapIntensity: 0.55,
        });
        break;
      }
      case 'bookclothInk': {
        const tex = this.getOrBuildTextures('bookclothInk', () => buildBookclothTextures('#1F2B38', 6337));
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.012,
          roughness: 0.84,
          metalness: 0.04,
          envMapIntensity: 0.62,
        });
        break;
      }
      case 'pageEdges': {
        const tex = this.getOrBuildTextures('pageEdges', () => buildPageEdgesTextures());
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.014,
          roughness: 0.9,
          metalness: 0,
          envMapIntensity: 0.35,
        });
        break;
      }
      case 'endpaper': {
        mat = new MeshStandardMaterial({
          color: new Color('#F3ECDC'),
          roughness: 0.92,
          metalness: 0,
          envMapIntensity: 0.25,
        });
        break;
      }
      case 'vermilionSilk': {
        mat = new MeshPhysicalMaterial({
          color: new Color('#B93E2F'),
          roughness: 0.42,
          metalness: 0.04,
          sheen: 0.72,
          sheenRoughness: 0.38,
          sheenColor: new Color('#F09B88'),
          envMapIntensity: 0.85,
        });
        break;
      }
      case 'brushedBrass': {
        const tex = this.getOrBuildTextures('brushedBrass', () => buildBrushedBrassTextures());
        mat = new MeshStandardMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.008,
          roughness: 0.28,
          metalness: 0.88,
          envMapIntensity: 1.38,
        });
        break;
      }
      case 'muttonFatJade': {
        const tex = this.getOrBuildTextures('jade', () => buildMineralOrbTextures('jade'));
        mat = new MeshPhysicalMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.005,
          color: new Color('#E6ECE2'),
          roughness: 0.18,
          metalness: 0.05,
          clearcoat: 0.82,
          clearcoatRoughness: 0.12,
          sheen: 0.42,
          sheenColor: new Color('#CFE4D8'),
          envMapIntensity: 1.18,
        });
        break;
      }
      case 'skyGlaze': {
        const tex = this.getOrBuildTextures('skyGlaze', () => buildMineralOrbTextures('skyGlaze'));
        mat = new MeshPhysicalMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.004,
          color: new Color('#C9E6FC'),
          roughness: 0.12,
          metalness: 0.08,
          clearcoat: 0.94,
          clearcoatRoughness: 0.08,
          reflectivity: 0.92,
          envMapIntensity: 1.35,
        });
        break;
      }
      case 'obsidian': {
        const tex = this.getOrBuildTextures('obsidian', () => buildMineralOrbTextures('obsidian'));
        mat = new MeshPhysicalMaterial({
          map: tex.map,
          roughnessMap: tex.roughnessMap,
          bumpMap: tex.bumpMap,
          bumpScale: 0.006,
          color: new Color('#202A36'),
          roughness: 0.24,
          metalness: 0.26,
          clearcoat: 0.78,
          clearcoatRoughness: 0.18,
          sheen: 0.28,
          sheenColor: new Color('#D9A95B'),
          envMapIntensity: 1.42,
        });
        break;
      }
    }

    this.materials.set(key, mat);
    return mat;
  }

  dispose(): void {
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.materials.clear();

    for (const pair of this.textures.values()) {
      pair.map.dispose();
      pair.roughnessMap.dispose();
      pair.bumpMap.dispose();
    }
    this.textures.clear();

    for (const env of this.envCache.values()) {
      env.envTarget.dispose();
      env.sourceTex.dispose();
    }
    this.envCache.clear();
  }
}
