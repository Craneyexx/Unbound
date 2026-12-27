import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEEDBACK_PREFERENCES,
  normalizeFeedbackPreferences,
  normalizeSanctuary3DMode,
} from '@core/theme/feedbackPrefs.js';
import {
  clampSanctuaryDpr,
  clientPointToNdc,
  evaluateDemandRenderStep,
  resolveSanctuaryRenderMode,
  stepParallax,
} from '@core/theme/sanctuary3dLogic.js';
import { BUILTIN_THEMES, tokensToCssVariables } from '@core/theme/tokens.js';

describe('Stage 6A — Sanctuary 3D engine logic, preference persistence & glaze tokens', () => {
  it('normalizes sanctuary3dMode safely with full default and lite persistence', () => {
    expect(DEFAULT_FEEDBACK_PREFERENCES.sanctuary3dMode).toBe('full');
    expect(normalizeSanctuary3DMode('lite')).toBe('lite');
    expect(normalizeSanctuary3DMode('full')).toBe('full');
    expect(normalizeSanctuary3DMode('invalid')).toBe('full');
    expect(normalizeFeedbackPreferences({ sanctuary3dMode: 'lite' }).sanctuary3dMode).toBe('lite');
    expect(normalizeFeedbackPreferences({ sanctuary3dMode: 123 }).sanctuary3dMode).toBe('full');
  });

  it('resolves WebGL vs 2.5D fallback deterministically across lite, reducedMotion and missing WebGL', () => {
    expect(
      resolveSanctuaryRenderMode({ mode: 'full', reducedMotion: false, webglSupported: true }),
    ).toBe('webgl');
    expect(
      resolveSanctuaryRenderMode({ mode: 'lite', reducedMotion: false, webglSupported: true }),
    ).toBe('fallback-2d');
    expect(
      resolveSanctuaryRenderMode({ mode: 'full', reducedMotion: true, webglSupported: true }),
    ).toBe('fallback-2d');
    expect(
      resolveSanctuaryRenderMode({ mode: 'full', reducedMotion: false, webglSupported: false }),
    ).toBe('fallback-2d');
  });

  it('clamps mobile DPR strictly within [1, 2] to protect mobile GPUs', () => {
    expect(clampSanctuaryDpr(3)).toBe(2);
    expect(clampSanctuaryDpr(2.75)).toBe(2);
    expect(clampSanctuaryDpr(1.5)).toBe(1.5);
    expect(clampSanctuaryDpr(0.5)).toBe(1);
    expect(clampSanctuaryDpr(Number.NaN)).toBe(1);
  });

  it('converges damped parallax smoothly and enters 0-GPU idle sleep once settled', () => {
    let state = { currentX: 0, currentY: 0, targetX: 0.8, targetY: -0.6 };
    let settled = false;
    for (let i = 0; i < 80; i += 1) {
      const step = stepParallax(state, 0.016, 10, 0.0015);
      state = step.next;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(state.currentX).toBe(0.8);
    expect(state.currentY).toBe(-0.6);

    // Demand-driven idle scheduler settles after 2 quiet frames
    expect(evaluateDemandRenderStep(true, 1, 2)).toEqual({
      shouldContinue: true,
      nextIdleFrames: 0,
    });
    expect(evaluateDemandRenderStep(false, 0, 2)).toEqual({
      shouldContinue: true,
      nextIdleFrames: 1,
    });
    expect(evaluateDemandRenderStep(false, 1, 2)).toEqual({
      shouldContinue: false,
      nextIdleFrames: 2,
    });
  });

  it('maps pointer client coordinates accurately to Three.js NDC [-1, 1]', () => {
    const rect = { left: 100, top: 200, width: 400, height: 200 };
    expect(clientPointToNdc(300, 300, rect)).toEqual({ x: 0, y: 0 });
    expect(clientPointToNdc(100, 200, rect)).toEqual({ x: -1, y: 1 });
    expect(clientPointToNdc(500, 400, rect)).toEqual({ x: 1, y: -1 });
    expect(clientPointToNdc(999, -50, rect)).toEqual({ x: 1, y: 1 });
  });

  it('exposes YueJing jade/azure/gilt accents, specular rims, dock glaze & feather mask tokens without color-mix()', () => {
    expect(BUILTIN_THEMES.paper.accentPrimary).toBe('#1F6B57');
    expect(BUILTIN_THEMES.paper.sealAccent).toBe('#BD4738');
    expect(BUILTIN_THEMES.clear.accentPrimary).toBe('#185B94');
    expect(BUILTIN_THEMES['ink-night'].accentPrimary).toBe('#D9A95B');

    for (const theme of Object.values(BUILTIN_THEMES)) {
      const vars = tokensToCssVariables(theme);
      expect(vars['--ub-specular-top']).toBeTruthy();
      expect(vars['--ub-paper-wash-start']).toBeTruthy();
      expect(vars['--ub-dock-pill-bg']).toBeTruthy();
      expect(vars['--ub-canvas-fade-solid']).toBeTruthy();
      expect(Object.values(vars).some((v) => v.includes('color-mix('))).toBe(false);
    }
  });
});
