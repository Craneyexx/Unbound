/**
 * Extensible Theme Token system for Unbound (未完) — Stage 6A YueJing Glaze & Sanctuary Craft.
 * - Built-in signature archival palettes (harmonized with YueJing's jade / sky-glaze / gilt-ink spirit):
 *   1. "paper"     (柔雾 · 缃叶冷玉 × 朱砂印 — warm cotton paper + luminous pine-jade #1F6B57)
 *   2. "clear"     (清朗 · 天青琉璃 × 赭石印 — crisp mist-porcelain + azure glaze #185B94)
 *   3. "ink-night" (墨夜 · 玄漆鎏金 × 朱砂印 — obsidian lacquer + burnished gold #D9A95B)
 * - Includes YuePaper directional glaze washes & 0.75px specular rim tokens.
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
  accentPrimaryRim: string;
  onAccentPrimary: string;
  accentSecondary: string;
  accentSecondarySoft: string;
  sealAccent: string;
  sealSoft: string;
  coverSurface: string;
  borderSubtle: string;
  borderStrong: string;
  specularTop: string;
  paperWashStart: string;
  paperWashEnd: string;
  dockSurface: string;
  dockBorder: string;
  dockPillBg: string;
  dockPillRim: string;
  dockPillShadow: string;
  headerGlass: string;
  canvasFadeZero: string;
  canvasFadeMid: string;
  canvasFadeSolid: string;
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
  radiusCardPx: 18,
  radiusControlPx: 12,
  customCss: '',
};

export const BUILTIN_THEMES: Record<BuiltinThemeId, ThemeTokens> = {
  paper: {
    id: 'paper',
    name: '柔雾',
    subtitle: '缃叶冷玉 · 浮光暖纸',
    colorScheme: 'light',
    bgCanvas: '#F3EEE3',
    bgSurface: '#FCFBF7',
    bgElevated: '#FFFFFF',
    bgSubtle: '#E7DFCF',
    textPrimary: '#18221E',
    textSecondary: '#4A5B53',
    textMuted: '#5D6E66',
    accentPrimary: '#1F6B57',
    accentPrimarySoft: 'rgba(31, 107, 87, 0.115)',
    accentPrimaryRim: 'rgba(31, 107, 87, 0.36)',
    onAccentPrimary: '#FCFBF7',
    accentSecondary: '#185B94',
    accentSecondarySoft: 'rgba(24, 91, 148, 0.11)',
    sealAccent: '#BD4738',
    sealSoft: 'rgba(189, 71, 56, 0.115)',
    coverSurface: '#DCD5C6',
    borderSubtle: 'rgba(128, 114, 92, 0.19)',
    borderStrong: 'rgba(112, 98, 76, 0.34)',
    specularTop: 'rgba(255, 254, 249, 0.92)',
    paperWashStart: 'rgba(255, 254, 250, 0.96)',
    paperWashEnd: 'rgba(243, 236, 222, 0.28)',
    dockSurface: 'rgba(255, 254, 250, 0.94)',
    dockBorder: 'rgba(186, 174, 152, 0.62)',
    dockPillBg: 'linear-gradient(135deg, rgba(31, 107, 87, 0.16) 0%, rgba(31, 107, 87, 0.09) 100%)',
    dockPillRim: 'rgba(31, 107, 87, 0.34)',
    dockPillShadow: '0 2px 10px rgba(31, 107, 87, 0.12)',
    headerGlass: 'rgba(243, 238, 227, 0.96)',
    canvasFadeZero: 'rgba(243, 238, 227, 0)',
    canvasFadeMid: 'rgba(243, 238, 227, 0.72)',
    canvasFadeSolid: 'rgba(243, 238, 227, 0.98)',
    shadowCard: '0 1px 2px rgba(24, 34, 30, 0.045), 0 8px 22px rgba(38, 30, 20, 0.055)',
    shadowHero: '0 3px 10px rgba(24, 34, 30, 0.06), 0 16px 36px rgba(38, 30, 20, 0.10)',
    danger: '#B4382B',
    success: '#1F6B57',
    ...SHARED_FONTS,
  },
  clear: {
    id: 'clear',
    name: '清朗',
    subtitle: '天青琉璃 · 澄明画册',
    colorScheme: 'light',
    bgCanvas: '#EEF4FA',
    bgSurface: '#FAFCFF',
    bgElevated: '#FFFFFF',
    bgSubtle: '#E2ECF6',
    textPrimary: '#102030',
    textSecondary: '#42586D',
    textMuted: '#536A7E',
    accentPrimary: '#185B94',
    accentPrimarySoft: 'rgba(24, 91, 148, 0.115)',
    accentPrimaryRim: 'rgba(24, 91, 148, 0.36)',
    onAccentPrimary: '#FFFFFF',
    accentSecondary: '#1F6B57',
    accentSecondarySoft: 'rgba(31, 107, 87, 0.11)',
    sealAccent: '#C66A2B',
    sealSoft: 'rgba(198, 106, 43, 0.115)',
    coverSurface: '#D7E5F2',
    borderSubtle: 'rgba(84, 118, 152, 0.20)',
    borderStrong: 'rgba(72, 106, 140, 0.34)',
    specularTop: 'rgba(255, 255, 255, 0.96)',
    paperWashStart: 'rgba(255, 255, 255, 0.98)',
    paperWashEnd: 'rgba(226, 236, 246, 0.32)',
    dockSurface: 'rgba(252, 254, 255, 0.95)',
    dockBorder: 'rgba(170, 194, 218, 0.66)',
    dockPillBg: 'linear-gradient(135deg, rgba(24, 91, 148, 0.16) 0%, rgba(24, 91, 148, 0.085) 100%)',
    dockPillRim: 'rgba(24, 91, 148, 0.34)',
    dockPillShadow: '0 2px 10px rgba(24, 91, 148, 0.12)',
    headerGlass: 'rgba(238, 244, 250, 0.96)',
    canvasFadeZero: 'rgba(238, 244, 250, 0)',
    canvasFadeMid: 'rgba(238, 244, 250, 0.72)',
    canvasFadeSolid: 'rgba(238, 244, 250, 0.98)',
    shadowCard: '0 1px 2px rgba(16, 32, 48, 0.045), 0 8px 22px rgba(16, 32, 48, 0.055)',
    shadowHero: '0 3px 10px rgba(16, 32, 48, 0.06), 0 16px 36px rgba(16, 32, 48, 0.10)',
    danger: '#B4382B',
    success: '#1D6450',
    ...SHARED_FONTS,
  },
  'ink-night': {
    id: 'ink-night',
    name: '墨夜',
    subtitle: '玄漆鎏金 · 深夜观星',
    colorScheme: 'dark',
    bgCanvas: '#0A0E13',
    bgSurface: '#121922',
    bgElevated: '#1A2430',
    bgSubtle: '#0E141C',
    textPrimary: '#F0EEE9',
    textSecondary: '#A8B5C0',
    textMuted: '#8B9AA6',
    accentPrimary: '#D9A95B',
    accentPrimarySoft: 'rgba(217, 169, 91, 0.185)',
    accentPrimaryRim: 'rgba(217, 169, 91, 0.44)',
    onAccentPrimary: '#11161D',
    accentSecondary: '#7ED1B2',
    accentSecondarySoft: 'rgba(126, 209, 178, 0.16)',
    sealAccent: '#E06B58',
    sealSoft: 'rgba(224, 107, 88, 0.185)',
    coverSurface: '#1E2A36',
    borderSubtle: 'rgba(217, 169, 91, 0.17)',
    borderStrong: 'rgba(217, 169, 91, 0.34)',
    specularTop: 'rgba(255, 245, 224, 0.13)',
    paperWashStart: 'rgba(34, 46, 62, 0.62)',
    paperWashEnd: 'rgba(14, 20, 28, 0.10)',
    dockSurface: 'rgba(24, 34, 46, 0.94)',
    dockBorder: 'rgba(217, 169, 91, 0.28)',
    dockPillBg: 'linear-gradient(135deg, rgba(217, 169, 91, 0.24) 0%, rgba(217, 169, 91, 0.13) 100%)',
    dockPillRim: 'rgba(217, 169, 91, 0.48)',
    dockPillShadow: '0 2px 12px rgba(217, 169, 91, 0.22)',
    headerGlass: 'rgba(10, 14, 19, 0.95)',
    canvasFadeZero: 'rgba(10, 14, 19, 0)',
    canvasFadeMid: 'rgba(10, 14, 19, 0.78)',
    canvasFadeSolid: 'rgba(10, 14, 19, 0.98)',
    shadowCard: '0 2px 10px rgba(0, 0, 0, 0.40)',
    shadowHero: '0 12px 34px rgba(0, 0, 0, 0.58)',
    danger: '#EA7468',
    success: '#7ED1B2',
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
    '--ub-accent-primary-rim': tokens.accentPrimaryRim,
    '--ub-on-accent': tokens.onAccentPrimary,
    '--ub-accent-secondary': tokens.accentSecondary,
    '--ub-accent-secondary-soft': tokens.accentSecondarySoft,
    '--ub-seal-accent': tokens.sealAccent,
    '--ub-seal-soft': tokens.sealSoft,
    '--ub-cover-surface': tokens.coverSurface,
    '--ub-border-subtle': tokens.borderSubtle,
    '--ub-border-strong': tokens.borderStrong,
    '--ub-specular-top': tokens.specularTop,
    '--ub-paper-wash-start': tokens.paperWashStart,
    '--ub-paper-wash-end': tokens.paperWashEnd,
    '--ub-dock-surface': tokens.dockSurface,
    '--ub-dock-border': tokens.dockBorder,
    '--ub-dock-pill-bg': tokens.dockPillBg,
    '--ub-dock-pill-rim': tokens.dockPillRim,
    '--ub-dock-pill-shadow': tokens.dockPillShadow,
    '--ub-header-glass': tokens.headerGlass,
    '--ub-canvas-fade-zero': tokens.canvasFadeZero,
    '--ub-canvas-fade-mid': tokens.canvasFadeMid,
    '--ub-canvas-fade-solid': tokens.canvasFadeSolid,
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
