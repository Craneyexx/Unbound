/**
 * Pure-TS preference model and acoustic velocity mapping for tactile haptics,
 * procedural foley micro-sounds, reduced-motion accessibility, and Stage 6A
 * 3D Sanctuary performance mode (`sanctuary3dMode: 'full' | 'lite'`).
 * Zero React / DOM / Capacitor imports.
 */

export type Sanctuary3DMode = 'full' | 'lite';

export interface FeedbackPreferences {
  hapticsEnabled: boolean;
  soundEnabled: boolean;
  reducedMotion: boolean;
  sanctuary3dMode: Sanctuary3DMode;
}

export const DEFAULT_FEEDBACK_PREFERENCES: FeedbackPreferences = {
  hapticsEnabled: true,
  soundEnabled: true,
  reducedMotion: false,
  sanctuary3dMode: 'full',
};

export function normalizeSanctuary3DMode(raw: unknown): Sanctuary3DMode {
  return raw === 'lite' ? 'lite' : 'full';
}

export function normalizeFeedbackPreferences(raw: unknown): FeedbackPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_FEEDBACK_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  return {
    hapticsEnabled:
      typeof obj.hapticsEnabled === 'boolean'
        ? obj.hapticsEnabled
        : DEFAULT_FEEDBACK_PREFERENCES.hapticsEnabled,
    soundEnabled:
      typeof obj.soundEnabled === 'boolean'
        ? obj.soundEnabled
        : DEFAULT_FEEDBACK_PREFERENCES.soundEnabled,
    reducedMotion:
      typeof obj.reducedMotion === 'boolean'
        ? obj.reducedMotion
        : DEFAULT_FEEDBACK_PREFERENCES.reducedMotion,
    sanctuary3dMode: normalizeSanctuary3DMode(obj.sanctuary3dMode),
  };
}

export interface ImpactAcousticParams {
  /** Clamped normalized velocity in [0.05, 1]. */
  clampedVelocity: number;
  /** Output gain in [0.015, 0.11] — always restrained and comfortable. */
  gain: number;
  /** Primary body resonance frequency in Hz (220..580 Hz). */
  bodyFreqHz: number;
  /** Bandpass filter center frequency for click transient in Hz (900..2600 Hz). */
  transientFreqHz: number;
  /** Haptic impact tier matching collision intensity. */
  hapticTier: 'light' | 'medium' | 'heavy';
}

/**
 * Dynamically maps a physical collision velocity (0..1+) to acoustic gain,
 * filter frequency, and haptic intensity. Used both for UI micro-impacts and
 * Slice 5C 3D polyhedral fate-dice collisions.
 */
export function computeImpactAudioParams(velocity: number): ImpactAcousticParams {
  const safe = Number.isFinite(velocity) ? velocity : 0.5;
  const clampedVelocity = Math.max(0.05, Math.min(1, safe));
  const curved = Math.pow(clampedVelocity, 1.15);
  const gain = Number((0.015 + curved * 0.095).toFixed(4));
  const bodyFreqHz = Math.round(220 + clampedVelocity * 360);
  const transientFreqHz = Math.round(900 + clampedVelocity * 1700);
  const hapticTier: 'light' | 'medium' | 'heavy' =
    clampedVelocity >= 0.72 ? 'heavy' : clampedVelocity >= 0.36 ? 'medium' : 'light';
  return {
    clampedVelocity,
    gain,
    bodyFreqHz,
    transientFreqHz,
    hapticTier,
  };
}
