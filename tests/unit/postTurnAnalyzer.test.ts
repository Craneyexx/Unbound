import { describe, expect, it } from 'vitest';
import {
  applyUnifiedPostTurnResult,
  buildUnifiedPostTurnMessages,
  findTurnsNeedingSpeakerTags,
  parseUnifiedPostTurnJson,
} from '../../src/core/theater/postTurnAnalyzer.js';
import type { TheaterSession } from '../../src/core/theater/sessionStore.js';
import type { ChatTurnMessage } from '../../src/core/tavern/chatJsonl.js';

function makeSession(messages: ChatTurnMessage[]): TheaterSession {
  return {
    id: 's_test',
    title: '测试剧场',
    userName: '月',
    characterName: '叙事者',
    persona: '',
    presetId: 'unbound-default',
    characterCardId: null,
    worldBookPolicy: 'all',
    enabledWorldBookIds: [],
    canon: null,
    castDossiers: [],
    messages,
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('3-in-1 Unified Post-Turn Auxiliary Analyzer', () => {
  it('piggybacks up to 1 preceding untagged assistant turn for zero-cost speaker recovery', () => {
    const session = makeSession([
      {
        id: 't_open',
        role: 'assistant',
        name: '《测试书》',
        content: '他低声说：“别去开门。”',
        swipes: ['他低声说：“别去开门。”'],
        swipeIndex: 0,
        isOpening: true,
        createdAt: 1,
      },
      {
        id: 't_u1',
        role: 'user',
        name: '月',
        content: '我靠向窗边',
        swipes: ['我靠向窗边'],
        swipeIndex: 0,
        createdAt: 2,
      },
      {
        id: 't_a1',
        role: 'assistant',
        name: '叙事者',
        content: '张伟压低声音道：“门好像自己开了。”',
        swipes: ['张伟压低声音道：“门好像自己开了。”'],
        swipeIndex: 0,
        createdAt: 3,
      },
    ]);

    const targets = findTurnsNeedingSpeakerTags(session, 't_a1', 2);
    expect(targets.map((t) => t.id)).toEqual(['t_open', 't_a1']);
  });

  it('builds ONE prompt containing only enabled sections', () => {
    const session = makeSession([
      {
        id: 't_open',
        role: 'assistant',
        name: '《神秘复苏》',
        content: '傍晚六点二十，高三七班教室里，杨间冷声说道：“别碰那部手机。”',
        swipes: ['傍晚六点二十，高三七班教室里，杨间冷声说道：“别碰那部手机。”'],
        swipeIndex: 0,
        isOpening: true,
        createdAt: 1,
      },
    ]);

    const built = buildUnifiedPostTurnMessages(session, {
      scope: { includeCast: true, includeChronicle: true, includeSpeakers: true },
      primaryTurnId: 't_open',
    });
    expect(built.speakerTargetTurnIds).toEqual(['t_open']);
    expect(built.messages[0].content).toContain('【cast】');
    expect(built.messages[0].content).toContain('【chronicle】');
    expect(built.messages[0].content).toContain('【dialogueSpeakers】');

    const speakersOnly = buildUnifiedPostTurnMessages(session, {
      scope: { includeCast: false, includeChronicle: false, includeSpeakers: true },
      primaryTurnId: 't_open',
    });
    expect(speakersOnly.messages[0].content).not.toContain('【cast】');
    expect(speakersOnly.messages[0].content).not.toContain('【chronicle】');
    expect(speakersOnly.messages[0].content).toContain('【dialogueSpeakers】');
  });

  it('atomically updates cast, continuity anchor (turnIndex 0 = 序幕), and dialogueSpeakers with fault isolation', () => {
    const session = makeSession([
      {
        id: 't_open',
        role: 'assistant',
        name: '《神秘复苏》',
        content: '傍晚六点二十，大昌市七中高三七班教室里。杨间冷声道：“别碰那部手机。”',
        swipes: ['傍晚六点二十，大昌市七中高三七班教室里。杨间冷声道：“别碰那部手机。”'],
        swipeIndex: 0,
        isOpening: true,
        createdAt: 1,
      },
    ]);

    const raw = JSON.stringify({
      cast: [
        {
          name: '杨间',
          importance: 'major',
          present: true,
          roleTag: '同班同学',
        },
      ],
      chronicle: {
        sceneTension: 'tense',
        stateAnchor: {
          currentTime: '傍晚六点二十',
          currentLocation: '大昌市七中高三七班',
          presentCharacters: ['月', '杨间'],
          keyItems: [],
        },
        continuityFacts: [
          {
            kind: 'establishedFact',
            subject: '教室',
            detail: '高三七班正在上晚自习前准备',
            evidence: '大昌市七中高三七班教室里',
          },
        ],
        semanticConflicts: [],
      },
      dialogueSpeakers: {
        t_open: [
          { quote: '“别碰那部手机。”', speaker: '杨间' },
          { quote: '“编造的台词。”', speaker: '幽灵' },
        ],
      },
    });

    const scope = { includeCast: true, includeChronicle: true, includeSpeakers: true };
    const parsed = parseUnifiedPostTurnJson(raw, session, ['t_open'], scope);
    const applied = applyUnifiedPostTurnResult(session, parsed, { scope, turnIndex: 0 });

    expect(applied.nextSession.castDossiers?.map((c) => c.name)).toContain('杨间');
    expect(applied.nextSession.continuityLedger?.stateAnchor.currentLocation).toBe(
      '大昌市七中高三七班',
    );
    expect(applied.nextSession.continuityLedger?.facts[0]?.turnSequence).toBe(0);
    expect(applied.nextSession.messages[0]?.dialogueSpeakers).toEqual([
      { quote: '“别碰那部手机。”', speaker: '杨间' },
    ]);
    expect(applied.speakersTaggedCount).toBe(1);
    expect(applied.sceneTension).toBe('tense');
    expect(applied.nextSession.lastSceneTension).toBe('tense');
    expect(applied.hasConflicts).toBe(false);
    expect(applied.compactSummaryMessage).toContain('幕后已整理');
    expect(applied.compactSummaryMessage).toContain('+1 人物');
    expect(applied.compactSummaryMessage).toContain('1 事实');
    expect(applied.compactSummaryMessage).toContain('1 句台词');
    expect(applied.compactSummaryMessage).not.toContain('AI 人物审阅完成');
  });

  it('isolates a malformed chronicle section without discarding valid cast or speaker tags', () => {
    const session = makeSession([
      {
        id: 't_1',
        role: 'assistant',
        name: '叙事者',
        content: '张伟压低声音说：“快跑！”',
        swipes: ['张伟压低声音说：“快跑！”'],
        swipeIndex: 0,
        createdAt: 1,
      },
    ]);
    const raw = JSON.stringify({
      cast: [{ name: '张伟', present: true, importance: 'major' }],
      chronicle: 'broken_not_an_object',
      dialogueSpeakers: {
        t_1: [{ quote: '“快跑！”', speaker: '张伟' }],
      },
    });
    const scope = { includeCast: true, includeChronicle: true, includeSpeakers: true };
    const parsed = parseUnifiedPostTurnJson(raw, session, ['t_1'], scope);
    const applied = applyUnifiedPostTurnResult(session, parsed, { scope, turnIndex: 1 });
    expect(applied.nextSession.castDossiers?.map((c) => c.name)).toContain('张伟');
    expect(applied.nextSession.messages[0]?.dialogueSpeakers).toEqual([
      { quote: '“快跑！”', speaker: '张伟' },
    ]);
  });

  it('passes anachronism candidates into chronicler prompt and records enriched timelineAnachronisms', () => {
    const session: TheaterSession = {
      ...makeSession([
        {
          id: 't_1',
          role: 'assistant',
          name: '叙事者',
          content: '张伟笑着说：“你家住观江小区离这儿可不近。”',
          swipes: ['张伟笑着说：“你家住观江小区离这儿可不近。”'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ]),
      canon: {
        bookId: 'b1',
        bookTitle: '神秘复苏',
        author: '佛前献花',
        chapterIndex: 0,
        chapterTitle: '第一章 晚自习',
        fraction: 0.02,
        excerpt: '高三七班晚自习。',
      },
    };
    const candidates = [
      {
        term: '观江小区',
        firstChapterIndex: 24,
        firstChapterTitle: '第二十五章 新据点',
        chapterLead: 24,
        firstContextSnippet: '杨间在郊外买地建成了观江小区',
      },
    ];
    const scope = { includeCast: false, includeChronicle: true, includeSpeakers: false };
    const built = buildUnifiedPostTurnMessages(session, {
      scope,
      primaryTurnId: 't_1',
      anachronismCandidates: candidates,
    });
    expect(built.messages[0].content).toContain('timelineAnachronisms');
    expect(built.messages[1].content).toContain('观江小区');

    const raw = JSON.stringify({
      chronicle: {
        sceneTension: 'calm',
        continuityFacts: [],
        semanticConflicts: [],
        timelineAnachronisms: [
          {
            term: '观江小区',
            reason: '观江小区是杨间后期才出资建造的安全屋住宅，开头高三时期尚不存在。',
            evidence: '你家住观江小区离这儿可不近',
            suggestedRedline: '当前阶段观江小区尚未建成，杨间仍住老家/普通住宅。',
          },
        ],
      },
    });
    const parsed = parseUnifiedPostTurnJson(raw, session, [], scope);
    const applied = applyUnifiedPostTurnResult(session, parsed, {
      scope,
      turnIndex: 1,
      anachronismCandidates: candidates,
    });
    expect(applied.hasAnachronisms).toBe(true);
    expect(applied.anachronismsDetected).toBe(1);
    expect(applied.compactSummaryMessage).toContain('1 处时间线超前');
    const saved = applied.nextSession.continuityLedger?.anachronisms ?? [];
    expect(saved).toHaveLength(1);
    expect(saved[0].chapterLead).toBe(24);
    expect(saved[0].firstChapterTitle).toBe('第二十五章 新据点');
  });
});
