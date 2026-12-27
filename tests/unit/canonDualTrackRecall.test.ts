import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEATURE_ROUTING,
  ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import { parseTxtBook } from '@core/books/txtParser.js';
import type { SecretVaultPort, StoragePort, StorageRecord } from '@core/ports/index.js';
import {
  buildCanonSearchIndex,
  buildWholeBookCanonChunks,
  detectPrematureCanonCandidates,
  formatRecallPromptBlock,
  fuseRankingsRrf,
  runDualHopCanonRecall,
} from '@core/theater/canonRecall.js';
import {
  buildCanonIdentityGuardBlock,
  createDefaultDivergenceProfile,
  findTargetedHorizonSlice,
} from '@core/theater/canonTimeline.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { assembleTheaterPrompt, canonCandidates } from '@core/theater/promptAssembler.js';

function createMemoryStorage(): StoragePort {
  const data = new Map<string, Map<string, StorageRecord>>();
  const ensure = (c: string) => {
    let m = data.get(c);
    if (!m) {
      m = new Map();
      data.set(c, m);
    }
    return m;
  };
  return {
    backendKind: 'memory',
    async init() {},
    async get(collection, id) {
      return ensure(collection).get(id) ?? null;
    },
    async list(collection) {
      return Array.from(ensure(collection).values());
    },
    async put(collection, id, payload) {
      const rec: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      ensure(collection).set(id, rec);
      return rec;
    },
    async remove(collection, id) {
      ensure(collection).delete(id);
    },
    async count(collection) {
      return ensure(collection).size;
    },
  };
}

function createMemoryVault(): SecretVaultPort {
  const map = new Map<string, string>();
  return {
    async getInfo() {
      return { backendKind: 'web-dev-isolated', hardwareBacked: false };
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
      return Array.from(map.keys());
    },
  };
}

const sampleNovelText = [
  '第一章 晚自习的教室',
  '大昌市七中高三七班，晚自习刚响过预备铃。',
  '杨间坐在靠窗后排低头看手机里的黑色论坛帖子。',
  '前排女生林小雨紧张地握着涂改液，张伟正躲在书堆后打游戏。',
  '',
  '第二章 走廊尽头的脚步',
  '走廊尽头的声控灯突然灭了，脚步声缓缓逼近。',
  '一个穿着老旧长衫的老人敲响了后门。',
  '',
  '第三章 商场危机',
  '江艳是大昌市百货商场卖奢侈品的柜台女销售，长相明艳、性格精明爱财，绝不是七中的高中同学。',
  '在商场停电的混乱中，江艳为了自保紧紧跟着杨间寻求庇护。',
  '',
  '第四章 严力的遗愿',
  '严力是一名民间御鬼者，体内驾驭着鬼血，为了家人一直苦苦支撑。',
].join('\n');

describe('Whole-book dual-track canon recall & upgrades', () => {
  const parsed = parseTxtBook(new TextEncoder().encode(sampleNovelText));
  const handoff = {
    bookId: 'book_1',
    bookTitle: '神秘复苏',
    author: '佛前献花',
    chapterIndex: 0,
    chapterTitle: parsed.chapters[0].title,
    fraction: 0.05,
    encoding: 'utf-8',
    readAnchor: {
      format: 'txt' as const,
      chapterIndex: 0,
      paragraphIndex: 0,
      offset: '大昌市七中高三七班，晚自习刚响过预备铃。'.length,
      textLength: '大昌市七中高三七班，晚自习刚响过预备铃。'.length,
    },
    excerpt: '大昌市七中高三七班，晚自习刚响过预备铃。',
  };

  it('splits read vs unread chunks accurately including mid-chapter anchor', () => {
    const { chunks, chapterTitles } = buildWholeBookCanonChunks(parsed, handoff, 260);
    expect(chapterTitles.length).toBeGreaterThanOrEqual(4);
    const readChunks = chunks.filter((c) => !c.isUnread);
    const unreadChunks = chunks.filter((c) => c.isUnread);
    expect(readChunks.length).toBe(1);
    expect(readChunks[0].text).toContain('晚自习刚响过预备铃');
    expect(readChunks[0].text).not.toContain('林小雨');
    expect(unreadChunks.some((c) => c.text.includes('林小雨'))).toBe(true);
    expect(unreadChunks.some((c) => c.text.includes('江艳'))).toBe(true);
  });

  it('routes unread character identity hits strictly into 【防穿帮保密红线】 in guarded mode', () => {
    const { chunks } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const index = buildCanonSearchIndex(chunks, ['江艳', '杨间', '林小雨', '严力']);
    const result = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '江艳刚才是不是坐在我前面？',
      scope: 'guarded',
      searchIndex: index,
      knownCanonRoles: ['江艳', '杨间', '林小雨', '严力'],
    });
    const jiangHit = result.canonHits.find((h) => h.chunk.text.includes('柜台女销售'));
    expect(jiangHit).toBeDefined();
    expect(jiangHit?.spoilerGuard).toBe(true);
    expect(jiangHit?.isFirstAppearanceAnchor).toBe(true);

    const formatted = formatRecallPromptBlock('神秘复苏', {
      canonHits: result.canonHits,
      reunionHits: [],
      bridgeTerms: result.bridgeTerms,
    }, { scope: 'guarded' });
    expect(formatted).toContain('【防穿帮保密红线 · 活世界幕后素材');
    expect(formatted).toContain('首次出场定锚');
    expect(formatted).toContain('柜台女销售');
    // Unread anchor must NEVER leak inside 【原著已读参考】
    const readSection = formatted.split('【防穿帮保密红线')[0];
    expect(readSection).not.toContain('柜台女销售');
  });

  it('strictly hides unread hits in throughReading mode and allows them normally in unrestricted mode', () => {
    const { chunks } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const through = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '江艳是不是柜台女销售？',
      scope: 'throughReading',
    });
    expect(through.canonHits.some((h) => h.chunk.text.includes('江艳'))).toBe(false);

    const unrestricted = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '江艳是不是柜台女销售？',
      scope: 'unrestricted',
    });
    expect(unrestricted.canonHits.some((h) => h.chunk.text.includes('柜台女销售'))).toBe(true);
    expect(unrestricted.canonHits.every((h) => !h.spoilerGuard)).toBe(true);
    const formatted = formatRecallPromptBlock('神秘复苏', {
      canonHits: unrestricted.canonHits,
      reunionHits: [],
      bridgeTerms: [],
    }, { scope: 'unrestricted' });
    expect(formatted).toContain('【原著全书参考');
    expect(formatted).not.toContain('【防穿帮保密红线');
  });

  it('prevents remote Embedding uploads from receiving unread chunks in guarded mode', () => {
    const { chunks } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const div = createDefaultDivergenceProfile(0, handoff.chapterTitle);
    div.references.scope = 'guarded';
    const remoteAllowed = canonCandidates(
      {
        preset: DEFAULT_UNBOUND_PRESET,
        canon: handoff,
        canonChunks: chunks,
        canonDivergence: div,
        worldBooks: [],
        regexScripts: [],
        history: [],
        userName: '我',
        characterName: '叙事者',
        localVars: {},
        globalVars: {},
      },
      true,
    );
    expect(remoteAllowed.every((c) => !c.isUnread)).toBe(true);
    expect(remoteAllowed.some((c) => c.text.includes('江艳'))).toBe(false);
  });

  it('fuses BM25 exact proper-noun hits with semantic scores via RRF', () => {
    const fused = fuseRankingsRrf([2, 0, 1], [1, 2, 0]);
    // Doc 2 is rank 0 in BM25 and rank 1 in semantic -> highest combined RRF
    expect(fused.get(2)!).toBeGreaterThan(fused.get(0)!);
    expect(fused.get(2)!).toBeGreaterThan(fused.get(1)!);
  });

  it('excludes deceased roles from bridge/discovery and surfaces unmet discovery clues', () => {
    const { chunks } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const res = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '杨间在商场里打听消息',
      scope: 'guarded',
      knownCanonRoles: ['杨间', '江艳', '严力'],
      deceasedNames: ['严力'],
      discoveryRoles: ['严力', '江艳'],
      allowDiscovery: true,
      discoveryTurnSeed: 0,
      hop1TopK: 2,
      hop2TopK: 2,
    });
    expect(res.canonHits.some((h) => h.isDiscovery && h.entityHint === '严力')).toBe(false);
    expect(res.bridgeTerms).not.toContain('严力');
  });

  it('wires targeted future horizon slice on active exploration without altering main cursor', () => {
    const { chunks, chapterTitles } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const targeted = findTargetedHorizonSlice({
      chunks,
      chapterTitles,
      actionText: '我准备出发去商场打听一下情况。',
      currentChapterIndex: 0,
      allowUnread: true,
    });
    expect(targeted).not.toBeNull();
    expect(targeted?.chapterTitle).toContain('商场');
    expect(targeted?.excerpt).toContain('柜台女销售');
  });

  it('routes guarded recall output cleanly inside assembleTheaterPrompt', () => {
    const { chunks } = buildWholeBookCanonChunks(parsed, handoff, 260);
    const div = createDefaultDivergenceProfile(0, handoff.chapterTitle);
    div.references.scope = 'guarded';
    const assembled = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      canon: handoff,
      canonChunks: chunks,
      canonDivergence: div,
      knownCanonRoles: ['杨间', '江艳', '林小雨'],
      worldBooks: [],
      regexScripts: [],
      history: [
        {
          id: 'u1',
          role: 'user',
          name: '我',
          content: '我问张伟认不认识江艳。',
          swipes: ['我问张伟认不认识江艳。'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      userName: '我',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    const combined = assembled.messages.map((m) => m.content).join('\n');
    expect(combined).toContain('【防穿帮保密红线 · 活世界幕后素材');
    expect(combined).toContain('柜台女销售');
  });
});

describe('FeatureModelRouting Decision 2 persistence', () => {
  it('stores and restores decisionProfileId and decisionModel with defaults', async () => {
    const store = new ModelProfileStore(createMemoryStorage(), createMemoryVault());
    expect(await store.getFeatureRouting()).toEqual(DEFAULT_FEATURE_ROUTING);
    const saved = await store.saveFeatureRouting({
      ...DEFAULT_FEATURE_ROUTING,
      decisionProfileId: 'gem_1',
      decisionModel: 'gemini-decision-2',
    });
    expect(saved.decisionProfileId).toBe('gem_1');
    expect(saved.decisionModel).toBe('gemini-decision-2');
    expect((await store.getFeatureRouting()).decisionProfileId).toBe('gem_1');
  });
});

describe('Timeline anachronism prevention: decay, chapter-lead labels, guard & first-appearance probe', () => {
  const chapters: string[] = [
    '第一章 晚自习\n大昌市第七中学高三七班正在上晚自习，杨间坐在后排看手机，张伟在旁边扯皮。',
  ];
  for (let i = 2; i <= 25; i += 1) {
    chapters.push(
      i === 25
        ? '第二十五章 新据点\n杨间在郊外买地建成了观江小区，作为自己以后的安全屋和私人住宅。'
        : `第${i}章 日常推进\n大昌市的夜雨渐渐停了，众人在老街茶馆整理线索，提到了安全屋选址。`,
    );
  }
  const longNovel = chapters.join('\n\n');
  const parsedLong = parseTxtBook(new TextEncoder().encode(longNovel));
  const earlyHandoff = {
    bookId: 'book_long',
    bookTitle: '神秘复苏',
    author: '佛前献花',
    chapterIndex: 0,
    chapterTitle: parsedLong.chapters[0].title,
    fraction: 0.02,
    encoding: 'utf-8',
    readAnchor: {
      format: 'txt' as const,
      chapterIndex: 0,
      paragraphIndex: 0,
      offset: 40,
      textLength: 40,
    },
    excerpt: '大昌市第七中学高三七班正在上晚自习。',
  };

  it('applies forward chapter decay in guarded mode and formats chapter-lead warning labels', () => {
    const { chunks } = buildWholeBookCanonChunks(parsedLong, earlyHandoff, 260);
    const index = buildCanonSearchIndex(chunks, ['杨间', '观江小区']);
    const recall = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '老街 安全屋 线索',
      scope: 'guarded',
      searchIndex: index,
      hop1TopK: 2,
      hop2TopK: 0,
    });
    expect(recall.canonHits.length).toBeGreaterThan(0);
    // Closer chapter (+1/+2) should outrank far-ahead chapter (+24) under decay
    const topHit = recall.canonHits[0];
    expect(topHit.chapterDelta ?? 0).toBeLessThan(20);

    const farRecall = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '观江小区',
      scope: 'guarded',
      searchIndex: index,
      hop1TopK: 2,
      hop2TopK: 0,
    });
    const gjHit = farRecall.canonHits.find((h) => h.chunk.text.includes('观江小区'));
    expect(gjHit).toBeDefined();
    expect(gjHit?.spoilerGuard).toBe(true);
    expect(gjHit?.chapterDelta).toBe(24);

    const formatted = formatRecallPromptBlock('神秘复苏', {
      canonHits: farRecall.canonHits,
      reunionHits: [],
      bridgeTerms: [],
    }, {
      scope: 'guarded',
      currentChapterIndex: 0,
      currentChapterTitle: parsedLong.chapters[0].title,
    });
    expect(formatted).toContain('领先当前进度 +24 章');
    expect(formatted).toContain('严禁后期状态前移');
  });

  it('detects premature late-game proper nouns like 观江小区 while ignoring read Chapter 1 terms', () => {
    const { chunks } = buildWholeBookCanonChunks(parsedLong, earlyHandoff, 260);
    const index = buildCanonSearchIndex(chunks, ['杨间', '张伟']);
    const candidates = detectPrematureCanonCandidates({
      proseText: '张伟咧嘴一笑：“你家住观江小区那边离大昌市第七中学可不算近啊！”',
      index,
      currentChapterIndex: 0,
      knownCanonRoles: ['杨间', '张伟'],
      minChapterLead: 3,
    });
    expect(candidates.some((c) => c.term === '观江小区')).toBe(true);
    const gj = candidates.find((c) => c.term === '观江小区')!;
    expect(gj.chapterLead).toBe(24);
    expect(gj.firstChapterIndex).toBe(24);
    expect(gj.firstContextSnippet).toContain('观江小区');
    // Chapter 1 read term MUST NOT be flagged as premature
    expect(candidates.some((c) => c.term.includes('第七中学'))).toBe(false);
  });

  it('upgrades buildCanonIdentityGuardBlock with chapter coordinate & Rule #4 anti-anachronism', () => {
    const block = buildCanonIdentityGuardBlock({
      bookTitle: '神秘复苏',
      chapterIndex: 0,
      chapterTitle: '第一章 晚自习',
      currentTimeAnchor: '九月末晚自习',
    });
    expect(block).toContain('原著人物与时间线阶段纪律');
    expect(block).toContain('第 1 章 · 第一章 晚自习');
    expect(block).toContain('九月末晚自习');
    expect(block).toContain('原著未揭名人物');
    expect(block).toContain('纯原创人物');
    expect(block).toContain('完全允许自由命名');
    expect(block).toContain('严禁后期状态前移');
  });

  it('anchors descriptive unnamed roles like 金发占星师 via composite feature tokens without decay', () => {
    const bookChapters = [
      '第一章 算学馆石阶\n暮春午后，月坐在算学馆石阶上，一位金发占星师缓步走过廊桥，隔着面纱轻笑。',
      ...Array.from({ length: 18 }, (_, i) => `第${i + 2}章 学院日常\n操场上风声阵阵，众人讨论着大比。`),
      '第二十章 观星台旧人\n那位身着暗紫长袍的金发女占星师缓缓摘下面纱，众人这才知晓她的本名唤作洛璃。',
    ].join('\n\n');
    const parsedQ = parseTxtBook(new TextEncoder().encode(bookChapters));
    const hQ = {
      bookId: 'book_qinxian',
      bookTitle: '擒仙记',
      author: '垂杨紫陌',
      chapterIndex: 0,
      chapterTitle: parsedQ.chapters[0].title,
      fraction: 0.04,
      encoding: 'utf-8',
      readAnchor: {
        format: 'txt' as const,
        chapterIndex: 0,
        paragraphIndex: 0,
        offset: 50,
        textLength: 50,
      },
      excerpt: '暮春午后，月坐在算学馆石阶上。',
    };
    const { chunks } = buildWholeBookCanonChunks(parsedQ, hQ, 260);
    const index = buildCanonSearchIndex(chunks, ['月']);
    const recall = runDualHopCanonRecall({
      chunks,
      maxChapterIndex: 0,
      queryText: '金发占星师轻笑了一声',
      scope: 'guarded',
      searchIndex: index,
      priorityEntityGroups: [['金发占星师']],
      entityDescriptors: new Map([['金发占星师', ['观星台执事', '暗紫长袍']]]),
      hop1TopK: 2,
      hop2TopK: 0,
    });
    const anchorHit = recall.canonHits.find((h) => h.chunk.text.includes('洛璃'));
    expect(anchorHit).toBeDefined();
    expect(anchorHit?.isFirstAppearanceAnchor).toBe(true);
    expect(anchorHit?.spoilerGuard).toBe(true);
  });
});
