/**
 * Independent Reader Appearance & Typography Preferences (Pure TypeScript).
 *
 * Strictly decoupled from the App shell's 3-palette theme (`ThemeTokens`):
 * - 4 dedicated eye-comfort reading paper themes:
 *   1. `paper`     (素纸 — crisp warm rice paper)
 *   2. `parchment` (羊皮 — classic amber folio parchment)
 *   3. `sage`      (松绿 — calm pine-mist eye-care paper)
 *   4. `night`     (墨夜 — low-glare deep obsidian night)
 * - Zero `color-mix()` anywhere: 100% compatible with Android 12 WebView 91 & iOS 16.6+.
 * - Zero React/DOM/Capacitor imports.
 */

import type { StoragePort } from '@core/ports/index.js';

export type ReaderPaperThemeId = 'paper' | 'parchment' | 'sage' | 'night';
export type EpubLayoutSource = 'author' | 'reader';
export type EpubFlowMode = 'scrolled' | 'paginated';
export type TypographyPresetId = 'compact' | 'standard' | 'relaxed';

export interface ReaderPaperTheme {
  id: ReaderPaperThemeId;
  name: string;
  subtitle: string;
  colorScheme: 'light' | 'dark';
  canvas: string;
  surface: string;
  elevated: string;
  card: string;
  ink: string;
  secondary: string;
  muted: string;
  edge: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  seal: string;
  sealSoft: string;
  selectionBg: string;
  shadow: string;
}

export interface ReaderPreferences {
  themeId: ReaderPaperThemeId;
  fontSizePx: number;
  lineHeight: number;
  paragraphGapEm: number;
  horizontalPaddingPx: number;
  txtFirstLineIndentEm: number;
  epubLayoutSource: EpubLayoutSource;
  epubFlowMode?: EpubFlowMode;
}

export interface TypographyPresetSpec {
  id: TypographyPresetId;
  title: string;
  fontSizePx: number;
  lineHeight: number;
  paragraphGapEm: number;
  horizontalPaddingPx: number;
}

export const READER_PAPER_THEME_ORDER: ReaderPaperThemeId[] = [
  'paper',
  'parchment',
  'sage',
  'night',
];

export const READER_PAPER_THEMES: Record<ReaderPaperThemeId, ReaderPaperTheme> = {
  paper: {
    id: 'paper',
    name: '素纸',
    subtitle: '净素冷宣',
    colorScheme: 'light',
    canvas: '#FAF8F3',
    surface: '#F4F1EA',
    elevated: '#FFFFFF',
    card: '#EFECE3',
    ink: '#1E2421',
    secondary: '#4C5A53',
    muted: '#738079',
    edge: '#D8D2C5',
    accent: '#246252',
    accentSoft: 'rgba(36, 98, 82, 0.12)',
    onAccent: '#FFFFFF',
    seal: '#B5483A',
    sealSoft: 'rgba(181, 72, 58, 0.12)',
    selectionBg: 'rgba(36, 98, 82, 0.16)',
    shadow: '0 8px 26px rgba(24, 34, 28, 0.11)',
  },
  parchment: {
    id: 'parchment',
    name: '羊皮',
    subtitle: '古缃暖卷',
    colorScheme: 'light',
    canvas: '#F2E7D1',
    surface: '#EADCC2',
    elevated: '#F9F2E4',
    card: '#E5D5B8',
    ink: '#2D2217',
    secondary: '#5D4B38',
    muted: '#7F6C56',
    edge: '#CFBFA2',
    accent: '#8B5620',
    accentSoft: 'rgba(139, 86, 32, 0.13)',
    onAccent: '#FFFFFF',
    seal: '#B14334',
    sealSoft: 'rgba(177, 67, 52, 0.13)',
    selectionBg: 'rgba(139, 86, 32, 0.16)',
    shadow: '0 8px 26px rgba(45, 34, 23, 0.13)',
  },
  sage: {
    id: 'sage',
    name: '松绿',
    subtitle: '松烟护眼',
    colorScheme: 'light',
    canvas: '#E2EFE4',
    surface: '#D7E7DA',
    elevated: '#EEF6EF',
    card: '#CEE1D2',
    ink: '#1A2B21',
    secondary: '#425B4C',
    muted: '#647C6E',
    edge: '#B5CCB9',
    accent: '#1F6B57',
    accentSoft: 'rgba(31, 107, 87, 0.13)',
    onAccent: '#FFFFFF',
    seal: '#B5483A',
    sealSoft: 'rgba(181, 72, 58, 0.12)',
    selectionBg: 'rgba(31, 107, 87, 0.16)',
    shadow: '0 8px 26px rgba(22, 43, 33, 0.12)',
  },
  night: {
    id: 'night',
    name: '墨夜',
    subtitle: '玄夜柔光',
    colorScheme: 'dark',
    canvas: '#131817',
    surface: '#1A211F',
    elevated: '#212A27',
    card: '#1D2523',
    ink: '#DCE3DF',
    secondary: '#9FB0A7',
    muted: '#76887F',
    edge: '#34423C',
    accent: '#8ECAB1',
    accentSoft: 'rgba(142, 202, 177, 0.18)',
    onAccent: '#111715',
    seal: '#DE7C6C',
    sealSoft: 'rgba(222, 124, 108, 0.19)',
    selectionBg: 'rgba(142, 202, 177, 0.22)',
    shadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
  },
};

export const READER_TYPOGRAPHY_PRESETS: TypographyPresetSpec[] = [
  {
    id: 'compact',
    title: '紧凑',
    fontSizePx: 16,
    lineHeight: 1.65,
    paragraphGapEm: 0.65,
    horizontalPaddingPx: 16,
  },
  {
    id: 'standard',
    title: '标准',
    fontSizePx: 18,
    lineHeight: 1.85,
    paragraphGapEm: 0.9,
    horizontalPaddingPx: 22,
  },
  {
    id: 'relaxed',
    title: '舒朗',
    fontSizePx: 21,
    lineHeight: 2.05,
    paragraphGapEm: 1.15,
    horizontalPaddingPx: 28,
  },
];

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  themeId: 'paper',
  fontSizePx: 18,
  lineHeight: 1.85,
  paragraphGapEm: 0.9,
  horizontalPaddingPx: 22,
  txtFirstLineIndentEm: 2,
  epubLayoutSource: 'author',
};

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function normalizeReaderPreferences(
  raw?: Partial<ReaderPreferences> | null,
): ReaderPreferences {
  const themeId: ReaderPaperThemeId =
    raw?.themeId && raw.themeId in READER_PAPER_THEMES
      ? raw.themeId
      : DEFAULT_READER_PREFERENCES.themeId;

  const fontSizePx = Math.round(
    clamp(raw?.fontSizePx ?? DEFAULT_READER_PREFERENCES.fontSizePx, 14, 32),
  );
  const lineHeight = Number(
    clamp(raw?.lineHeight ?? DEFAULT_READER_PREFERENCES.lineHeight, 1.35, 2.4).toFixed(2),
  );
  const paragraphGapEm = Number(
    clamp(raw?.paragraphGapEm ?? DEFAULT_READER_PREFERENCES.paragraphGapEm, 0.3, 1.8).toFixed(2),
  );
  const horizontalPaddingPx = Math.round(
    clamp(
      raw?.horizontalPaddingPx ?? DEFAULT_READER_PREFERENCES.horizontalPaddingPx,
      12,
      56,
    ),
  );
  const txtFirstLineIndentEm =
    raw?.txtFirstLineIndentEm === 0 ? 0 : DEFAULT_READER_PREFERENCES.txtFirstLineIndentEm;
  const epubLayoutSource: EpubLayoutSource =
    raw?.epubLayoutSource === 'reader' ? 'reader' : 'author';
  const epubFlowMode: EpubFlowMode =
    raw?.epubFlowMode === 'paginated' ? 'paginated' : 'scrolled';

  return {
    themeId,
    fontSizePx,
    lineHeight,
    paragraphGapEm,
    horizontalPaddingPx,
    txtFirstLineIndentEm,
    epubLayoutSource,
    epubFlowMode,
  };
}

export function applyTypographyPreset(
  current: ReaderPreferences,
  presetId: TypographyPresetId,
): ReaderPreferences {
  const preset =
    READER_TYPOGRAPHY_PRESETS.find((p) => p.id === presetId) ?? READER_TYPOGRAPHY_PRESETS[1];
  return normalizeReaderPreferences({
    ...current,
    fontSizePx: preset.fontSizePx,
    lineHeight: preset.lineHeight,
    paragraphGapEm: preset.paragraphGapEm,
    horizontalPaddingPx: preset.horizontalPaddingPx,
  });
}

export function matchTypographyPreset(prefs: ReaderPreferences): TypographyPresetId | null {
  const found = READER_TYPOGRAPHY_PRESETS.find(
    (p) =>
      p.fontSizePx === prefs.fontSizePx &&
      Math.abs(p.lineHeight - prefs.lineHeight) < 0.01 &&
      Math.abs(p.paragraphGapEm - prefs.paragraphGapEm) < 0.01 &&
      p.horizontalPaddingPx === prefs.horizontalPaddingPx,
  );
  return found ? found.id : null;
}

/**
 * Restores typography numbers to default while preserving reading paper theme & EPUB layout source.
 */
export function restoreDefaultTypography(current: ReaderPreferences): ReaderPreferences {
  return normalizeReaderPreferences({
    ...current,
    fontSizePx: DEFAULT_READER_PREFERENCES.fontSizePx,
    lineHeight: DEFAULT_READER_PREFERENCES.lineHeight,
    paragraphGapEm: DEFAULT_READER_PREFERENCES.paragraphGapEm,
    horizontalPaddingPx: DEFAULT_READER_PREFERENCES.horizontalPaddingPx,
    txtFirstLineIndentEm: DEFAULT_READER_PREFERENCES.txtFirstLineIndentEm,
  });
}

export function getReaderPaperTheme(themeId: ReaderPaperThemeId): ReaderPaperTheme {
  return READER_PAPER_THEMES[themeId] ?? READER_PAPER_THEMES.paper;
}

export function readerThemeToCssVariables(theme: ReaderPaperTheme): Record<string, string> {
  return {
    '--ub-rd-canvas': theme.canvas,
    '--ub-rd-surface': theme.surface,
    '--ub-rd-elevated': theme.elevated,
    '--ub-rd-card': theme.card,
    '--ub-rd-ink': theme.ink,
    '--ub-rd-secondary': theme.secondary,
    '--ub-rd-muted': theme.muted,
    '--ub-rd-edge': theme.edge,
    '--ub-rd-accent': theme.accent,
    '--ub-rd-accent-soft': theme.accentSoft,
    '--ub-rd-on-accent': theme.onAccent,
    '--ub-rd-seal': theme.seal,
    '--ub-rd-seal-soft': theme.sealSoft,
    '--ub-rd-selection': theme.selectionBg,
    '--ub-rd-shadow': theme.shadow,
  };
}

const COLLECTION = 'settings';
const RECORD_ID = 'reader_prefs_v1';

export class ReaderPreferencesStore {
  constructor(private readonly storage: StoragePort) {}

  async load(): Promise<ReaderPreferences> {
    const rec = await this.storage.get(COLLECTION, RECORD_ID);
    return normalizeReaderPreferences(rec?.payload as Partial<ReaderPreferences> | undefined);
  }

  async save(prefs: ReaderPreferences): Promise<ReaderPreferences> {
    const normalized = normalizeReaderPreferences(prefs);
    await this.storage.put(
      COLLECTION,
      RECORD_ID,
      normalized as unknown as Record<string, unknown>,
    );
    return normalized;
  }
}
