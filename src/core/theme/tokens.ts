/**
 * Extensible Theme Token system for Unbound (未完) — Stage 5 Hardcover Editorial Craft.
 * - Built-in signature archival palettes:
 *   1. "paper"     (柔雾 · 暖棉纸 × 松烟墨 — crisp double-layer cotton paper, zero dirty green fog)
 *   2. "clear"     (清朗 · 冷宣纸 × 靛青墨 — modern art-book gallery clarity)
 *   3. "ink-night" (墨夜 · 深漆黑 × 香槟金 — darkroom obsidian with hairline gold rim)
 * - Zero `color-mix()` anywhere: 100% compatible with Android 12 WebView 91 & iOS 16.6+.
 * - Supports deep user overrides and SillyTavern custom CSS extensions.
 */

export type BuiltinThemeId = 'paper' | 'clear' | 'ink-night';

export interface ThemeTokens {
  id: string;
  name: string;
  subtitle: string;
  colorScheme: 'light' | 'dark';
  bgCanvas: string;
  bgSurface: string;
  bgElevated: string;
  bgSubtle: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentPrimary: string;
  accentPrimarySoft: string;
  onAccentPrimary: string;
  accentSecondary: string;
  accentSecondarySoft: string;
  sealAccent: string;
  sealSoft: string;
  coverSurface: string;
  borderSubtle: string;
  borderStrong: string;
  specularTop: string;
  shadowCard: string;
  shadowHero: string;
  danger: string;
  success: string;
  fontReading: string;
  fontUi: string;
  fontMono: string;
  readingFontSizePx: number;
  readingLineHeight: number;
  paragraphGapEm: number;
  radiusCardPx: number;
  radiusControlPx: number;
  customCss: string;
}

export type ThemeOverrides = Partial<Omit<ThemeTokens, 'id' | 'name' | 'subtitle'>>;

const SHARED_FONTS = {
  fontReading:
    '"Noto Serif SC Variable", "Noto Serif SC", "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "STSong", Georgia, serif',
  fontUi:
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif',
  fontMono: 'ui-monospace, "SF Mono", "Cascadia Code", "Consolas", monospace',
  readingFontSizePx: 18,
  readingLineHeight: 1.88,
  paragraphGapEm: 0.92,
  radiusCardPx: 16,
  radiusControlPx: 11,
  customCss: '',
};

export const BUILTIN_THEMES: Record<BuiltinThemeId, ThemeTokens> = {
  paper: {
    id: 'paper',
    name: '柔雾',
    subtitle: '暖棉纸 · 松烟墨',
    colorScheme: 'light',
    bgCanvas: '#F4EFE6',
    bgSurface: '#FCF9F2',
    bgElevated: '#FFFDF8',
    bgSubtle: '#EAE2D4',
    textPrimary: '#1E1B18',
    textSecondary: '#544C43',
    textMuted: '#766C60',
    accentPrimary: '#24352E',
    accentPrimarySoft: 'rgba(36, 53, 46, 0.09)',
    onAccentPrimary: '#FCF9F2',
    accentSecondary: '#2C4E68',
    accentSecondarySoft: 'rgba(44, 78, 104, 0.10)',
    sealAccent: '#B53E2F',
    sealSoft: 'rgba(181, 62, 47, 0.10)',
    coverSurface: '#DFD7C8',
    borderSubtle: 'rgba(38, 32, 24, 0.08)',
    borderStrong: 'rgba(38, 32, 24, 0.17)',
    specularTop: 'rgba(255, 253, 248, 0.85)',
    shadowCard: '0 1px 2px rgba(38, 30, 20, 0.04), 0 6px 18px rgba(38, 30, 20, 0.045)',
    shadowHero: '0 2px 8px rgba(38, 30, 20, 0.05), 0 14px 32px rgba(38, 30, 20, 0.08)',
    danger: '#AE2F26',
    success: '#26604D',
    ...SHARED_FONTS,
  },
  clear: {
    id: 'clear',
    name: '清朗',
    subtitle: '冷宣纸 · 靛青墨',
    colorScheme: 'light',
    bgCanvas: '#F3F5F7',
    bgSurface: '#FFFFFF',
    bgElevated: '#FFFFFF',
    bgSubtle: '#E6EBF0',
    textPrimary: '#141E29',
    textSecondary: '#465566',
    textMuted: '#657586',
    accentPrimary: '#1A2736',
    accentPrimarySoft: 'rgba(26, 39, 54, 0.09)',
    onAccentPrimary: '#FFFFFF',
    accentSecondary: '#295A82',
    accentSecondarySoft: 'rgba(41, 90, 130, 0.10)',
    sealAccent: '#B8432E',
    sealSoft: 'rgba(184, 67, 46, 0.10)',
    coverSurface: '#DCE4EC',
    borderSubtle: 'rgba(20, 32, 48, 0.085)',
    borderStrong: 'rgba(20, 32, 48, 0.17)',
    specularTop: 'rgba(255, 255, 255, 0.92)',
    shadowCard: '0 1px 2px rgba(16, 28, 42, 0.04), 0 6px 18px rgba(16, 28, 42, 0.045)',
    shadowHero: '0 2px 8px rgba(16, 28, 42, 0.05), 0 14px 32px rgba(16, 28, 42, 0.08)',
    danger: '#AE2F26',
    success: '#235E4B',
    ...SHARED_FONTS,
  },
  'ink-night': {
    id: 'ink-night',
    name: '墨夜',
    subtitle: '深漆黑 · 香槟金',
    colorScheme: 'dark',
    bgCanvas: '#0F1215',
    bgSurface: '#171B20',
    bgElevated: '#1F242B',
    bgSubtle: '#13171C',
    textPrimary: '#EEEAE2',
    textSecondary: '#A8B0B8',
    textMuted: '#7E8893',
    accentPrimary: '#D4B06A',
    accentPrimarySoft: 'rgba(212, 176, 106, 0.15)',
    onAccentPrimary: '#121519',
    accentSecondary: '#7BA89C',
    accentSecondarySoft: 'rgba(123, 168, 156, 0.14)',
    sealAccent: '#D96452',
    sealSoft: 'rgba(217, 100, 82, 0.16)',
    coverSurface: '#222831',
    borderSubtle: 'rgba(212, 176, 106, 0.14)',
    borderStrong: 'rgba(212, 176, 106, 0.28)',
    specularTop: 'rgba(255, 248, 232, 0.08)',
    shadowCard: '0 2px 10px rgba(0, 0, 0, 0.36)',
    shadowHero: '0 12px 34px rgba(0, 0, 0, 0.52)',
    danger: '#E87066',
    success: '#7BA89C',
    ...SHARED_FONTS,
  },
};

export const BUILTIN_THEME_ORDER: BuiltinThemeId[] = ['paper', 'clear', 'ink-night'];

export function resolveThemeTokens(
  presetId: BuiltinThemeId,
  overrides: ThemeOverrides = {},
): ThemeTokens {
  const base = BUILTIN_THEMES[presetId] ?? BUILTIN_THEMES.paper;
  return {
    ...base,
    ...overrides,
  };
}

export function tokensToCssVariables(tokens: ThemeTokens): Record<string, string> {
  return {
    '--ub-bg-canvas': tokens.bgCanvas,
    '--ub-bg-surface': tokens.bgSurface,
    '--ub-bg-elevated': tokens.bgElevated,
    '--ub-bg-subtle': tokens.bgSubtle,
    '--ub-text-primary': tokens.textPrimary,
    '--ub-text-secondary': tokens.textSecondary,
    '--ub-text-muted': tokens.textMuted,
    '--ub-accent-primary': tokens.accentPrimary,
    '--ub-accent-primary-soft': tokens.accentPrimarySoft,
    '--ub-on-accent': tokens.onAccentPrimary,
    '--ub-accent-secondary': tokens.accentSecondary,
    '--ub-accent-secondary-soft': tokens.accentSecondarySoft,
    '--ub-seal-accent': tokens.sealAccent,
    '--ub-seal-soft': tokens.sealSoft,
    '--ub-cover-surface': tokens.coverSurface,
    '--ub-border-subtle': tokens.borderSubtle,
    '--ub-border-strong': tokens.borderStrong,
    '--ub-specular-top': tokens.specularTop,
    '--ub-shadow-card': tokens.shadowCard,
    '--ub-shadow-hero': tokens.shadowHero,
    '--ub-danger': tokens.danger,
    '--ub-success': tokens.success,
    '--ub-font-serif': tokens.fontReading,
    '--ub-font-reading': tokens.fontReading,
    '--ub-font-ui': tokens.fontUi,
    '--ub-font-mono': tokens.fontMono,
    '--ub-reading-size': `${tokens.readingFontSizePx}px`,
    '--ub-reading-line-height': `${tokens.readingLineHeight}`,
    '--ub-paragraph-gap': `${tokens.paragraphGapEm}em`,
    '--ub-radius-card': `${tokens.radiusCardPx}px`,
    '--ub-radius-control': `${tokens.radiusControlPx}px`,
  };
}
