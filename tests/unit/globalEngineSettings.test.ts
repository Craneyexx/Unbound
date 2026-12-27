import { describe, expect, it } from 'vitest';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  applyGlobalEngineSettings,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  normalizeTavernCompatPreferences,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import { DEFAULT_FATE_DICE_CONFIG } from '@core/theater/fateDice.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function makeSession(overrides: Partial<TheaterSession> = {}): TheaterSession {
  const now = 1_700_000_000_000;
  return {
    id: 'session_test',
    title: '测试故事',
    userName: '我',
    characterName: '守灯人',
    persona: '',
    presetId: 'preset_old',
    characterCardId: 'card_1',
    enabledWorldBookIds: ['wb_1'],
    worldBookPolicy: 'selected',
    pureTavernMode: false,
    enableCanonRecall: true,
    enableMemoryLedger: true,
    enableCast: true,
    fateDiceConfig: {
      ...DEFAULT_FATE_DICE_CONFIG,
      enabled: true,
      mode: 'hybrid',
      intensity: 'balanced',
      fortune: 8,
    },
    canon: null,
    messages: [],
    localVars: { 铜钱: '3' },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('global engine settings (Pure Global mode)', () => {
  it('normalizes legacy tavern_compat_v1 records without new fields safely', () => {
    const normalized = normalizeTavernCompatPreferences({
      defaultPureTavernMode: true,
      defaultFateDice: false,
    });
    expect(normalized).toEqual({
      ...DEFAULT_TAVERN_COMPAT_PREFERENCES,
      defaultPureTavernMode: true,
      defaultFateDice: false,
    });
  });

  it('normalizes activePresetId, defaultFateMode, and defaultFateIntensity with safe fallbacks', () => {
    expect(
      normalizeTavernCompatPreferences({
        activePresetId: '  preset_meow  ',
        defaultFateMode: 'aiRealismOnly',
        defaultFateIntensity: 'turbulent',
        defaultFateDecisionEnabled: true,
        defaultFateDecisionProfileId: 'gem_1',
        defaultFateDecisionModel: 'gemini-decision-2',
      }),
    ).toMatchObject({
      activePresetId: 'preset_meow',
      defaultFateMode: 'aiRealismOnly',
      defaultFateIntensity: 'turbulent',
      defaultFateDecisionEnabled: true,
      defaultFateDecisionProfileId: 'gem_1',
      defaultFateDecisionModel: 'gemini-decision-2',
    });

    expect(
      normalizeTavernCompatPreferences({
        activePresetId: '   ',
        defaultFateMode: 'unknown_mode',
        defaultFateIntensity: 'extreme',
      }),
    ).toMatchObject({
      activePresetId: null,
      defaultFateMode: DEFAULT_FATE_DICE_CONFIG.mode,
      defaultFateIntensity: DEFAULT_FATE_DICE_CONFIG.intensity,
    });
  });

  it('resolves global active preset and falls back cleanly when deleted', () => {
    const presets = [{ id: 'preset_a' }, { id: 'preset_b' }];
    expect(
      resolveGlobalPresetId(
        { ...DEFAULT_TAVERN_COMPAT_PREFERENCES, activePresetId: 'preset_b' },
        presets,
      ),
    ).toBe('preset_b');
    expect(
      resolveGlobalPresetId(
        { ...DEFAULT_TAVERN_COMPAT_PREFERENCES, activePresetId: 'preset_deleted' },
        presets,
      ),
    ).toBe('preset_a');
    expect(
      resolveGlobalPresetId(DEFAULT_TAVERN_COMPAT_PREFERENCES, []),
    ).toBe(DEFAULT_UNBOUND_PRESET.id);
  });

  it('applies global preset & switches to every session while preserving story-owned fields and fortune', () => {
    const session = makeSession();
    const updated = applyGlobalEngineSettings(
      session,
      {
        activePresetId: 'preset_global',
        defaultPureTavernMode: true,
        defaultCanonRecall: false,
        defaultMemoryLedger: false,
        defaultCastDossier: false,
        defaultFateDice: false,
        defaultFateMode: 'aiRealismOnly',
        defaultFateIntensity: 'restrained',
      },
      [{ id: 'preset_a' }, { id: 'preset_global' }],
    );

    expect(updated.presetId).toBe('preset_global');
    expect(updated.pureTavernMode).toBe(true);
    expect(updated.enableCanonRecall).toBe(false);
    expect(updated.enableMemoryLedger).toBe(false);
    expect(updated.enableCast).toBe(false);
    expect(updated.worldBookPolicy).toBe('all');
    expect(updated.fateDiceConfig).toEqual({
      enabled: false,
      mode: 'aiRealismOnly',
      intensity: 'restrained',
      fortune: 8,
      decisionGate: {
        enabled: false,
        profileId: null,
        model: 'gemini-decision-2',
      },
    });
    // Story-owned data stays untouched
    expect(updated.characterCardId).toBe('card_1');
    expect(updated.localVars).toEqual({ 铜钱: '3' });
    expect(updated.title).toBe('测试故事');
  });
});
