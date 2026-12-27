import { describe, expect, it } from 'vitest';
import type { SecretVaultPort, StoragePort, StorageRecord, StreamHttpPort } from '@core/ports/index.js';
import {
  buildGeminiRequestBody,
  buildOpenAIRequestBody,
  ModelResponseError,
  normalizeOpenAIMessages,
  streamWithFallbackRouting,
} from '@core/ai/client.js';
import {
  ModelProfileStore,
  reasoningEffortLabel,
  resolveFeatureProfiles,
} from '@core/ai/modelProfiles.js';
import { extractGeminiSseDelta, extractOpenAISseDelta } from '@core/ai/sseParser.js';
import {
  acceptRolledTrait,
  adjustAttribute,
  ATTRIBUTE_KEYS,
  ATTRIBUTE_PRESETS,
  BUILD_ROLL_COST,
  buildOpeningCompanionDossier,
  canAddPickedKeepsake,
  canAddTrait,
  canRemovePickedTrait,
  composeOfflineOpeningProse,
  computeBuildLedger,
  createAttributes,
  createBalancedAttributes,
  createDefaultOpeningCompanion,
  createDefaultPersonalityCompass,
  defaultAttributesForDifficulty,
  formatAttributeNarrativeAnchors,
  formatProtagonistFateContext,
  formatProtagonistPromptBlock,
  MAX_NEGATIVE_TRAITS,
  rollRandomAttributes,
  rollSingleKeepsake,
  rollSingleTrait,
  totalAllocatedAttributes,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import { BUILTIN_TRAIT_CATALOG, TRAIT_CATEGORIES } from '@core/theater/traitCatalog.js';
import { BUILTIN_KEEPSAKE_CATALOG } from '@core/theater/keepsakeCatalog.js';
import {
  buildDeconstructionPromptMessages,
  buildOfflineDeconstruction,
  extractWorldSnippetsFromText,
  inferWorldGenre,
  parseDeconstructionResponse,
  sampleChapterTitles,
  toTavernWorldBook,
  WorldDeconstructionCacheStore,
} from '@core/theater/worldDeconstruction.js';
import { CharacterTemplateStore } from '@core/theater/characterTemplateStore.js';
import {
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  resolveEffectiveFortune,
  rollInlineFateOutcome,
} from '@core/theater/fateDice.js';
import { DEFAULT_TAVERN_COMPAT_PREFERENCES } from '@core/theater/appPreferences.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';

function createMemoryStorage(): StoragePort {
  const db = new Map<string, Map<string, StorageRecord>>();
  const col = (name: string) => {
    let map = db.get(name);
    if (!map) {
      map = new Map();
      db.set(name, map);
    }
    return map;
  };
  return {
    backendKind: 'memory',
    async init() {},
    async get(collection, id) {
      return col(collection).get(id) ?? null;
    },
    async list(collection) {
      return Array.from(col(collection).values());
    },
    async put(collection, id, payload) {
      const rec: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      col(collection).set(id, rec);
      return rec;
    },
    async remove(collection, id) {
      col(collection).delete(id);
    },
    async count(collection) {
      return col(collection).size;
    },
  };
}

function makeSeededRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeSampleProfile(overrides: Partial<ProtagonistBuildProfile> = {}): ProtagonistBuildProfile {
  const compass = createDefaultPersonalityCompass();
  compass.axes.speechTone = { enabled: true, value: 2 };
  compass.axes.conflictMethod = { enabled: true, value: -1 };
  compass.biasTargetNote = '护短且极记仇';
  compass.signatureCatchphrase = '遇事不决先算账';
  const flaw = BUILTIN_TRAIT_CATALOG.find((t) => t.tier === 'flaw')!;
  const rare = BUILTIN_TRAIT_CATALOG.find((t) => t.tier === 'rare')!;
  const relic = BUILTIN_KEEPSAKE_CATALOG.find((k) => k.tier === 'relic')!;
  return {
    roleKind: 'original',
    name: '沈惊蛰',
    gender: '男',
    age: '二十出头',
    appearanceNote: '青衫配旧伞，眉眼冷淡',
    initialRelationship: '临时债主',
    worldGenre: 'mysterySuspense',
    race: '普通人',
    origin: '档案室管理员',
    identity: '穿入雾港的旧档整理员',
    personalityNote: '表面懒散实则极敏锐',
    background: '意外带着半本缺页旧账来到雾港。',
    entryHook: '深夜听见三楼敲门声后推门而出。',
    difficulty: 'normal',
    attributes: createAttributes({ grace: 5, martial: 2, wit: 9, eloquence: 6, resolve: 6, fortune: 8 }),
    realm: {
      id: 'realm_test_1',
      name: '见习调查员',
      cost: 3,
      summary: '熟悉基础勘察流程',
      promptRule: '擅长搜证但不具备超凡压制力。',
    },
    pickedTraits: [flaw, rare],
    rolledTraits: [],
    pickedKeepsakes: [relic],
    rolledKeepsakes: [],
    rollTicketsSpent: 0,
    misfortuneCompensation: 0,
    personalityCompass: compass,
    companion: {
      ...createDefaultOpeningCompanion(),
      enabled: true,
      name: '林素衣',
      relationshipToPlayer: '半路搭伙的法医',
      appearance: '白大褂袖口微卷',
      personality: '冷静毒舌',
    },
    ...overrides,
  };
}

describe('Stage 7A — Character Build, Blind Box, World Deconstruction & Fate Dice Linkage', () => {
  it('validates built-in trait and keepsake catalogs for uniqueness, tiers, and coverage', () => {
    expect(BUILTIN_TRAIT_CATALOG.length).toBeGreaterThanOrEqual(250);
    expect(BUILTIN_KEEPSAKE_CATALOG.length).toBe(155);

    const traitIds = new Set(BUILTIN_TRAIT_CATALOG.map((t) => t.id));
    expect(traitIds.size).toBe(BUILTIN_TRAIT_CATALOG.length);

    const ksIds = new Set(BUILTIN_KEEPSAKE_CATALOG.map((k) => k.id));
    expect(ksIds.size).toBe(BUILTIN_KEEPSAKE_CATALOG.length);

    for (const cat of TRAIT_CATEGORIES) {
      expect(BUILTIN_TRAIT_CATALOG.some((t) => t.category === cat)).toBe(true);
    }
    for (const tier of ['flaw', 'common', 'fine', 'rare', 'legendary'] as const) {
      expect(BUILTIN_TRAIT_CATALOG.some((t) => t.tier === tier)).toBe(true);
    }
    for (const tier of ['common', 'treasured', 'relic'] as const) {
      expect(BUILTIN_KEEPSAKE_CATALOG.some((k) => k.tier === tier)).toBe(true);
    }
  });

  it('enforces 6-dimension attribute budgets, random roll bounds, and narrative anchors', () => {
    const balanced = createBalancedAttributes();
    expect(totalAllocatedAttributes(balanced)).toBe(30);
    expect(formatAttributeNarrativeAnchors(balanced)[0]).toContain('全项 5/10');

    for (const preset of ATTRIBUTE_PRESETS) {
      expect(totalAllocatedAttributes(preset.attributes)).toBe(30);
    }

    const rng = makeSeededRng(1001);
    for (const budget of [18, 24, 30, 36, 48]) {
      const rolled = rollRandomAttributes(budget, rng);
      expect(totalAllocatedAttributes(rolled)).toBe(budget);
      for (const k of ATTRIBUTE_KEYS) {
        expect(rolled.scores[k]).toBeGreaterThanOrEqual(1);
        expect(rolled.scores[k]).toBeLessThanOrEqual(10);
      }
    }

    // Budget guard on adjustAttribute
    const blocked = adjustAttribute(balanced, 'wit', 1, 0);
    expect(blocked.scores.wit).toBe(5);
    const raised = adjustAttribute(balanced, 'wit', 1, 2);
    expect(raised.scores.wit).toBe(6);
    const lowered = adjustAttribute(balanced, 'martial', -1, 0);
    expect(lowered.scores.martial).toBe(4);
    const atMin = adjustAttribute(createAttributes(1), 'grace', -1, 10);
    expect(atMin.scores.grace).toBe(1);
  });

  it('computes transparent difficulty ledger, flaw bonus returns, and removal guards', () => {
    const flaw1 = BUILTIN_TRAIT_CATALOG.find((t) => t.tier === 'flaw' && t.cost === -2)!;
    const flaw2 = BUILTIN_TRAIT_CATALOG.find((t) => t.tier === 'flaw' && t.cost === -3)!;
    const flaw3 = BUILTIN_TRAIT_CATALOG.filter((t) => t.tier === 'flaw')[2]!;
    const rare = BUILTIN_TRAIT_CATALOG.find((t) => t.tier === 'rare' && t.cost === 5)!;
    const keepsake = BUILTIN_KEEPSAKE_CATALOG.find((k) => k.cost === 3)!;

    const ledger = computeBuildLedger({
      difficulty: 'normal', // 36
      attributes: defaultAttributesForDifficulty('normal'), // 30
      pickedTraits: [flaw1, rare], // +2 - 5 = -3
      pickedKeepsakes: [keepsake], // -3
      realmSpent: 0,
      rollTicketsSpent: 3, // -3
      misfortuneCompensation: 1, // +1
    });
    // 36 + 2 + 1 - 30 - 5 - 3 - 3 = -2
    expect(ledger.remainingPoints).toBe(-2);
    expect(canRemovePickedTrait(flaw1, ledger)).toBe(false);

    // Max 2 flaws limit
    const healthyLedger = computeBuildLedger({
      difficulty: 'breeze', // 52
      attributes: createBalancedAttributes(), // 30
      pickedTraits: [flaw1, flaw2],
      pickedKeepsakes: [],
    });
    expect(healthyLedger.remainingPoints).toBe(52 + 5 - 30);
    expect(canAddTrait(flaw3, [flaw1, flaw2], [], healthyLedger)).toBe(false);
    expect(canRemovePickedTrait(flaw2, healthyLedger)).toBe(true);
    expect(canAddPickedKeepsake(keepsake, [], [], healthyLedger)).toBe(true);

    // Unlimited difficulty has null remainingPoints and 0 ticket charges
    const unlimitedLedger = computeBuildLedger({
      difficulty: 'unlimited',
      attributes: createAttributes(10),
      pickedTraits: [rare],
      pickedKeepsakes: [keepsake],
      rollTicketsSpent: 9,
      misfortuneCompensation: 2,
    });
    expect(unlimitedLedger.remainingPoints).toBeNull();
    expect(unlimitedLedger.rollTicketsSpent).toBe(0);
    expect(unlimitedLedger.misfortuneCompensation).toBe(0);
  });

  it('implements single-roll blind box ("抽一次给一个") with flaw ticket refund and misfortune compensation', () => {
    const ledger = computeBuildLedger({
      difficulty: 'normal',
      attributes: createBalancedAttributes(), // 30 spent -> 6 remaining
      pickedTraits: [],
      pickedKeepsakes: [],
    });

    // Force flaw branch (rng = 0.05 -> 5 < 15)
    const flawOffer = rollSingleTrait({
      excludingIds: new Set(),
      negativeCount: 0,
      ledger,
      catalog: BUILTIN_TRAIT_CATALOG,
      rng: () => 0.05,
    });
    expect(flawOffer).not.toBeNull();
    expect(flawOffer!.candidate.tier).toBe('flaw');
    expect(flawOffer!.chargedTickets).toBe(BUILD_ROLL_COST);

    const settledFlaw = acceptRolledTrait({
      trait: flawOffer!.candidate,
      difficulty: 'normal',
      negativeCount: 0,
      chargedTickets: flawOffer!.chargedTickets,
    });
    expect(settledFlaw).toEqual({ accepted: true, ticketRefund: 3, misfortuneBonus: 1 });

    // Reject flaw when already at MAX_NEGATIVE_TRAITS
    const rejectedFlaw = acceptRolledTrait({
      trait: flawOffer!.candidate,
      difficulty: 'normal',
      negativeCount: MAX_NEGATIVE_TRAITS,
      chargedTickets: 3,
    });
    expect(rejectedFlaw.accepted).toBe(false);

    // Non-flaw draw returns single positive trait with zero refund
    const posOffer = rollSingleTrait({
      excludingIds: new Set(),
      negativeCount: MAX_NEGATIVE_TRAITS,
      ledger,
      catalog: BUILTIN_TRAIT_CATALOG,
      rng: () => 0.98, // legendary bucket (3/100)
    });
    expect(posOffer).not.toBeNull();
    expect(posOffer!.candidate.tier).toBe('legendary');
    expect(
      acceptRolledTrait({
        trait: posOffer!.candidate,
        difficulty: 'normal',
        negativeCount: MAX_NEGATIVE_TRAITS,
        chargedTickets: posOffer!.chargedTickets,
      }),
    ).toEqual({ accepted: true, ticketRefund: 0, misfortuneBonus: 0 });

    // Insufficient points blocks rolling
    const brokeLedger = computeBuildLedger({
      difficulty: 'hard',
      attributes: createBalancedAttributes(), // 30 > 24 -> -6
      pickedTraits: [],
      pickedKeepsakes: [],
    });
    expect(
      rollSingleTrait({
        excludingIds: new Set(),
        negativeCount: 0,
        ledger: brokeLedger,
        catalog: BUILTIN_TRAIT_CATALOG,
      }),
    ).toBeNull();
    expect(
      rollSingleKeepsake({
        excludingIds: new Set(),
        pool: BUILTIN_KEEPSAKE_CATALOG,
        ledger: brokeLedger,
      }),
    ).toBeNull();

    // Keepsake single-roll returns 1 item and respects excludingIds
    const ksOffer = rollSingleKeepsake({
      excludingIds: new Set([BUILTIN_KEEPSAKE_CATALOG[0].id]),
      pool: BUILTIN_KEEPSAKE_CATALOG,
      ledger,
      rng: () => 0.96, // relic bucket
    });
    expect(ksOffer).not.toBeNull();
    expect(ksOffer!.candidate.tier).toBe('relic');
    expect(ksOffer!.chargedTickets).toBe(BUILD_ROLL_COST);
  });

  it('parses AI deconstruction JSON tolerantly, caches per book, and converts to TavernWorldBook', async () => {
    const titles = Array.from({ length: 120 }, (_, i) => `第${i + 1}章 篇章${i + 1}`);
    const sampled = sampleChapterTitles(titles, 28, 12);
    expect(sampled).toHaveLength(28);
    expect(sampled.slice(0, 12)).toEqual(titles.slice(0, 12));
    expect(sampled[sampled.length - 1]).toBe('第120章 篇章120');

    const genre = inferWorldGenre('神秘复苏', '深夜大昌市雾气弥漫，敲门厉鬼正站在教室外。', sampled);
    expect(genre).toBe('mysterySuspense');

    const snippets = extractWorldSnippetsFromText(
      '这一行太短。\n大昌市的灵异势力与神秘组织正在暗中调查诡异的规则与血脉源头。\n普通日常段落不含设定词。',
    );
    expect(snippets).toHaveLength(1);

    const ctx = {
      bookTitle: '神秘复苏',
      chapterTitles: sampled,
      openingProse: '大昌市深夜浓雾弥漫。',
      worldSnippets: snippets,
      worldGenre: genre,
    };
    const fallback = buildOfflineDeconstruction(ctx);
    const promptMsgs = buildDeconstructionPromptMessages(ctx);
    expect(promptMsgs).toHaveLength(2);
    expect(promptMsgs[0].content).toContain('严格禁止剧透');

    // Tolerant parsing with <think>, markdown fence, Chinese tier labels, string keywords & unknown fields
    const messyAiResponse = `
      <think>先分析一下世界观，不剧透结局。</think>
      \`\`\`json
      {
        "worldGenre": "诡秘悬疑",
        "worldSummary": "灵异复苏的现代都市，诡异按冷酷规律杀人。",
        "powerSystem": "驭鬼者驾驭厉鬼换取灵异力量，伴随厉鬼复苏风险。",
        "races": ["普通人", "驭鬼者"],
        "origins": ["七中学生", "大昌市巡警"],
        "canonRoles": ["杨间", "周正"],
        "realmOptions": [
          { "id": "r0", "name": "普通幸存者", "cost": 0, "summary": "尚无灵异能力", "promptRule": "需靠规则求生" },
          { "id": "r1", "name": "初阶驭鬼者", "cost": 8, "summary": "驾驭一只厉鬼", "promptRule": "动用灵异会加速复苏" }
        ],
        "keepsakes": [
          { "id": "k1", "name": "鬼烛（白色残段）", "tier": "秘宝", "cost": 99, "description": "点亮会吸引周围灵异。", "promptRule": "慎用" }
        ],
        "exclusiveTraits": [
          { "id": "t1", "name": "规则敏锐", "tier": "珍品", "cost": 5, "summary": "极快察觉灵异规律。", "promptRule": "观察三次即可归纳规律" }
        ],
        "worldBookDrafts": [
          { "id": "w1", "name": "大昌市七中", "keywords": "七中，教学楼，敲门声", "content": "深夜浓雾笼罩的异变起点。", "spoilerGuard": true }
        ],
        "futureUnknownExtensionField": { "preserveCompatibility": true }
      }
      \`\`\`
    `;
    const parsed = parseDeconstructionResponse(messyAiResponse, fallback);
    expect(parsed.worldGenre).toBe('mysterySuspense');
    expect(parsed.canonRoles).toEqual(['杨间', '周正']);
    expect(parsed.keepsakes[0].cost).toBe(4); // clamped to treasured range 3..4
    expect(parsed.exclusiveTraits[0].category).toBe('本书专属');
    expect(parsed.worldBookDrafts[0].keywords).toEqual(['七中', '教学楼', '敲门声']);

    // Convert to TavernWorldBook & strip redundant outer 《》
    const wb = toTavernWorldBook(parsed, '神秘复苏', 'book_1');
    expect(wb.name).toBe('《神秘复苏》· 拆书世界书');
    expect(wb.entries).toHaveLength(1);
    expect(wb.entries[0].keys).toEqual(['七中', '教学楼', '敲门声']);
    expect(toTavernWorldBook(parsed, '《擒仙记》', 'book_2').name).toBe('《擒仙记》· 拆书世界书');

    // Cache round-trip
    const storage = createMemoryStorage();
    const cache = new WorldDeconstructionCacheStore(storage);
    expect(await cache.get('book_1')).toBeNull();
    await cache.save('book_1', parsed);
    const loaded = await cache.get('book_1');
    expect(loaded?.source).toBe('cache');
    expect(loaded?.worldSummary).toBe(parsed.worldSummary);
    await cache.clear('book_1');
    expect(await cache.get('book_1')).toBeNull();
  });

  it('persists reusable protagonist templates without arbitrary length caps', async () => {
    const storage = createMemoryStorage();
    const store = new CharacterTemplateStore(storage);
    const longBackground = '旧档秘闻。'.repeat(1200); // > 6000 chars — zero arbitrary cap!
    const profile = makeSampleProfile({ background: longBackground });

    const saved = await store.saveTemplate(profile, { label: '雾港档案员模板' });
    const list = await store.listTemplates();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(saved.id);
    expect(list[0].profile.background).toBe(longBackground);
    expect(list[0].profile.companion?.name).toBe('林素衣');

    await store.deleteTemplate(saved.id);
    expect(await store.listTemplates()).toHaveLength(0);
  });

  it('enables Fate Dice by default, links protagonist build stats to rolls & prompts, and respects pureTavernMode', () => {
    expect(DEFAULT_FATE_DICE_CONFIG.enabled).toBe(true);
    expect(DEFAULT_FATE_DICE_CONFIG.mode).toBe('hybrid');
    expect(DEFAULT_TAVERN_COMPAT_PREFERENCES.defaultFateDice).toBe(true);

    const profile = makeSampleProfile();
    expect(resolveEffectiveFortune(5, profile)).toBe(8); // follows protagonist fortune 8

    const luckyProfile = makeSampleProfile({
      rolledTraits: [BUILTIN_TRAIT_CATALOG.find((t) => t.id === 'leg_lucky_star')!],
    });
    expect(resolveEffectiveFortune(5, luckyProfile)).toBe(9);

    const outcome = rollInlineFateOutcome({
      config: DEFAULT_FATE_DICE_CONFIG,
      momentum: createInitialFateMomentum(11),
      actionText: '冒雨冲向走廊尽头拦截诡异身影',
      protagonistProfile: profile,
      unit: 0.15,
      wonderUnit: 0.99,
    });
    expect(outcome.promptGuidance).toContain('主角底牌参考');
    expect(outcome.promptGuidance).toContain('心智9');
    expect(outcome.promptGuidance).toContain('身手2');
    expect(formatProtagonistFateContext(profile)).toContain('福缘基线：8/10');

    // Companion dossier & offline opening
    const companion = buildOpeningCompanionDossier(profile.companion);
    expect(companion?.name).toBe('林素衣');
    expect(companion?.presence).toBe('present');
    const opening = composeOfflineOpeningProse({
      bookTitle: '神秘复苏',
      chapterTitle: '第一章 雾港敲门声',
      excerpt: '深夜浓雾笼罩七中教学楼。',
      profile,
    });
    expect(opening).toContain('沈惊蛰');
    expect(opening).toContain('林素衣');

    // Prompt assembly: injects protagonist build in normal mode, strictly zero-intrusion in pureTavernMode
    const normalPrompt = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      pureTavernMode: false,
      protagonistProfile: profile,
      fateOutcome: outcome,
      worldBooks: [],
      regexScripts: [],
      history: [
        {
          id: 'u1',
          role: 'user',
          name: '沈惊蛰',
          content: '我推开了那扇铁门。',
          swipes: ['我推开了那扇铁门。'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      userName: '沈惊蛰',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const normalJoined = normalPrompt.messages.map((m) => m.content).join('\n');
    expect(normalJoined).toContain('【主角人物档案】');
    expect(normalJoined).toContain('沈惊蛰');
    expect(normalJoined).toContain('遇事不决先算账');
    expect(normalJoined).toContain('命运因果单次合并判定');
    expect(formatProtagonistPromptBlock(profile)).toContain('开局同行伙伴：林素衣');

    const purePrompt = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      pureTavernMode: true,
      protagonistProfile: profile,
      fateOutcome: outcome,
      worldBooks: [],
      regexScripts: [],
      history: [
        {
          id: 'u1',
          role: 'user',
          name: '沈惊蛰',
          content: '我推开了那扇铁门。',
          swipes: ['我推开了那扇铁门。'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      userName: '沈惊蛰',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const pureJoined = purePrompt.messages.map((m) => m.content).join('\n');
    expect(pureJoined).not.toContain('【主角人物档案】');
    expect(pureJoined).not.toContain('命运因果单次合并判定');
  });

  it('supports station credential cloning (same host/provider only), reasoningEffort, and feature model routing', async () => {
    const storage = createMemoryStorage();
    const secrets = new Map<string, string>();
    const vault: SecretVaultPort = {
      async getInfo() {
        return { backendKind: 'memory', hardwareBacked: false };
      },
      async setSecret(k, v) {
        secrets.set(k, v);
      },
      async getSecret(k) {
        return secrets.get(k) ?? null;
      },
      async deleteSecret(k) {
        secrets.delete(k);
      },
      async listKeys() {
        return Array.from(secrets.keys());
      },
    };
    const store = new ModelProfileStore(storage, vault);

    const pMain = await store.saveProfile({
      id: 'p_main',
      label: '主力正文',
      provider: 'openai',
      baseUrl: 'https://relay.example.invalid/v1',
      model: 'claude-3-7-sonnet',
      reasoningEffort: 'high',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 0,
      apiKey: 'sk-secret-main-key',
    });
    expect(pMain.reasoningEffort).toBe('high');

    // Same baseUrl + provider -> clones vaulted key securely inside vault
    const pFast = await store.saveProfile({
      id: 'p_fast',
      label: '拆书快模型',
      provider: 'openai',
      baseUrl: 'https://relay.example.invalid/v1',
      model: 'gemini-2.5-flash',
      reasoningEffort: 'none',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 1,
      copyKeyFromProfileId: 'p_main',
    });
    expect(await store.getProfileApiKey(pFast.id, pFast)).toBe('sk-secret-main-key');
    expect(pFast.reasoningEffort).toBe('none');

    // Different host MUST NOT receive cloned credential
    const pOtherHost = await store.saveProfile({
      id: 'p_other',
      label: '别家站点',
      provider: 'openai',
      baseUrl: 'https://other-host.invalid/v1',
      model: 'gpt-4o-mini',
      reasoningEffort: 'default',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 2,
      copyKeyFromProfileId: 'p_main',
    });
    expect(await store.getProfileApiKey(pOtherHost.id, pOtherHost)).toBeNull();
    expect(pOtherHost.reasoningEffort).toBeUndefined();

    // Feature model routing persistence & resolution
    const savedRouting = await store.saveFeatureRouting({
      chatProfileId: 'p_main',
      deconstructionProfileId: 'p_fast',
      summaryProfileId: 'p_other',
      suggestionsProfileId: null, // falls back to chatProfileId
    });
    expect(await store.getFeatureRouting()).toEqual(savedRouting);

    const profiles = await store.listProfiles();
    expect(resolveFeatureProfiles(profiles, savedRouting, 'chat')[0]?.id).toBe('p_main');
    expect(resolveFeatureProfiles(profiles, savedRouting, 'deconstruction')[0]?.id).toBe('p_fast');
    expect(resolveFeatureProfiles(profiles, savedRouting, 'summary')[0]?.id).toBe('p_other');
    expect(resolveFeatureProfiles(profiles, savedRouting, 'suggestions')[0]?.id).toBe('p_main');
    expect(resolveFeatureProfiles(profiles, savedRouting, 'deconstruction', true).map((p) => p.id)).toEqual([
      'p_fast',
      'p_main',
      'p_other',
    ]);
  });

  it('normalizes OpenAI/Gemini message alternation, emits reasoning config, and explains reasoning-only 200-empty responses safely', async () => {
    // 1. OpenAI normalization: drops empty, anchors leading assistant, merges consecutive user turns
    const normalized = normalizeOpenAIMessages([
      { role: 'system', content: '系统设定' },
      { role: 'assistant', content: '   ' },
      { role: 'assistant', content: '【入卷序幕】雾气漫过走廊。' },
      { role: 'user', content: '我先试探敲门' },
      { role: 'user', content: '继续' },
    ]);
    expect(normalized.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(normalized[3].content).toBe('我先试探敲门\n\n继续');

    // Normal [system, user] remains untouched
    const simple = normalizeOpenAIMessages([
      { role: 'system', content: '系统' },
      { role: 'user', content: '你好' },
    ]);
    expect(simple).toEqual([
      { role: 'system', content: '系统' },
      { role: 'user', content: '你好' },
    ]);

    // 2. OpenAI & Gemini reasoningEffort mapping
    const oaDefault = buildOpenAIRequestBody('m', simple, undefined, undefined, 'default');
    expect(oaDefault.reasoning_effort).toBeUndefined();
    const oaHigh = buildOpenAIRequestBody('m', simple, undefined, undefined, 'high');
    expect(oaHigh.reasoning_effort).toBe('high');

    const gemBody = buildGeminiRequestBody(
      [
        { role: 'system', content: '规则' },
        { role: 'assistant', content: '开篇序幕' },
        { role: 'user', content: '行动1' },
        { role: 'user', content: '继续' },
      ],
      undefined,
      'medium',
    ) as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      generationConfig: { thinkingConfig?: { thinkingBudget: number; includeThoughts?: boolean } };
    };
    expect(gemBody.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(gemBody.contents[2].parts).toHaveLength(2);
    expect(gemBody.generationConfig.thinkingConfig).toEqual({
      thinkingBudget: 4096,
      includeThoughts: true,
    });

    const gemNone = buildGeminiRequestBody(simple, undefined, 'none') as {
      generationConfig: { thinkingConfig?: { thinkingBudget: number } };
    };
    expect(gemNone.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });

    // 3. Reasoning-only 200-empty gives clear fixed diagnostic without echoing provider text
    const mockHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(_req, callbacks) {
        callbacks.onOpen?.({ status: 200, headers: {} });
        callbacks.onChunk(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '私密内部思考内容' } }] })}\n\n`,
        );
        callbacks.onChunk('data: [DONE]\n\n');
        callbacks.onDone?.();
        return {
          streamId: 'mock_stream_1',
          async abort() {},
          completed: Promise.resolve(),
        };
      },
    };
    let caught: Error | null = null;
    const handle = streamWithFallbackRouting(
      mockHttp,
      [
        {
          profile: {
            id: 'r1',
            label: '思考模型',
            provider: 'openai',
            baseUrl: 'https://relay.example.invalid/v1',
            model: 'deepseek-r1',
            reasoningEffort: 'xhigh',
            approvedCleartextBaseUrl: null,
            enabled: true,
            priority: 0,
            updatedAt: 1,
          },
          apiKey: 'sk-test',
        },
      ],
      simple,
      undefined,
      undefined,
      {
        onDelta: () => {},
        onComplete: () => {},
        onError: (err) => {
          caught = err;
        },
      },
    );
    await handle.completed;
    expect(caught).toBeInstanceOf(ModelResponseError);
    expect((caught as Error | null)?.message).toContain('仅输出了思考过程但正文为空');
    expect((caught as Error | null)?.message).not.toContain('私密内部思考内容');

    // 4. Thinking effort labels use standard Low/Medium/High/XHigh naming
    expect(reasoningEffortLabel('low')).toBe('Thinking: Low');
    expect(reasoningEffortLabel('medium')).toBe('Thinking: Medium');
    expect(reasoningEffortLabel('high')).toBe('Thinking: High');
    expect(reasoningEffortLabel('xhigh')).toBe('Thinking: XHigh');
    expect(reasoningEffortLabel('none')).toBe('Thinking: None');

    // 5. Gemini request body includes literary BLOCK_NONE safetySettings & parses JSON array / safety block
    const gemWithSafety = buildGeminiRequestBody(simple) as {
      safetySettings?: Array<{ category: string; threshold: string }>;
    };
    expect(gemWithSafety.safetySettings?.length).toBeGreaterThanOrEqual(4);
    expect(gemWithSafety.safetySettings?.every((s) => s.threshold === 'BLOCK_NONE')).toBe(true);

    const gemArrayDelta = extractGeminiSseDelta({
      event: 'message',
      data: JSON.stringify([
        { candidates: [{ content: { parts: [{ text: '第一段' }] } }] },
        { candidates: [{ content: { parts: [{ text: '第二段' }] }, finishReason: 'STOP' }] },
      ]),
    });
    expect(gemArrayDelta?.content).toBe('第一段第二段');

    const anthropicDelta = extractOpenAISseDelta({
      event: 'content_block_delta',
      data: JSON.stringify({
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: '兼容文本' },
      }),
    });
    expect(anthropicDelta?.content).toBe('兼容文本');

    // 6. Content safety empty 200 reports safe fixed enum reason (PROHIBITED_CONTENT) without leaking body
    const safetyHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(_req, callbacks) {
        callbacks.onOpen?.({ status: 200, headers: {} });
        callbacks.onChunk(
          JSON.stringify({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, private: 'SECRET_TXT' }),
        );
        callbacks.onDone?.();
        return { streamId: 'mock_safety', async abort() {}, completed: Promise.resolve() };
      },
    };
    let safetyErr: Error | null = null;
    const h2 = streamWithFallbackRouting(
      safetyHttp,
      [
        {
          profile: {
            id: 'g1',
            label: 'Gemini',
            provider: 'gemini',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: 'gemini-2.5-pro',
            approvedCleartextBaseUrl: null,
            enabled: true,
            priority: 0,
            updatedAt: 1,
          },
          apiKey: 'AIzaTest',
        },
      ],
      simple,
      undefined,
      undefined,
      {
        onDelta: () => {},
        onComplete: () => {},
        onError: (err) => {
          safetyErr = err;
        },
      },
    );
    await h2.completed;
    expect(safetyErr).toBeInstanceOf(ModelResponseError);
    expect((safetyErr as Error | null)?.message).toContain('PROHIBITED_CONTENT');
    expect((safetyErr as Error | null)?.message).not.toContain('SECRET_TXT');
  });
});
