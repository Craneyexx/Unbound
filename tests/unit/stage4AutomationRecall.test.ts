import { describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import type { StreamHttpCallbacks, StreamHttpPort, StreamHttpRequest } from '@core/ports/index.js';
import { parseTxtBook } from '@core/books/txtParser.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { buildSpoilerSafeTxtChunks, computeLocalTextVector } from '@core/theater/canonRecall.js';
import { createDataBankDocument, deriveEmbeddingUrl } from '@core/theater/dataBankAndRecap.js';
import { assembleTheaterPrompt, type AssemblePromptInput } from '@core/theater/promptAssembler.js';
import { assembleWithRecall } from '@core/theater/semanticRecall.js';

const route: ModelProfile = {
  id: 'emb',
  label: '向量',
  provider: 'openai',
  purpose: 'embedding',
  baseUrl: 'https://vectors.invalid/v1',
  approvedCleartextBaseUrl: null,
  enabled: true,
  priority: 0,
  model: 'semantic-model',
  updatedAt: 1,
};

const query = '渡船';
const synonym = '侦察艇已经靠岸。';
const keywords = '渡船停在这里。';
const note = '水上交通工具。';
const history = '另一幕内容';
const doc = {
  ...createDataBankDocument(),
  id: 'local',
  title: '隐私标题',
  tags: ['隐私标签'],
  scope: 'session' as const,
  sessionId: 'branch',
  content: '渡船手记\n\n' + note,
};

function setupInput(): AssemblePromptInput {
  return {
    preset: DEFAULT_UNBOUND_PRESET,
    worldBooks: [],
    regexScripts: [],
    localVars: {},
    globalVars: {},
    userName: '玩家',
    characterName: '叙事者',
    history: [
      {
        id: 'a',
        role: 'assistant',
        content: history,
        name: '叙事者',
        swipes: [history],
        swipeIndex: 0,
        createdAt: 0,
      },
      {
        id: 'u',
        role: 'user',
        content: query,
        name: '玩家',
        swipes: [query],
        swipeIndex: 0,
        createdAt: 1,
      },
    ],
    sessionId: 'branch',
    canon: {
      bookId: 'b',
      bookTitle: '书名',
      author: '佚名',
      fraction: 0.4,
      chapterIndex: 1,
      chapterTitle: '当前章',
      excerpt: '旧开场摘要',
    },
    canonChunks: [
      { id: '1', chapterIndex: 0, chapterTitle: '旧章', text: keywords },
      { id: '2', chapterIndex: 1, chapterTitle: '当前章', text: synonym },
      { id: '3', chapterIndex: 2, chapterTitle: '后章', text: '未读密信' },
    ],
    dataBankDocs: [
      doc,
      { ...doc, id: 'sibling', sessionId: 'sibling', content: '隔壁分支' },
      { ...doc, id: 'disabled', enabled: false, content: '停用' },
      { ...doc, id: 'lost', sessionId: null, content: '缺失归属' },
      { ...doc, id: 'unavailable', unavailable: true, content: '缺失原件' },
      { ...doc, id: 'global', scope: 'global', sessionId: null, content: '通用记录' },
    ],
  };
}

type Row = { index: number; embedding: number[] };
function setup(
  profile: ModelProfile = route,
  response?: (rows: Row[], c: StreamHttpCallbacks) => string,
) {
  const requests: StreamHttpRequest[] = [];
  const getProfileApiKey = vi.fn(async (_id: string, _expected?: ModelProfile) => 'test-token');
  const onSend = vi.fn();
  const start: StreamHttpPort['startStream'] = async (request, callbacks) => {
    requests.push(request);
    const { input } = JSON.parse(request.body!) as { input: string[] };
    callbacks.onOpen?.({ status: 200, headers: {} });
    const rows = input.map((text, index) => ({
      index,
      embedding: [query, synonym, note].includes(text)
        ? [1, 0]
        : text === '通用记录'
          ? [0, 1]
          : [1, 2],
    }));
    const raw = response ? response(rows, callbacks) : JSON.stringify({ data: rows.reverse() });
    callbacks.onChunk(raw.slice(0, 4));
    callbacks.onChunk(raw.slice(4));
    return { streamId: 'vec', abort: async () => {}, completed: Promise.resolve() };
  };
  const context = {
    profileStore: { listProfiles: async () => [profile], getProfileApiKey },
    http: { backendKind: 'mock' as const, startStream: start },
    current: () => true,
    onSend,
  };
  return { context, requests, getProfileApiKey, onSend };
}

describe('Stage 4 · consent and shared semantic retrieval', () => {
  it.each([
    ['https://vectors.invalid', 'https://vectors.invalid/v1/embeddings'],
    ['https://vectors.invalid/custom/v2/', 'https://vectors.invalid/custom/v2/embeddings'],
    ['https://vectors.invalid/custom/embeddings/', 'https://vectors.invalid/custom/embeddings'],
  ])('uses the reviewed endpoint for %s', (base, expected) => {
    expect(deriveEmbeddingUrl(base)).toBe(expected);
  });

  it('sends one scoped batch, orders the actual prompt and report by cosine despite reversed reply order', async () => {
    const { context, requests, getProfileApiKey, onSend } = setup();
    const input = setupInput();
    const result = await assembleWithRecall(input, context);
    expect(result?.retrieval).toEqual({ mode: 'semantic', sent: true, model: route.model });
    expect(getProfileApiKey).toHaveBeenCalledWith(route.id, route);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://vectors.invalid/v1/embeddings');
    expect(requests[0].headers?.Authorization).toBe('Bearer test-token');
    expect(JSON.parse(requests[0].body!)).toEqual({
      model: route.model,
      input: [query, keywords, synonym, '渡船手记', note, '通用记录'],
    });
    expect(result?.recallResult.canonHits.map((h) => h.chunk.text)).toEqual([synonym, keywords]);
    expect(result?.dataBankHits.map((h) => h.excerpt)).toEqual([note, '渡船手记']);
    expect(result?.dataBankHits[0]).toMatchObject({
      paragraphIndex: 1,
      matchedTerms: [],
      score: 1,
    });
    const body = result!.messages.map((m) => m.content).join('\n');
    expect(body).toContain(synonym);
    expect(body).toContain(note);
    expect(body.indexOf(synonym)).toBeLessThan(body.indexOf(keywords));
    expect(body.indexOf(note)).toBeLessThan(body.indexOf('渡船手记'));
    expect(JSON.stringify(result)).not.toMatch(
      /test-token|未读密信|隔壁分支|缺失归属|停用|缺失原件/,
    );
  });

  it('excludes an unread continuation in the same chapter before transmission', async () => {
    const input = setupInput();
    const para = '已读处，后半未读。';
    const parsed = parseTxtBook(new TextEncoder().encode('第一章\n' + para + '\n第二章\n末章。'));
    input.canon!.chapterIndex = 0;
    input.canon!.readAnchor = {
      format: 'txt',
      chapterIndex: 0,
      offset: 3,
      paragraphIndex: 0,
      textLength: para.length,
    };
    input.canonChunks = buildSpoilerSafeTxtChunks(parsed, input.canon!);
    const { context, requests } = setup();
    await assembleWithRecall(input, context);
    expect(requests[0].body).toContain('已读处');
    expect(requests[0].body).not.toMatch(/后半未读|末章|旧开场摘要/);
  });

  it('uses bank data independently while canon recall is disabled, and never sends metadata', async () => {
    const { context, requests } = setup();
    const result = await assembleWithRecall({ ...setupInput(), enableCanonRecall: false }, context);
    expect(result?.recallResult.canonHits).toHaveLength(0);
    expect(result?.dataBankHits[0].excerpt).toBe(note);
    expect(JSON.parse(requests[0].body!).input).toEqual([query, '渡船手记', note, '通用记录']);
  });

  it('does not send hidden blocks, scripts or an incomplete pasted card to the vector service', async () => {
    const input = setupInput();
    input.history[1].content =
      '<think>草稿</think>渡船<script>隐藏脚本</script>\n\x60\x60\x60html\n私密内容';
    const { context, requests } = setup();
    await assembleWithRecall(input, context);
    expect(JSON.parse(requests[0].body!).input[0]).toBe('渡船');
  });

  it('does not dispatch on disabled, misdirected or stale credentials, and does not borrow chat keys', async () => {
    const input = setupInput();
    const unapproved = {
      ...route,
      baseUrl: 'http://127.0.0.1/v1',
      approvedCleartextBaseUrl: 'http://127.0.0.1/v2',
    };
    for (const profile of [
      { ...route, enabled: false },
      { ...route, purpose: 'chat' as const },
      { ...route, purpose: 'image' as const },
      unapproved,
      { ...route, baseUrl: 'https://foo:bar@vectors.invalid' },
    ]) {
      const { context, getProfileApiKey, requests } = setup(profile);
      const result = await assembleWithRecall(input, context);
      expect(getProfileApiKey).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      expect(result?.messages).toEqual(assembleTheaterPrompt(input).messages);
    }
    const { context, requests, getProfileApiKey } = setup();
    getProfileApiKey.mockRejectedValueOnce(new Error('private error'));
    expect((await assembleWithRecall(input, context))?.retrieval).toMatchObject({
      mode: 'fallback',
      sent: false,
    });
    expect(requests).toHaveLength(0);
  });

  it('never looks up a key for pure mode, suppressed history, regeneration, no action, or unverified legacy excerpts', async () => {
    const { context, requests, getProfileApiKey } = setup();
    const input = setupInput();
    const preset = {
      ...input.preset,
      order: input.preset.order.map((row) =>
        row.identifier === 'chatHistory' ? { ...row, enabled: false } : row,
      ),
    };
    for (const patch of [
      { pureTavernMode: true },
      { preset },
      { generationType: 'regenerate' },
      { history: input.history.slice(0, 1) },
      { dataBankDocs: [], canonChunks: undefined },
      { dataBankDocs: [], canonChunks: [] },
    ]) {
      const value = { ...input, ...patch };
      expect(await assembleWithRecall(value, context)).toEqual(assembleTheaterPrompt(value));
    }
    expect(getProfileApiKey).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it('supports explicitly approved no-key LAN profiles, unindexed arrays and whole paragraphs', async () => {
    const baseUrl = 'http://127.0.0.1:8080/v1/embeddings';
    const { context, requests } = setup(
      { ...route, baseUrl, approvedCleartextBaseUrl: baseUrl },
      (rows) => JSON.stringify({ data: rows.map(({ embedding }) => ({ embedding })) }),
    );
    const long = '潮汐'.repeat(100000) + '渡船终点';
    const input = { ...setupInput(), dataBankDocs: [{ ...doc, content: long }] };
    const result = await assembleWithRecall(input, {
      ...context,
      profileStore: { ...context.profileStore, getProfileApiKey: async () => null },
    });
    expect(requests[0].url).toBe(baseUrl);
    expect(requests[0].headers?.Authorization).toBeUndefined();
    expect(JSON.parse(requests[0].body!).input).toContain(long);
    expect(result?.dataBankHits[0].excerpt).toBe(long);
    expect(result?.retrieval?.mode).toBe('semantic');
  });

  const broken: [string, (rows: Row[], c: StreamHttpCallbacks) => string][] = [
    ['incomplete', (rows) => JSON.stringify({ data: rows.slice(1) })],
    ['duplicate index', (rows) => JSON.stringify({ data: rows.map((r) => ({ ...r, index: 0 })) })],
    [
      'wrong dimensions',
      (rows) => {
        rows[1].embedding.push(2);
        return JSON.stringify({ data: rows });
      },
    ],
    [
      'missing index',
      (rows) => JSON.stringify({ data: [{ embedding: [0, 1] }, ...rows.slice(1)] }),
    ],
    [
      'zero vector',
      (rows) => {
        rows[1].embedding = [0, 0];
        return JSON.stringify({ data: rows });
      },
    ],
    [
      'non-numeric',
      (rows) => JSON.stringify({ data: [{ embedding: [false, 1], index: 0 }, ...rows.slice(1)] }),
    ],
    ['provider error body', () => 'denied test-token'],
    [
      'HTTP failure',
      (rows, c) => {
        c.onOpen?.({ status: 429, headers: {} });
        return JSON.stringify({ data: rows });
      },
    ],
    [
      'stream failure despite valid bytes',
      (rows, c) => {
        c.onError?.(new Error('test-token'));
        return JSON.stringify({ data: rows });
      },
    ],
  ];
  it.each(broken)(
    'falls back to the original offline prompt exactly once on %s',
    async (_, response) => {
      const { context, requests } = setup(route, response);
      const input = setupInput();
      const local = assembleTheaterPrompt(input);
      const result = await assembleWithRecall(input, context);
      expect(computeLocalTextVector(query)).toHaveLength(512);
      expect(result?.retrieval).toMatchObject({ mode: 'fallback', sent: true });
      expect(JSON.stringify(result)).not.toContain('test-token');
      expect(result?.messages).toEqual(local.messages);
      expect(result?.recallResult).toEqual(local.recallResult);
      expect(result?.dataBankHits).toEqual(local.dataBankHits);
      expect(requests).toHaveLength(1);
    },
  );

  it('cancels before credential lookup completes without starting a request', async () => {
    const { context, requests } = setup();
    let cancel!: () => void;
    const result = await assembleWithRecall(setupInput(), {
      ...context,
      onAbortReady: (stop) => {
        cancel = stop;
      },
      profileStore: {
        ...context.profileStore,
        getProfileApiKey: async () => {
          cancel();
          return null;
        },
      },
    });
    expect(result).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('aborts a pending native handle even if cancellation races its creation', async () => {
    const { context } = setup();
    const abort = vi.fn(async () => {});
    let cancel!: () => void;
    const result = await assembleWithRecall(setupInput(), {
      ...context,
      onAbortReady: (stop) => {
        cancel = stop;
      },
      http: {
        backendKind: 'mock',
        startStream: async () => {
          cancel();
          return { streamId: 'pending', completed: new Promise<void>(() => {}), abort };
        },
      },
    });
    cancel();
    expect(result).toBeNull();
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('cancels after receiving headers, ignores late data, and cannot enter fallback', async () => {
    const { context } = setup();
    let cancel!: () => void;
    let complete!: () => void;
    let attached!: () => void;
    const ready = new Promise<void>((resolve) => {
      attached = resolve;
    });
    const abort = vi.fn(async () => {});
    const rank = assembleWithRecall(setupInput(), {
      ...context,
      onAbortReady: (stop) => {
        cancel = stop;
      },
      http: {
        backendKind: 'mock',
        startStream: async (_, c) => {
          c.onOpen?.({ status: 200, headers: {} });
          const completed = new Promise<void>((resolve) => {
            complete = () => {
              c.onChunk('late response');
              resolve();
            };
          });
          return {
            streamId: 'late',
            get completed() {
              attached();
              return completed;
            },
            abort,
          };
        },
      },
    });
    await ready;
    cancel();
    complete();
    expect(await rank).toBeNull();
    expect(abort).toHaveBeenCalledTimes(1);
  });
});
