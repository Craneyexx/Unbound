import { describe, expect, it } from 'vitest';
import {
  applyProgressionDelta,
  buildSeclusionActionPromptBlock,
  buildSeclusionDraftText,
  createInitialProgressionState,
  describeLiteraryProgressStage,
  extractInitialRealmFromProfile,
  formatProgressionPromptBlock,
  getProgressionSkin,
  hydrateSessionProgression,
  MAX_PROGRESSION_ROLLBACK_SNAPSHOTS,
  recordSceneFocusTurn,
  resolveEffectiveWorldGenre,
  rollbackProgressionForTurn,
  sliceProgressionForFork,
} from '@core/theater/progressionEngine.js';
import {
  buildCanonTimelinePromptBlock,
  createDefaultDivergenceProfile,
} from '@core/theater/canonTimeline.js';
import {
  formatCastDossierPromptBlock,
  sortCastForDisplay,
  type CastDossier,
} from '@core/theater/castDossier.js';
import {
  buildProgressionSettlementMessages,
  parseProgressionSettlementJson,
} from '@core/theater/progressionAnalyzer.js';
import {
  createBalancedAttributes,
  createDefaultPersonalityCompass,
  formatProtagonistPromptBlock,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function makeProfile(): ProtagonistBuildProfile {
  return {
    roleKind: 'original',
    name: '月',
    gender: '男',
    age: '十八',
    appearanceNote: '青衫配旧铁剑',
    initialRelationship: '',
    worldGenre: 'xianxia',
    race: '人族',
    origin: '外门弟子',
    identity: '算学馆学子',
    personalityNote: '',
    background: '',
    entryHook: '',
    difficulty: 'normal',
    attributes: createBalancedAttributes(true),
    realm: {
      id: 'r0',
      name: '尚未引气',
      cost: 0,
      summary: '从普通人起步',
      promptRule: '不得凭空掌握专业能力。',
    },
    pickedTraits: [],
    rolledTraits: [],
    pickedKeepsakes: [
      {
        id: 'k1',
        name: '青玉简',
        tier: 'common',
        cost: 2,
        description: '师门所赠旧玉简',
        promptRule: '贴身携带，偶有微温',
      },
    ],
    rolledKeepsakes: [],
    rollTicketsSpent: 0,
    misfortuneCompensation: 0,
    personalityCompass: createDefaultPersonalityCompass(),
    companion: null,
    portraitFilePath: null,
  };
}

function makeCompanion(): CastDossier {
  return {
    id: 'c_lin',
    name: '林晚',
    aliases: ['林师妹'],
    roleTag: '观星台弟子',
    origin: 'canon',
    lifeStatus: 'alive',
    presence: 'present',
    appearance: {
      hair: '',
      eyes: '',
      face: '',
      build: '',
      outfit: '',
      props: '',
      locked: false,
    },
    bio: '',
    knownFacts: [],
    relationships: [],
    realm: '炼气一层',
    abilities: [],
    notableItems: [
      {
        id: 'it_map',
        name: '星图卷轴',
        compartment: 'equipped',
        quantity: 1,
        description: '观星台残图',
      },
    ],
    updatedAt: 1,
  };
}

function makeSession(): TheaterSession {
  const profile = makeProfile();
  return {
    id: 's_prog',
    title: '擒仙记 · 月',
    userName: '月',
    characterName: '叙事者',
    persona: '',
    presetId: 'unbound-default',
    characterCardId: null,
    worldBookPolicy: 'all',
    enabledWorldBookIds: [],
    canon: null,
    protagonistProfile: profile,
    progression: createInitialProgressionState({ genre: 'xianxia', profile }),
    castDossiers: [makeCompanion()],
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        name: '叙事者',
        content: '月服下聚气散闭目吐纳，一夜后气机贯通，踏入炼气一层。林晚递来星图卷轴。',
        swipes: ['月服下聚气散闭目吐纳，一夜后气机贯通，踏入炼气一层。林晚递来星图卷轴。'],
        swipeIndex: 0,
        createdAt: 1,
      },
    ],
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('Universal Literary Progression, Companion Growth & 3-Compartment Inventory Engine', () => {
  it('auto-skins genres, seeds equipped keepsakes, and translates progress to pure literary text without % leaks', () => {
    const xian = getProgressionSkin('xianxia');
    const myst = getProgressionSkin('mysterySuspense');
    expect(xian.seclusionTitle).toBe('潜修闭关');
    expect(myst.seclusionTitle).toBe('稳固压制');
    expect(describeLiteraryProgressStage(72, xian)).toBe('气机圆满');

    const urban = createInitialProgressionState({ genre: 'urbanModern' });
    expect(urban.mode).toBe('off');

    const s = makeSession();
    expect(s.progression?.mode).toBe('full');
    expect(s.progression?.inventory.map((i) => i.name)).toEqual(['青玉简']);
    expect(s.progression?.inventory[0].compartment).toBe('equipped');

    // Static initial realm line MUST be omitted when live progression is active
    const staticBlock = formatProtagonistPromptBlock(s.protagonistProfile!, {
      hasLiveProgression: true,
    });
    expect(staticBlock).not.toContain('初始境界/位阶：尚未引气');

    // Live block translates 72 -> literary phrasing with ZERO `%` or XP jargon
    const progressed = {
      ...s.progression!,
      currentRealm: '炼气二层',
      stageProgress: 72,
      inventory: [
        ...s.progression!.inventory,
        { id: 'i_stone', name: '下品灵石', compartment: 'stackable' as const, quantity: 12, description: '' },
        { id: 'i_herb', name: '紫猴花', compartment: 'stash' as const, quantity: 2, description: '炼丹材料' },
      ],
    };
    const prompt = formatProgressionPromptBlock(progressed, { queryText: '我准备去找张伟聊聊' });
    expect(prompt).toContain('炼气二层（气机圆满）');
    expect(prompt).toContain('青玉简');
    expect(prompt).toContain('下品灵石 ×12');
    expect(prompt).toContain('另有 1 件暂存物');
    expect(prompt).not.toContain('紫猴花');
    expect(prompt).not.toContain('72%');
    expect(prompt).toContain('严禁在正文中出现百分比');

    // Mentioning 储物袋 or 紫猴花 wakes up stash item on demand!
    const woke = formatProgressionPromptBlock(progressed, { queryText: '我翻储物袋找紫猴花' });
    expect(woke).toContain('紫猴花 ×2');
  });

  it('suppresses soft growth hooks during romance or combat and offers them gently after idle daily turns', () => {
    let prog = createInitialProgressionState({ genre: 'xianxia' });
    for (let i = 0; i < 6; i += 1) {
      prog = recordSceneFocusTurn(prog, 'romance', false)!;
    }
    const duringRomance = formatProgressionPromptBlock(prog);
    expect(duringRomance).not.toContain('轻柔节奏提示');

    prog = recordSceneFocusTurn(prog, 'daily', false)!;
    const afterDaily = formatProgressionPromptBlock(prog);
    expect(afterDaily).toContain('轻柔节奏提示');
  });

  it('applies atomic item transfers, companion growth, stackable zero cleanup, idempotent regenerate rollback & fork slicing', () => {
    let s = makeSession();
    // Seed 2 pills in protagonist stackable bag
    s = applyProgressionDelta(
      s,
      {
        inventoryChanges: [
          { name: '聚气散', compartment: 'stackable', quantityDelta: 2, unit: '瓶' },
        ],
      },
      1,
    ).nextSession;
    expect(s.progression?.inventory.find((i) => i.name === '聚气散')?.quantity).toBe(2);

    // Turn 2: consume 2 pills -> removed cleanly; breakthrough to 炼气一层; transfer 星图卷轴 Lin -> protagonist
    const turn2Delta = parseProgressionSettlementJson(
      JSON.stringify({
        realmChange: '炼气一层',
        stageProgressSet: 15,
        addRealmPerks: ['引气入体'],
        upsertAbilities: [{ name: '长春功', category: '功法', proficiency: '熟练', effect: '稳固灵气' }],
        upsertConditions: [{ name: '轻度丹毒', severity: 'minor', effect: '短期再服丹效减半' }],
        inventoryChanges: [{ name: '聚气散', compartment: 'stackable', quantityDelta: -2 }],
        itemTransfers: [{ from: '林晚', to: 'protagonist', itemName: '星图卷轴', quantity: 1 }],
        companionUpdates: [{ name: '林晚', realm: '炼气二层', upsertAbilities: [{ name: '星象术', proficiency: '小成', effect: '测算吉凶' }] }],
        evidence: '一夜后气机贯通，踏入炼气一层。',
      }),
    );

    const applied = applyProgressionDelta(s, turn2Delta, 2);
    s = applied.nextSession;
    expect(s.progression?.currentRealm).toBe('炼气一层');
    expect(s.progression?.realmPerks).toEqual(['引气入体']);
    expect(s.progression?.inventory.some((i) => i.name === '聚气散')).toBe(false);
    // Atomic transfer: protagonist has 星图卷轴, Lin NO longer has it!
    expect(s.progression?.inventory.some((i) => i.name === '星图卷轴')).toBe(true);
    const lin = s.castDossiers!.find((c) => c.name === '林晚')!;
    expect(lin.notableItems?.some((i) => i.name === '星图卷轴')).toBe(false);
    expect(lin.realm).toBe('炼气二层');
    expect(lin.abilities?.some((a) => a.name === '星象术')).toBe(true);

    // Present companion prompt includes homomorphic growth; away companion omits it!
    const castBlock = formatCastDossierPromptBlock(s.castDossiers);
    expect(castBlock).toContain('炼气二层');
    expect(castBlock).toContain('星象术');

    // Idempotent Regenerate on Turn 2 restores Turn 2 snapshot first (zero double deduction!)
    const regen = applyProgressionDelta(s, { realmChange: '炼气一层（稳固）', stageProgressSet: 25 }, 2);
    expect(regen.nextSession.progression?.currentRealm).toBe('炼气一层（稳固）');
    expect(regen.nextSession.progression?.inventory.some((i) => i.name === '聚气散')).toBe(true);

    // Fork at Turn 1 rolls back Turn 2 completely
    const forked = sliceProgressionForFork(s, 1);
    expect(forked.progression?.currentRealm).toBe('尚未引气');
    expect(forked.progression?.inventory.find((i) => i.name === '聚气散')?.quantity).toBe(2);
    const forkedLin = forked.castDossiers!.find((c) => c.name === '林晚')!;
    expect(forkedLin.notableItems?.some((i) => i.name === '星图卷轴')).toBe(true);
    expect(forkedLin.realm).toBe('炼气一层');

    // Explicit rollback helper
    const rolled = rollbackProgressionForTurn(s, 2);
    expect(rolled.progression?.currentRealm).toBe('尚未引气');

    // Seclusion directive formatting + settlement prompt
    const skin = getProgressionSkin('xianxia');
    const draft = buildSeclusionDraftText(
      { durationLabel: '半月', focusGoal: '冲关筑基', advanceWorldTimeline: true, skinGenre: 'xianxia' },
      skin,
    );
    expect(draft).toContain('半月');
    expect(draft).toContain('冲关筑基');
    const secBlock = buildSeclusionActionPromptBlock({
      durationLabel: '半月',
      focusGoal: '冲关筑基',
      advanceWorldTimeline: true,
      skinGenre: 'xianxia',
    });
    expect(secBlock).toContain('世界同步演进');
    const msgs = buildProgressionSettlementMessages(s, 'm1');
    expect(msgs[0].content).toContain('itemTransfers');
  });

  it('infers xianxia for 《擒仙记》, extracts 凝神境 without false-matching everyday nouns, and hydrates legacy saves', () => {
    expect(
      resolveEffectiveWorldGenre({
        bookTitle: '《擒仙记》（1-16部）',
        excerpt: '算学馆外暮色微凉。',
      }),
    ).toBe('xianxia');

    // Extracts explicit realm from structured profile.realm OR free-text identity while ignoring non-realm nouns
    const pStructured = makeProfile();
    pStructured.realm = { id: 'r1', name: '凝神境', cost: 2, summary: '', promptRule: '' };
    expect(extractInitialRealmFromProfile(pStructured)).toBe('凝神境');

    const pFreeText = {
      ...makeProfile(),
      realm: null,
      worldGenre: '',
      identity: '身处环境复杂的秘境外围，携带下品物品，实则是凝神境初期散修',
      origin: '普通人家',
      background: '',
    };
    expect(extractInitialRealmFromProfile(pFreeText)).toBe('凝神境初期');

    // Legacy session missing `progression` auto-enables `full` + `xianxia` + `凝神境`
    const legacyNoProg: TheaterSession = {
      ...makeSession(),
      canon: {
        bookId: 'b_qinxian',
        bookTitle: '擒仙记',
        author: '垂杨紫陌',
        chapterIndex: 0,
        chapterTitle: '第一章',
        fraction: 0.01,
        excerpt: '皇城外细雨微凉。',
      },
      protagonistProfile: pFreeText,
      progression: undefined,
    };
    const hydrated = hydrateSessionProgression(legacyNoProg);
    expect(hydrated.mode).toBe('full');
    expect(hydrated.genreSkin).toBe('xianxia');
    expect(hydrated.currentRealm).toBe('凝神境初期');
    expect(hydrated.inventory.map((i) => i.name)).toEqual(['青玉简']);

    // Existing save stored with `'general'` & empty `currentRealm` upgrades cleanly without touching logs
    const legacyBlankRealm: TheaterSession = {
      ...legacyNoProg,
      progression: {
        ...createInitialProgressionState({ genre: 'general', mode: 'full' }),
        currentRealm: '',
        recentLogs: [],
      },
    };
    const upgraded = hydrateSessionProgression(legacyBlankRealm);
    expect(upgraded.genreSkin).toBe('xianxia');
    expect(upgraded.currentRealm).toBe('凝神境初期');
  });

  it('rejects 保护身后重 false realm extraction, heals legacy saves, and caps internal rollback snapshots', () => {
    const pBad = {
      ...makeProfile(),
      realm: null,
      worldGenre: 'mysterySuspense',
      identity: '大昌市七中在校学生',
      origin: '',
      background: '他只想保护身后重要之人。',
    };
    expect(extractInitialRealmFromProfile(pBad)).toBe('');

    const pGoodRank = {
      ...pBad,
      background: '曾是三品武夫，如今转修。',
    };
    expect(extractInitialRealmFromProfile(pGoodRank)).toBe('三品');

    const pGoodQi = {
      ...pBad,
      background: '实已炼气三层。',
    };
    expect(extractInitialRealmFromProfile(pGoodQi)).toBe('炼气三层');

    // Legacy save poisoned with `保护身后重` heals cleanly when no progression logs exist yet
    const poisoned: TheaterSession = {
      ...makeSession(),
      protagonistProfile: pBad,
      progression: {
        ...createInitialProgressionState({ genre: 'mysterySuspense', mode: 'full' }),
        currentRealm: '保护身后重',
        recentLogs: [],
      },
    };
    expect(hydrateSessionProgression(poisoned).currentRealm).toBe('');

    // Snapshots trim to MAX_PROGRESSION_ROLLBACK_SNAPSHOTS across 20 turns without losing logs or items
    let s = makeSession();
    for (let turn = 1; turn <= 20; turn += 1) {
      s = applyProgressionDelta(
        s,
        {
          stageProgressDelta: 1,
          inventoryChanges: [{ name: `符纸${turn}`, compartment: 'stash', quantityDelta: 1 }],
        },
        turn,
      ).nextSession;
    }
    expect(s.progression!.snapshots.length).toBe(MAX_PROGRESSION_ROLLBACK_SNAPSHOTS);
    expect(s.progression!.recentLogs.length).toBe(20);
    expect(s.progression!.inventory.length).toBe(21); // 1 keepsake + 20 stash items

    // Large ability list (>8) keeps full details for top 8 + concise index for the rest
    let manyAb = makeSession().progression!;
    manyAb = {
      ...manyAb,
      abilities: Array.from({ length: 11 }, (_, idx) => ({
        id: `ab_${idx}`,
        name: `秘法${idx + 1}式`,
        category: '功法',
        proficiency: idx === 10 ? ('perfected' as const) : ('novice' as const),
        effect: `独有效用描述${idx + 1}`,
      })),
    };
    const abPrompt = formatProgressionPromptBlock(manyAb, { queryText: '准备施展秘法11式' });
    expect(abPrompt).toContain('秘法11式');
    expect(abPrompt).toContain('独有效用描述11');
    expect(abPrompt).toContain('其余已习得：');
  });

  it('projects cast dossiers with Hot/Warm/Cold tiers, budgets hearingLog, sorts deterministically, and compacts timeline', () => {
    const mk = (overrides: Partial<CastDossier>): CastDossier => ({
      id: 'c_default',
      name: '默认',
      aliases: [],
      roleTag: '同门',
      origin: 'story',
      lifeStatus: 'alive',
      presence: 'present',
      appearance: { hair: '', eyes: '', face: '', build: '', outfit: '青袍', props: '', locked: false },
      bio: '很长的生平背景XYZ',
      knownFacts: [],
      relationships: [],
      updatedAt: 100,
      ...overrides,
    });

    const presentSpeaker = mk({
      id: 'c_sp',
      name: '钟禾',
      presence: 'present',
      updatedAt: 10,
      hearingLog: Array.from({ length: 10 }, (_, i) => ({
        id: `h_${i}`,
        actNumber: i + 1,
        source: 'witnessed' as const,
        fact: i === 0 ? '极早期密室钥匙线索' : `日常所闻${i + 1}`,
        createdAt: i + 1,
      })),
    });
    const presentOther = mk({ id: 'c_p2', name: '张伟', presence: 'present', updatedAt: 50 });
    const awayChar = mk({ id: 'c_away', name: '林晚', presence: 'away', bio: '离场完整背景不可全量出现', favorabilityImpression: '可靠师兄' });
    const longAbsentChar = mk({ id: 'c_cold', name: '赵元', aliases: ['枪修赵元'], presence: 'longAbsent', bio: '长期未见完整背景ABC' });
    const deceasedChar = mk({ id: 'c_dead', name: '老周', lifeStatus: 'deceased', presence: 'away', bio: '已故人物背景' });

    const allCast = [deceasedChar, longAbsentChar, awayChar, presentOther, presentSpeaker];
    const sorted = sortCastForDisplay(allCast, 'c_sp');
    expect(sorted.map((c) => c.id)).toEqual(['c_sp', 'c_p2', 'c_away', 'c_cold', 'c_dead']);

    // Unmentioned offstage cast stay Warm/Cold; hearingLog keeps latest 6 + keyword match
    const block = formatCastDossierPromptBlock(allCast, 'roleplay', {
      queryText: '我们聊聊密室钥匙吧',
      activeSpeakerCastId: 'c_sp',
    });
    expect(block).toContain('很长的生平背景XYZ'); // present speaker full
    expect(block).toContain('极早期密室钥匙线索'); // keyword-matched old hearing entry woken!
    expect(block).toContain('另归档 3 条更早所闻');
    expect(block).toContain('暂未在场人物（简档');
    expect(block).toContain('林晚');
    expect(block).not.toContain('离场完整背景不可全量出现');
    expect(block).toContain('长期未见人物（暂不在场，重逢或提及时唤醒完整档案）：赵元');
    expect(block).not.toContain('长期未见完整背景ABC');
    expect(block).toContain('已确认离世角色（严禁复活或再度现身）：老周');

    // Mentioning longAbsent character by alias wakes full dossier instantly!
    const woken = formatCastDossierPromptBlock(allCast, 'roleplay', {
      queryText: '刚才听说枪修赵元回院了',
    });
    expect(woken).toContain('长期未见完整背景ABC');

    // Timeline compacts >8 alteredCauses while preserving keyword-matched early item
    const div = createDefaultDivergenceProfile(0, '第一章');
    div.alteredCauses = Array.from({ length: 12 }, (_, i) =>
      i === 0 ? '早期截获青铜匣线索' : `因果改写事件编号${i + 1}`,
    );
    const tlBlock = buildCanonTimelinePromptBlock(div, { queryText: '打开青铜匣看看' });
    expect(tlBlock).toContain('早期截获青铜匣线索');
    expect(tlBlock).toContain('因果改写事件编号12');
    expect(tlBlock).toContain('另归档 3 条早期记录，继续生效');
  });
});
