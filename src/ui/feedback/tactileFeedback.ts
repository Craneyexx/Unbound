/**
 * Tactile Feedback & Procedural Foley Engine (Slice 5A).
 *
 * - Native Haptics via `@capacitor/haptics` (silent no-op on Web / unsupported platforms).
 * - Procedural Web Audio API micro-foley (zero bundled audio files, 0 KB asset footprint,
 *   lazy AudioContext initialized strictly on user gesture, safe degradation on headless browsers).
 * - Independent user switches for Haptics, Foley Sound, and Reduced Motion persisted to StoragePort.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import type { StoragePort } from '@core/ports/index.js';
import {
  computeImpactAudioParams,
  DEFAULT_FEEDBACK_PREFERENCES,
  normalizeFeedbackPreferences,
  type FeedbackPreferences,
} from '@core/theme/feedbackPrefs.js';

export type HapticKind = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning';
export type FoleyKind =
  | 'tap'
  | 'toggleOn'
  | 'toggleOff'
  | 'page'
  | 'cardFan'
  | 'cardFlip'
  | 'sheetOpen'
  | 'sheetClose'
  | 'confirm'
  | 'warning'
  | 'impact'
  | 'jadeChime';

const STORAGE_COLLECTION = 'settings';
const STORAGE_RECORD_ID = 'feedback_v1';
const LOCAL_MIRROR_KEY = 'unbound_feedback_prefs_v1';

function readLocalMirror(): FeedbackPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_FEEDBACK_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(LOCAL_MIRROR_KEY);
    if (!raw) return { ...DEFAULT_FEEDBACK_PREFERENCES };
    return normalizeFeedbackPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_FEEDBACK_PREFERENCES };
  }
}

function writeLocalMirror(prefs: FeedbackPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_MIRROR_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore private-mode / quota restrictions
  }
}

function applyReducedMotionAttribute(reduced: boolean): void {
  if (typeof document === 'undefined') return;
  if (reduced) {
    document.documentElement.dataset.reducedMotion = 'true';
  } else {
    delete document.documentElement.dataset.reducedMotion;
  }
}

class ProceduralFoleySynth {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private idleSuspendTimer: number | null = null;
  private visibilityBound = false;

  private scheduleIdleSuspend(): void {
    if (typeof window === 'undefined') return;
    if (this.idleSuspendTimer !== null) {
      window.clearTimeout(this.idleSuspendTimer);
    }
    this.idleSuspendTimer = window.setTimeout(() => {
      this.idleSuspendTimer = null;
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    }, 650);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return null;
        this.ctx = new AudioCtor();
      }
      if (!this.visibilityBound && typeof document !== 'undefined') {
        this.visibilityBound = true;
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => {});
          }
        });
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.scheduleIdleSuspend();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.14));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Warm pink-tinted noise for organic paper / wood foley
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  play(kind: FoleyKind, velocity = 0.65): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      switch (kind) {
        case 'tap': {
          this.playFilteredNoise(ctx, now, 0.016, 1550, 2.2, 0.034);
          this.playTone(ctx, now, 540, 320, 0.018, 0.022, 'triangle');
          break;
        }
        case 'toggleOn': {
          this.playTone(ctx, now, 680, 1080, 0.028, 0.032, 'sine');
          this.playFilteredNoise(ctx, now + 0.008, 0.014, 2100, 2.4, 0.022);
          break;
        }
        case 'toggleOff': {
          this.playTone(ctx, now, 640, 410, 0.026, 0.028, 'sine');
          this.playFilteredNoise(ctx, now + 0.006, 0.012, 1300, 2.0, 0.018);
          break;
        }
        case 'page': {
          // Soft archival paper turn: sweeping bandpass noise
          const src = ctx.createBufferSource();
          src.buffer = this.getNoiseBuffer(ctx);
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(1150, now);
          filter.frequency.exponentialRampToValueAtTime(2300, now + 0.072);
          filter.Q.value = 1.3;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(0.038, now + 0.018);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);
          src.connect(filter).connect(gain).connect(ctx.destination);
          src.start(now);
          src.stop(now + 0.085);
          break;
        }
        case 'cardFan': {
          // Layered archival cardstock fan-out brush (3 crisp staggered whispers)
          const offsets = [0, 0.036, 0.074];
          offsets.forEach((offset, idx) => {
            this.playFilteredNoise(ctx, now + offset, 0.03, 1450 + idx * 360, 1.8, 0.026 - idx * 0.004);
          });
          break;
        }
        case 'cardFlip': {
          // Crisp single linen-card snap & turn
          this.playFilteredNoise(ctx, now, 0.042, 1850, 1.5, 0.034);
          this.playTone(ctx, now + 0.006, 460, 620, 0.028, 0.018, 'triangle');
          break;
        }
        case 'sheetOpen': {
          this.playFilteredNoise(ctx, now, 0.044, 720, 1.1, 0.032);
          this.playTone(ctx, now, 220, 310, 0.045, 0.024, 'sine');
          break;
        }
        case 'sheetClose': {
          this.playFilteredNoise(ctx, now, 0.036, 560, 1.1, 0.028);
          this.playTone(ctx, now, 260, 170, 0.04, 0.022, 'sine');
          break;
        }
        case 'confirm': {
          this.playTone(ctx, now, 587.33, 587.33, 0.11, 0.028, 'sine');
          this.playTone(ctx, now + 0.035, 880, 880, 0.14, 0.022, 'sine');
          break;
        }
        case 'warning': {
          this.playTone(ctx, now, 320, 240, 0.065, 0.03, 'triangle');
          break;
        }
        case 'impact': {
          const p = computeImpactAudioParams(velocity);
          // Crisp contact transient + warm hardwood/porcelain dual-partial resonance
          this.playFilteredNoise(ctx, now, 0.02, p.transientFreqHz, 2.0, p.gain * 0.82);
          this.playTone(ctx, now, p.bodyFreqHz, p.bodyFreqHz * 0.54, 0.052, p.gain, 'triangle');
          this.playTone(
            ctx,
            now,
            p.bodyFreqHz * 2.45,
            p.bodyFreqHz * 1.9,
            0.024,
            p.gain * 0.34,
            'sine',
          );
          break;
        }
        case 'jadeChime': {
          // Delicate carved jade / porcelain crystalline touch for Tri-Realm material orbs
          this.playFilteredNoise(ctx, now, 0.012, 3200, 3.0, 0.018);
          this.playTone(ctx, now, 1318.5, 1312, 0.14, 0.024, 'sine');
          this.playTone(ctx, now + 0.008, 2637, 2624, 0.095, 0.012, 'sine');
          this.playTone(ctx, now + 0.022, 1975.5, 1968, 0.12, 0.011, 'sine');
          break;
        }
      }
    } catch {
      // Never propagate audio errors to UI interactions
    }
  }

  private playTone(
    ctx: AudioContext,
    start: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, start);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.005, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  private playFilteredNoise(
    ctx: AudioContext,
    start: number,
    duration: number,
    centerHz: number,
    q: number,
    peakGain: number,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerHz, start);
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.004, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(start);
    src.stop(start + duration + 0.01);
  }
}

class TactileFeedbackEngine {
  private prefs: FeedbackPreferences = readLocalMirror();
  private readonly synth = new ProceduralFoleySynth();

  constructor() {
    applyReducedMotionAttribute(this.prefs.reducedMotion);
  }

  getPreferences(): FeedbackPreferences {
    return this.prefs;
  }

  setPreferences(next: FeedbackPreferences): void {
    this.prefs = next;
    applyReducedMotionAttribute(next.reducedMotion);
    writeLocalMirror(next);
  }

  isReducedMotion(): boolean {
    if (this.prefs.reducedMotion) return true;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  }

  triggerHaptic(kind: HapticKind): void {
    if (!this.prefs.hapticsEnabled) return;
    if (!Capacitor.isNativePlatform()) return;
    try {
      switch (kind) {
        case 'light':
          void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
          break;
        case 'medium':
          void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
          break;
        case 'heavy':
          void Haptics.impact({ style: ImpactStyle.Heavy }).catch(() => {});
          break;
        case 'selection':
          void Haptics.selectionChanged().catch(() => {});
          break;
        case 'success':
          void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
          break;
        case 'warning':
          void Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
          break;
      }
    } catch {
      // Safe fallback when native bridge is absent
    }
  }

  playSound(kind: FoleyKind, velocity?: number): void {
    if (!this.prefs.soundEnabled) return;
    this.synth.play(kind, velocity);
  }

  tap(): void {
    this.triggerHaptic('light');
    this.playSound('tap');
  }

  select(): void {
    this.triggerHaptic('selection');
    this.playSound('tap');
  }

  toggle(nextChecked: boolean): void {
    this.triggerHaptic('light');
    this.playSound(nextChecked ? 'toggleOn' : 'toggleOff');
  }

  page(): void {
    this.triggerHaptic('light');
    this.playSound('page');
  }

  cardFan(): void {
    this.triggerHaptic('light');
    this.playSound('cardFan');
  }

  cardFlip(): void {
    this.triggerHaptic('medium');
    this.playSound('cardFlip');
  }

  sheetOpen(): void {
    this.triggerHaptic('medium');
    this.playSound('sheetOpen');
  }

  sheetClose(): void {
    this.triggerHaptic('light');
    this.playSound('sheetClose');
  }

  confirm(): void {
    this.triggerHaptic('success');
    this.playSound('confirm');
  }

  warning(): void {
    this.triggerHaptic('warning');
    this.playSound('warning');
  }

  impact(velocity = 0.65): void {
    const params = computeImpactAudioParams(velocity);
    this.triggerHaptic(params.hapticTier);
    this.playSound('impact', params.clampedVelocity);
  }

  jadeChime(): void {
    this.triggerHaptic('selection');
    this.playSound('jadeChime');
  }
}

export const tactile = new TactileFeedbackEngine();

interface FeedbackContextValue {
  prefs: FeedbackPreferences;
  updatePrefs: (patch: Partial<FeedbackPreferences>) => void;
  isReducedMotion: boolean;
}

const FeedbackContext = createContext<FeedbackContextValue>({
  prefs: DEFAULT_FEEDBACK_PREFERENCES,
  updatePrefs: () => {},
  isReducedMotion: false,
});

export const FeedbackProvider: React.FC<{
  storage: StoragePort | null;
  children: React.ReactNode;
}> = ({ storage, children }) => {
  const [prefs, setPrefs] = useState<FeedbackPreferences>(() => tactile.getPreferences());
  const revision = useRef(0);

  useEffect(() => {
    if (!storage) return;
    let active = true;
    const expected = revision.current;
    void storage
      .get(STORAGE_COLLECTION, STORAGE_RECORD_ID)
      .then((rec) => {
        if (!active || revision.current !== expected || !rec?.payload) return;
        const normalized = normalizeFeedbackPreferences(rec.payload);
        tactile.setPreferences(normalized);
        setPrefs(normalized);
      })
      .catch(() => {
        // Keep local mirror defaults if storage read fails
      });
    return () => {
      active = false;
    };
  }, [storage]);

  const updatePrefs = useCallback(
    (patch: Partial<FeedbackPreferences>) => {
      revision.current += 1;
      setPrefs((prev) => {
        const next = normalizeFeedbackPreferences({ ...prev, ...patch });
        tactile.setPreferences(next);
        if (storage) {
          void storage.put(STORAGE_COLLECTION, STORAGE_RECORD_ID, { ...next }).catch(() => {});
        }
        return next;
      });
    },
    [storage],
  );

  const isReducedMotion = useMemo(() => {
    if (prefs.reducedMotion) return true;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  }, [prefs.reducedMotion]);

  const value = useMemo(
    () => ({ prefs, updatePrefs, isReducedMotion }),
    [prefs, updatePrefs, isReducedMotion],
  );

  return React.createElement(FeedbackContext.Provider, { value }, children);
};

export function useFeedback(): FeedbackContextValue {
  return useContext(FeedbackContext);
}
