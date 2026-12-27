import { describe, expect, it } from 'vitest';
import {
  applyManualStateAnchorEdit,
  buildContinuityPromptBlock,
  createEmptyContinuityLedger,
  dismissTimelineAnachronism,
  mergeContinuityDelta,
  partitionContinuityFacts,
  promoteAnachronismToRedline,
  recordTimelineAnachronisms,
  resolveContinuityContradiction,
  sliceContinuityLedgerForFork,
  upsertContinuityFact,
} from '@core/theater/continuityLedger.js';
import {
  buildCanonHorizonPromptBlock,
  buildCanonMapCard,
  buildCanonTimelinePromptBlock,
  computeEffectiveHorizonTone,
  computeHorizonAdvanceDecision,
  createDefaultDivergenceProfile,
  isActiveExplorationAction,
  mergeOffstageThreads,
  normalizeCanonEventStatus,
  recordAlteredCauses,
  STORY_PLAYER_AGENCY_HINTS,
  STORY_PLAYER_AGENCY_LABELS,
} from '@core/theater/canonTimeline.js';
import {
  applyStoryChroniclerResult,
  buildStoryChroniclerMessages,
  formatStoryChroniclerSummary,
  parseStoryChroniclerJson,
} from '@core/theater/storyChronicler.js';
import { inferStoryWorldMotif } from '@core/theater/storyVisualTheme.js';
import {
  applyLayeredVisualConsistency,
  inferWorldVisualGenre,
  type CharacterVisualSheet,
} from '@core/theater/visualConsistency.js';
import {
  combineTurnThoughtView,
  extractPresetThoughtPanels,
  extractThoughtAndProse,
  parseProseInlineSpans,
  stripInlineThoughtTags,
} from '@core/theater/thoughtPanelParser.js';
import { forkSessionAtTurn } from '@core/theater/branchGraph.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { visibleText } from '@core/theater/stageActions.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { REGEX_PLACEMENT, type TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function makeBaseSession(): TheaterSession {
  const now = Date.now();
  return {
    id: 'sess_7d_root',
    title: '雨夜旧港',
    userName: '顾沉',
    characterName: '林晚',
    persona: '',
    presetId: DEFAULT_UNBOUND_PRESET.id,
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: {
      bookId: 'book_1',
      bookTitle: '旧港秘录',
      author: '佚名',
      chapterIndex: 1,
      chapterTitle: '第二章 渡口夜雨',
      excerpt: '渡口灯火昏黄，陈掌柜暗中联系城南快马。',
      fraction: 0.4,
    },
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        name: '林晚',
        content: '第一幕：雨落茶楼。',
        swipes: ['第一幕：雨落茶楼。'],
        swipeIndex: 0,
        createdAt: now - 3000,
      },
      {
        id: 'm2',
        role: 'user',
        name: '顾沉',
        content: '我摔碎了青铜古镜。',
        swipes: ['我摔碎了青铜古镜。'],
        swipeIndex: 0,
        createdAt: now - 2000,
      },
      {
        id: 'm3',
        role: 'assistant',
        name: '林晚',
        content: '第三幕：镜片散落满地。',
        swipes: ['第三幕：镜片散落满地。'],
        swipeIndex: 0,
        createdAt: now - 1000,
      },
    ],
    localVars: {},
    createdAt: now - 3000,
    updatedAt: now,
  };
}

describe('Stage 7D · Continuity Ledger, Canon Timeline Sandbox & Thought Stream Refinement', () => {
  it('detects contradictions against locked, causal, and irreversible facts and supports explicit arbitration', () => {
    let ledger = createEmptyContinuityLedger();
    ledger = upsertContinuityFact(ledger, {
      kind: 'establishedFact',
      subject: '青铜古镜',
      detail: '已在城西渡口彻底碎裂（不可逆）',
      locked: true,
      turnSequence: 2,
      effectiveTurnIndex: 2,
    });
    ledger = upsertContinuityFact(ledger, {
      kind: 'causalAttribution',
      subject: '渡口失火真相',
      detail: '是陈掌柜暗中纵火销毁账本，并非意外',
      locked: false,
      turnSequence: 2,
      effectiveTurnIndex: 2,
    });

    // Automatic conflicting updates must be intercepted instead of silently overwriting
    const report = mergeContinuityDelta(
      ledger,
      {
        effectiveTurnIndex: 4,
        facts: [
          {
            kind: 'establishedFact',
            subject: '青铜古镜',
            detail: '完好无损地挂在茶楼墙上',
            locked: false,
            turnSequence: 4,
          },
          {
            kind: 'causalAttribution',
            subject: '渡口失火真相',
            detail: '只是雷雨劈断灯笼引发的意外',
            locked: false,
            turnSequence: 4,
          },
        ],
      },
      4,
    );

    expect(report.addedContradictions).toHaveLength(2);
    expect(report.ledger.contradictions).toHaveLength(2);
    expect(report.ledger.facts.find((f) => f.subject === '青铜古镜')?.detail).toContain('彻底碎裂');
    expect(report.ledger.facts.find((f) => f.subject === '渡口失火真相')?.detail).toContain('陈掌柜');

    // Keep existing on first conflict, accept candidate on second conflict
    let resolved = resolveContinuityContradiction(
      report.ledger,
      report.addedContradictions[0].id,
      'keep-existing',
    );
    expect(resolved.facts.find((f) => f.subject === '青铜古镜')?.detail).toContain('彻底碎裂');

    resolved = resolveContinuityContradiction(
      resolved,
      report.addedContradictions[1].id,
      'accept-candidate',
    );
    expect(resolved.contradictions).toHaveLength(0);
    expect(resolved.facts.find((f) => f.subject === '渡口失火真相')?.detail).toContain('意外');
    expect(resolved.facts.find((f) => f.subject === '渡口失火真相')?.locked).toBe(true);
  });

  it('protects manually edited State Anchor fields from auto-overwrite and filters background props', () => {
    let ledger = createEmptyContinuityLedger();
    ledger = applyManualStateAnchorEdit(ledger, 2, {
      currentTime: '三更雨夜',
      currentLocation: '旧港茶楼二层',
      presentCharacters: ['林晚', '沈青'],
      keyItems: ['铜钥匙'],
    });
    expect(ledger.stateAnchor.manuallyEditedFields).toContain('currentLocation');
    expect(ledger.stateAnchor.visitedLocations).toEqual(['旧港茶楼二层']);

    // Auto delta tries to overwrite location & inject background prop "茶杯"
    const merged = mergeContinuityDelta(
      ledger,
      {
        effectiveTurnIndex: 3,
        currentLocation: '城门官道',
        keyItems: ['茶杯', '木桌', '染血密笺'],
      },
      3,
    );
    expect(merged.ledger.stateAnchor.currentLocation).toBe('旧港茶楼二层');
    expect(merged.ledger.stateAnchor.keyItems).toEqual(['铜钥匙']);

    // Release manual lock on keyItems -> automatic merge filters out 茶杯/木桌 and keeps 染血密笺
    const unlocked = {
      ...merged.ledger,
      stateAnchor: {
        ...merged.ledger.stateAnchor,
        manuallyEditedFields: merged.ledger.stateAnchor.manuallyEditedFields.filter(
          (f) => f !== 'keyItems',
        ),
      },
    };
    const merged2 = mergeContinuityDelta(
      unlocked,
      {
        effectiveTurnIndex: 4,
        keyItems: ['茶杯', '木桌', '染血密笺'],
      },
      4,
    );
    expect(merged2.ledger.stateAnchor.keyItems).toEqual(['染血密笺']);

    const block = buildContinuityPromptBlock(merged2.ledger);
    expect(block).toContain('当前场景与随身状态锚点');
    expect(block).toContain('旧港茶楼二层');
    expect(block).toContain('染血密笺');
  });

  it('slices continuity ledger historical revisions cleanly on branch fork without polluting parent', () => {
    let ledger = createEmptyContinuityLedger();
    ledger = mergeContinuityDelta(
      ledger,
      {
        effectiveTurnIndex: 1,
        currentLocation: '城西渡口',
        facts: [
          {
            kind: 'characterBelief',
            subject: '沈青知情',
            detail: '以为密信仍在陈掌柜手中',
            locked: false,
            turnSequence: 1,
          },
        ],
      },
      1,
    ).ledger;

    // Update same fact at turn 3 and add a brand-new turn 3 fact
    ledger = mergeContinuityDelta(
      ledger,
      {
        effectiveTurnIndex: 3,
        currentLocation: '太守府地牢',
        facts: [
          {
            kind: 'characterBelief',
            subject: '沈青知情',
            detail: '已经猜到密信被主角调包',
            locked: false,
            turnSequence: 3,
          },
          {
            kind: 'relationshipShift',
            subject: '林晚立场',
            detail: '正式与主角结盟',
            locked: true,
            turnSequence: 3,
          },
        ],
      },
      3,
    ).ledger;

    const session = makeBaseSession();
    session.continuityLedger = ledger;
    session.canonDivergence = createDefaultDivergenceProfile(1, '第二章 渡口夜雨');
    session.canonDivergence.alteredCauses = ['主角提前截获密笺'];

    // Fork at turn index 1 (keeps messages 0..1 => cutoff turn 2)
    const directSlice = sliceContinuityLedgerForFork(ledger, 2);
    expect(directSlice?.contradictions).toEqual([]);
    const child = forkSessionAtTurn(session, 1, '渡口分支');
    expect(child.continuityLedger?.stateAnchor.currentLocation).toBe('城西渡口');
    expect(
      child.continuityLedger?.facts.find((f) => f.subject === '沈青知情')?.detail,
    ).toBe('以为密信仍在陈掌柜手中');
    expect(child.continuityLedger?.facts.some((f) => f.subject === '林晚立场')).toBe(false);

    // Mutating child divergence must never touch parent
    child.canonDivergence!.alteredCauses.push('仅子分支改写');
    expect(session.canonDivergence.alteredCauses).toEqual(['主角提前截获密笺']);
  });

  it('manages Living Canon Timeline, 4-state event anchors, offstage threads, horizon pacing & 剥壳留核 prompt', () => {
    expect(normalizeCanonEventStatus('triggered')).toBe('unfolded');
    expect(normalizeCanonEventStatus('altered')).toBe('diverged');
    expect(normalizeCanonEventStatus('invalidated')).toBe('averted');

    let profile = createDefaultDivergenceProfile(1, '第二章 渡口夜雨');
    profile.agency = 'playerOnly';
    profile = recordAlteredCauses(profile, ['主角提前毁掉青铜古镜']).profile;
    expect(profile.level).toBe(5);

    profile.forbiddenEvents = ['复演渡口伏击灭门'];
    profile.pendingCanonEvents = [
      { id: 'e1', chapterTitle: '第三章', summary: '古镜易手', status: 'averted', note: '古镜已毁' },
      { id: 'e2', chapterTitle: '第四章', summary: '城南集市传闻', status: 'upcoming', note: '' },
      { id: 'e3', chapterTitle: '第一章', summary: '初遇林晚', status: 'unfolded', note: '' },
    ];
    profile = mergeOffstageThreads(profile, [
      {
        actorName: '陈掌柜',
        goal: '送出假账本',
        progress: '已雇好快马',
        revealThrough: '跑堂醉话',
        resolved: false,
      },
    ]).profile;

    const timelineBlock = buildCanonTimelinePromptBlock(profile);
    expect(timelineBlock).toContain('玩家角色的台词、想法和动作只由玩家提供');
    expect(timelineBlock).toContain('分歧度：5');
    expect(timelineBlock).toContain('古镜易手');
    expect(timelineBlock).toContain('城南集市传闻');
    expect(timelineBlock).not.toContain('初遇林晚');
    expect(timelineBlock).toContain('陈掌柜的目标是送出假账本');

    const tone = computeEffectiveHorizonTone(profile.horizon, false, true);
    expect(tone).toBe('activeCue');

    const horizonBlock = buildCanonHorizonPromptBlock({
      window: {
        chapterIndex: 1,
        totalChapters: 5,
        segmentIndex: 0,
        totalSegments: 4,
        chapterTitle: '第二章 渡口夜雨',
        currentExcerpt: '夜雨倾盆，渡口船夫低声议论城南异动。',
        upcomingExcerpt: '次日清晨，城门增派了巡防兵丁。',
        nearbyChapterTitles: ['第二章 渡口夜雨', '第三章 城南异动'],
        spoilerGuarded: true,
      },
      profile,
      tone,
      deceasedCanonNames: ['黑衣杀手甲'],
    });
    expect(horizonBlock).toContain('剥壳留核');
    expect(horizonBlock).toContain('黑衣杀手甲');
    expect(horizonBlock).toContain('不未卜先知');

    const adv = computeHorizonAdvanceDecision({
      state: profile.horizon,
      currentTurn: 4,
      canonTouched: false,
      locationChanged: true,
      maxSegmentIndex: 3,
    });
    expect(adv.shouldAdvance).toBe(true);
    expect(adv.nextState.segmentIndex).toBe(1);

    const mapCard = buildCanonMapCard({
      bookTitle: '旧港秘录',
      nearbyChapterTitles: ['第二章 渡口夜雨', '第三章 城南异动'],
    });
    expect(mapCard).toContain('原著沙盒坐标卡');
  });

  it('extracts all 9 thought tag variants, shields streaming partial tags, parses inline thoughts, and lazily extracts preset HTML panels', () => {
    const raw =
      '<thought_process>先分析渡口埋伏。\n```html\n<think>代码内不可剥离</think>\n```\n</thought_process>\n' +
      '<think_nya~>猫猫补充思考</think_nya~>\n' +
      '林晚轻叩茶盏，<thought>这人果然早有防备</thought>随后抬眼道：“请坐。”\n' +
      '```txt\n<thinking>代码块中的示例必须原样保留</thinking>\n```';

    const extracted = extractThoughtAndProse(raw, { allowUnclosed: false });
    expect(extracted.thinking).toContain('先分析渡口埋伏');
    expect(extracted.thinking).toContain('猫猫补充思考');
    expect(extracted.prose).not.toContain('<thought_process>');
    expect(extracted.prose).not.toContain('<think_nya~>');
    expect(extracted.prose).toContain('代码块中的示例必须原样保留');

    // Live streaming: unclosed thought block + trailing partial tag prefix `<thought_pr` must NEVER leak
    const streamingUnclosed = extractThoughtAndProse('<thinking>正在推演因果...', {
      allowUnclosed: true,
    });
    expect(streamingUnclosed.isStreamingThinking).toBe(true);
    expect(streamingUnclosed.prose).toBe('');
    expect(streamingUnclosed.thinking).toBe('正在推演因果...');

    const streamingPartial = extractThoughtAndProse('夜雨敲窗。<thought_pr', {
      allowUnclosed: true,
    });
    expect(streamingPartial.prose).toBe('夜雨敲窗。');
    expect(streamingPartial.isStreamingThinking).toBe(false);

    // Inline <thought> / <inner> / backtick parsing + stripping for TTS/copy
    const spans = parseProseInlineSpans('她垂眸<thought>不可轻信</thought>，低声道*小心*。');
    expect(spans.some((s) => s.kind === 'innerThought' && s.text === '不可轻信')).toBe(true);
    expect(spans.some((s) => s.kind === 'italic' && s.text === '小心')).toBe(true);
    expect(stripInlineThoughtTags('她垂眸<thought>不可轻信</thought>')).toBe('她垂眸不可轻信');
    expect(visibleText('<reflection>暗忖</reflection>她垂眸<inner>不可轻信</inner>')).toBe(
      '她垂眸不可轻信',
    );

    // Preset HTML thought panel extraction (handles both <div> fragment and full HTML, never ordinary prose)
    const thoughtRegex: TavernRegexScript = {
      id: 'rx_thought_panel',
      scriptName: '思考折叠美卡',
      findRegex: '/<think>([\\s\\S]*?)<\\/think>/gi',
      replaceString: '<div class="st-thought-panel"><h4>内心推演</h4><p>$1</p></div>',
      trimStrings: [],
      placement: [REGEX_PLACEMENT.AI_OUTPUT],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: false,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
      raw: {},
    };
    const panels = extractPresetThoughtPanels({
      rawReasoning: '先确认密笺真伪',
      rawContent: '林晚缓缓落座。',
      regexScripts: [thoughtRegex],
      depth: 0,
    });
    expect(panels).toHaveLength(1);
    expect(panels[0].html).toContain('内心推演');
    expect(panels[0].html).toContain('先确认密笺真伪');

    const proseOnlyPanels = extractPresetThoughtPanels({
      rawReasoning: '',
      rawContent: '只有普通正文，没有思考块。',
      regexScripts: [thoughtRegex],
      depth: 0,
    });
    expect(proseOnlyPanels).toHaveLength(0);

    const combined = combineTurnThoughtView({
      rawReasoning: '原生思考',
      rawContent: '<inner_thought>标签思考</inner_thought>正文落笔。',
      streaming: false,
      regexScripts: [thoughtRegex],
      depth: 0,
    });
    expect(combined.reasoningText).toContain('原生思考');
    expect(combined.reasoningText).toContain('标签思考');
    expect(combined.visibleProse.trim()).toBe('正文落笔。');
    expect(combined.presetPanels.length).toBeGreaterThan(0);
  });

  it('wires 7D blocks into assembleTheaterPrompt while strictly omitting them in pureTavernMode', () => {
    const ledger = upsertContinuityFact(createEmptyContinuityLedger(), {
      kind: 'establishedFact',
      subject: '青铜古镜',
      detail: '已在城西渡口碎裂',
      locked: true,
      turnSequence: 1,
      effectiveTurnIndex: 1,
    });
    const divergence = createDefaultDivergenceProfile(1, '第二章 渡口夜雨');
    divergence.alteredCauses = ['主角提前截获密笺'];
    divergence.forbiddenEvents = ['渡口灭门旧桥段'];

    const historyWithThought = [
      {
        id: 'h1',
        role: 'assistant' as const,
        name: '林晚',
        content: '<thought_process>不应进提示词历史</thought_process>窗外雨声渐密。',
        swipes: ['<thought_process>不应进提示词历史</thought_process>窗外雨声渐密。'],
        swipeIndex: 0,
        createdAt: 1,
      },
      {
        id: 'h2',
        role: 'user' as const,
        name: '顾沉',
        content: '我们去渡口查探。',
        swipes: ['我们去渡口查探。'],
        swipeIndex: 0,
        createdAt: 2,
      },
    ];

    const enhanced = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      worldBooks: [],
      regexScripts: [],
      history: historyWithThought,
      userName: '顾沉',
      characterName: '林晚',
      localVars: {},
      globalVars: {},
      pureTavernMode: false,
      continuityLedger: ledger,
      canonDivergence: divergence,
    });
    const enhancedJoined = enhanced.messages.map((m) => m.content).join('\n');
    expect(enhancedJoined).toContain('青铜古镜');
    expect(enhancedJoined).toContain('主角提前截获密笺');
    expect(enhancedJoined).toContain('渡口灭门旧桥段');
    expect(enhancedJoined).not.toContain('不应进提示词历史');
    // Main AI must NEVER be burdened with `<UB_MEMORY_V1>` output instructions
    expect(enhancedJoined).not.toContain('<UB_MEMORY_V1>');
    expect(enhancedJoined).not.toContain('连续记忆记账协议');

    const pure = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      worldBooks: [],
      regexScripts: [],
      history: historyWithThought,
      userName: '顾沉',
      characterName: '林晚',
      localVars: {},
      globalVars: {},
      pureTavernMode: true,
      continuityLedger: ledger,
      canonDivergence: divergence,
    });
    const pureJoined = pure.messages.map((m) => m.content).join('\n');
    expect(pureJoined).not.toContain('青铜古镜');
    expect(pureJoined).not.toContain('主角提前截获密笺');
    expect(pureJoined).not.toContain('渡口灭门旧桥段');
    expect(pureJoined).not.toContain('不应进提示词历史');
  });

  it('runs StoryChronicler on summary model output: updates anchor respecting manual locks, catches semantic alias conflicts, and advances canon timeline', () => {
    const session = makeBaseSession();
    let ledger = upsertContinuityFact(createEmptyContinuityLedger(), {
      id: 'fact_mirror',
      kind: 'establishedFact',
      subject: '青铜古镜',
      detail: '已在城西渡口彻底碎裂（不可逆）',
      locked: true,
      turnSequence: 2,
      effectiveTurnIndex: 2,
    });
    ledger = applyManualStateAnchorEdit(ledger, 2, {
      currentLocation: '玩家手锁的茶楼二层',
    });
    session.continuityLedger = ledger;
    session.canonDivergence = createDefaultDivergenceProfile(1, '第二章 渡口夜雨');
    session.canonDivergence.pendingCanonEvents = [
      {
        id: 'ev_mirror_trade',
        chapterTitle: '第三章',
        summary: '古镜在渡口易手',
        status: 'upcoming',
        note: '',
      },
    ];

    const msgs = buildStoryChroniclerMessages(session);
    expect(msgs[1].content).toContain('fact_mirror');
    expect(msgs[1].content).toContain('ev_mirror_trade');

    const rawAiJson =
      '```json\n' +
      JSON.stringify({
        stateAnchor: {
          currentTime: '四更细雨渐歇',
          currentLocation: 'AI想改的城门官道',
          presentCharacters: ['林晚', '沈青'],
          keyItems: ['染血密笺', '茶杯'],
        },
        continuityFacts: [
          {
            kind: 'characterBelief',
            subject: '林晚知情',
            detail: '已经察觉陈掌柜企图转移假账本',
            evidence: '林晚低声点破了陈掌柜的假账本。',
          },
        ],
        semanticConflicts: [
          {
            existingFactId: 'fact_mirror',
            candidateDetail: '那面铜镜完好无损地挂在茶楼墙上',
            reason: '与已锁定的“青铜古镜彻底碎裂”语义冲突（别名指代）',
            evidence: '壁上还挂着那面铜镜。',
          },
        ],
        canonUpdates: {
          alteredCauses: ['林晚当场识破假账本调包计'],
          eventTransitions: [
            { eventId: 'ev_mirror_trade', status: 'averted', note: '古镜已碎，交易前提失效' },
          ],
          offstageUpdates: [
            {
              actorName: '陈掌柜',
              goal: '送出假账本',
              progress: '快马已被官兵拦在城南',
              revealThrough: '茶楼跑堂报信',
              resolved: false,
            },
          ],
          horizonSignal: 'advance',
        },
      }) +
      '\n```';

    const parsed = parseStoryChroniclerJson(rawAiJson);
    const { nextSession, summary } = applyStoryChroniclerResult(session, parsed, { turnIndex: 4 });

    // Manual location lock preserved, while unlocked time/present/items updated (and 茶杯 filtered)
    expect(nextSession.continuityLedger?.stateAnchor.currentLocation).toBe('玩家手锁的茶楼二层');
    expect(nextSession.continuityLedger?.stateAnchor.currentTime).toBe('四更细雨渐歇');
    expect(nextSession.continuityLedger?.stateAnchor.keyItems).toEqual(['染血密笺']);

    // Semantic alias contradiction recorded WITHOUT overwriting locked fact
    expect(summary.conflictsDetected).toBe(1);
    expect(nextSession.continuityLedger?.contradictions).toHaveLength(1);
    expect(nextSession.continuityLedger?.contradictions[0].rejectedCandidate.detail).toContain('那面铜镜');
    expect(
      nextSession.continuityLedger?.facts.find((f) => f.id === 'fact_mirror')?.detail,
    ).toContain('彻底碎裂');

    // Canon timeline + offstage thread + semantic horizon advance applied cleanly
    expect(summary.causesAdded).toBe(1);
    expect(summary.eventsUpdated).toBe(1);
    expect(summary.offstageUpdated).toBe(true);
    expect(summary.horizonAdvanced).toBe(true);
    expect(nextSession.canonDivergence?.pendingCanonEvents[0].status).toBe('averted');
    expect(nextSession.canonDivergence?.horizon.segmentIndex).toBe(1);
    expect(formatStoryChroniclerSummary(summary)).toContain('拦截 1 处连续性冲突');
  });

  it('systemically eliminates local heuristic false positives in visualConsistency, genre/motif inference, and exploration detection', () => {
    const linSheet: CharacterVisualSheet = {
      id: 'vis_lin',
      name: '林晚',
      aliases: [],
      isProtagonist: false,
      appearanceTokens: '高束墨发配银簪，左眉尾细浅疤痕',
      outfitTokens: '素青交领长衫',
      weaponAndPropsTokens: '三尺秋水长剑',
      allowSceneOutfitOverride: true,
      weaponCarryMode: 'contextual',
      locked: true,
      updatedAt: 1,
    };
    const shenSheet: CharacterVisualSheet = {
      id: 'vis_shen',
      name: '沈青',
      aliases: [],
      isProtagonist: false,
      appearanceTokens: '冷峻剑眉，短发',
      outfitTokens: '藏青长袍',
      weaponAndPropsTokens: '玄铁折扇',
      allowSceneOutfitOverride: true,
      weaponCarryMode: 'contextual',
      locked: true,
      updatedAt: 1,
    };

    // 1. Active combat in a teahouse must NOT yield weapon due to ambient "茶楼"
    const teahouseFight = applyLayeredVisualConsistency('林晚在茶楼二层拔剑迎战刺客', [linSheet]);
    expect(teahouseFight.prompt).toContain('三尺秋水长剑');

    // 2. Observing a bloodstained garment on a wall must NOT override character's own outfit
    const observedProp = applyLayeredVisualConsistency('林晚盯着墙上挂着的血衣沉思', [linSheet]);
    expect(observedProp.prompt).toContain('素青交领长衫');

    // 3. Multi-character clause scoping: Shen changing clothes must NOT strip Lin's standing outfit
    const multiChar = applyLayeredVisualConsistency('沈青换上夜行衣潜入后巷，林晚站在窗边观望', [
      linSheet,
      shenSheet,
    ]);
    expect(multiChar.prompt).toContain('素青交领长衫');
    expect(multiChar.prompt).not.toContain('藏青长袍');

    // 4. Multi-signal weighted genre/motif inference: stray "鬼" in a xianxia excerpt must NOT hijack genre
    expect(
      inferWorldVisualGenre('青云问道录', '炼气期弟子在仙宗吐纳灵气，偶听师兄提起山脚闹鬼传闻，欲筑基凝金丹。'),
    ).toBe('xianxia');
    expect(
      inferStoryWorldMotif('青云问道录', '炼气期弟子在仙宗吐纳灵气，偶听师兄提起山脚闹鬼传闻，欲筑基凝金丹。'),
    ).toBe('cloud');

    // 5. Negated exploration phrases must NOT trigger active exploration
    expect(isActiveExplorationAction('我暂不离开茶楼，也不打算出门打听')).toBe(false);
    expect(isActiveExplorationAction('我起身出门打听城南动静')).toBe(true);
  });

  it('records, deduplicates, promotes to locked redline, dismisses, and fork-slices timeline anachronisms', () => {
    let ledger = createEmptyContinuityLedger();
    const r1 = recordTimelineAnachronisms(
      ledger,
      [
        {
          term: '观江小区',
          reason: '杨间后期才建造的安全屋',
          evidence: '你家住观江小区',
          suggestedRedline: '当前阶段观江小区尚未建成',
          firstChapterIndex: 24,
          firstChapterTitle: '第二十五章',
          chapterLead: 24,
        },
        {
          term: '观江小区',
          reason: '重复条目应去重',
        },
        {
          term: '总部队长',
          reason: '后期称号',
        },
      ],
      2,
    );
    expect(r1.addedCount).toBe(2);
    ledger = r1.ledger;

    // Add a turn-5 alert and confirm fork at turn 3 slices it away cleanly
    const r2 = recordTimelineAnachronisms(ledger, [{ term: '鬼邮局', reason: '远期地点' }], 5);
    ledger = r2.ledger;
    const forked = sliceContinuityLedgerForFork(ledger, 3)!;
    expect(forked.anachronisms?.map((a) => a.term)).toEqual(['观江小区', '总部队长']);

    // Promote 观江小区 -> locked continuity fact + redlineText; subsequent duplicate alerts skip it
    const alertId = ledger.anachronisms![0].id;
    const promoted = promoteAnachronismToRedline(ledger, alertId, 2);
    expect(promoted.redlineText).toBe('当前阶段观江小区尚未建成');
    expect(promoted.ledger.anachronisms?.some((a) => a.term === '观江小区')).toBe(false);
    expect(
      promoted.ledger.facts.some(
        (f) => f.locked && f.subject === '时间线红线 · 观江小区',
      ),
    ).toBe(true);
    const reAdded = recordTimelineAnachronisms(
      promoted.ledger,
      [{ term: '观江小区', reason: '再次触发' }],
      6,
    );
    expect(reAdded.addedCount).toBe(0);

    // Dismiss 总部队长
    const captainId = promoted.ledger.anachronisms!.find((a) => a.term === '总部队长')!.id;
    const dismissed = dismissTimelineAnachronism(promoted.ledger, captainId);
    expect(dismissed.anachronisms?.some((a) => a.term === '总部队长')).toBe(false);
  });

  it('deduplicates redundant anchor/inventory mirrors on automatic merge and applies Hot/Warm/Cold tiered projection', () => {
    let ledger = createEmptyContinuityLedger();
    ledger = mergeContinuityDelta(
      ledger,
      {
        effectiveTurnIndex: 1,
        currentTime: '暮春午后',
        currentLocation: '皇家北斗学院算学馆',
        presentCharacters: ['月', '林师妹'],
        keyItems: ['《九章算术》', '竹制算筹', '黄铜喇叭'],
        facts: [
          {
            kind: 'establishedFact',
            subject: '场景时间与地点',
            detail: '暮春午后，月坐在算学馆石阶上。',
            locked: false,
            turnSequence: 1,
          },
          {
            kind: 'establishedFact',
            subject: '月',
            detail: '月身边带着《九章算术》、竹制算筹和黄铜喇叭。',
            locked: false,
            turnSequence: 1,
          },
          {
            kind: 'establishedFact',
            subject: '林师妹星图',
            detail: '林师妹怀里的星图卷轴滑落到了石阶下。',
            locked: false,
            turnSequence: 1,
          },
          {
            kind: 'establishedFact',
            subject: '密室机关',
            detail: '藏书楼三层的青铜暗锁已永久损坏。',
            locked: true,
            turnSequence: 1,
          },
        ],
      },
      1,
    ).ledger;

    // Auto anchor/inventory mirrors skipped; genuine facts kept!
    expect(ledger.facts.map((f) => f.subject)).toEqual(['林师妹星图', '密室机关']);

    // Manual upsert with the same subject is NEVER blocked
    ledger = upsertContinuityFact(ledger, {
      kind: 'establishedFact',
      subject: '场景时间与地点',
      detail: '用户手动标注的特殊纪年',
      locked: true,
      turnSequence: 1,
      effectiveTurnIndex: 1,
    });
    expect(ledger.facts.some((f) => f.detail === '用户手动标注的特殊纪年')).toBe(true);

    // At turn 15 (past 8-turn active window), unlocked turn-1 fact archives unless recalled by query/entity
    const idlePart = partitionContinuityFacts(ledger.facts, { currentTurnIndex: 15 });
    expect(idlePart.hotFacts.map((f) => f.subject)).toContain('密室机关');
    expect(idlePart.archivedFacts.map((f) => f.subject)).toEqual(['林师妹星图']);

    const idleBlock = buildContinuityPromptBlock(ledger, { currentTurnIndex: 15 });
    expect(idleBlock).toContain('密室机关');
    expect(idleBlock).not.toContain('林师妹星图');

    // Mentioning 星图 in current action wakes it right back up into the prompt!
    const recalledBlock = buildContinuityPromptBlock(ledger, {
      currentTurnIndex: 15,
      queryText: '我低头检查之前捡到的星图卷轴。',
    });
    expect(recalledBlock).toContain('林师妹星图');

    // Agency labels clearly explain godmoding / preset inheritance
    expect(STORY_PLAYER_AGENCY_LABELS.inherit).toContain('跟随预设');
    expect(STORY_PLAYER_AGENCY_LABELS.playerOnly).toContain('防抢话');
    expect(STORY_PLAYER_AGENCY_HINTS.inherit).toContain('不额外注入');
  });
});
