import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  buildGeminiRequestBody,
  buildOpenAIRequestBody,
  deriveGeminiGenerateUrl,
  ModelTimeoutError,
  streamWithFallbackRouting,
} from '@core/ai/client.js';
import { extractSamplingSummary } from '@core/theater/requestLog.js';
import {
  DEFAULT_TRANSPORT_SETTINGS,
  ModelProfileStore,
  normalizeTransportSettings,
  type ModelProfile,
} from '@core/ai/modelProfiles.js';
import type {
  SecretVaultPort,
  StoragePort,
  StorageRecord,
  StreamHttpPort,
} from '@core/ports/index.js';
import {
  clearFinishedActivities,
  dismissModelActivity,
  formatActivityElapsed,
  getRecentPopoverActivities,
  isRetryableActivity,
  patchModelActivity,
  retryButtonLabel,
  shortModelDisplayName,
  summarizeActivityPill,
  upsertModelActivity,
  type ModelActivityItem,
} from '@core/theater/modelActivity.js';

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

const sampleProfile: ModelProfile = {
  id: 'p_main',
  label: '主力模型',
  provider: 'openai',
  purpose: 'chat',
  baseUrl: 'https://example.com/v1',
  model: 'gemini-4-neon',
  approvedCleartextBaseUrl: null,
  enabled: true,
  priority: 0,
  updatedAt: 1,
};

const backupProfile: ModelProfile = {
  ...sampleProfile,
  id: 'p_backup',
  label: '备用模型',
  priority: 1,
};

describe('TransportSettings & ModelProfileStore persistence', () => {
  it('normalizes defaults, 0/empty as unlimited (null), and enforces NO arbitrary upper cap', () => {
    expect(normalizeTransportSettings()).toEqual(DEFAULT_TRANSPORT_SETTINGS);
    expect(
      normalizeTransportSettings({
        streamEnabled: false,
        firstTokenTimeoutSec: 0,
        totalTimeoutSec: 1800,
      }),
    ).toEqual({
      streamEnabled: false,
      firstTokenTimeoutSec: null,
      totalTimeoutSec: 1800,
    });
    expect(
      normalizeTransportSettings({
        firstTokenTimeoutSec: null,
        totalTimeoutSec: 0,
      }),
    ).toEqual({
      streamEnabled: true,
      firstTokenTimeoutSec: null,
      totalTimeoutSec: null,
    });
  });

  it('persists and reloads transport settings in ModelProfileStore', async () => {
    const store = new ModelProfileStore(createMemoryStorage(), createMemoryVault());
    expect(await store.getTransportSettings()).toEqual(DEFAULT_TRANSPORT_SETTINGS);
    const saved = await store.saveTransportSettings({
      streamEnabled: false,
      firstTokenTimeoutSec: 120,
      totalTimeoutSec: 900,
    });
    expect(saved).toEqual({
      streamEnabled: false,
      firstTokenTimeoutSec: 120,
      totalTimeoutSec: 900,
    });
    expect(await store.getTransportSettings()).toEqual(saved);
  });
});

describe('Non-streaming request builders & timeout enforcement', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('supports stream: false on OpenAI body and derives non-stream Gemini generateContent URL', () => {
    const body = buildOpenAIRequestBody(
      'gpt-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      undefined,
      undefined,
      undefined,
      { stream: false },
    );
    expect(body.stream).toBe(false);
    expect(
      deriveGeminiGenerateUrl('https://generativelanguage.googleapis.com', 'models/gemini-2.5-flash'),
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
  });

  it('parses non-stream JSON response cleanly when streamEnabled is false', async () => {
    let sentBody: Record<string, unknown> | undefined;
    let receivedText = '';
    let error: Error | null = null;
    const http: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(req, cb) {
        sentBody = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        cb.onOpen?.({ status: 200, headers: { 'content-type': 'application/json' } });
        cb.onChunk?.(
          JSON.stringify({
            choices: [{ message: { content: '整包返回成功' }, finish_reason: 'stop' }],
          }),
        );
        cb.onDone?.();
        return {
          streamId: 'test-stream-1',
          completed: Promise.resolve(),
          abort: async () => {},
        };
      },
    };
    const handle = streamWithFallbackRouting(
      http,
      [{ profile: sampleProfile, apiKey: 'k' }],
      [{ role: 'user', content: 'hi' }],
      undefined,
      undefined,
      {
        onDelta: (d) => {
          receivedText += d.content;
        },
        onComplete: (res) => {
          receivedText = res.content;
        },
        onError: (err) => {
          error = err;
        },
      },
      undefined,
      { streamEnabled: false, firstTokenTimeoutSec: 30, totalTimeoutSec: null },
    );
    await handle.completed;
    expect(error).toBeNull();
    expect(sentBody?.stream).toBe(false);
    expect(receivedText).toBe('整包返回成功');
  });

  it('enforces firstTokenTimeoutSec, aborts stream, and does NOT fallback-bill backup route', async () => {
    vi.useFakeTimers();
    const aborted = vi.fn(async () => {});
    const attempts: string[] = [];
    let caughtError: Error | null = null;
    const http: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(req, cb) {
        attempts.push(req.url);
        cb.onOpen?.({ status: 200, headers: { 'content-type': 'text/event-stream' } });
        return {
          streamId: 'test-stream-2',
          completed: new Promise<void>(() => {}),
          abort: aborted,
        };
      },
    };

    const handle = streamWithFallbackRouting(
      http,
      [
        { profile: sampleProfile, apiKey: 'k1' },
        { profile: backupProfile, apiKey: 'k2' },
      ],
      [{ role: 'user', content: 'hi' }],
      undefined,
      undefined,
      {
        onDelta: () => {},
        onComplete: () => {},
        onError: (err) => {
          caughtError = err;
        },
      },
      undefined,
      { streamEnabled: true, firstTokenTimeoutSec: 2, totalTimeoutSec: null },
    );

    await vi.advanceTimersByTimeAsync(2100);
    await handle.completed;
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveLength(1);
    expect(caughtError).toBeInstanceOf(ModelTimeoutError);
    expect((caughtError as unknown as ModelTimeoutError).kind).toBe('first_token');
    expect((caughtError as unknown as Error).message).toContain('等待首字超时');
  });

  it('enforces totalTimeoutSec even after first token arrives', async () => {
    vi.useFakeTimers();
    const aborted = vi.fn(async () => {});
    let caughtError: Error | null = null;
    const http: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(_req, cb) {
        cb.onOpen?.({ status: 200, headers: { 'content-type': 'text/event-stream' } });
        cb.onChunk?.('data: {"choices":[{"delta":{"content":"开篇"}}]}\n\n');
        return {
          streamId: 'test-stream-2',
          completed: new Promise<void>(() => {}),
          abort: aborted,
        };
      },
    };

    const handle = streamWithFallbackRouting(
      http,
      [{ profile: sampleProfile, apiKey: 'k1' }],
      [{ role: 'user', content: 'hi' }],
      undefined,
      undefined,
      {
        onDelta: () => {},
        onComplete: () => {},
        onError: (err) => {
          caughtError = err;
        },
      },
      undefined,
      { streamEnabled: true, firstTokenTimeoutSec: 1, totalTimeoutSec: 3 },
    );

    await vi.advanceTimersByTimeAsync(1500);
    expect(caughtError).toBeNull();
    await vi.advanceTimersByTimeAsync(1700);
    await handle.completed;
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(caughtError).toBeInstanceOf(ModelTimeoutError);
    expect((caughtError as unknown as ModelTimeoutError).kind).toBe('total');
  });
});

describe('modelActivity pure registry & pill summary', () => {
  const baseItem = (overrides: Partial<ModelActivityItem>): ModelActivityItem => ({
    id: 'a1',
    sessionId: 's1',
    kind: 'post_turn',
    title: '幕后整理',
    phase: '整理人物与场记',
    modelName: 'models/gemini-2.5-flash',
    routeLabel: '摘要路线',
    status: 'running',
    startedAt: 1000,
    retryMode: 'none',
    ...overrides,
  });

  it('returns invisible summary (0px footprint) when idle or isolated to another session', () => {
    expect(summarizeActivityPill([], 's1', 5000).visible).toBe(false);
    const otherSession = upsertModelActivity([], baseItem({ sessionId: 's2' }));
    expect(summarizeActivityPill(otherSession, 's1', 5000).visible).toBe(false);
  });

  it('formats single & multi running labels and shortens model prefixes', () => {
    expect(shortModelDisplayName('models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
    expect(formatActivityElapsed(0, 800, 1000)).toBe('0.8s');
    expect(formatActivityElapsed(0, 68_000, 70_000)).toBe('1m 08s');

    const one = upsertModelActivity([], baseItem({}));
    const s1 = summarizeActivityPill(one, 's1', 2000);
    expect(s1.visible).toBe(true);
    expect(s1.tone).toBe('running');
    expect(s1.fullLabel).toBe('gemini-2.5-flash · 整理人物与场记');
    expect(s1.compactLabel).toBe('整理人物与场记');

    const two = upsertModelActivity(one, baseItem({ id: 'a2', kind: 'cinema', title: '导演生图', phase: '生图中' }));
    const s2 = summarizeActivityPill(two, 's1', 2000);
    expect(s2.fullLabel).toBe('2 项 · 导演生图');
    expect(s2.compactLabel).toBe('2 项');
  });

  it('auto-expires success flash after 2.5s while keeping errors persistent until dismissed', () => {
    let list = upsertModelActivity([], baseItem({ status: 'done', endedAt: 10_000, detail: '+1 人物 · 1 事实' }));
    expect(summarizeActivityPill(list, 's1', 11_000).visible).toBe(true);
    expect(summarizeActivityPill(list, 's1', 11_000).fullLabel).toBe('✓ +1 人物 · 1 事实');
    expect(summarizeActivityPill(list, 's1', 13_000).visible).toBe(false);

    list = patchModelActivity(list, 'a1', {
      status: 'error',
      errorMessage: '超时',
      retryMode: 'post_turn',
    });
    expect(summarizeActivityPill(list, 's1', 99_000).visible).toBe(true);
    expect(summarizeActivityPill(list, 's1', 99_000).tone).toBe('error');
    expect(isRetryableActivity(list[0])).toBe(true);
    expect(retryButtonLabel(list[0])).toBe('重跑整理');

    const dismissed = dismissModelActivity(list, 'a1');
    expect(summarizeActivityPill(dismissed, 's1', 99_000).visible).toBe(false);
    expect(getRecentPopoverActivities(dismissed, 's1').recent).toHaveLength(0);
  });

  it('clears only finished items and keeps running items untouched', () => {
    let list = upsertModelActivity([], baseItem({ id: 'run', status: 'running' }));
    list = upsertModelActivity(list, baseItem({ id: 'done', status: 'done', endedAt: 2000 }));
    list = upsertModelActivity(list, baseItem({ id: 'err', status: 'error', endedAt: 3000 }));
    const cleaned = clearFinishedActivities(list, 's1');
    expect(cleaned.map((x) => x.id)).toEqual(['run']);
  });

  it('keeps persistent degraded warnings visible after 2.5s until dismissed', () => {
    const list = upsertModelActivity(
      [],
      baseItem({
        id: 'warn',
        status: 'degraded',
        persistentWarning: true,
        endedAt: 1000,
        detail: '幕后已整理 · ⚠️ 1 处时间线超前',
      }),
    );
    const later = summarizeActivityPill(list, 's1', 99_000);
    expect(later.visible).toBe(true);
    expect(later.tone).toBe('warning');
    expect(later.fullLabel).toContain('时间线超前');

    const dismissed = dismissModelActivity(list, 'warn');
    expect(summarizeActivityPill(dismissed, 's1', 99_000).visible).toBe(false);
  });
});

describe('Reasoning effort precedence & Gemini thinkingLevel mapping', () => {
  it('enforces explicit route reasoningEffort over preset include/exclude rules on OpenAI bodies', () => {
    const overridden = buildOpenAIRequestBody(
      'gemini-4-neon',
      [{ role: 'user', content: 'hi' }],
      undefined,
      { reasoning_effort: 'auto', temperature: 0.9 },
      'low',
      ['reasoning_effort'],
    );
    expect(overridden.reasoning_effort).toBe('low');
    expect(overridden.temperature).toBe(0.9);

    const respectDefault = buildOpenAIRequestBody(
      'gemini-4-neon',
      [{ role: 'user', content: 'hi' }],
      undefined,
      { reasoning_effort: 'auto' },
      'default',
    );
    expect(respectDefault.reasoning_effort).toBe('auto');

    const excludedWhenDefault = buildOpenAIRequestBody(
      'gemini-4-neon',
      [{ role: 'user', content: 'hi' }],
      undefined,
      { reasoning_effort: 'high' },
      'default',
      ['reasoning_effort'],
    );
    expect(excludedWhenDefault.reasoning_effort).toBeUndefined();
  });

  it('re-injects explicit reasoning_effort when finalRequestBodyOverride strips or overrides it', async () => {
    let sentBody: Record<string, unknown> | undefined;
    const http: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(req, cb) {
        sentBody = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        cb.onOpen?.({ status: 200, headers: { 'content-type': 'text/event-stream' } });
        cb.onChunk?.(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`,
        );
        cb.onChunk?.('data: [DONE]\n\n');
        cb.onDone?.();
        return {
          streamId: 'test-effort-override',
          completed: Promise.resolve(),
          abort: async () => {},
        };
      },
    };
    const lowProfile: ModelProfile = {
      ...sampleProfile,
      model: 'gemini-4-neon',
      reasoningEffort: 'low',
    };
    const handle = streamWithFallbackRouting(
      http,
      [{ profile: lowProfile, apiKey: 'k' }],
      [{ role: 'user', content: 'hi' }],
      undefined,
      undefined,
      {
        finalRequestBodyOverride: {
          messages: [{ role: 'user', content: 'rewritten' }],
          tools: [{ type: 'function', function: { name: 'soliumbra_reply' } }],
          tool_choice: 'required',
          reasoning_effort: 'auto',
        },
        onDelta: () => {},
        onComplete: () => {},
        onError: (err) => {
          throw err;
        },
      },
    );
    await handle.completed;
    expect(sentBody?.reasoning_effort).toBe('low');
    expect(sentBody?.model).toBe('gemini-4-neon');
    expect(sentBody?.tool_choice).toBe('required');
  });

  it('uses thinkingLevel for Gemini 3+/4+ models and preserves thinkingBudget for 2.5 or omitted model', () => {
    const simple = [{ role: 'user' as const, content: 'hi' }];
    const g3 = buildGeminiRequestBody(simple, undefined, 'low', 'gemini-3.1-pro') as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(g3.generationConfig?.thinkingConfig).toEqual({
      thinkingLevel: 'LOW',
      includeThoughts: true,
    });

    const g4 = buildGeminiRequestBody(simple, undefined, 'xhigh', 'models/gemini-4-neon') as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(g4.generationConfig?.thinkingConfig).toEqual({
      thinkingLevel: 'HIGH',
      includeThoughts: true,
    });

    const g25 = buildGeminiRequestBody(simple, undefined, 'low', 'gemini-2.5-pro') as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(g25.generationConfig?.thinkingConfig).toEqual({
      thinkingBudget: 1024,
      includeThoughts: true,
    });

    const omitted = buildGeminiRequestBody(simple, undefined, 'low') as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(omitted.generationConfig?.thinkingConfig).toEqual({
      thinkingBudget: 1024,
      includeThoughts: true,
    });
  });

  it('reports Gemini thinkingLevel and thinkingBudget alongside OpenAI reasoning_effort in sampling summary', () => {
    expect(extractSamplingSummary({ reasoning_effort: 'low', stream: true })).toEqual([
      { label: 'Reasoning', value: 'low' },
      { label: 'Stream', value: '流式' },
    ]);
    expect(
      extractSamplingSummary({
        generationConfig: { thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: true } },
      }),
    ).toEqual([{ label: 'Thinking', value: 'LOW' }]);
    expect(
      extractSamplingSummary({
        generationConfig: { thinkingConfig: { thinkingBudget: 1024, includeThoughts: true } },
      }),
    ).toEqual([{ label: 'Thinking', value: '1024' }]);
  });
});
