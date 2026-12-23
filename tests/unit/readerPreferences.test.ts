import { describe, expect, it } from 'vitest';
import {
  applyTypographyPreset,
  DEFAULT_READER_PREFERENCES,
  getReaderPaperTheme,
  matchTypographyPreset,
  normalizeReaderPreferences,
  READER_PAPER_THEMES,
  READER_PAPER_THEME_ORDER,
  readerThemeToCssVariables,
  restoreDefaultTypography,
} from '@core/books/readerPreferences.js';

describe('readerPreferences (independent reading paper themes & typography)', () => {
  it('defines 4 distinct eye-care reading themes with zero color-mix()', () => {
    expect(READER_PAPER_THEME_ORDER).toEqual(['paper', 'parchment', 'sage', 'night']);
    for (const id of READER_PAPER_THEME_ORDER) {
      const theme = READER_PAPER_THEMES[id];
      const vars = readerThemeToCssVariables(theme);
      expect(Object.keys(vars).length).toBeGreaterThanOrEqual(14);
      expect(Object.values(vars).some((v) => v.includes('color-mix('))).toBe(false);
    }
    expect(getReaderPaperTheme('night').colorScheme).toBe('dark');
    expect(getReaderPaperTheme('night').onAccent).toBe('#111715');
  });

  it('normalizes out-of-range values gracefully and restores typography without altering paper theme', () => {
    const normalized = normalizeReaderPreferences({
      themeId: 'sage',
      fontSizePx: 99,
      lineHeight: 0.5,
      paragraphGapEm: 9,
      horizontalPaddingPx: 2,
      txtFirstLineIndentEm: 0,
      epubLayoutSource: 'reader',
    });
    expect(normalized.themeId).toBe('sage');
    expect(normalized.fontSizePx).toBe(32);
    expect(normalized.lineHeight).toBe(1.35);
    expect(normalized.paragraphGapEm).toBe(1.8);
    expect(normalized.horizontalPaddingPx).toBe(12);
    expect(normalized.txtFirstLineIndentEm).toBe(0);
    expect(normalized.epubLayoutSource).toBe('reader');

    const relaxed = applyTypographyPreset(normalized, 'relaxed');
    expect(matchTypographyPreset(relaxed)).toBe('relaxed');
    expect(relaxed.themeId).toBe('sage');

    const restored = restoreDefaultTypography(relaxed);
    expect(restored.fontSizePx).toBe(DEFAULT_READER_PREFERENCES.fontSizePx);
    expect(restored.lineHeight).toBe(DEFAULT_READER_PREFERENCES.lineHeight);
    expect(restored.txtFirstLineIndentEm).toBe(2);
    expect(restored.themeId).toBe('sage');
    expect(restored.epubLayoutSource).toBe('reader');
  });
});
