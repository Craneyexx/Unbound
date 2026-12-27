/**
 * Pure-TS visual material & causal glow mapping for the Universal 3D Physical Fate Dice.
 *
 * - Zero `color-mix()`, zero React/DOM/Three.js imports.
 * - Theme-mapped PBR parameters:
 *     - paper     (柔雾): Matte warm porcelain + brushed antique gold bevels
 *     - clear     (清朗): Frosted cool slate-jade + satin platinum-silver bevels
 *     - ink-night (墨夜): Matte obsidian stone + burnished champagne-gold bevels
 * - Universal-worldview causal glow tones & concise Noto Serif SC verdicts.
 */

import type { BuiltinThemeId } from '../theme/tokens.js';
import type { FateQuadrant, FateRollOutcome } from './fateDice.js';

export interface DiceMaterialPalette {
  themeId: BuiltinThemeId;
  materialLabel: string;
  /** Primary face base color (hex). */
  faceHex: string;
  /** Secondary micro-grain speck color (rgba). */
  grainRgba: string;
  /** Subtle radial vignette shading toward pentagon edges (rgba). */
  faceEdgeShadeRgba: string;
  /** Engraved numeral & geometric hairline stroke color (hex). */
  engravingHex: string;
  /** Faint inner highlight beside engraved groove (rgba). */
  engravingHighlightRgba: string;
  /** Chamfered metallic bevel edge color (hex). */
  bevelHex: string;
  /** PBR roughness for faces (0..1). */
  faceRoughness: number;
  /** PBR metalness for faces (0..1). */
  faceMetalness: number;
  /** PBR roughness for chamfered bevels (0..1). */
  bevelRoughness: number;
  /** PBR metalness for chamfered bevels (0..1). */
  bevelMetalness: number;
  /** Stage 6C glaze clearcoat strength aligned with 6A jade / sky-glaze / obsidian PBR. */
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenHex: string;
  /** Soft tabletop contact shadow RGBA center. */
  shadowCenterRgba: string;
  /** Subtle arena scrim backdrop RGBA. */
  scrimRgba: string;
  /** Floating card surface hex. */
  cardBg: string;
  /** Floating card hairline border rgba. */
  cardBorder: string;
}

export interface CausalGlowSpec {
  quadrant: FateQuadrant;
  toneName: string;
  title: string;
  /** Restrained one-line universal-worldview serif verdict. */
  verdict: string;
  /** Hex glow color for WebGL emissive & SVG accent. */
  glowHex: string;
  /** Soft translucent wash for badge / tabletop halo. */
  glowSoftRgba: string;
  /** Readable text color on current surface. */
  textHex: string;
}

const MATERIAL_PALETTES: Record<BuiltinThemeId, DiceMaterialPalette> = {
  paper: {
    themeId: 'paper',
    materialLabel: '羊脂暖玉',
    faceHex: '#EAECE2',
    grainRgba: 'rgba(31, 107, 87, 0.055)',
    faceEdgeShadeRgba: 'rgba(54, 72, 62, 0.16)',
    engravingHex: '#1D2D27',
    engravingHighlightRgba: 'rgba(255, 253, 246, 0.78)',
    bevelHex: '#C4994B',
    faceRoughness: 0.48,
    faceMetalness: 0.05,
    bevelRoughness: 0.24,
    bevelMetalness: 0.86,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
    sheen: 0.36,
    sheenHex: '#CFE4D8',
    shadowCenterRgba: 'rgba(28, 30, 24, 0.36)',
    scrimRgba: 'rgba(20, 22, 18, 0.34)',
    cardBg: '#FCF9F2',
    cardBorder: 'rgba(31, 107, 87, 0.16)',
  },
  clear: {
    themeId: 'clear',
    materialLabel: '天青琉璃',
    faceHex: '#D6E6F3',
    grainRgba: 'rgba(24, 91, 148, 0.055)',
    faceEdgeShadeRgba: 'rgba(24, 70, 114, 0.16)',
    engravingHex: '#152C44',
    engravingHighlightRgba: 'rgba(255, 255, 255, 0.74)',
    bevelHex: '#92B0CA',
    faceRoughness: 0.44,
    faceMetalness: 0.08,
    bevelRoughness: 0.22,
    bevelMetalness: 0.88,
    clearcoat: 0.88,
    clearcoatRoughness: 0.1,
    sheen: 0.32,
    sheenHex: '#CBE6FC',
    shadowCenterRgba: 'rgba(18, 34, 52, 0.32)',
    scrimRgba: 'rgba(14, 24, 38, 0.34)',
    cardBg: '#FFFFFF',
    cardBorder: 'rgba(24, 91, 148, 0.16)',
  },
  'ink-night': {
    themeId: 'ink-night',
    materialLabel: '黑曜鎏金',
    faceHex: '#18202B',
    grainRgba: 'rgba(217, 169, 91, 0.05)',
    faceEdgeShadeRgba: 'rgba(4, 7, 12, 0.46)',
    engravingHex: '#E2C07A',
    engravingHighlightRgba: 'rgba(255, 244, 212, 0.32)',
    bevelHex: '#D9A95B',
    faceRoughness: 0.46,
    faceMetalness: 0.18,
    bevelRoughness: 0.22,
    bevelMetalness: 0.9,
    clearcoat: 0.76,
    clearcoatRoughness: 0.16,
    sheen: 0.28,
    sheenHex: '#D9A95B',
    shadowCenterRgba: 'rgba(0, 0, 0, 0.64)',
    scrimRgba: 'rgba(6, 9, 14, 0.64)',
    cardBg: '#161B22',
    cardBorder: 'rgba(217, 169, 91, 0.26)',
  },
};

export function resolveDiceMaterialPalette(themeId: string): DiceMaterialPalette {
  if (themeId === 'clear' || themeId === 'ink-night' || themeId === 'paper') {
    return MATERIAL_PALETTES[themeId];
  }
  return MATERIAL_PALETTES.paper;
}

const CAUSAL_GLOW_LIGHT: Record<FateQuadrant, CausalGlowSpec> = {
  smooth: {
    quadrant: 'smooth',
    toneName: '鎏金',
    title: '顺遂如愿',
    verdict: '势随心转，眼下所谋渐入明朗。',
    glowHex: '#C89834',
    glowSoftRgba: 'rgba(200, 152, 52, 0.16)',
    textHex: '#8E6614',
  },
  gainWithCost: {
    quadrant: 'gainWithCost',
    toneName: '青玉',
    title: '得中有患',
    verdict: '此举可成，然余波已悄然起势。',
    glowHex: '#2B7A6C',
    glowSoftRgba: 'rgba(43, 122, 108, 0.16)',
    textHex: '#1F6156',
  },
  lossWithGain: {
    quadrant: 'lossWithGain',
    toneName: '朱砂',
    title: '失中得机',
    verdict: '明路暂阻，侧隙之中却藏转机。',
    glowHex: '#BD4B34',
    glowSoftRgba: 'rgba(189, 75, 52, 0.16)',
    textHex: '#9C3723',
  },
  setback: {
    quadrant: 'setback',
    toneName: '暗赤',
    title: '受阻带耗',
    verdict: '锋芒遇挫，局势骤紧须留后手。',
    glowHex: '#8E2828',
    glowSoftRgba: 'rgba(142, 40, 40, 0.16)',
    textHex: '#7F2020',
  },
  calm: {
    quadrant: 'calm',
    toneName: '素墨',
    title: '平静推进',
    verdict: '风物如常，顺势而行不生横枝。',
    glowHex: '#6A6258',
    glowSoftRgba: 'rgba(106, 98, 88, 0.14)',
    textHex: '#4E473E',
  },
};

const CAUSAL_GLOW_DARK: Record<FateQuadrant, CausalGlowSpec> = {
  smooth: {
    quadrant: 'smooth',
    toneName: '鎏金',
    title: '顺遂如愿',
    verdict: '势随心转，眼下所谋渐入明朗。',
    glowHex: '#E6C26E',
    glowSoftRgba: 'rgba(230, 194, 110, 0.22)',
    textHex: '#EBD08A',
  },
  gainWithCost: {
    quadrant: 'gainWithCost',
    toneName: '青玉',
    title: '得中有患',
    verdict: '此举可成，然余波已悄然起势。',
    glowHex: '#5CBAA8',
    glowSoftRgba: 'rgba(92, 186, 168, 0.22)',
    textHex: '#7ED0C0',
  },
  lossWithGain: {
    quadrant: 'lossWithGain',
    toneName: '朱砂',
    title: '失中得机',
    verdict: '明路暂阻，侧隙之中却藏转机。',
    glowHex: '#E4785E',
    glowSoftRgba: 'rgba(228, 120, 94, 0.22)',
    textHex: '#EF9781',
  },
  setback: {
    quadrant: 'setback',
    toneName: '暗赤',
    title: '受阻带耗',
    verdict: '锋芒遇挫，局势骤紧须留后手。',
    glowHex: '#D85858',
    glowSoftRgba: 'rgba(216, 88, 88, 0.22)',
    textHex: '#EA7F7F',
  },
  calm: {
    quadrant: 'calm',
    toneName: '素墨',
    title: '平静推进',
    verdict: '风物如常，顺势而行不生横枝。',
    glowHex: '#9DA7B2',
    glowSoftRgba: 'rgba(157, 167, 178, 0.18)',
    textHex: '#C2CAD2',
  },
};

export function resolveCausalGlow(quadrant: FateQuadrant, isDark: boolean): CausalGlowSpec {
  const table = isDark ? CAUSAL_GLOW_DARK : CAUSAL_GLOW_LIGHT;
  return table[quadrant] ?? table.calm;
}

/**
 * Deterministically maps a `FateRollOutcome` to a D12 face index (0..11, printed 1..12):
 * - smooth       -> faces 10, 11, 12 (indices 9, 10, 11) scaled by rollDelta
 * - gainWithCost -> faces  7,  8,  9 (indices 6,  7,  8)
 * - lossWithGain -> faces  4,  5,  6 (indices 3,  4,  5)
 * - setback      -> faces  1,  2,  3 (indices 0,  1,  2)
 * - calm         -> face   6         (index   5)
 */
export function mapOutcomeToD12FaceIndex(outcome: FateRollOutcome): number {
  const variant = Math.abs(Math.floor(outcome.timestamp)) % 3;
  switch (outcome.quadrant) {
    case 'smooth':
      if (outcome.rollDelta >= 10) return 11; // #12
      if (outcome.rollDelta >= 7) return 10; // #11
      return 9; // #10
    case 'gainWithCost':
      return 6 + variant; // #7..#9
    case 'lossWithGain':
      return 3 + variant; // #4..#6
    case 'setback':
      return variant; // #1..#3
    case 'calm':
    default:
      return 5; // #6
  }
}

export function formatRollDelta(rollDelta: number): string {
  if (rollDelta > 0) return `+${rollDelta}`;
  return String(rollDelta);
}
