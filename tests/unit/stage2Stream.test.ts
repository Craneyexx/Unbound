import { describe, expect, it, vi } from 'vitest';
import {
  ModelResponseError,
  streamWithFallbackRouting,
  type RouteAttemptEntry,
} from '@core/ai/client.js';
import type { StreamHttpCallbacks, StreamHttpPort, StreamHttpRequest } from '@core/ports/index.js';

function route(id: string, provider: 'openai' | 'gemini' = 'openai'): RouteAttemptEntry {
  return {
    profile: {
      id,
      label: id,
      provider,
      baseUrl: 'https://' + id + '.example/v1',
      model: 'story',
      enabled: true,
      priority: 0,
      updatedAt: 0,
      approvedCleartextBaseUrl: null,
    },
    apiKey: null,
  };
}

const reply = (content: string) => JSON.stringify({ choices: [{ message: { content } }] });

// Real routing and parser, with only the native byte stream replaced.
function start(
  respond: (stream: StreamHttpCallbacks) => void,
  provider: 'openai' | 'gemini' = 'openai',
) {
  const requests: StreamHttpRequest[] = [];
  const abort = vi.fn(async () => {});
  const result = {
    onRouteFallback: vi.fn(),
    onDelta: vi.fn(),
    onComplete: vi.fn(),
    onError: vi.fn(),
  };
  const transport: StreamHttpPort = {
    backendKind: 'mock',
    async startStream(req, callbacks) {
      requests.push(req);
      let finish!: () => void;
      const completed = new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (requests.length === 1) {
        respond({
          ...callbacks,
          onDone: () => {
            callbacks.onDone?.();
            finish();
          },
          onError: (error) => {
            callbacks.onError?.(error);
            finish();
          },
        });
      } else {
        callbacks.onOpen?.({ status: 200, headers: {} });
        callbacks.onChunk('data: ' + reply('备用回复') + '\n\n');
        callbacks.onDone?.();
        finish();
      }
      return { streamId: String(requests.length), completed, abort };
    },
  };
  const handle = streamWithFallbackRouting(
    transport,
    [route('main', provider), route('backup')],
    [{ role: 'user', content: '灯亮了吗？' }],
    undefined,
    undefined,
    result,
  );
  return { requests, abort, handle, ...result };
}

describe('Stage 2 · one user action, one billable reply', () => {
  it('accepts a complete OpenAI message fragmented across JSON chunks without retry or truncation', async () => {
    const story = '江上灯影'.repeat(40_000);
    const data = JSON.stringify(
      { choices: [{ message: { reasoning_content: '思路', content: ['听。', { text: story }] } }] },
      null,
      2,
    );
    const result = start((stream) => {
      stream.onOpen?.({
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
      stream.onChunk('\uFEFF\n');
      stream.onChunk('  ' + data.slice(0, 1));
      stream.onChunk(data.slice(1, -7));
      stream.onChunk(data.slice(-7));
      stream.onDone?.();
    });
    await result.handle.completed;
    expect(result.requests).toHaveLength(1);
    expect(JSON.parse(result.requests[0].body!)).toMatchObject({ stream: true, model: 'story' });
    expect(result.onRouteFallback).not.toHaveBeenCalled();
    expect(result.onDelta).toHaveBeenCalledExactlyOnceWith({
      content: '听。' + story,
      reasoning: '思路',
    });
    expect(result.onComplete).toHaveBeenCalledExactlyOnceWith({
      profile: route('main').profile,
      content: '听。' + story,
      reasoning: '思路',
      chunkCount: 4,
    });
  });

  it('handles Gemini JSON even when the proxy labels it as an event stream', async () => {
    const result = start((stream) => {
      stream.onOpen?.({ status: 200, headers: { 'content-type': 'text/event-stream' } });
      stream.onChunk(
        JSON.stringify({
          candidates: [{ content: { parts: [{ thought: true, text: '思路' }, { text: '渔火' }] } }],
        }),
      );
      stream.onDone?.();
    }, 'gemini');
    await result.handle.completed;
    expect(result.requests).toHaveLength(1);
    expect(result.onDelta).toHaveBeenCalledExactlyOnceWith({ content: '渔火', reasoning: '思路' });
  });

  it('rejects a malformed Gemini response without throwing inside the native bridge callback', async () => {
    const result = start((stream) => {
      stream.onOpen?.({ status: 200, headers: {} });
      stream.onChunk('data: {"candidates":[null]}\n\n');
      stream.onChunk('data: {"candidates":[{"content":{"parts":[null]}}]}\n\n');
      stream.onDone?.();
    }, 'gemini');
    await result.handle.completed;
    expect(result.requests).toHaveLength(1);
    expect(result.onError).toHaveBeenCalledExactlyOnceWith(expect.any(ModelResponseError));
  });

  it('still publishes SSE immediately, including a final unframed event and no duplicate output', async () => {
    let stream!: StreamHttpCallbacks;
    const result = start((s) => {
      stream = s;
    });
    stream.onOpen?.({ status: 200, headers: { 'content-type': 'application/json' } });
    stream.onChunk('\uFEFF: keep-alive\r\nda');
    stream.onChunk('ta: ' + reply('灯') + '\r\n\r\n');
    expect(result.onDelta).toHaveBeenCalledExactlyOnceWith({ content: '灯', reasoning: '' });
    stream.onChunk('data: ' + reply('影'));
    stream.onDone?.();
    await result.handle.completed;
    expect(result.onDelta).toHaveBeenCalledTimes(2);
    expect(result.onComplete).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content: '灯影' }),
    );
  });

  it.each([
    ['empty response', ''],
    ['no message', reply('    ')],
    ['invalid JSON', '{"choices":'],
    ['gateway page', '<html>gateway private detail</html>'],
    ['missing object', '{"choices":[null]}'],
    ['JSON error envelope', '{"error":{"message":"private detail"}}'],
    ['SSE failure', 'event: error\ndata: {"error":"private detail"}\n\n'],
    ['SSE null', 'data: null\n\n'],
    ['done without text', 'data: [DONE]\n\n'],
  ])(
    'reports %s on HTTP success without exposing provider text or sending again',
    async (_, body) => {
      const result = start((stream) => {
        stream.onOpen?.({ status: 200, headers: {} });
        stream.onChunk(body);
        stream.onDone?.();
      });
      await result.handle.completed;
      expect(result.requests).toHaveLength(1);
      expect(result.onRouteFallback).not.toHaveBeenCalled();
      expect(result.onComplete).not.toHaveBeenCalled();
      expect(result.onError).toHaveBeenCalledExactlyOnceWith(expect.any(ModelResponseError));
      const message = result.onError.mock.calls[0][0].message;
      expect(message).toContain('请求已发出');
      expect(message).toContain('未自动重发');
      expect(message).not.toContain('private detail');
    },
  );

  it.each([
    ['JSON', reply('已生成')],
    ['SSE', 'data: ' + reply('已生成') + '\n\n'],
    ['unfinished SSE', 'data: {"choices":['],
  ])('prevents resending after a %s body followed by a transport failure', async (_, body) => {
    const result = start((stream) => {
      stream.onOpen?.({ status: 200, headers: {} });
      stream.onChunk(body);
      stream.onError?.(new Error('transport timeout'));
    });
    await result.handle.completed;
    expect(result.requests).toHaveLength(1);
    expect(result.onError).toHaveBeenCalledExactlyOnceWith(expect.any(ModelResponseError));
  });

  it.each(['HTTP 503', 'timeout'])(
    'retains configured fallback on %s before a reply',
    async (mode) => {
      const result = start((stream) => {
        if (mode === 'HTTP 503') {
          stream.onOpen?.({ status: 503, headers: {} });
          stream.onChunk('{"error":"private detail"}');
          stream.onDone?.();
        } else {
          stream.onOpen?.({ status: 200, headers: {} });
          stream.onChunk(': heartbeat\n\n');
          stream.onError?.(new Error('timed out'));
        }
      });
      await result.handle.completed;
      expect(result.requests).toHaveLength(2);
      expect(result.onRouteFallback).toHaveBeenCalledOnce();
      expect(result.onRouteFallback.mock.calls[0][2]).not.toContain('private detail');
      expect(result.onComplete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ content: '备用回复' }),
      );
    },
  );

  it('ignores late bytes from a failed connection while the backup completes', async () => {
    const result = start((stream) => {
      stream.onError?.(new Error('connection refused'));
      stream.onChunk('data: ' + reply('迟到的回复') + '\n\n');
      stream.onDone?.();
    });
    await result.handle.completed;
    expect(result.requests).toHaveLength(2);
    expect(result.onDelta).toHaveBeenCalledExactlyOnceWith({ content: '备用回复', reasoning: '' });
    expect(result.onError).not.toHaveBeenCalled();
  });

  it('cancels a pending native handle and ignores late body, completion and routing callbacks', async () => {
    let stream!: StreamHttpCallbacks;
    const result = start((s) => {
      stream = s;
    });
    await result.handle.abort();
    stream.onOpen?.({ status: 200, headers: {} });
    stream.onChunk('data: ' + reply('迟到的一幕') + '\n\n');
    stream.onDone?.();
    await result.handle.completed;
    expect(result.abort).toHaveBeenCalledOnce();
    expect(result.onRouteFallback).not.toHaveBeenCalled();
    expect(result.onDelta).not.toHaveBeenCalled();
    expect(result.onComplete).not.toHaveBeenCalled();
    expect(result.onError).not.toHaveBeenCalled();
  });
});
