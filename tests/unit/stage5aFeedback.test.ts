import { describe, expect, it } from 'vitest';
import {
  computeImpactAudioParams,
  DEFAULT_FEEDBACK_PREFERENCES,
  normalizeFeedbackPreferences,
} from '@core/theme/feedbackPrefs.js';

describe('Stage 5A feedback preferences & acoustic impact mapping', () => {
  it('normalizes partial or malformed feedback preference payloads safely', () => {
    expect(normalizeFeedbackPreferences(null)).toEqual(DEFAULT_FEEDBACK_PREFERENCES);
    expect(normalizeFeedbackPreferences({ soundEnabled: false, reducedMotion: true })).toEqual({
      hapticsEnabled: true,
      soundEnabled: false,
      reducedMotion: true,
      sanctuary3dMode: 'full',
    });
    expect(normalizeFeedbackPreferences({ hapticsEnabled: 'yes', soundEnabled: 1 })).toEqual(
      DEFAULT_FEEDBACK_PREFERENCES,
    );
  });

  it('maps physical velocity monotonically to gain, filter frequencies, and haptic tiers', () => {
    const gentle = computeImpactAudioParams(0.15);
    const medium = computeImpactAudioParams(0.5);
    const hard = computeImpactAudioParams(0.95);

    expect(gentle.hapticTier).toBe('light');
    expect(medium.hapticTier).toBe('medium');
    expect(hard.hapticTier).toBe('heavy');

    expect(gentle.gain).toBeLessThan(medium.gain);
    expect(medium.gain).toBeLessThan(hard.gain);
    expect(gentle.bodyFreqHz).toBeLessThan(hard.bodyFreqHz);
    expect(gentle.transientFreqHz).toBeLessThan(hard.transientFreqHz);

    // Clamping boundaries
    expect(computeImpactAudioParams(-3).clampedVelocity).toBe(0.05);
    expect(computeImpactAudioParams(99).clampedVelocity).toBe(1);
    expect(computeImpactAudioParams(Number.NaN).clampedVelocity).toBe(0.5);
  });
});
