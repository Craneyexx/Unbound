import { describe, expect, it } from 'vitest';
import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import {
  AppPreferencesStore,
  DEFAULT_CINEMA_PREFERENCES,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  formatStorageBytes,
  normalizeCinemaDefaults,
  normalizeTavernCompatPreferences,
  toSessionCinemaConfig,
} from '@core/theater/appPreferences.js';

function createMemoryStorage(): StoragePort {
  const map = new Map<string, StorageRecord>();
  const key = (c: string, id: string) => `${c}::${id}`;
  return {
    backendKind: 'memory',
    async init() {},
    async get(c, id) {
      return map.get(key(c, id)) ?? null;
    },
    async put(c, id, payload) {
      const record: StorageRecord = { id, collection: c, payload, updatedAt: Date.now() };
      map.set(key(c, id), record);
      return record;
    },
    async remove(c, id) {
      map.delete(key(c, id));
    },
    async list(c) {
      return Array.from(map.values()).filter((r) => r.collection === c);
    },
    async count(c) {
      return Array.from(map.values()).filter((r) => r.collection === c).length;
    },
  };
}

describe('Stage 5E AppPreferencesStore (Cinema & Tavern Compat Defaults)', () => {
  it('normalizes invalid or missing inputs safely without truncating long style preferences', () => {
    const longStyle = '胶片颗粒与暗夜冷调光影，'.repeat(200);
    const normalized = normalizeCinemaDefaults({
      enabled: false,
      scope: 'unknown-scope',
      framing: 'close',
      imageSize: '1792x1024',
      imageProfileId: '  route_img_1  ',
      stylePreference: longStyle,
    });

    expect(normalized.enabled).toBe(false);
    expect(normalized.scope).toBe(DEFAULT_CINEMA_PREFERENCES.scope);
    expect(normalized.framing).toBe('close');
    expect(normalized.imageSize).toBe('1792x1024');
    expect(normalized.imageProfileId).toBe('route_img_1');
    expect(normalized.stylePreference).toBe(longStyle);

    const sessionCfg = toSessionCinemaConfig(normalized);
    expect(sessionCfg.framing).toBe('close');
    expect(sessionCfg.imageSize).toBe('1792x1024');
    expect(sessionCfg.stylePreference).toBe(longStyle);
  });

  it('persists and reloads cinema and tavern compatibility defaults cleanly', async () => {
    const store = new AppPreferencesStore(createMemoryStorage());

    expect(await store.loadCinemaDefaults()).toEqual(DEFAULT_CINEMA_PREFERENCES);
    expect(await store.loadTavernCompat()).toEqual(DEFAULT_TAVERN_COMPAT_PREFERENCES);

    await store.saveCinemaDefaults({
      enabled: true,
      scope: 'highlight',
      framing: 'wide',
      imageSize: '1024x1792',
      imageProfileId: 'img-route-a',
      stylePreference: '素描炭笔与电影实景光影',
    });
    const loadedCinema = await store.loadCinemaDefaults();
    expect(loadedCinema.scope).toBe('highlight');
    expect(loadedCinema.framing).toBe('wide');
    expect(loadedCinema.imageSize).toBe('1024x1792');
    expect(loadedCinema.imageProfileId).toBe('img-route-a');

    await store.saveTavernCompat({
      ...DEFAULT_TAVERN_COMPAT_PREFERENCES,
      activePresetId: 'preset_custom',
      defaultPureTavernMode: true,
      defaultCanonRecall: false,
      defaultMemoryLedger: true,
      defaultCastDossier: false,
      defaultFateDice: true,
      defaultFateMode: 'aiRealismOnly',
      defaultFateIntensity: 'turbulent',
    });
    const loadedCompat = await store.loadTavernCompat();
    expect(loadedCompat).toEqual({
      activePresetId: 'preset_custom',
      defaultPureTavernMode: true,
      defaultCanonRecall: false,
      defaultMemoryLedger: true,
      defaultCastDossier: false,
      defaultFateDice: true,
      defaultFateMode: 'aiRealismOnly',
      defaultFateIntensity: 'turbulent',
      defaultFateDecisionEnabled: false,
      defaultFateDecisionProfileId: null,
      defaultFateDecisionModel: 'gemini-decision-2',
      contextTokenBudget: null,
      openingCurtainEnabled: true,
    });

    expect(normalizeTavernCompatPreferences(null)).toEqual(DEFAULT_TAVERN_COMPAT_PREFERENCES);
  });

  it('formats byte sizes cleanly for real-time storage summaries', () => {
    expect(formatStorageBytes(0)).toBe('0 KB');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(1536)).toBe('1.5 KB');
    expect(formatStorageBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});
