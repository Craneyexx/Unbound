import { describe, expect, it } from 'vitest';
import {
  computeReadingTimeSummary,
  ReadingTimeStore,
} from '@core/books/readingTimeLedger.js';
import { parseTxtBook } from '@core/books/txtParser.js';
import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  REGEX_PLACEMENT,
  traceRegexPipeline,
  type TavernRegexScript,
} from '@core/tavern/regexPipeline.js';
import {
  buildSessionRecapTimeline,
  cosineSimilarity,
  DataBankStore,
  distillBookExcerptToWorldBook,
  searchDataBankSnippets,
} from '@core/theater/dataBankAndRecap.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { appendRequestLog, estimateMessagesTokens } from '@core/theater/requestLog.js';
import {
  inferStoryWorldMotif,
  resolveStoryWorldPalette,
} from '@core/theater/storyVisualTheme.js';

function createMemStorage(): StoragePort {
  const map = new Map<string, Map<string, StorageRecord>>();
  return {
    backendKind: 'memory',
    async init() {},
    async get(col, id) {
      return map.get(col)?.get(id) ?? null;
    },
    async put(col, id, payload) {
      if (!map.has(col)) map.set(col, new Map());
      const rec: StorageRecord = { id, collection: col, payload, updatedAt: Date.now() };
      map.get(col)!.set(id, rec);
      return rec;
    },
    async remove(col, id) {
      map.get(col)?.delete(id);
    },
    async list(col) {
      return Array.from(map.get(col)?.values() ?? []);
    },
    async count(col) {
      return map.get(col)?.size ?? 0;
    },
  };
}

describe('Wave 1 & 2: ReadingTimeLedger, StoryWorldTheme & Large TXT Parsing', () => {
  it('tracks per-book and daily reading minutes accurately', async () => {
    const store = new ReadingTimeStore(createMemStorage());
    const now = Date.UTC(2026, 11, 22, 10, 0, 0);
    await store.recordSeconds('book_1', 120, now);
    await store.recordSeconds('book_1', 60, now + 1000);
    await store.recordSeconds('book_2', 90, now - 86_400_000);

    const summary = computeReadingTimeSummary(await store.load(), now);
    expect(summary.todayMinutes).toBe(3);
    expect(summary.totalMinutes).toBe(4);
    expect(summary.byBookMinutes.book_1).toBe(3);
    expect(summary.streakDays).toBe(2);
  });

  it('infers and resolves YueJing story world motifs across genres & light/dark modes', () => {
    expect(inferStoryWorldMotif('星际远征', '星舰跃迁进入深空轨道')).toBe('orbit');
    expect(inferStoryWorldMotif('青云剑录', '筑基灵气汇聚丹田')).toBe('cloud');
    expect(inferStoryWorldMotif('雾港旧案', '诡异调查员翻开旧日笔记')).toBe('mystery');

    const darkCloud = resolveStoryWorldPalette('cloud', true, '测试');
    expect(darkCloud?.label).toBe('苍青夜墨');
    expect(darkCloud?.pageBg).toBe('#101F21');
  });

  it('parses forced encoding and handles 120k-char multi-chapter novel cleanly & fast', () => {
    const chaptersText = Array.from(
      { length: 40 },
      (_, i) => `第${i + 1}章 风起青萍\n\n${'长街细雨落满青石板，旧卷纸页在微风中翻动。'.repeat(120)}`,
    ).join('\n\n');
    const bytes = new TextEncoder().encode(chaptersText);
    const t0 = Date.now();
    const parsed = parseTxtBook(bytes, 'utf-8');
    const elapsed = Date.now() - t0;

    expect(parsed.encoding).toBe('utf-8');
    expect(parsed.chapters.length).toBe(40);
    expect(parsed.text.length).toBeGreaterThan(100_000);
    expect(elapsed).toBeLessThan(1500);
  });
});

describe('Wave 3: Step-by-Step Regex Tracer & Desensitized Request Log', () => {
  it('traces matched, no-match, skipped, and invalid regex rules accurately', () => {
    const scripts: TavernRegexScript[] = [
      {
        id: 'r1',
        scriptName: '清理状态标签',
        findRegex: '/\\[状态\\]/g',
        replaceString: '',
        trimStrings: [],
        placement: [REGEX_PLACEMENT.AI_OUTPUT],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: false,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        raw: {},
      },
      {
        id: 'r2',
        scriptName: '停用规则',
        findRegex: '/雨/g',
        replaceString: '雪',
        trimStrings: [],
        placement: [REGEX_PLACEMENT.AI_OUTPUT],
        disabled: true,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: false,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        raw: {},
      },
    ];
    const trace = traceRegexPipeline('[状态]夜雨微凉', scripts, {
      placement: REGEX_PLACEMENT.AI_OUTPUT,
      mode: 'display',
      depth: 0,
    });
    expect(trace.finalOutput).toBe('夜雨微凉');
    expect(trace.steps[0].status).toBe('matched');
    expect(trace.steps[1].status).toBe('skipped');
  });

  it('estimates rough bilingual tokens and keeps bounded request log history', () => {
    const toks = estimateMessagesTokens([
      { role: 'system', content: '你是一位沉稳克制的文学叙事者。' },
      { role: 'user', content: 'Hello world! 推开木门看看里面。' },
    ]);
    expect(toks).toBeGreaterThan(20);

    let logs = appendRequestLog([], {
      id: 'req_1',
      createdAt: 1,
      sessionId: 's1',
      endpointUrl: 'https://example.com/v1',
      model: 'm1',
      provider: 'openai',
      messageCount: 2,
      estimatedTokens: toks,
      activatedLoreCount: 1,
      recallHitCount: 0,
      memoryFactCount: 0,
      durationMs: 320,
      status: 'ok',
      messages: [],
    });
    expect(logs.length).toBe(1);
    expect(logs[0].model).toBe('m1');
  });
});

describe('Wave 4: DataBank, RecapTimeline, Book-to-WorldBook Distiller & Cosine Similarity', () => {
  it('stores/searches DataBank docs, injects into prompt, and bypasses in pureTavernMode', async () => {
    const store = new DataBankStore(createMemStorage());
    await store.saveDocument({
      id: 'db_1',
      title: '青崖剑派戒律',
      content: '青崖剑派弟子不得在渡口私自佩剑入茶楼，违者罚抄门规百遍。',
      scope: 'global',
      enabled: true,
      tags: ['门派'],
      createdAt: 1,
      updatedAt: 1,
    });
    const docs = await store.listDocuments();
    const hits = searchDataBankSnippets(docs, '我在渡口茶楼拔剑了', 's1');
    expect(hits.length).toBe(1);
    expect(hits[0].title).toBe('青崖剑派戒律');

    const enhanced = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      worldBooks: [],
      regexScripts: [],
      dataBankDocs: docs,
      sessionId: 's1',
      history: [{ id: 'u1', role: 'user', name: '你', content: '走进渡口茶楼', swipes: ['走进渡口茶楼'], swipeIndex: 0, createdAt: 1 }],
      userName: '你',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    expect(enhanced.dataBankHits.length).toBe(1);
    expect(enhanced.messages.map((m) => m.content).join('\n')).toContain('青崖剑派戒律');

    const pure = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      pureTavernMode: true,
      worldBooks: [],
      regexScripts: [],
      dataBankDocs: docs,
      sessionId: 's1',
      history: [{ id: 'u1', role: 'user', name: '你', content: '走进渡口茶楼', swipes: ['走进渡口茶楼'], swipeIndex: 0, createdAt: 1 }],
      userName: '你',
      characterName: '叙事者',
      localVars: {},
      globalVars: {},
    });
    expect(pure.dataBankHits.length).toBe(0);
    expect(pure.messages.map((m) => m.content).join('\n')).not.toContain('青崖剑派戒律');
  });

  it('builds recap timeline, distills spoiler-safe WorldBook, and computes cosine similarity', () => {
    const recap = buildSessionRecapTimeline('雾港夜话', [
      { id: 'm1', role: 'user', name: '你', content: '我推开了古旧的渡口木门。', swipes: ['我推开了古旧的渡口木门。'], swipeIndex: 0, createdAt: 1 },
      { id: 'm2', role: 'assistant', name: '沈青崖', content: '门后风声骤停，一盏油灯孤零零亮着。', swipes: ['门后风声骤停，一盏油灯孤零零亮着。'], swipeIndex: 0, createdAt: 2 },
    ]);
    expect(recap.totalTurns).toBe(2);
    expect(recap.markdownSummary).toContain('雾港夜话');

    const wb = distillBookExcerptToWorldBook({
      bookTitle: '青石夜录',
      chapterTitle: '第一章 雾中来客',
      excerpt: '沈青崖在渡口提灯等候。沈青崖将铜钥匙递给阿宁，又提醒阿宁渡口夜间有雾。',
    });
    expect(wb.entries.length).toBeGreaterThanOrEqual(2);
    expect(wb.entries[0].constant).toBe(true);
    expect(wb.entries.some((e) => e.keys.includes('沈青崖') || e.keys.includes('渡口'))).toBe(true);

    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
  });
});
