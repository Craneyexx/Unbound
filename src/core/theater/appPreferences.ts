/**
 * Pure-TS App-Level Defaults for Cinema Director & Tavern Compatibility.
 *
 * Strictly zero React/DOM/Capacitor imports and zero arbitrary business caps
 * (e.g., no artificial length limit on `stylePreference`).
 */

import type { StoragePort } from '@core/ports/index.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  DEFAULT_CINEMA_CONFIG,
  type CinemaDirectorConfig,
  type CinemaFraming,
  type CinemaScope,
} from './cinemaDirector.js';
import {
  DEFAULT_FATE_DICE_CONFIG,
  type FateDiceConfig,
  type FateIntensity,
} from './fateDice.js';
import type { TheaterSession } from './sessionStore.js';

export interface CinemaDefaultPreferences {
  enabled: boolean;
  scope: CinemaScope;
  framing: CinemaFraming;
  imageSize: CinemaDirectorConfig['imageSize'];
  imageProfileId: string | null;
  stylePreference: string;
}

export interface TavernCompatPreferences {
  /** Global active SillyTavern preset ID (null = fall back to first available / builtin default). */
  activePresetId: string | null;
  defaultPureTavernMode: boolean;
  defaultCanonRecall: boolean;
  defaultMemoryLedger: boolean;
  defaultCastDossier: boolean;
  defaultFateDice: boolean;
  defaultFateMode: FateDiceConfig['mode'];
  defaultFateIntensity: FateIntensity;
  /** Optional BYOK Google Gemini Decisions API gate (`gemini-decision-2`, off by default). */
  defaultFateDecisionEnabled?: boolean;
  defaultFateDecisionProfileId?: string | null;
  defaultFateDecisionModel?: string;
  /** Optional context token budget (`null` = unlimited; no arbitrary upper cap). */
  contextTokenBudget?: number | null;
  /** Toggle for the 1.2s GLSL ink-curtain reveal on freshly launched stories (default true). */
  openingCurtainEnabled?: boolean;
}

const VALID_SCOPES = new Set<CinemaScope>(['fragment', 'scene', 'throughMoment', 'highlight']);
const VALID_FRAMINGS = new Set<CinemaFraming>(['wide', 'medium', 'close', 'detail']);
const VALID_SIZES = new Set<CinemaDirectorConfig['imageSize']>([
  '1024x1024',
  '1024x1792',
  '1792x1024',
]);
const VALID_FATE_MODES = new Set<FateDiceConfig['mode']>(['hybrid', 'aiRealismOnly']);
const VALID_FATE_INTENSITIES = new Set<FateIntensity>(['restrained', 'balanced', 'turbulent']);

export const DEFAULT_CINEMA_PREFERENCES: CinemaDefaultPreferences = {
  enabled: DEFAULT_CINEMA_CONFIG.enabled,
  scope: DEFAULT_CINEMA_CONFIG.scope,
  framing: DEFAULT_CINEMA_CONFIG.framing ?? 'medium',
  imageSize: DEFAULT_CINEMA_CONFIG.imageSize,
  imageProfileId: null,
  stylePreference: DEFAULT_CINEMA_CONFIG.stylePreference,
};

export const DEFAULT_TAVERN_COMPAT_PREFERENCES: TavernCompatPreferences = {
  activePresetId: null,
  defaultPureTavernMode: false,
  defaultCanonRecall: true,
  defaultMemoryLedger: true,
  defaultCastDossier: true,
  defaultFateDice: true,
  defaultFateMode: DEFAULT_FATE_DICE_CONFIG.mode,
  defaultFateIntensity: DEFAULT_FATE_DICE_CONFIG.intensity,
  defaultFateDecisionEnabled: false,
  defaultFateDecisionProfileId: null,
  defaultFateDecisionModel: 'gemini-decision-2',
  contextTokenBudget: null,
  openingCurtainEnabled: true,
};

export function normalizeCinemaDefaults(raw: unknown): CinemaDefaultPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CINEMA_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const scope =
    typeof obj.scope === 'string' && VALID_SCOPES.has(obj.scope as CinemaScope)
      ? (obj.scope as CinemaScope)
      : DEFAULT_CINEMA_PREFERENCES.scope;
  const framing =
    typeof obj.framing === 'string' && VALID_FRAMINGS.has(obj.framing as CinemaFraming)
      ? (obj.framing as CinemaFraming)
      : DEFAULT_CINEMA_PREFERENCES.framing;
  const imageSize =
    typeof obj.imageSize === 'string' &&
    VALID_SIZES.has(obj.imageSize as CinemaDirectorConfig['imageSize'])
      ? (obj.imageSize as CinemaDirectorConfig['imageSize'])
      : DEFAULT_CINEMA_PREFERENCES.imageSize;
  const imageProfileId =
    typeof obj.imageProfileId === 'string' && obj.imageProfileId.trim()
      ? obj.imageProfileId.trim()
      : null;
  const stylePreference =
    typeof obj.stylePreference === 'string'
      ? obj.stylePreference
      : DEFAULT_CINEMA_PREFERENCES.stylePreference;
  return {
    enabled:
      typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_CINEMA_PREFERENCES.enabled,
    scope,
    framing,
    imageSize,
    imageProfileId,
    stylePreference,
  };
}

export function normalizeTavernCompatPreferences(raw: unknown): TavernCompatPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TAVERN_COMPAT_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const activePresetId =
    typeof obj.activePresetId === 'string' && obj.activePresetId.trim()
      ? obj.activePresetId.trim()
      : null;
  const defaultFateMode =
    typeof obj.defaultFateMode === 'string' &&
    VALID_FATE_MODES.has(obj.defaultFateMode as FateDiceConfig['mode'])
      ? (obj.defaultFateMode as FateDiceConfig['mode'])
      : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultFateMode;
  const defaultFateIntensity =
    typeof obj.defaultFateIntensity === 'string' &&
    VALID_FATE_INTENSITIES.has(obj.defaultFateIntensity as FateIntensity)
      ? (obj.defaultFateIntensity as FateIntensity)
      : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultFateIntensity;
  const rawBudget = obj.contextTokenBudget;
  const contextTokenBudget =
    rawBudget === null || rawBudget === undefined || rawBudget === ''
      ? null
      : typeof rawBudget === 'number' && Number.isFinite(rawBudget) && Math.floor(rawBudget) >= 512
        ? Math.floor(rawBudget)
        : null;
  const openingCurtainEnabled =
    typeof obj.openingCurtainEnabled === 'boolean' ? obj.openingCurtainEnabled : true;
  const defaultFateDecisionEnabled =
    typeof obj.defaultFateDecisionEnabled === 'boolean'
      ? obj.defaultFateDecisionEnabled
      : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultFateDecisionEnabled;
  const defaultFateDecisionProfileId =
    typeof obj.defaultFateDecisionProfileId === 'string' && obj.defaultFateDecisionProfileId.trim()
      ? obj.defaultFateDecisionProfileId.trim()
      : null;
  const defaultFateDecisionModel =
    typeof obj.defaultFateDecisionModel === 'string' && obj.defaultFateDecisionModel.trim()
      ? obj.defaultFateDecisionModel.trim()
      : 'gemini-decision-2';
  return {
    activePresetId,
    defaultPureTavernMode:
      typeof obj.defaultPureTavernMode === 'boolean'
        ? obj.defaultPureTavernMode
        : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultPureTavernMode,
    defaultCanonRecall:
      typeof obj.defaultCanonRecall === 'boolean'
        ? obj.defaultCanonRecall
        : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultCanonRecall,
    defaultMemoryLedger:
      typeof obj.defaultMemoryLedger === 'boolean'
        ? obj.defaultMemoryLedger
        : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultMemoryLedger,
    defaultCastDossier:
      typeof obj.defaultCastDossier === 'boolean'
        ? obj.defaultCastDossier
        : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultCastDossier,
    defaultFateDice:
      typeof obj.defaultFateDice === 'boolean'
        ? obj.defaultFateDice
        : DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultFateDice,
    defaultFateMode,
    defaultFateIntensity,
    defaultFateDecisionEnabled,
    defaultFateDecisionProfileId,
    defaultFateDecisionModel,
    contextTokenBudget,
    openingCurtainEnabled,
  };
}

/**
 * Resolves the effective global preset ID, falling back safely if the previously
 * selected preset was deleted or is absent from the loaded preset list.
 */
export function resolveGlobalPresetId(
  prefs: TavernCompatPreferences,
  presets: ReadonlyArray<{ id: string }>,
): string {
  if (prefs.activePresetId && presets.some((p) => p.id === prefs.activePresetId)) {
    return prefs.activePresetId;
  }
  return presets[0]?.id ?? DEFAULT_UNBOUND_PRESET.id;
}

/**
 * Applies pure-global engine settings (preset, compat toggles, world book policy,
 * and fate dice enabled/mode/intensity) over a story session snapshot without
 * mutating story-owned data (messages, character card, cast, ledger, or fortune).
 */
export function applyGlobalEngineSettings(
  session: TheaterSession,
  prefs: TavernCompatPreferences,
  presets: ReadonlyArray<{ id: string }>,
): TheaterSession {
  const prevFate = session.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG;
  return {
    ...session,
    presetId: resolveGlobalPresetId(prefs, presets),
    pureTavernMode: prefs.defaultPureTavernMode,
    enableCanonRecall: prefs.defaultCanonRecall,
    enableMemoryLedger: prefs.defaultMemoryLedger,
    enableCast: prefs.defaultCastDossier,
    worldBookPolicy: 'all',
    fateDiceConfig: {
      ...prevFate,
      enabled: prefs.defaultFateDice,
      mode: prefs.defaultFateMode,
      intensity: prefs.defaultFateIntensity,
      decisionGate: {
        enabled: prefs.defaultFateDecisionEnabled === true,
        profileId: prefs.defaultFateDecisionProfileId ?? null,
        model: prefs.defaultFateDecisionModel?.trim() || 'gemini-decision-2',
      },
    },
  };
}

export function toSessionCinemaConfig(prefs: CinemaDefaultPreferences): CinemaDirectorConfig {
  return {
    ...DEFAULT_CINEMA_CONFIG,
    enabled: prefs.enabled,
    scope: prefs.scope,
    framing: prefs.framing,
    imageSize: prefs.imageSize,
    imageProfileId: prefs.imageProfileId,
    stylePreference: prefs.stylePreference,
  };
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const COLLECTION = 'settings';
const CINEMA_RECORD_ID = 'cinema_defaults_v1';
const TAVERN_RECORD_ID = 'tavern_compat_v1';

export class AppPreferencesStore {
  constructor(private readonly storage: StoragePort) {}

  async loadCinemaDefaults(): Promise<CinemaDefaultPreferences> {
    const rec = await this.storage.get(COLLECTION, CINEMA_RECORD_ID);
    return normalizeCinemaDefaults(rec?.payload);
  }

  async saveCinemaDefaults(prefs: CinemaDefaultPreferences): Promise<CinemaDefaultPreferences> {
    const normalized = normalizeCinemaDefaults(prefs);
    await this.storage.put(
      COLLECTION,
      CINEMA_RECORD_ID,
      normalized as unknown as Record<string, unknown>,
    );
    return normalized;
  }

  async loadTavernCompat(): Promise<TavernCompatPreferences> {
    const rec = await this.storage.get(COLLECTION, TAVERN_RECORD_ID);
    return normalizeTavernCompatPreferences(rec?.payload);
  }

  async saveTavernCompat(prefs: TavernCompatPreferences): Promise<TavernCompatPreferences> {
    const normalized = normalizeTavernCompatPreferences(prefs);
    await this.storage.put(
      COLLECTION,
      TAVERN_RECORD_ID,
      normalized as unknown as Record<string, unknown>,
    );
    return normalized;
  }
}
