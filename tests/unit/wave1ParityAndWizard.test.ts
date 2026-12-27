import { describe, expect, it } from 'vitest';
import {
  buildOpeningGenerationMessages,
  compassAxisBiasRatio,
  createBalancedAttributes,
  createDefaultPersonalityCompass,
  formatCompassAnchorLines,
  formatProtagonistPromptBlock,
  normalizeCompassToSliderScore,
  parseOpeningWithDossier,
  upgradeLegacyCompassToPercent,
  type ProtagonistBuildProfile,
} from '../../src/core/theater/characterBuild.js';
import {
  countNarrativeActs,
  getNarrativeActNumber,
  isOpeningTurn,
} from '../../src/core/theater/actNumbering.js';
import {
  buildSpeakerAttributionMessages,
  matchAiSpeakerForQuote,
  parseSpeakerAttributionJson,
} from '../../src/core/theater/speakerAttribution.js';
import {
  parseChatJsonl,
  serializeChatJsonl,
  type ChatTurnMessage,
} from '../../src/core/tavern/chatJsonl.js';
import { DEFAULT_UNBOUND_PRESET } from '../../src/core/tavern/preset.js';
import { assembleTheaterPrompt } from '../../src/core/theater/promptAssembler.js';
import {
  cloneCastListForFork,
  createCastDossier,
  formatCastDossierPromptBlock,
} from '../../src/core/theater/castDossier.js';
import {
  findUnportraitedCastQueue,
  formatCinemaLocationText,
  withCinemaLocation,
  DEFAULT_CINEMA_CONFIG,
} from '../../src/core/theater/cinemaDirector.js';
import { normalizeTavernCompatPreferences } from '../../src/core/theater/appPreferences.js';

function makeTurn(id: string, role: 'user' | 'assistant', content: string, hiddenFromAi = false): ChatTurnMessage {
  return {
    id,
    role,
    name: role === 'user' ? '沈惊蛰' : '叙事者',
    content,
    swipes: [content],
    swipeIndex: 0,
    createdAt: Date.now(),
    ...(hiddenFromAi ? { hiddenFromAi: true } : {}),
  };
}

describe('Wave 1 · Character Opening Dossier & Preset Style Reference', () => {
  it('parses optional <dossier> tag cleanly and strips <think> blocks', () => {
    const raw =
      '<think>内部思考不该泄漏</think>\n<dossier>青衫旧伞，眉眼冷淡，常独行于雨夜廊下。</dossier>\n\n雨丝斜斜打在青石板上，第一幕由此落笔。';
    const parsed = parseOpeningWithDossier(raw);
    expect(parsed.polishedDossier).toBe('青衫旧伞，眉眼冷淡，常独行于雨夜廊下。');
    expect(parsed.opening).toBe('雨丝斜斜打在青石板上，第一幕由此落笔。');
  });

  it('returns null polishedDossier when tag is absent', () => {
    const parsed = parseOpeningWithDossier('纯正文序幕，没有小传标签。');
    expect(parsed.polishedDossier).toBeNull();
    expect(parsed.opening).toBe('纯正文序幕，没有小传标签。');
  });

  it('injects polishedDossier and entryHook into protagonist prompt block and opening messages', () => {
    const profile: ProtagonistBuildProfile = {
      roleKind: 'original',
      name: '沈惊蛰',
      gender: '男',
      age: '19',
      appearanceNote: '青衫旧伞',
      initialRelationship: '同门故旧',
      worldGenre: 'xianxia',
      race: '人族',
      origin: '边城散修',
      identity: '外门弟子',
      personalityNote: '',
      background: '',
      entryHook: '在苍梧偏峰随师长修行，三年内剑榜留名',
      polishedDossier: '面容清俊却总敛着笑意，袖口常藏一枚旧铜铃。',
      difficulty: 'normal',
      attributes: createBalancedAttributes(),
      realm: null,
      pickedTraits: [],
      rolledTraits: [],
      pickedKeepsakes: [],
      rolledKeepsakes: [],
      rollTicketsSpent: 0,
      misfortuneCompensation: 0,
      personalityCompass: createDefaultPersonalityCompass(),
      companion: null,
    };

    const block = formatProtagonistPromptBlock(profile);
    expect(block).toContain('入局契机：在苍梧偏峰随师长修行');
    expect(block).toContain('人物小传润色：面容清俊却总敛着笑意');

    const msgs = buildOpeningGenerationMessages({
      bookTitle: '苍梧录',
      chapterTitle: '第1章 雨夜',
      excerpt: '檐角雨声滴落。',
      profile,
      styleReference: '古风冷峻白描，多写器物与留白。',
      includeDossier: true,
    });
    expect(msgs[0].content).toContain('<dossier>');
    expect(msgs[1].content).toContain('古风冷峻白描');
  });
});

describe('Wave 1 · Per-Turn Hidden From AI & Explicit Context Token Budget', () => {
  it('round-trips hiddenFromAi flag through standard SillyTavern JSONL export/import', () => {
    const serialized = serializeChatJsonl({
      userName: '沈惊蛰',
      characterName: '叙事者',
      variables: {},
      messages: [
        makeTurn('t1', 'assistant', '第一幕可见内容'),
        makeTurn('t2', 'user', '这一句只留给我自己看', true),
      ],
    });
    const parsed = parseChatJsonl(serialized);
    expect(parsed.messages[0].hiddenFromAi).toBeUndefined();
    expect(parsed.messages[1].hiddenFromAi).toBe(true);
  });

  it('omits hiddenFromAi turns from outgoing prompt assembly and counts them', () => {
    const res = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      history: [
        makeTurn('t1', 'assistant', '第一幕：山门初开'),
        makeTurn('t2', 'user', '秘密草稿备注XYZ123', true),
        makeTurn('t3', 'assistant', '第二幕：雨声渐急'),
      ],
      worldBooks: [],
      regexScripts: [],
      userName: '沈惊蛰',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const joined = res.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('第一幕：山门初开');
    expect(joined).toContain('第二幕：雨声渐急');
    expect(joined).not.toContain('秘密草稿备注XYZ123');
    expect(res.hiddenHistoryCount).toBe(1);
  });

  it('keeps unlimited context by default and trims oldest history first when budget is set', () => {
    const prefsUnlimited = normalizeTavernCompatPreferences({ contextTokenBudget: null });
    expect(prefsUnlimited.contextTokenBudget).toBeNull();
    const prefsCustom = normalizeTavernCompatPreferences({ contextTokenBudget: 250000 });
    expect(prefsCustom.contextTokenBudget).toBe(250000);

    const longA = '旧往事'.repeat(240);
    const longB = '近期对话'.repeat(240);
    const latest = '最新一轮行动：我推开了青铜古门。';
    const history = [
      makeTurn('m1', 'assistant', longA),
      makeTurn('m2', 'user', longB),
      makeTurn('m3', 'assistant', latest),
    ];

    const unlimited = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      history,
      worldBooks: [],
      regexScripts: [],
      userName: '沈惊蛰',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
      contextTokenBudget: null,
    });
    expect(unlimited.trimmedHistoryCount).toBe(0);
    expect(unlimited.messages.map((m) => m.content).join('\n')).toContain('旧往事');

    const budgeted = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      history,
      worldBooks: [],
      regexScripts: [],
      userName: '沈惊蛰',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
      contextTokenBudget: 600,
    });
    const out = budgeted.messages.map((m) => m.content).join('\n');
    expect(budgeted.trimmedHistoryCount).toBeGreaterThanOrEqual(1);
    expect(out).not.toContain('旧往事');
    expect(out).toContain('最新一轮行动：我推开了青铜古门。');
  });
});

describe('Wave 1 · Cast Per-Act Hearing Log & Knowledge Boundary', () => {
  it('formats hearingLog into anti-omniscience prompt block and clones cleanly for forks', () => {
    const base = createCastDossier({
      name: '林素衣',
      roleTag: '同行剑修',
      knowledgeBoundary: '尚不知主角来自异世',
    });
    base.hearingLog = [
      {
        id: 'h1',
        actNumber: 2,
        source: 'witnessed',
        fact: '亲眼看见山门石碑裂开',
        createdAt: 1,
      },
      {
        id: 'h2',
        actNumber: 3,
        source: 'told',
        fact: '听掌柜提起西渡口有人失踪',
        createdAt: 2,
      },
    ];
    const cloned = cloneCastListForFork([base]);
    expect(cloned[0].hearingLog).toHaveLength(2);
    expect(cloned[0].hearingLog).not.toBe(base.hearingLog);

    const prompt = formatCastDossierPromptBlock(cloned, 'roleplay');
    expect(prompt).toContain('所闻与获知渠道：第2幕·亲历：亲眼看见山门石碑裂开；第3幕·听闻：听掌柜提起西渡口有人失踪');
    expect(prompt).toContain('知情边界：尚不知主角来自异世');
  });

  it('omits cast hearing block completely in pureTavernMode', () => {
    const person = createCastDossier({ name: '林素衣' });
    person.hearingLog = [
      { id: 'h1', actNumber: 1, source: 'witnessed', fact: '绝密线索XYZ', createdAt: 1 },
    ];
    const res = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      pureTavernMode: true,
      castDossiers: [person],
      history: [makeTurn('u1', 'user', '你好')],
      worldBooks: [],
      regexScripts: [],
      userName: '你',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    expect(res.messages.map((m) => m.content).join('\n')).not.toContain('绝密线索XYZ');
  });
});

describe('Wave 1 · Director Location Archive & Manual Portrait Queue', () => {
  it('formats enriched CinemaLocation metadata cleanly', () => {
    const cfg = withCinemaLocation(DEFAULT_CINEMA_CONFIG, '木栈桥与旧灯笼', {
      name: '西渡口',
      atmosphere: '冷雨暖灯',
      pinned: true,
    });
    const loc = cfg.locations?.[0]!;
    expect(loc.pinned).toBe(true);
    expect(formatCinemaLocationText(loc)).toBe('西渡口，木栈桥与旧灯笼，光影氛围：冷雨暖灯');
  });

  it('lists alive unportraited cast present-first and respects dismissal & existing portraits', () => {
    const pAway = { ...createCastDossier({ name: '远行客', presence: 'away' }), id: 'c_away' };
    const pPresent = { ...createCastDossier({ name: '林晚', presence: 'present' }), id: 'c_present' };
    const pDone = {
      ...createCastDossier({ name: '已定妆', presence: 'present' }),
      id: 'c_done',
      portraitFilePath: 'cinema/s/p.jpg',
    };
    const pDead = {
      ...createCastDossier({ name: '亡者', presence: 'away' }),
      id: 'c_dead',
      lifeStatus: 'deceased' as const,
    };
    const queue = findUnportraitedCastQueue([pAway, pPresent, pDone, pDead], [], ['c_away']);
    expect(queue.map((c) => c.id)).toEqual(['c_present']);
  });
});

describe('Wave 1 · Continuous Numeric Personality Compass (-100..+100)', () => {
  it('normalizes legacy detent values (-2..2) and clamps continuous scores (-100..100)', () => {
    expect(normalizeCompassToSliderScore(0)).toBe(0);
    expect(normalizeCompassToSliderScore(-2)).toBe(-85);
    expect(normalizeCompassToSliderScore(-1)).toBe(-45);
    expect(normalizeCompassToSliderScore(1)).toBe(45);
    expect(normalizeCompassToSliderScore(2)).toBe(85);
    expect(normalizeCompassToSliderScore(78)).toBe(78);
    expect(normalizeCompassToSliderScore(-140)).toBe(-100);
    expect(normalizeCompassToSliderScore(140)).toBe(100);
    expect(compassAxisBiasRatio(50)).toBeCloseTo(0.5);
    expect(compassAxisBiasRatio(-2)).toBeCloseTo(-0.85);
  });

  it('formats both continuous numeric anchors and legacy detent values accurately', () => {
    const legacy = { ...createDefaultPersonalityCompass(), scale: undefined };
    legacy.axes.speechTone = { enabled: true, value: 2 };
    legacy.axes.conflictMethod = { enabled: true, value: -1 };
    expect(formatCompassAnchorLines(legacy)).toEqual([
      '嘴欠逗趣（极强）',
      '圆融周旋（偏重）',
    ]);
    const upgraded = upgradeLegacyCompassToPercent(legacy);
    expect(upgraded.scale).toBe('percent');
    expect(upgraded.axes.speechTone.value).toBe(85);
    expect(upgraded.axes.conflictMethod.value).toBe(-45);

    // Regression: dragging a percent-scale compass across -2, -1, 0, 1, 2 must NEVER jump to ±45/±85!
    const nearZero = createDefaultPersonalityCompass();
    nearZero.axes.speechTone = { enabled: true, value: 1 };
    nearZero.axes.socialBias = { enabled: true, value: 2 };
    nearZero.axes.romanceStance = { enabled: true, value: -1 };
    nearZero.axes.conflictMethod = { enabled: true, value: -2 };
    expect(normalizeCompassToSliderScore(1, 'percent')).toBe(1);
    expect(normalizeCompassToSliderScore(-2, 'percent')).toBe(-2);
    expect(formatCompassAnchorLines(nearZero)).toEqual([]);

    const continuous = createDefaultPersonalityCompass();
    continuous.axes.speechTone = { enabled: true, value: 88 };
    continuous.axes.socialBias = { enabled: true, value: -45 };
    continuous.axes.romanceStance = { enabled: true, value: -15 };
    continuous.axes.conflictMethod = { enabled: true, value: 5 };
    continuous.axes.emotionalMask = { enabled: true, value: 20 };
    continuous.axes.ambitionPace = { enabled: true, value: -92 };
    expect(formatCompassAnchorLines(continuous)).toEqual([
      '嘴欠逗趣（极强 · 88）',
      '一视同仁（偏重 · 45）',
      '清心寡欲（微倾 · 15）',
      '率性张扬（微倾 · 20）',
      '懒散乐子（极强 · 92）',
    ]);
  });
});

describe('Wave 1 · Opening Prologue Numbering & AI Speaker Attribution', () => {
  it('labels opening prologue as 序幕 and starts 第 1 幕 on the first reply', () => {
    const msgs: ChatTurnMessage[] = [
      { ...makeTurn('msg_1_opening', 'assistant', '序幕内容'), isOpening: true },
      makeTurn('msg_2_user', 'user', '我推开门'),
      makeTurn('msg_3_ai', 'assistant', '第一幕正式开始'),
    ];
    expect(isOpeningTurn(msgs[0], 0)).toBe(true);
    expect(getNarrativeActNumber(msgs, 0)).toBeNull();
    expect(getNarrativeActNumber(msgs, 1)).toBeNull();
    expect(getNarrativeActNumber(msgs, 2)).toBe(1);
    expect(countNarrativeActs(msgs)).toBe(1);
  });

  it('builds attribution prompt, validates JSON quotes against prose, and matches tags safely', () => {
    const prose = '他转过身说道：“别去开门。”前排女生轻声道：“谢谢你。”';
    const msgs = buildSpeakerAttributionMessages({
      prose,
      knownCastNames: ['杨间'],
      protagonistName: '月',
    });
    expect(msgs[1].content).toContain('杨间');

    const raw =
      '```json\n[{"quote":"“别去开门。”","speaker":"杨间"},{"quote":"“谢谢你。”","speaker":"前排女生"},{"quote":"“不存在的台词”","speaker":"幽灵"},{"quote":"“别去开门。”","speaker":"他"}]\n```';
    const tags = parseSpeakerAttributionJson(raw, prose);
    expect(tags).toEqual([
      { quote: '“别去开门。”', speaker: '杨间' },
      { quote: '“谢谢你。”', speaker: '前排女生' },
    ]);
    expect(matchAiSpeakerForQuote('“别去开门。”', tags)).toBe('杨间');
    expect(matchAiSpeakerForQuote('“谢谢你。”', tags)).toBe('前排女生');
    expect(matchAiSpeakerForQuote('“另一句。”', tags)).toBeNull();
  });
});
