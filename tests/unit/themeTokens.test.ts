import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEME_ORDER,
  BUILTIN_THEMES,
  resolveThemeTokens,
  tokensToCssVariables,
} from '@core/theme/tokens.js';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

describe('theme tokens (Stage 6A YueJing glaze palettes & WCAG AA)', () => {
  it('resolves Stage 6A built-in 3-palette themes (paper/clear/ink-night) with jade/azure/gilt glow, offline Noto Serif SC and custom overrides', () => {
    const paper = resolveThemeTokens('paper');
    expect(paper.colorScheme).toBe('light');
    expect(paper.bgCanvas).toBe('#F3EEE3');
    expect(paper.bgSurface).toBe('#FCFBF7');
    expect(paper.accentPrimary).toBe('#1F6B57');
    expect(paper.onAccentPrimary).toBe('#FCFBF7');
    expect(paper.sealAccent).toBe('#BD4738');
    expect(paper.fontReading).toContain('Noto Serif SC Variable');

    const clear = resolveThemeTokens('clear');
    expect(clear.colorScheme).toBe('light');
    expect(clear.bgCanvas).toBe('#EEF4FA');
    expect(clear.accentPrimary).toBe('#185B94');
    expect(clear.onAccentPrimary).toBe('#FFFFFF');

    const inkNight = resolveThemeTokens('ink-night');
    expect(inkNight.colorScheme).toBe('dark');
    expect(inkNight.bgCanvas).toBe('#0A0E13');
    expect(inkNight.bgSurface).toBe('#121922');
    expect(inkNight.accentPrimary).toBe('#D9A95B');
    expect(inkNight.onAccentPrimary).toBe('#11161D');

    const customized = resolveThemeTokens('ink-night', {
      accentPrimary: '#2E6B4E',
      readingFontSizePx: 21,
      customCss: '.ub-turn { letter-spacing: 0.04em; }',
    });

    expect(customized.colorScheme).toBe('dark');
    expect(customized.accentPrimary).toBe('#2E6B4E');
    expect(customized.readingFontSizePx).toBe(21);
    expect(customized.customCss).toContain('letter-spacing');

    const cssVars = tokensToCssVariables(customized);
    expect(cssVars['--ub-accent-primary']).toBe('#2E6B4E');
    expect(cssVars['--ub-on-accent']).toBe('#11161D');
    expect(cssVars['--ub-seal-accent']).toBe('#E06B58');
    expect(cssVars['--ub-font-serif']).toContain('Noto Serif SC Variable');
    expect(cssVars['--ub-reading-size']).toBe('21px');
    expect(cssVars['--ub-paper-wash-start']).toBeTruthy();
    expect(cssVars['--ub-dock-pill-bg']).toBeTruthy();
    expect(Object.values(cssVars).some((v) => v.includes('color-mix('))).toBe(false);
  });

  it.each(BUILTIN_THEME_ORDER)('satisfies WCAG AA text contrast on %s surfaces', (id) => {
    const t = BUILTIN_THEMES[id];
    expect(contrastRatio(t.textPrimary, t.bgSurface)).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(t.textSecondary, t.bgSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.textMuted, t.bgSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.onAccentPrimary, t.accentPrimary)).toBeGreaterThanOrEqual(4.5);
  });
});
