import {
  createSseParser,
  extractGeminiSseDelta,
  extractOpenAISseDelta,
  type SseEvent,
} from '@core/ai/sseParser.js';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { stripConnectionCredentials } from '@core/tavern/sanitize.js';
import {
  deriveOpenAIChatUrl,
  deriveOpenAIModelsUrl,
  isCleartextApproved,
  normalizeEndpointUrl,
} from '@core/net/endpointPolicy.js';
import type { StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';
import type { TavernSamplingParams } from '@core/tavern/preset.js';

export interface PromptChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface RouteAttemptEntry {
  profile: ModelProfile;
  apiKey: string | null;
}

export interface StreamCompletionCallbacks {
  fallbackOnHttpRejectionOnly?: boolean;
  onRouteStart?: (profile: ModelProfile) => void;
  onRouteFallback?: (from: ModelProfile, to: ModelProfile, reason: string) => void;
  onDelta: (delta: { content: string; reasoning: string }) => void;
  onComplete: (summary: {
    profile: ModelProfile;
    content: string;
    reasoning: string;
    chunkCount: number;
  }) => void;
  onError: (error: Error) => void;
}

export interface ActiveGenerationHandle {
  abort(): Promise<void>;
  readonly completed: Promise<void>;
}

export function deriveGeminiBaseUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/v1beta$/i.test(clean) || /\/v1$/i.test(clean)) return clean;
  return `${clean}/v1beta`;
}

export function deriveGeminiStreamUrl(baseUrl: string, model: string): string {
  const apiRoot = deriveGeminiBaseUrl(baseUrl);
  const cleanModel = model.replace(/^models\//i, '');
  return `${apiRoot}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
}

export function deriveGeminiModelsUrl(baseUrl: string): string {
  return `${deriveGeminiBaseUrl(baseUrl)}/models`;
}

export function buildOpenAIRequestBody(
  model: string,
  messages: PromptChatMessage[],
  sampling?: TavernSamplingParams,
  customIncludeBody?: Record<string, unknown>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ...(customIncludeBody ? stripConnectionCredentials(customIncludeBody).value : {}),
    model,
    messages,
    stream: true,
  };
  if (sampling?.temperature !== undefined) body.temperature = sampling.temperature;
  if (sampling?.top_p !== undefined) body.top_p = sampling.top_p;
  if (sampling?.top_k !== undefined) body.top_k = sampling.top_k;
  if (sampling?.frequency_penalty !== undefined)
    body.frequency_penalty = sampling.frequency_penalty;
  if (sampling?.presence_penalty !== undefined) body.presence_penalty = sampling.presence_penalty;
  if (sampling?.max_tokens !== undefined) body.max_tokens = sampling.max_tokens;
  if (sampling?.seed !== undefined) body.seed = sampling.seed;
  if (sampling?.stop && sampling.stop.length > 0) body.stop = sampling.stop;
  return body;
}

export function buildGeminiRequestBody(
  messages: PromptChatMessage[],
  sampling?: TavernSamplingParams,
): Record<string, unknown> {
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemParts.push({ text: msg.content });
    } else {
      const role = msg.role === 'assistant' ? 'model' : 'user';
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push({ text: msg.content });
      } else {
        contents.push({ role, parts: [{ text: msg.content }] });
      }
    }
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '继续叙事。' }] });
  }

  const generationConfig: Record<string, unknown> = {};
  if (sampling?.temperature !== undefined) generationConfig.temperature = sampling.temperature;
  if (sampling?.top_p !== undefined) generationConfig.topP = sampling.top_p;
  if (sampling?.top_k !== undefined) generationConfig.topK = sampling.top_k;
  if (sampling?.presence_penalty !== undefined)
    generationConfig.presencePenalty = sampling.presence_penalty;
  if (sampling?.frequency_penalty !== undefined)
    generationConfig.frequencyPenalty = sampling.frequency_penalty;
  if (sampling?.max_tokens !== undefined) generationConfig.maxOutputTokens = sampling.max_tokens;
  if (sampling?.stop && sampling.stop.length > 0) generationConfig.stopSequences = sampling.stop;

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
}

function assertEndpointPermitted(profile: ModelProfile): void {
  const check = normalizeEndpointUrl(profile.baseUrl);
  if (!check.ok) {
    throw new Error(`端点地址无效：${check.message}`);
  }
  if (!isCleartextApproved(check.endpoint, profile.approvedCleartextBaseUrl)) {
    throw new Error(
      `明文 HTTP 地址 ${check.endpoint.baseUrl} 尚未获得当前端点的显式确认，已阻止出站请求。`,
    );
  }
}

export async function fetchProviderModels(
  http: StreamHttpPort,
  profile: ModelProfile,
  apiKey: string | null,
): Promise<string[]> {
  assertEndpointPermitted(profile);

  const url =
    profile.provider === 'gemini'
      ? deriveGeminiModelsUrl(profile.baseUrl)
      : deriveOpenAIModelsUrl(profile.baseUrl);

  const headers: Record<string, string> = { Accept: 'application/json' };
  const trimmedKey = apiKey?.trim();
  if (trimmedKey) {
    if (profile.provider === 'gemini') {
      headers['x-goog-api-key'] = trimmedKey;
    } else {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }
  }

  let status = 0;
  let body = '';
  let streamErr: Error | null = null;

  const handle = await http.startStream(
    { url, method: 'GET', headers, timeoutMs: 20_000 },
    {
      onOpen: (ev) => {
        status = ev.status;
      },
      onChunk: (chunk) => {
        body += chunk;
      },
      onError: (err) => {
        streamErr = err;
      },
    },
  );
  await handle.completed;

  if (streamErr) throw streamErr;
  if (status === 401 || status === 403) {
    throw new Error(`认证失败（HTTP ${status}），请检查 API Key 或权限配置。`);
  }
  if (status < 200 || status >= 300) {
    throw new Error(`拉取模型列表失败（HTTP ${status}），仍可手动填写模型名。`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new Error('模型列表返回的不是有效 JSON，请手动填写模型名。');
  }

  const ids: string[] = [];
  if (Array.isArray(parsed.data)) {
    for (const item of parsed.data) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).id === 'string'
      ) {
        ids.push((item as Record<string, unknown>).id as string);
      }
    }
  } else if (Array.isArray(parsed.models)) {
    for (const item of parsed.models) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).name === 'string'
      ) {
        ids.push(((item as Record<string, unknown>).name as string).replace(/^models\//, ''));
      }
    }
  }

  return Array.from(new Set(ids)).sort();
}

/** Only fixed diagnostics and the HTTP status are safe to surface in the request log. */
export class ModelResponseError extends Error {
  constructor(status: number, interrupted = false) {
    const reason = interrupted ? '接收回复时中断' : '回复为空或格式无法识别';
    super(
      `请求已发出（HTTP ${status}），${reason}。服务可能计费，未自动重发。请核对模型路线与响应格式。`,
    );
    this.name = 'ModelResponseError';
  }
}

class HttpRejection extends Error {
  constructor(readonly status: number) {
    super('HTTP ' + status + '，模型服务返回错误状态。');
  }
}

function runSingleRouteStream(
  http: StreamHttpPort,
  route: RouteAttemptEntry,
  messages: PromptChatMessage[],
  sampling: TavernSamplingParams | undefined,
  customIncludeBody: Record<string, unknown> | undefined,
  onDelta: (delta: { content: string; reasoning: string }) => void,
  setActiveHandle: (h: StreamHttpHandle | null) => void,
): Promise<{ content: string; reasoning: string; chunkCount: number }> {
  return new Promise((resolve, reject) => {
    try {
      assertEndpointPermitted(route.profile);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    if (!route.profile.model.trim()) {
      reject(new Error(`路线「${route.profile.label}」未填写模型名称。`));
      return;
    }

    const isGemini = route.profile.provider === 'gemini';
    const url = isGemini
      ? deriveGeminiStreamUrl(route.profile.baseUrl, route.profile.model)
      : deriveOpenAIChatUrl(route.profile.baseUrl);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    const trimmedKey = route.apiKey?.trim();
    if (trimmedKey) {
      if (isGemini) {
        headers['x-goog-api-key'] = trimmedKey;
      } else {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }
    }

    const payload = isGemini
      ? buildGeminiRequestBody(messages, sampling)
      : buildOpenAIRequestBody(route.profile.model, messages, sampling, customIncludeBody);

    const parser = createSseParser();
    const extract = isGemini ? extractGeminiSseDelta : extractOpenAISseDelta;
    let httpStatus = 200;
    let format: 'json' | 'sse' | undefined;
    let jsonBody = '';
    let receivedData = false;
    let settled = false;
    let accContent = '';
    let accReasoning = '';
    let chunkCount = 0;

    function accept(events: SseEvent[]): void {
      for (const ev of events) {
        if (ev.data.trim()) receivedData = true;
        const delta = extract(ev);
        if (!delta || (!delta.content && !delta.reasoning)) continue;
        accContent += delta.content;
        accReasoning += delta.reasoning;
        onDelta({ content: delta.content, reasoning: delta.reasoning });
      }
    }

    function fail(error: unknown): void {
      if (settled) return;
      settled = true;
      setActiveHandle(null);
      // A lost connection after the first payload can still represent a paid turn.
      // Ignore SSE heartbeats so a genuine pre-response timeout can use the backup.
      if (receivedData || jsonBody || parser.flush().some((event) => event.data.trim())) {
        reject(new ModelResponseError(httpStatus, true));
      } else {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    }

    void http
      .startStream(
        {
          url,
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          timeoutMs: 300_000,
        },
        {
          onOpen: (ev) => {
            httpStatus = ev.status;
          },
          onChunk: (rawChunk) => {
            if (settled || httpStatus < 200 || httpStatus >= 300) return;
            chunkCount += 1;
            // Proxies can ignore stream:true or mislabel either format. Decide only
            // once, after any leading BOM/whitespace, and never buffer a live SSE stream.
            if (!format) {
              rawChunk = rawChunk.trimStart();
              if (!rawChunk) return;
              format = rawChunk.startsWith('{') ? 'json' : 'sse';
            }
            if (format === 'json') jsonBody += rawChunk;
            else accept(parser.feed(rawChunk));
          },
          onDone: () => {
            if (settled) return;
            settled = true;
            setActiveHandle(null);
            if (httpStatus < 200 || httpStatus >= 300) {
              reject(new HttpRejection(httpStatus));
              return;
            }
            accept(format === 'json' ? [{ event: 'message', data: jsonBody }] : parser.flush());
            if (!accContent.trim()) {
              reject(new ModelResponseError(httpStatus));
              return;
            }
            resolve({ content: accContent, reasoning: accReasoning, chunkCount });
          },
          onError: fail,
        },
      )
      .then((handle) => {
        if (!settled) setActiveHandle(handle);
      })
      .catch(fail);
  });
}

export function streamWithFallbackRouting(
  http: StreamHttpPort,
  routes: RouteAttemptEntry[],
  messages: PromptChatMessage[],
  sampling: TavernSamplingParams | undefined,
  customIncludeBody: Record<string, unknown> | undefined,
  callbacks: StreamCompletionCallbacks,
): ActiveGenerationHandle {
  const activeRoutes = routes.filter((r) => r.profile.enabled && (r.profile.purpose ?? 'chat') === 'chat');
  let userAborted = false;
  let currentHandle: StreamHttpHandle | null = null;

  const completed = (async () => {
    if (activeRoutes.length === 0) {
      callbacks.onError(new Error('尚未启用任何模型路线，请先在设置中配置模型端点。'));
      return;
    }

    for (let i = 0; i < activeRoutes.length; i += 1) {
      if (userAborted) return;
      const route = activeRoutes[i];
      callbacks.onRouteStart?.(route.profile);

      let emittedAnyOutput = false;
      try {
        const result = await runSingleRouteStream(
          http,
          route,
          messages,
          sampling,
          customIncludeBody,
          (delta) => {
            if (userAborted) return;
            if (delta.content || delta.reasoning) emittedAnyOutput = true;
            callbacks.onDelta(delta);
          },
          (h) => {
            currentHandle = h;
            if (userAborted && h) void h.abort().catch(() => {});
          },
        );

        if (userAborted) return;

        callbacks.onComplete({
          profile: route.profile,
          content: result.content,
          reasoning: result.reasoning,
          chunkCount: result.chunkCount,
        });
        return;
      } catch (err) {
        if (userAborted) return;
        const error = err instanceof Error ? err : new Error(String(err));
        // Only pre-response failures may advance to an explicitly enabled backup.
        const backup = activeRoutes[i + 1];
        const eligible = !callbacks.fallbackOnHttpRejectionOnly ||
          (error instanceof HttpRejection && (error.status === 429 || (error.status >= 500 && error.status < 600)));
        if (backup && eligible && !emittedAnyOutput && !(error instanceof ModelResponseError)) {
          callbacks.onRouteFallback?.(route.profile, backup.profile, error.message);
          continue;
        }
        callbacks.onError(error);
        return;
      }
    }
  })();

  return {
    completed,
    abort: async () => {
      userAborted = true;
      if (currentHandle) {
        await currentHandle.abort();
      }
    },
  };
}
