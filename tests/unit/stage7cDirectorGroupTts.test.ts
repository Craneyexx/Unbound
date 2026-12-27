import { describe, expect, it } from 'vitest';
import {
  BUILTIN_IMAGE_STYLE_PRESETS,
  composeStyledImagePrompt,
  createCustomImageStylePreset,
  ImageStylePresetStore,
  stripKnownStyleTokens,
} from '@core/theater/imageStylePresets.js';
import {
  extractImageTagPrompts,
  formatImageTag,
  shieldImageTags,
  splitImageTags,
  stripImageTags,
} from '@core/theater/imageTagParser.js';
import {
  applyLayeredVisualConsistency,
  applyWorldVisualAnchor,
  buildVisualConsistencyPromptGuidance,
  computeVisualIdentityFingerprint,
  projectSessionVisualSheets,
  promptIsUnarmedCasualScene,
  promptSpecifiesDifferentWeapon,
  promptSpecifiesOutfitChange,
  type CharacterVisualSheet,
  type WorldVisualProfile,
} from '@core/theater/visualConsistency.js';
import {
  acceptGroupRoundStep,
  canAdvanceGroupRound,
  createGroupRound,
  getNextGroupRoundStep,
  isGroupRoundComplete,
  pauseGroupRound,
  skipGroupRoundStep,
} from '@core/theater/groupRound.js';
import {
  buildOpenAISpeechRequestBody,
  decodeBase64Bytes,
  deriveOpenAISpeechUrl,
  detectAudioMimeType,
  resolveTtsProfile,
  resolveVoiceForSpeaker,
  synthesizeSpeechBytes,
  TtsSettingsStore,
  DEFAULT_TTS_SETTINGS,
} from '@core/ai/speechApi.js';
import { ModelProfileStore, ttsProfiles, type ModelProfile } from '@core/ai/modelProfiles.js';
import {
  buildDirectedRetakePrompt,
  buildZeroOocDirectorBrief,
  resolveCinemaImageProfile,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import { createCastDossier } from '@core/theater/castDossier.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { visibleText } from '@core/theater/stageActions.js';
import type {
  SecretVaultPort,
  StoragePort,
  StorageRecord,
  StreamHttpPort,
} from '@core/ports/index.js';

function createMemoryStorage(): StoragePort {
  const map = new Map<string, StorageRecord>();
  const key = (col: string, id: string) => `${col}::${id}`;
  return {
    backendKind: 'memory',
    async init() {},
    async put(collection, id, payload) {
      const rec: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      map.set(key(collection, id), rec);
      return rec;
    },
    async get(collection, id) {
      return map.get(key(collection, id)) ?? null;
    },
    async list(collection) {
      return [...map.values()].filter((r) => r.collection === collection);
    },
    async remove(collection, id) {
      map.delete(key(collection, id));
    },
    async count(collection) {
      return [...map.values()].filter((r) => r.collection === collection).length;
    },
  };
}

function createMemoryVault(): SecretVaultPort {
  const map = new Map<string, string>();
  return {
    async getInfo() {
      return { backendKind: 'memory', hardwareBacked: false };
    },
    async setSecret(k, v) {
      map.set(k, v);
    },
    async getSecret(k) {
      return map.get(k) ?? null;
    },
    async deleteSecret(k) {
      map.delete(k);
    },
    async listKeys() {
      return [...map.keys()].sort();
    },
  };
}

describe('Stage 7C · Anti-Face-Swap Visual Consistency & World Anchors', () => {
  const heroSheet: CharacterVisualSheet = {
    id: 'cast_lin',
    name: '林晚',
    aliases: ['晚姑娘'],
    isProtagonist: false,
    appearanceTokens: '冷白肤色，高束墨发配银簪，淡琥珀色瞳仁，左眉尾有一道细浅疤痕',
    outfitTokens: '素青交领长衫，腰系墨绿流苏',
    weaponAndPropsTokens: '三尺秋水长剑',
    allowSceneOutfitOverride: true,
    weaponCarryMode: 'contextual',
    locked: true,
    updatedAt: 1000,
  };

  it('keeps core facial identity while yielding standing outfit and weapon in casual / disguise scenes', () => {
    // 1. Normal combat/neutral scene keeps identity + outfit + weapon
    const normal = applyLayeredVisualConsistency('林晚立于雨夜长桥尽头', [heroSheet], {
      language: 'zh',
    });
    expect(normal.appliedNames).toEqual(['林晚']);
    expect(normal.sceneAdaptedNames).toEqual([]);
    expect(normal.prompt).toContain('左眉尾有一道细浅疤痕');
    expect(normal.prompt).toContain('素青交领长衫');
    expect(normal.prompt).toContain('三尺秋水长剑');

    // 2. Outfit change + unarmed teahouse scene keeps face identity, yields old outfit & sword
    const teahouse = applyLayeredVisualConsistency(
      '林晚换上夜行衣在茶楼安静饮茶',
      [heroSheet],
      { language: 'zh' },
    );
    expect(promptSpecifiesOutfitChange('林晚换上夜行衣在茶楼安静饮茶')).toBe(true);
    expect(promptIsUnarmedCasualScene('林晚换上夜行衣在茶楼安静饮茶')).toBe(true);
    expect(teahouse.appliedNames).toEqual(['林晚']);
    expect(teahouse.sceneAdaptedNames).toEqual(['林晚']);
    expect(teahouse.prompt).toContain('左眉尾有一道细浅疤痕');
    expect(teahouse.prompt).not.toContain('素青交领长衫');
    expect(teahouse.prompt).not.toContain('三尺秋水长剑');
    expect(teahouse.prompt).toContain('保持五官容貌一致');

    // 3. Different weapon in scene yields registered sword
    expect(promptSpecifiesDifferentWeapon('林晚手持一柄折扇挡风', '三尺秋水长剑')).toBe(true);
    const fanScene = applyLayeredVisualConsistency('林晚手持折扇立于廊下', [heroSheet], {
      language: 'zh',
    });
    expect(fanScene.sceneAdaptedNames).toEqual(['林晚']);
    expect(fanScene.prompt).not.toContain('三尺秋水长剑');
  });

  it('respects always and manualOnly weapon carry modes and computes stable identity fingerprints', () => {
    const pendantSheet: CharacterVisualSheet = {
      ...heroSheet,
      id: 'cast_pendant',
      weaponAndPropsTokens: '颈间青玉平安扣',
      weaponCarryMode: 'always',
    };
    const alwaysRes = applyLayeredVisualConsistency('林晚在茶楼饮茶', [pendantSheet]);
    expect(alwaysRes.prompt).toContain('颈间青玉平安扣');

    const manualSheet: CharacterVisualSheet = {
      ...heroSheet,
      id: 'cast_manual',
      weaponCarryMode: 'manualOnly',
    };
    const noMention = applyLayeredVisualConsistency('林晚立于山门前', [manualSheet]);
    expect(noMention.prompt).not.toContain('三尺秋水长剑');
    const withMention = applyLayeredVisualConsistency('林晚拔出佩剑迎敌', [manualSheet]);
    expect(withMention.prompt).toContain('三尺秋水长剑');

    const fp1 = computeVisualIdentityFingerprint(heroSheet, BUILTIN_IMAGE_STYLE_PRESETS[1]);
    const fp2 = computeVisualIdentityFingerprint(heroSheet, BUILTIN_IMAGE_STYLE_PRESETS[1]);
    const fp3 = computeVisualIdentityFingerprint(
      { ...heroSheet, appearanceTokens: '短发黑眸' },
      BUILTIN_IMAGE_STYLE_PRESETS[1],
    );
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });

  it('applies world visual anchors and formats prompt guidance cleanly', () => {
    const profile: WorldVisualProfile = {
      enabled: true,
      genreOverride: 'mystery',
      customWorldTokens: '潮湿石板路与煤油提灯',
    };
    const anchored = applyWorldVisualAnchor('巷口站着一名风衣男子', 'general', profile, 'zh');
    expect(anchored.appliedLabel).toBe('悬疑诡谲');
    expect(anchored.prompt).toContain('潮湿石板路与煤油提灯');

    const guidance = buildVisualConsistencyPromptGuidance([heroSheet], 'xianxia', profile);
    expect(guidance).toContain('【插画世界观与文化审美锚点');
    expect(guidance).toContain('【角色形象与动态演变视觉约束');
    expect(guidance).toContain('林晚');

    const projected = projectSessionVisualSheets({
      userName: '顾沉',
      castDossiers: [createCastDossier({ name: '沈青', appearance: { hair: '银发', outfit: '玄衣' } })],
      storedSheets: [heroSheet],
    });
    expect(projected.some((s) => s.isProtagonist && s.name === '顾沉')).toBe(true);
    expect(projected.some((s) => s.name === '沈青')).toBe(true);
    expect(projected.some((s) => s.name === '林晚')).toBe(true);
  });
});

describe('Stage 7C · Multi-Style Presets & Directed Retake', () => {
  it('composes bilingual style tokens and strips old style tokens without stacking duplicates', async () => {
    const ink = BUILTIN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'guofeng-ink')!;
    const film = BUILTIN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'cinematic-live')!;
    const styledZh = composeStyledImagePrompt('月下独酌', ink, 'zh');
    expect(styledZh).toContain(ink.chinesePromptTokens);
    expect(styledZh).toContain('月下独酌');

    const stripped = stripKnownStyleTokens(styledZh, BUILTIN_IMAGE_STYLE_PRESETS);
    expect(stripped.matchedStyleId).toBe('guofeng-ink');
    expect(stripped.basePrompt).toBe('月下独酌');

    const storage = createMemoryStorage();
    const store = new ImageStylePresetStore(storage);
    const custom = createCustomImageStylePreset({
      name: '胶片雨夜青橙',
      subtitle: '王家卫式雨夜抽帧',
      promptTokens: 'Wong Kar-wai neon rain film grain, teal and amber palette',
      chinesePromptTokens: '复古港片雨夜霓虹抽帧，青橙色阶与细腻胶片颗粒',
    });
    await store.saveCustomPreset(custom);
    await store.setSelectedStyleId(custom.id);
    expect(await store.getSelectedStyleId()).toBe(custom.id);
    expect((await store.listAllPresets()).some((p) => p.id === custom.id)).toBe(true);

    // Directed retake swaps style cleanly and reinforces identity on correctIdentity
    const shot: CinemaShotRecord = {
      id: 'shot_1',
      sessionId: 's1',
      turnId: 't1',
      turnSequence: 1,
      origin: 'scene-shot',
      scope: 'scene',
      targetCastIds: ['cast_lin'],
      targetCastNames: ['林晚'],
      prompt: styledZh,
      filePath: 'cinema/s1/shot_1.png',
      mimeType: 'image/png',
      byteSize: 128,
      createdAt: 1000,
      composition: {
        imageSize: '1024x1024',
        framing: 'medium',
        sourceExcerpt: '林晚月下独酌',
        location: '',
        stylePreference: '',
        stylePresetId: ink.id,
      },
    };
    const retake = buildDirectedRetakePrompt({
      original: shot,
      action: 'style',
      stylePreset: film,
      allStylePresets: BUILTIN_IMAGE_STYLE_PRESETS,
      promptLanguage: 'zh',
      note: '增强侧逆光轮廓',
    });
    expect(retake.prompt).toContain(film.chinesePromptTokens);
    expect(retake.prompt).not.toContain(ink.chinesePromptTokens);
    expect(retake.prompt).toContain('增强侧逆光轮廓');
  });

  it('builds zero-OOC director brief from inline [img: ...] tag with layered sheets & style', () => {
    const ink = BUILTIN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'guofeng-ink')!;
    const brief = buildZeroOocDirectorBrief({
      prose: '无关背景段落',
      inlineTagPrompt: '林晚提灯走过断桥，细雪落在肩头',
      scope: 'scene',
      cast: [],
      visualSheets: [
        {
          id: 'c1',
          name: '林晚',
          aliases: [],
          isProtagonist: false,
          appearanceTokens: '黑发银簪，左眉尾细疤',
          outfitTokens: '素青长衫',
          weaponAndPropsTokens: '秋水长剑',
          allowSceneOutfitOverride: true,
          weaponCarryMode: 'contextual',
          locked: true,
          updatedAt: 1,
        },
      ],
      stylePreset: ink,
      promptLanguage: 'zh',
    });
    expect(brief.sourceExcerpt).toBe('林晚提灯走过断桥，细雪落在肩头');
    expect(brief.appliedVisualNames).toEqual(['林晚']);
    expect(brief.prompt).toContain('分层防换脸辨识核锁定');
    expect(brief.prompt).toContain(ink.chinesePromptTokens);
  });
});

describe('Stage 7C · Inline [img: ...] Tag Parser & Visible Text Sanitization', () => {
  it('parses escaped/nested brackets, strips dangling tags, and shields tags across regexes', () => {
    const raw = `廊下风铃轻响。\n${formatImageTag('林晚站在雨中 [细节：银簪微亮]')}\n她缓缓回头。`;
    const segs = splitImageTags(raw);
    expect(segs.filter((s) => s.kind === 'image-tag')).toHaveLength(1);
    const extracted = extractImageTagPrompts(raw);
    expect(extracted[0]?.prompt).toBe('林晚站在雨中 [细节：银簪微亮]');

    // Stripped text for TTS / copy / memory never leaks [img: ...] or dangling tail
    const streamingRaw = `${raw}\n[img: 尚未输出完成的半截标签`;
    const stripped = stripImageTags(streamingRaw);
    expect(stripped).not.toContain('[img:');
    expect(stripped).toContain('廊下风铃轻响。');
    expect(stripped).toContain('她缓缓回头。');
    expect(visibleText(streamingRaw)).not.toContain('[img:');

    // Shielding preserves [img: ...] even when aggressive bracket-cleanup regex runs
    const shielded = shieldImageTags(raw, (input) => input.replace(/\[[^\]]*\]/g, ''));
    expect(shielded).toContain('[img:');
  });
});

describe('Stage 7C · Multi-Cast Group Round Scheduler', () => {
  function makeSession(): TheaterSession {
    const a = createCastDossier({ name: '林晚', presence: 'present' });
    const b = createCastDossier({ name: '沈青', presence: 'present' });
    const c = createCastDossier({ name: '陆离', presence: 'away' });
    return {
      id: 'sess_group',
      title: '群像茶楼',
      userName: '你',
      characterName: '叙事者',
      persona: '',
      presetId: 'unbound-default',
      characterCardId: null,
      enabledWorldBookIds: [],
      canon: null,
      castDossiers: [a, b, c],
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          name: '叙事者',
          content: '茶楼内暗潮涌动。',
          swipes: ['茶楼内暗潮涌动。'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      localVars: {},
      createdAt: 1,
      updatedAt: 1,
    };
  }

  it('schedules sequential, random, and directed rounds and consumes firstAction only once', () => {
    const session = makeSession();
    const [lin, shen, away] = session.castDossiers!;

    // Rejects away cast members
    expect(() =>
      createGroupRound({ session, mode: 'sequential', orderedCastIds: [away.id] }),
    ).toThrow();

    // Sequential round with firstAction
    let round = createGroupRound({
      session,
      mode: 'sequential',
      orderedCastIds: [lin.id, shen.id],
      firstAction: '我推门坐到桌边。',
      autoAdvance: true,
    });
    const step1 = getNextGroupRoundStep(round)!;
    expect(step1.castId).toBe(lin.id);
    expect(step1.playerAction).toBe('我推门坐到桌边。');
    expect(canAdvanceGroupRound(round, session)).toBe(true);

    const afterStep1: TheaterSession = {
      ...session,
      messages: [
        ...session.messages,
        { id: 'u1', role: 'user', name: '你', content: '我推门坐到桌边。', swipes: ['我推门坐到桌边。'], swipeIndex: 0, createdAt: 2 },
        { id: 'a1', role: 'assistant', speakerCastId: lin.id, name: lin.name, content: '林晚抬眸。', swipes: ['林晚抬眸。'], swipeIndex: 0, createdAt: 3 },
      ],
    };
    round = acceptGroupRoundStep(round, step1, afterStep1, 'a1');
    const step2 = getNextGroupRoundStep(round)!;
    expect(step2.castId).toBe(shen.id);
    expect(step2.playerAction).toBeNull();
    expect(canAdvanceGroupRound(round, afterStep1)).toBe(true);

    // Switching branches invalidates advancement
    expect(canAdvanceGroupRound(round, { ...afterStep1, id: 'other_branch' })).toBe(false);

    const afterStep2: TheaterSession = {
      ...afterStep1,
      messages: [
        ...afterStep1.messages,
        { id: 'a2', role: 'assistant', speakerCastId: shen.id, name: shen.name, content: '沈青轻笑。', swipes: ['沈青轻笑。'], swipeIndex: 0, createdAt: 4 },
      ],
    };
    round = acceptGroupRoundStep(round, step2, afterStep2, 'a2');
    expect(isGroupRoundComplete(round)).toBe(true);

    // Directed mode allows repeating the same speaker cleanly
    const directed = createGroupRound({
      session,
      mode: 'directed',
      orderedCastIds: [lin.id, shen.id, lin.id],
    });
    expect(directed.queue).toHaveLength(3);
    expect(pauseGroupRound(directed).autoAdvance).toBe(false);
    expect(skipGroupRoundStep(directed).completedCount).toBe(1);

    // Random mode preserves all unique participants with deterministic rng
    const rand = createGroupRound({
      session,
      mode: 'random',
      orderedCastIds: [lin.id, shen.id],
      rng: () => 0.1,
    });
    expect(rand.queue).toHaveLength(2);
    expect(new Set(rand.queue.map((q) => q.castId))).toEqual(new Set([lin.id, shen.id]));
  });
});

describe('Stage 7C · Custom OpenAI-Compatible TTS API & Route Isolation', () => {
  it('derives speech endpoints, stores TTS routes with isolated vaulted keys, and synthesizes binary WAV bytes', async () => {
    expect(deriveOpenAISpeechUrl('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/audio/speech',
    );
    expect(deriveOpenAISpeechUrl('http://192.168.1.8:9880')).toBe(
      'http://192.168.1.8:9880/v1/audio/speech',
    );
    expect(deriveOpenAISpeechUrl('https://relay.example.com/v1/chat/completions')).toBe(
      'https://relay.example.com/v1/audio/speech',
    );

    const storage = createMemoryStorage();
    const vault = createMemoryVault();
    const profileStore = new ModelProfileStore(storage, vault);

    const ttsRoute = await profileStore.saveProfile({
      id: 'tts_1',
      label: 'CosyVoice 本地语音',
      provider: 'openai',
      purpose: 'tts',
      baseUrl: 'http://192.168.1.10:8080/v1',
      model: 'gpt-4o-mini-tts',
      approvedCleartextBaseUrl: 'http://192.168.1.10:8080/v1',
      enabled: true,
      priority: 0,
      apiKey: 'sk-tts-secret-123',
    });

    const all = await profileStore.listProfiles();
    expect(ttsProfiles(all)).toHaveLength(1);
    expect(resolveTtsProfile(all, null)?.id).toBe(ttsRoute.id);
    // TTS route must never be picked as cinema image profile
    expect(resolveCinemaImageProfile(all, null)).toBeNull();
    expect(await profileStore.getProfileApiKey(ttsRoute.id)).toBe('sk-tts-secret-123');

    // Per-character voice resolution + persistence
    const ttsStore = new TtsSettingsStore(storage);
    const savedSettings = await ttsStore.save({
      ...DEFAULT_TTS_SETTINGS,
      defaultVoice: 'nova',
      speed: 1.15,
      instructions: '低沉克制的旁白语气',
      castVoiceMap: {
        cast_lin: { voice: 'shimmer', speed: 0.95, instructions: '清冷轻柔' },
      },
    });
    expect(resolveVoiceForSpeaker(savedSettings, 'cast_lin', '林晚')).toEqual({
      voice: 'shimmer',
      speed: 0.95,
      instructions: '清冷轻柔',
    });
    expect(resolveVoiceForSpeaker(savedSettings, 'other', '路人')).toEqual({
      voice: 'nova',
      speed: 1.15,
      instructions: '低沉克制的旁白语气',
    });

    const reqBody = buildOpenAISpeechRequestBody({
      model: 'gpt-4o-mini-tts',
      input: '窗外雨声渐密。',
      voice: 'shimmer',
      speed: 0.95,
      responseFormat: 'wav',
      instructions: '清冷轻柔',
    });
    expect(reqBody).toEqual({
      model: 'gpt-4o-mini-tts',
      input: '窗外雨声渐密。',
      voice: 'shimmer',
      response_format: 'wav',
      speed: 0.95,
      instructions: '清冷轻柔',
    });

    // Mock StreamHttpPort returning RIFF..WAVE base64 bytes
    const wavHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74,
      0x20,
    ]);
    const wavB64 = Buffer.from(wavHeader).toString('base64');
    let capturedEncoding: string | undefined;
    let capturedAuth: string | undefined;

    const mockHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(request, callbacks) {
        capturedEncoding = request.responseEncoding;
        capturedAuth = request.headers?.Authorization;
        callbacks.onOpen?.({ status: 200, headers: { 'content-type': 'audio/wav' } });
        callbacks.onChunk(wavB64);
        callbacks.onDone?.();
        return {
          streamId: 's_tts',
          async abort() {},
          completed: Promise.resolve(),
        };
      },
    };

    const result = await synthesizeSpeechBytes({
      http: mockHttp,
      profile: ttsRoute,
      apiKey: 'sk-tts-secret-123',
      input: '窗外雨声渐密。',
      voice: 'shimmer',
      speed: 0.95,
      responseFormat: 'wav',
      instructions: '清冷轻柔',
    });
    expect(capturedEncoding).toBe('base64');
    expect(capturedAuth).toBe('Bearer sk-tts-secret-123');
    expect(result.mimeType).toBe('audio/wav');
    expect(Array.from(result.bytes)).toEqual(Array.from(wavHeader));
    expect(detectAudioMimeType(decodeBase64Bytes(wavB64), 'mp3')).toBe('audio/wav');
  });

  it('rejects unapproved cleartext TTS endpoints without issuing network requests', async () => {
    let called = false;
    const mockHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream() {
        called = true;
        throw new Error('should not call');
      },
    };
    const badProfile: ModelProfile = {
      id: 'tts_bad',
      label: '未确认局域网',
      provider: 'openai',
      purpose: 'tts',
      baseUrl: 'http://192.168.1.99:9000/v1',
      model: 'tts-1',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 0,
      updatedAt: 1,
    };
    await expect(
      synthesizeSpeechBytes({
        http: mockHttp,
        profile: badProfile,
        apiKey: null,
        input: '测试语音',
        voice: 'alloy',
      }),
    ).rejects.toThrow(/明文 HTTP/);
    expect(called).toBe(false);
  });
});
