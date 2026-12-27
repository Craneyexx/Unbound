/**
 * Pure-TS Theater 3D Portal Stage Logic & Genre Atmosphere Recipes (Stage 6C).
 *
 * - Zero Three.js, React, DOM, or Capacitor imports.
 * - Maps every StoryWorldMotif + BuiltinThemeId into an atmospheric 3D doorway palette
 *   (deep harbor fog for mystery/《神秘复苏》, cyan mist for xianxia, starlight orbit for sci-fi,
 *   warm lantern courtyard for historical/wuxia, brass arch for western fantasy, and
 *   YueJing jade/azure/obsidian sanctuary for plain/general).
 * - Determines exact lifecycle of the 3D opening doorway: active on fresh/canon-opening turns,
 *   immediately unmounts to 0%-GPU sleep once multi-turn long reading begins.
 */

import type { BuiltinThemeId } from '../theme/tokens.js';
import type { TheaterSession } from './sessionStore.js';
import { inferStoryWorldMotif, type StoryWorldMotif } from './storyVisualTheme.js';

export type PortalWoodVariant = 'walnut' | 'warmWalnut' | 'mapleWood';

export interface TheaterPortalAtmosphereSpec {
  motif: StoryWorldMotif;
  themeId: BuiltinThemeId;
  isDark: boolean;
  /** Short poetic atmosphere badge (e.g. "雾港冷光" / "青岚云海" / "深空星芒"). */
  atmosphereLabel: string;
  /** Concise subtitle shown beneath doorway header when no canon excerpt exists. */
  doorwaySubtitle: string;
  /** Arch frame timber key in SanctuaryMaterials. */
  woodVariant: PortalWoodVariant;
  /** 3D backdrop plane gradient stops (top -> mid -> bottom hex). */
  skyTopHex: string;
  skyMidHex: string;
  skyBottomHex: string;
  /** Focal inner doorway glow light hex. */
  beaconHex: string;
  /** Secondary rim / mist accent hex. */
  mistHex: string;
  /** Restrained floating dust / spark particle hex & count (strictly bounded for calm elegance). */
  particleHex: string;
  particleCount: number;
  /** Ambient & key intensity tuned for dark/light readability. */
  keyLightIntensity: number;
  beaconIntensity: number;
  /** 2.5D fallback surface CSS colors (zero color-mix). */
  fallbackGradient: string;
  fallbackGlowRgba: string;
}

export interface CanonScrollExcerpt {
  bookId: string;
  bookTitle: string;
  author: string;
  chapterTitle: string;
  excerpt: string;
  fraction: number;
}

export interface PortalEntranceState {
  /** 0 (closed) -> 1 (gently ajar & settled). */
  doorProgress: number;
  /** 0 -> 1 ambient dust drift phase during entrance settle. */
  driftPhase: number;
}

const DARK_PORTAL_RECIPES: Record<
  StoryWorldMotif,
  Omit<TheaterPortalAtmosphereSpec, 'motif' | 'themeId' | 'isDark' | 'woodVariant'>
> = {
  mystery: {
    atmosphereLabel: '雾港幽微',
    doorwaySubtitle: '浓雾垂落门扉之外，提一盏微灯推门入局。',
    skyTopHex: '#0A1417',
    skyMidHex: '#13262A',
    skyBottomHex: '#0B1316',
    beaconHex: '#7BC8B6',
    mistHex: '#C96D5B',
    particleHex: '#9FDCCF',
    particleCount: 30,
    keyLightIntensity: 1.05,
    beaconIntensity: 1.45,
    fallbackGradient: 'linear-gradient(180deg, #0A1417 0%, #13282C 56%, #0B1215 100%)',
    fallbackGlowRgba: 'rgba(123, 200, 182, 0.28)',
  },
  cloud: {
    atmosphereLabel: '青岚烟霞',
    doorwaySubtitle: '青岚浮卷，推开此扇玉门便入山海长卷。',
    skyTopHex: '#0D1E21',
    skyMidHex: '#173438',
    skyBottomHex: '#0E1B1E',
    beaconHex: '#9CE0CE',
    mistHex: '#D9B675',
    particleHex: '#BEEFE2',
    particleCount: 32,
    keyLightIntensity: 1.15,
    beaconIntensity: 1.4,
    fallbackGradient: 'linear-gradient(180deg, #0D1E21 0%, #173438 56%, #0E1A1D 100%)',
    fallbackGlowRgba: 'rgba(156, 224, 206, 0.28)',
  },
  orbit: {
    atmosphereLabel: '深空星芒',
    doorwaySubtitle: '星轨已定，穿过舱门开启此段未知航程。',
    skyTopHex: '#091122',
    skyMidHex: '#132444',
    skyBottomHex: '#0A1220',
    beaconHex: '#7AD7F0',
    mistHex: '#E8A866',
    particleHex: '#B6EBFF',
    particleCount: 36,
    keyLightIntensity: 1.15,
    beaconIntensity: 1.5,
    fallbackGradient: 'linear-gradient(180deg, #091122 0%, #132544 58%, #0A1120 100%)',
    fallbackGlowRgba: 'rgba(122, 215, 240, 0.30)',
  },
  court: {
    atmosphereLabel: '暖灯宫廊',
    doorwaySubtitle: '廊下暖灯微摇，推扉而入续写未竟之卷。',
    skyTopHex: '#1D1412',
    skyMidHex: '#33221C',
    skyBottomHex: '#18110F',
    beaconHex: '#F0B67F',
    mistHex: '#D86C58',
    particleHex: '#F7D4A6',
    particleCount: 28,
    keyLightIntensity: 1.2,
    beaconIntensity: 1.45,
    fallbackGradient: 'linear-gradient(180deg, #1D1412 0%, #34231C 55%, #17100E 100%)',
    fallbackGlowRgba: 'rgba(240, 182, 127, 0.30)',
  },
  bamboo: {
    atmosphereLabel: '夜雨竹廊',
    doorwaySubtitle: '竹影扶风，执笔落墨便是江湖一程。',
    skyTopHex: '#111A17',
    skyMidHex: '#1D2D27',
    skyBottomHex: '#101815',
    beaconHex: '#E5A383',
    mistHex: '#7DC5AC',
    particleHex: '#D9E8DE',
    particleCount: 28,
    keyLightIntensity: 1.1,
    beaconIntensity: 1.35,
    fallbackGradient: 'linear-gradient(180deg, #111A17 0%, #1F312A 56%, #101714 100%)',
    fallbackGlowRgba: 'rgba(229, 163, 131, 0.26)',
  },
  arch: {
    atmosphereLabel: '圣殿古金',
    doorwaySubtitle: '烛火映亮拱门铜纹，命运正待你落笔。',
    skyTopHex: '#0E1626',
    skyMidHex: '#1B2840',
    skyBottomHex: '#0D1422',
    beaconHex: '#E4C07B',
    mistHex: '#8FB2D8',
    particleHex: '#F4DBA5',
    particleCount: 30,
    keyLightIntensity: 1.15,
    beaconIntensity: 1.48,
    fallbackGradient: 'linear-gradient(180deg, #0E1626 0%, #1C2A44 56%, #0C1320 100%)',
    fallbackGlowRgba: 'rgba(228, 192, 123, 0.30)',
  },
  plain: {
    atmosphereLabel: '墨夜书境',
    doorwaySubtitle: '案头暖灯已点亮，选一卷书或落第一笔入戏。',
    skyTopHex: '#10151C',
    skyMidHex: '#1C2430',
    skyBottomHex: '#0E1218',
    beaconHex: '#DFB66A',
    mistHex: '#6DB6A0',
    particleHex: '#EED299',
    particleCount: 26,
    keyLightIntensity: 1.15,
    beaconIntensity: 1.42,
    fallbackGradient: 'linear-gradient(180deg, #10151C 0%, #1E2733 56%, #0D1117 100%)',
    fallbackGlowRgba: 'rgba(223, 182, 106, 0.28)',
  },
};

const LIGHT_PORTAL_RECIPES: Record<
  StoryWorldMotif,
  Omit<TheaterPortalAtmosphereSpec, 'motif' | 'themeId' | 'isDark' | 'woodVariant'>
> = {
  mystery: {
    atmosphereLabel: '雾港冷光',
    doorwaySubtitle: '雾色沉沉的港湾门扉微启，故事自此刻转折。',
    skyTopHex: '#D5E1DD',
    skyMidHex: '#E6EFEA',
    skyBottomHex: '#CFDCD7',
    beaconHex: '#2A7668',
    mistHex: '#9A4856',
    particleHex: '#357E70',
    particleCount: 28,
    keyLightIntensity: 1.25,
    beaconIntensity: 1.15,
    fallbackGradient: 'linear-gradient(180deg, #D5E2DE 0%, #E9F1ED 58%, #D3DFDA 100%)',
    fallbackGlowRgba: 'rgba(42, 118, 104, 0.22)',
  },
  cloud: {
    atmosphereLabel: '青岚宣纸',
    doorwaySubtitle: '云气舒卷，推门而入便是另一番天地。',
    skyTopHex: '#D9EAE4',
    skyMidHex: '#EDF5F1',
    skyBottomHex: '#D6E6DF',
    beaconHex: '#1F6B57',
    mistHex: '#C6964B',
    particleHex: '#2C7F69',
    particleCount: 30,
    keyLightIntensity: 1.28,
    beaconIntensity: 1.12,
    fallbackGradient: 'linear-gradient(180deg, #D9EAE4 0%, #EFF6F2 58%, #D7E6DF 100%)',
    fallbackGlowRgba: 'rgba(31, 107, 87, 0.20)',
  },
  orbit: {
    atmosphereLabel: '晴空星轨',
    doorwaySubtitle: '天青星图铺展于门扉之内，静候启航。',
    skyTopHex: '#D7E5F2',
    skyMidHex: '#ECF3FA',
    skyBottomHex: '#D3E1EE',
    beaconHex: '#185B94',
    mistHex: '#C66A2B',
    particleHex: '#2772AE',
    particleCount: 32,
    keyLightIntensity: 1.28,
    beaconIntensity: 1.15,
    fallbackGradient: 'linear-gradient(180deg, #D7E5F2 0%, #EEF4FA 58%, #D3E0EE 100%)',
    fallbackGlowRgba: 'rgba(24, 91, 148, 0.20)',
  },
  court: {
    atmosphereLabel: '暖灯朱扉',
    doorwaySubtitle: '暖阳落于画廊书扉，轻叩即启一段新章。',
    skyTopHex: '#EFE0C6',
    skyMidHex: '#F9F1E2',
    skyBottomHex: '#E8D6B8',
    beaconHex: '#BD4738',
    mistHex: '#C78E3A',
    particleHex: '#B8762E',
    particleCount: 26,
    keyLightIntensity: 1.28,
    beaconIntensity: 1.12,
    fallbackGradient: 'linear-gradient(180deg, #EFE0C6 0%, #FAF2E4 58%, #E7D5B6 100%)',
    fallbackGlowRgba: 'rgba(189, 71, 56, 0.18)',
  },
  bamboo: {
    atmosphereLabel: '竹影松烟',
    doorwaySubtitle: '清风拂纸，于此落墨开启江湖新卷。',
    skyTopHex: '#E4DEC9',
    skyMidHex: '#F4EFE1',
    skyBottomHex: '#DDD5BE',
    beaconHex: '#9B392A',
    mistHex: '#1F6B57',
    particleHex: '#557363',
    particleCount: 26,
    keyLightIntensity: 1.26,
    beaconIntensity: 1.1,
    fallbackGradient: 'linear-gradient(180deg, #E4DEC9 0%, #F5F0E3 58%, #DDD5BE 100%)',
    fallbackGlowRgba: 'rgba(155, 57, 42, 0.18)',
  },
  arch: {
    atmosphereLabel: '羊皮古金',
    doorwaySubtitle: '古金拱门微启，书页之外的命运由你改写。',
    skyTopHex: '#EBDDC2',
    skyMidHex: '#F8F0DF',
    skyBottomHex: '#E3D2B2',
    beaconHex: '#9E7328',
    mistHex: '#9B392A',
    particleHex: '#AE8132',
    particleCount: 28,
    keyLightIntensity: 1.28,
    beaconIntensity: 1.15,
    fallbackGradient: 'linear-gradient(180deg, #EBDDC2 0%, #F8F0DF 58%, #E2D1B0 100%)',
    fallbackGlowRgba: 'rgba(158, 115, 40, 0.20)',
  },
  plain: {
    atmosphereLabel: '书阁微光',
    doorwaySubtitle: '推开未封之卷的门扉，从原著某章或空白开局。',
    skyTopHex: '#E4DDD0',
    skyMidHex: '#F3EEE4',
    skyBottomHex: '#DDD3C2',
    beaconHex: '#1F6B57',
    mistHex: '#C4994B',
    particleHex: '#8E744B',
    particleCount: 24,
    keyLightIntensity: 1.26,
    beaconIntensity: 1.08,
    fallbackGradient: 'linear-gradient(180deg, #E4DDD0 0%, #F4EFE5 58%, #DCD2C1 100%)',
    fallbackGlowRgba: 'rgba(31, 107, 87, 0.18)',
  },
};

export function resolveTheaterPortalAtmosphere(args: {
  themeId: BuiltinThemeId;
  motifOverride?: StoryWorldMotif | 'auto';
  title?: string;
  excerpt?: string;
}): TheaterPortalAtmosphereSpec {
  const isDark = args.themeId === 'ink-night';
  const effectiveMotif: StoryWorldMotif =
    !args.motifOverride || args.motifOverride === 'auto'
      ? inferStoryWorldMotif(args.title ?? '', args.excerpt ?? '')
      : args.motifOverride;

  const woodVariant: PortalWoodVariant =
    isDark ? 'walnut' : args.themeId === 'clear' ? 'mapleWood' : 'warmWalnut';

  if (isDark) {
    return {
      motif: effectiveMotif,
      themeId: args.themeId,
      isDark: true,
      woodVariant,
      ...DARK_PORTAL_RECIPES[effectiveMotif],
    };
  }

  // For Clear (清朗) plain theme, give a subtle azure sky tint instead of warm paper
  if (args.themeId === 'clear' && effectiveMotif === 'plain') {
    return {
      motif: 'plain',
      themeId: 'clear',
      isDark: false,
      woodVariant,
      atmosphereLabel: '清朗书境',
      doorwaySubtitle: '素雅书阁微光流转，择一卷原著或直接落笔入戏。',
      skyTopHex: '#DDE7F2',
      skyMidHex: '#F0F5FA',
      skyBottomHex: '#D8E3EE',
      beaconHex: '#185B94',
      mistHex: '#9BAAB8',
      particleHex: '#3B78AC',
      particleCount: 24,
      keyLightIntensity: 1.28,
      beaconIntensity: 1.1,
      fallbackGradient: 'linear-gradient(180deg, #DDE7F2 0%, #F1F6FA 58%, #D7E2EE 100%)',
      fallbackGlowRgba: 'rgba(24, 91, 148, 0.18)',
    };
  }

  return {
    motif: effectiveMotif,
    themeId: args.themeId,
    isDark: false,
    woodVariant,
    ...LIGHT_PORTAL_RECIPES[effectiveMotif],
  };
}

/**
 * Decides whether the 3D "Enter the Book" doorway stage should be mounted.
 * - Fresh blank session (`messages.length === 0`): YES
 * - Newly created canon-handoff session (only the single initial opening message, no user turn yet): YES
 * - Once the player sends their first action or has >= 2 messages or is streaming: NO (unmounts -> 0 GPU)
 */
export function shouldShowTheaterPortalStage(
  session: Pick<TheaterSession, 'messages' | 'canon'> | null,
  hasPendingStream: boolean,
): boolean {
  if (hasPendingStream) return false;
  if (!session) return true;
  if (session.messages.length === 0) return true;
  const hasUserTurn = session.messages.some((m) => m.role === 'user');
  if (!hasUserTurn && session.messages.length === 1 && session.canon) {
    return true;
  }
  return false;
}

/**
 * Extracts a clean display excerpt for the opening scroll card when entering from a book chapter.
 * Never mutates stored session content.
 */
export function extractCanonScrollExcerpt(
  session: Pick<TheaterSession, 'canon'> | null,
): CanonScrollExcerpt | null {
  const canon = session?.canon;
  if (!canon) return null;
  const raw = (canon.excerpt || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const excerpt =
    raw || `当前停驻于《${canon.bookTitle}》的「${canon.chapterTitle || '正文'}」，静候落笔改写。`;
  return {
    bookId: canon.bookId,
    bookTitle: canon.bookTitle,
    author: canon.author || '',
    chapterTitle: canon.chapterTitle || '正文',
    excerpt,
    fraction: typeof canon.fraction === 'number' ? Math.max(0, Math.min(1, canon.fraction)) : 0,
  };
}

/**
 * Steps the bounded doorway entrance animation (pushing the book door gently ajar + settling dust).
 * Converges cleanly to `settled = true` within ~1.0s so SanctuaryEngine stops rAF (0% GPU sleep).
 */
export function stepPortalEntrance(
  state: PortalEntranceState,
  dtSeconds: number,
): { next: PortalEntranceState; settled: boolean } {
  const dt = Math.max(0.001, Math.min(0.08, dtSeconds));
  const nextDoor = Math.min(1, state.doorProgress + (1 - state.doorProgress) * (1 - Math.exp(-5.4 * dt)) + dt * 0.12);
  const nextDrift = Math.min(1, state.driftPhase + dt * 0.92);
  const settled = nextDoor >= 0.995 && nextDrift >= 0.995;
  return {
    next: settled ? { doorProgress: 1, driftPhase: 1 } : { doorProgress: nextDoor, driftPhase: nextDrift },
    settled,
  };
}
