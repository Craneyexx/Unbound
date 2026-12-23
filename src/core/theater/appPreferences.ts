/**
 * Pure-TS App-Level Defaults for Cinema Director & Tavern Compatibility.
 *
 * Strictly zero React/DOM/Capacitor imports and zero arbitrary business caps
 * (e.g., no artificial length limit on `stylePreference`).
 */

import type { StoragePort } from '@core/ports/index.js';
import {
  DEFAULT_CINEMA_CONFIG,
  type CinemaDirectorConfig,
  type CinemaFraming,
  type CinemaScope,
} from './cinemaDirector.js';

export interface CinemaDefaultPreferences {
  enabled: boolean;
  scope: CinemaScope;
  framing: CinemaFraming;
  imageSize: CinemaDirectorConfig['imageSize'];
  imageProfileId: string | null;
  stylePreference: string;
}

export interface TavernCompatPreferences {
  defaultPureTavernMode: boolean;
  defaultCanonRecall: boolean;
  defaultMemoryLedger: boolean;
  defaultCastDossier: boolean;
  defaultFateDice: boolean;
}

const VALID_SCOPES = new Set<CinemaScope>(['fragment', 'scene', 'throughMoment', 'highlight']);
const VALID_FRAMINGS = new Set<CinemaFraming>(['wide', 'medium', 'close', 'detail']);
const VALID_SIZES = new Set<CinemaDirectorConfig['imageSize']>([
  '1024x1024',
  '1024x1792',
  '1792x1024',
]);

export const DEFAULT_CINEMA_PREFERENCES: CinemaDefaultPreferences = {
  enabled: DEFAULT_CINEMA_CONFIG.enabled,
  scope: DEFAULT_CINEMA_CONFIG.scope,
  framing: DEFAULT_CINEMA_CONFIG.framing ?? 'medium',
  imageSize: DEFAULT_CINEMA_CONFIG.imageSize,
  imageProfileId: null,
  stylePreference: DEFAULT_CINEMA_CONFIG.stylePreference,
};

export const DEFAULT_TAVERN_COMPAT_PREFERENCES: TavernCompatPreferences = {
  defaultPureTavernMode: false,
  defaultCanonRecall: true,
  defaultMemoryLedger: true,
  defaultCastDossier: true,
  defaultFateDice: false,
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
  return {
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
