import { describe, expect, it } from 'vitest';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  buildCanonHorizonPromptBlock,
  buildCanonIdentityGuardBlock,
  buildCanonMapCard,
  createDefaultDivergenceProfile,
} from '@core/theater/canonTimeline.js';
import { buildUnifiedPostTurnMessages } from '@core/theater/postTurnAnalyzer.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { extractUniqueParagraphSubject } from '@core/theater/proseChunker.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { changeTurn } from '@core/theater/stageActions.js';

function makeSession(overrides: Partial<TheaterSession> = {}): TheaterSession {
  return {
    id: 'sess_identity_test',
    title: '原著测试局',
    userName: '月',
    characterName: '叙事者',
    persona: '高中生',
    presetId: DEFAULT_UNBOUND_PRESET.id,
    characterCardId: null,
    enabledWorldBookIds: [],
    pureTavernMode: false,
    canon: {
      bookId: 'book_1',
      bookTitle: '测试长篇小说',
      author: '佚名',
      chapterIndex: 0,
      chapterTitle: '第一章 夜雾',
      fraction: 0.05,
      excerpt: '教室灯管微微闪烁，前排女生借了一块橡皮。',
    },
    messages: [
      {
        id: 't1',
        role: 'assistant',
        name: '叙事者',
        content: '她轻声说：“谢谢啦。”',
        swipes: ['她轻声说：“谢谢啦。”', '另一个候选：“你是谁？”'],
        swipeIndex: 0,
        dialogueSpeakers: [{ quote: '谢谢啦。', speaker: '前排女生' }],
        createdAt: 1,
      },
    ],
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('Canon identity guardrails & living sandbox alignment', () => {
  it('injects canon identity guard block for book-backed stories and omits it in pureTavernMode', () => {
    const canonPrompt = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      canon: {
        bookId: 'b1',
        bookTitle: '神秘复苏',
        author: '佛前献花',
        chapterIndex: 0,
        chapterTitle: '第一章',
        fraction: 0.01,
        excerpt: '教室外夜风微凉。',
      },
      worldBooks: [],
      regexScripts: [],
      history: [{ id: 'u1', role: 'user', name: '月', content: '递出橡皮', swipes: ['递出橡皮'], swipeIndex: 0, createdAt: 1 }],
      userName: '月',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const canonText = canonPrompt.messages.map((m) => m.content).join('\n');
    expect(canonText).toContain('【原著人物与时间线阶段纪律（最高优先级）');
    expect(canonText).toContain('严禁篡改原著身份或强行空降');
    expect(canonText).toContain('原著未揭名人物');
    expect(canonText).toContain('纯原创人物');
    expect(canonText).toContain('完全允许自由命名');
    expect(canonText).toContain('严禁把原著其他已有角色的真名张冠李戴');
    expect(canonText).toContain('严禁后期状态前移');
    expect(canonText).toContain('同一人物称呼前后一致');

    const purePrompt = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      pureTavernMode: true,
      canon: {
        bookId: 'b1',
        bookTitle: '神秘复苏',
        author: '佛前献花',
        chapterIndex: 0,
        chapterTitle: '第一章',
        fraction: 0.01,
        excerpt: '教室外夜风微凉。',
      },
      worldBooks: [],
      regexScripts: [],
      history: [{ id: 'u1', role: 'user', name: '月', content: '递出橡皮', swipes: ['递出橡皮'], swipeIndex: 0, createdAt: 1 }],
      userName: '月',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const pureText = purePrompt.messages.map((m) => m.content).join('\n');
    expect(pureText).not.toContain('【原著人物身份与登场纪律');
  });

  it('restores YueJing true-name preservation and anti-classmate-insertion constraints in horizon & map card', () => {
    const profile = createDefaultDivergenceProfile(0, '第一章');
    const horizonBlock = buildCanonHorizonPromptBlock({
      window: {
        chapterIndex: 0,
        totalChapters: 10,
        segmentIndex: 0,
        totalSegments: 2,
        chapterTitle: '第一章',
        currentExcerpt: '前排有位扎马尾的女生转过头来。',
        upcomingExcerpt: '',
        nearbyChapterTitles: ['第一章', '第二章'],
        spoilerGuarded: true,
      },
      profile,
      tone: 'background',
    });
    expect(horizonBlock).toContain('保持原著真名、身份关系、外貌、性格、执念与秘密');
    expect(horizonBlock).toContain('切勿凭空另造姓名');
    expect(horizonBlock).toContain('纯原创人物');
    expect(horizonBlock).toContain('被玩家追问姓名的龙套');
    expect(horizonBlock).toContain('5. 原著身份与时空边界');

    const mapCard = buildCanonMapCard({
      bookTitle: '示例书',
      deconstruction: {
        worldGenre: 'mysterySuspense',
        worldSummary: '灵异都市世界观',
        powerSystem: '未知法则',
        ageSuggestions: [],
        races: [],
        origins: [],
        canonRoles: ['角色甲', '角色乙'],
        realmOptions: [],
        keepsakes: [],
        exclusiveTraits: [],
        worldBookDrafts: [],
      },
      knownCastNames: [],
      nearbyChapterTitles: ['第一章'],
    });
    expect(mapCard).toContain('严禁改写身份强行塞进当前场景充当同学或路人');
    expect(buildCanonIdentityGuardBlock('示例书')).toContain('《示例书》');
  });

  it('adds YueJing unrevealed-name guard and self-correction speaker rule to unified post-turn analyzer', () => {
    const session = makeSession();
    const { messages } = buildUnifiedPostTurnMessages(session, {
      scope: { includeCast: true, includeChronicle: false, includeSpeakers: true },
      primaryTurnId: 't1',
    });
    const sys = messages[0].content;
    expect(sys).toContain('严禁凭外部原著记忆提前把未揭示的原著真名写入 name 或 aliases');
    expect(sys).toContain('不得拆成两个重复档案');
    expect(sys).toContain('不得套用旧候选的错位名字');
  });
});

describe('Per-swipe dialogueSpeakers isolation & local proseChunker accuracy', () => {
  it('saves and restores dialogueSpeakers per swipe and clears stale tags on append/edit', () => {
    const s0 = makeSession();
    const s1 = changeTurn(s0, 't1', { swipe: 1 });
    expect(s1.messages[0].swipeIndex).toBe(1);
    expect(s1.messages[0].dialogueSpeakers).toBeUndefined();

    const s1Tagged = {
      ...s1,
      messages: [{ ...s1.messages[0], dialogueSpeakers: [{ quote: '你是谁？', speaker: '陌生人' }] }],
    };
    const backTo0 = changeTurn(s1Tagged, 't1', { swipe: 0 });
    expect(backTo0.messages[0].dialogueSpeakers).toEqual([{ quote: '谢谢啦。', speaker: '前排女生' }]);

    const appended = changeTurn(backTo0, 't1', { append: '新生成的回应：“再见。”' });
    expect(appended.messages[0].swipeIndex).toBe(2);
    expect(appended.messages[0].dialogueSpeakers).toBeUndefined();

    const edited = changeTurn(backTo0, 't1', { edit: '人工修改：“你好。”' });
    expect(edited.messages[0].dialogueSpeakers).toBeUndefined();
  });

  it('rejects time/environment words like 子时 and 三更 as speakers', () => {
    expect(extractUniqueParagraphSubject('子时刚过，长街尽头的雾气便贴着石板蔓延开来。', [])).toBeNull();
    expect(extractUniqueParagraphSubject('三更细雨敲打窗棂，夜风吹灭了桌上的油灯。', [])).toBeNull();
  });

  it('detects explicit 名叫X introductions before X enters castDossiers', () => {
    const subj = extractUniqueParagraphSubject(
      '前排那位扎着高马尾的女生名叫江艳，她轻轻抬起头来。',
      [{ name: '张伟', id: 'c1' }],
    );
    expect(subj?.name).toBe('江艳');
  });

  it('prefers the final pivoted name when narrator self-corrects mid-sentence', () => {
    const subj = extractUniqueParagraphSubject(
      '前排那位扎着高马尾的女生名叫江艳——不过这个时候她还是普通同学，或者说，前排这位女生是林小雨。她捏着涂改液微笑。',
      [
        { name: '江艳', id: 'c_jy' },
        { name: '林小雨', id: 'c_lxy' },
      ],
    );
    expect(subj?.name).toBe('林小雨');
  });
});
