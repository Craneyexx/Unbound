import {
  createSseParser,
  createToolCallArgumentExtractor,
  extractGeminiSseDelta,
  extractOpenAISseDelta,
  type SseEvent,
} from '@core/ai/sseParser.js';
import type { ModelProfile, ReasoningEffort } from '@core/ai/modelProfiles.js';
import { stripConnectionCredentials } from '@core/tavern/sanitize.js';
import { applyFinalRequestBodyProcessing } from '@core/tavern/spresetEngine.js';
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
  finalRequestBodyOverride?: Record<string, unknown>;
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

export interface StreamTransportOptions {
  streamEnabled?: boolean;
  firstTokenTimeoutSec?: number | null;
  totalTimeoutSec?: number | null;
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

export function deriveGeminiGenerateUrl(baseUrl: string, model: string): string {
  const apiRoot = deriveGeminiBaseUrl(baseUrl);
  const cleanModel = model.replace(/^models\//i, '');
  return `${apiRoot}/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

export function deriveGeminiModelsUrl(baseUrl: string): string {
  return `${deriveGeminiBaseUrl(baseUrl)}/models`;
}

/**
 * Prevents HTTP 400 rejections caused by empty turns, leading assistant turns
 * on strict OpenAI-compatible proxies (Claude/Gemini relays), or consecutive
 * identical user/assistant turns (e.g. retrying after an empty 200 response).
 */
export function normalizeOpenAIMessages(messages: PromptChatMessage[]): PromptChatMessage[] {
  const out: PromptChatMessage[] = [];
  for (const msg of messages) {
    if (!msg.content || !msg.content.trim()) continue;
    const prev = out[out.length - 1];
    if (prev && (msg.role === 'user' || msg.role === 'assistant') && prev.role === msg.role) {
      prev.content = `${prev.content}\n\n${msg.content}`;
    } else {
      out.push({ role: msg.role, content: msg.content });
    }
  }
  const firstNonSystemIdx = out.findIndex((m) => m.role !== 'system');
  if (firstNonSystemIdx >= 0 && out[firstNonSystemIdx].role === 'assistant') {
    out.splice(firstNonSystemIdx, 0, {
      role: 'user',
      content: '请承接以下开篇场景继续叙事。',
    });
  }
  return out;
}

export function buildOpenAIRequestBody(
  model: string,
  messages: PromptChatMessage[],
  sampling?: TavernSamplingParams,
  customIncludeBody?: Record<string, unknown>,
  reasoningEffort?: ReasoningEffort,
  customExcludeBody?: readonly string[],
  options?: { stream?: boolean },
): Record<string, unknown> {
  const normalizedMessages = normalizeOpenAIMessages(messages);
  let body: Record<string, unknown> = {
    ...(customIncludeBody ? stripConnectionCredentials(customIncludeBody).value : {}),
    model,
    messages: normalizedMessages.length > 0 ? normalizedMessages : messages,
    stream: options?.stream ?? true,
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
  if (customExcludeBody?.length) {
    body = applyFinalRequestBodyProcessing(body, { customExcludeBody });
  }
  if (reasoningEffort && reasoningEffort !== 'default') {
    // Explicit route-level reasoning effort wins over preset include/exclude rules.
    body.reasoning_effort = reasoningEffort;
  }
  return body;
}

function isGeminiLevelThinkingModel(model?: string): boolean {
  if (!model) return false;
  return /(?:^|\/)gemini-(?:[3-9]|\d{2,})(?:[.\-_]|$)/i.test(model.trim());
}

function geminiThinkingConfig(
  effort?: ReasoningEffort,
  model?: string,
): Record<string, unknown> | undefined {
  if (isGeminiLevelThinkingModel(model)) {
    switch (effort) {
      case 'none':
        return { thinkingBudget: 0 };
      case 'low':
        return { thinkingLevel: 'LOW', includeThoughts: true };
      case 'medium':
        return { thinkingLevel: 'MEDIUM', includeThoughts: true };
      case 'high':
      case 'xhigh':
        return { thinkingLevel: 'HIGH', includeThoughts: true };
      default:
        return undefined;
    }
  }
  switch (effort) {
    case 'none':
      return { thinkingBudget: 0 };
    case 'low':
      return { thinkingBudget: 1024, includeThoughts: true };
    case 'medium':
      return { thinkingBudget: 4096, includeThoughts: true };
    case 'high':
      return { thinkingBudget: 12288, includeThoughts: true };
    case 'xhigh':
      return { thinkingBudget: 24576, includeThoughts: true };
    default:
      return undefined;
  }
}

const GEMINI_LITERARY_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
] as const;

const KNOWN_FINISH_REASONS = new Set([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
  'function_call',
  'STOP',
  'MAX_TOKENS',
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'RECITATION',
  'SPII',
  'IMAGE_SAFETY',
  'OTHER',
  'MALFORMED_FUNCTION_CALL',
]);

function safeFinishCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return KNOWN_FINISH_REASONS.has(trimmed) ? trimmed : undefined;
}

export function buildGeminiRequestBody(
  messages: PromptChatMessage[],
  sampling?: TavernSamplingParams,
  reasoningEffort?: ReasoningEffort,
  model?: string,
): Record<string, unknown> {
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const msg of messages) {
    if (!msg.content.trim()) continue;
    if (msg.role === 'system') {
      systemParts.push({ text: msg.content });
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
  } else if (contents[0].role === 'model') {
    // Gemini native API requires the conversation contents to start with a user turn.
    contents.unshift({ role: 'user', parts: [{ text: '请承接以下开篇场景继续叙事。' }] });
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
  const thinking = geminiThinkingConfig(reasoningEffort, model);
  if (thinking) generationConfig.thinkingConfig = thinking;

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
    safetySettings: GEMINI_LITERARY_SAFETY_SETTINGS.map((s) => ({ ...s })),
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
  constructor(status: number, interrupted = false, fixedReason?: string) {
    const reason =
      fixedReason ?? (interrupted ? '接收回复时中断' : '回复为空或格式无法识别');
    super(
      `请求已发出（HTTP ${status}），${reason}。服务可能计费，未自动重发。请核对模型路线与响应格式。`,
    );
    this.name = 'ModelResponseError';
  }
}

export class ModelTimeoutError extends ModelResponseError {
  readonly kind: 'first_token' | 'total';
  readonly timeoutSec: number;

  constructor(kind: 'first_token' | 'total', timeoutSec: number) {
    const reason =
      kind === 'first_token'
        ? `等待首字超时（超过 ${timeoutSec} 秒未收到首个字）`
        : `生成总耗时超时（超过 ${timeoutSec} 秒）`;
    super(0, true, reason);
    this.name = 'ModelTimeoutError';
    this.kind = kind;
    this.timeoutSec = timeoutSec;
    this.message =
      kind === 'first_token'
        ? `等待首字超时（已超过 ${timeoutSec} 秒未收到首个字，请求已发出）。可在「模型路由 · 流式与超时控制」调大首字超时或设为不限后重试。`
        : `生成总耗时超时（已超过 ${timeoutSec} 秒，请求已发出）。可在「模型路由 · 流式与超时控制」调大全部超时或设为不限后重试。`;
  }
}

class HttpRejection extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}，模型服务返回错误状态。`);
  }
}

function extractTextFromMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? String((part as { text: string }).text) : ''))
      .join('\n');
  }
  return '';
}

function buildFinalPayloadForRoute(
  isGemini: boolean,
  route: RouteAttemptEntry,
  messages: PromptChatMessage[],
  sampling: TavernSamplingParams | undefined,
  customIncludeBody: Record<string, unknown> | undefined,
  customExcludeBody: readonly string[] | undefined,
  overrideBody: Record<string, unknown> | undefined,
  streamEnabled = true,
): Record<string, unknown> {
  if (overrideBody) {
    const clean = stripConnectionCredentials(overrideBody).value;
    if (!isGemini) {
      const explicitEffort =
        route.profile.reasoningEffort && route.profile.reasoningEffort !== 'default'
          ? { reasoning_effort: route.profile.reasoningEffort }
          : {};
      return {
        ...clean,
        model: route.profile.model,
        stream: streamEnabled,
        ...explicitEffort,
      };
    }
    const rawMsgs = Array.isArray(clean.messages) ? clean.messages : [];
    const convertedMsgs: PromptChatMessage[] = rawMsgs
      .map((m) => {
        if (!m || typeof m !== 'object') return null;
        const msg = m as Record<string, unknown>;
        const roleRaw = String(msg.role ?? 'user');
        const text = extractTextFromMessageContent(msg.content);
        if (!text.trim()) return null;
        const role: PromptChatMessage['role'] =
          roleRaw === 'system' ? 'system' : roleRaw === 'assistant' || roleRaw === 'model' ? 'assistant' : 'user';
        return { role, content: text };
      })
      .filter((x): x is PromptChatMessage => Boolean(x));
    const baseGemini = buildGeminiRequestBody(
      convertedMsgs.length > 0 ? convertedMsgs : messages,
      sampling,
      route.profile.reasoningEffort,
      route.profile.model,
    );
    if (Array.isArray(clean.tools) && clean.tools.length > 0) {
      const fnDecls = clean.tools
        .map((t) => {
          if (!t || typeof t !== 'object') return null;
          const fn = (t as Record<string, unknown>).function as Record<string, unknown> | undefined;
          if (!fn || typeof fn.name !== 'string') return null;
          return {
            name: fn.name,
            description: typeof fn.description === 'string' ? fn.description : undefined,
            parameters: fn.parameters,
          };
        })
        .filter(Boolean);
      if (fnDecls.length > 0) {
        baseGemini.tools = [{ functionDeclarations: fnDecls }];
      }
    }
    if (clean.toolConfig && typeof clean.toolConfig === 'object') {
      baseGemini.toolConfig = clean.toolConfig;
    }
    return baseGemini;
  }

  return isGemini
    ? buildGeminiRequestBody(messages, sampling, route.profile.reasoningEffort, route.profile.model)
    : buildOpenAIRequestBody(
        route.profile.model,
        messages,
        sampling,
        customIncludeBody,
        route.profile.reasoningEffort,
        customExcludeBody,
        { stream: streamEnabled },
      );
}

function runSingleRouteStream(
  http: StreamHttpPort,
  route: RouteAttemptEntry,
  messages: PromptChatMessage[],
  sampling: TavernSamplingParams | undefined,
  customIncludeBody: Record<string, unknown> | undefined,
  onDelta: (delta: { content: string; reasoning: string }) => void,
  setActiveHandle: (h: StreamHttpHandle | null) => void,
  customExcludeBody?: readonly string[],
  finalRequestBodyOverride?: Record<string, unknown>,
  transport?: StreamTransportOptions,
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

    const streamEnabled = transport?.streamEnabled !== false;
    const isGemini = route.profile.provider === 'gemini';
    const url = route.profile.exactEndpoint
      ? route.profile.baseUrl.replace(/\/+$/, '')
      : isGemini
        ? streamEnabled
          ? deriveGeminiStreamUrl(route.profile.baseUrl, route.profile.model)
          : deriveGeminiGenerateUrl(route.profile.baseUrl, route.profile.model)
        : deriveOpenAIChatUrl(route.profile.baseUrl);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: streamEnabled ? 'text/event-stream' : 'application/json',
    };
    const trimmedKey = route.apiKey?.trim();
    if (trimmedKey) {
      if (isGemini) {
        headers['x-goog-api-key'] = trimmedKey;
        try {
          if (new URL(url).hostname.toLowerCase() !== 'generativelanguage.googleapis.com') {
            headers.Authorization = `Bearer ${trimmedKey}`;
          }
        } catch {
          // ignore invalid URL
        }
      } else {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }
    }

    const payload = buildFinalPayloadForRoute(
      isGemini,
      route,
      messages,
      sampling,
      customIncludeBody,
      customExcludeBody,
      finalRequestBodyOverride,
      streamEnabled,
    );

    const firstTokenTimeoutSec =
      streamEnabled &&
      typeof transport?.firstTokenTimeoutSec === 'number' &&
      Number.isFinite(transport.firstTokenTimeoutSec) &&
      transport.firstTokenTimeoutSec > 0
        ? Math.max(1, Math.round(transport.firstTokenTimeoutSec))
        : null;
    const totalTimeoutSec =
      typeof transport?.totalTimeoutSec === 'number' &&
      Number.isFinite(transport.totalTimeoutSec) &&
      transport.totalTimeoutSec > 0
        ? Math.max(1, Math.round(transport.totalTimeoutSec))
        : null;
    const nativeTimeoutMs = totalTimeoutSec
      ? Math.max(totalTimeoutSec * 1000, 1000)
      : 3_600_000;

    const parser = createSseParser();
    const toolExtractor = createToolCallArgumentExtractor();
    const extract = isGemini ? extractGeminiSseDelta : extractOpenAISseDelta;
    let httpStatus = 200;
    let format: 'json' | 'sse' | undefined = streamEnabled ? undefined : 'json';
    let jsonBody = '';
    let receivedData = false;
    let receivedFirstToken = false;
    let settled = false;
    let accContent = '';
    let accReasoning = '';
    let chunkCount = 0;
    let sseEventCount = 0;
    let usedToolCalls = false;
    let lastFinishReason: string | undefined;
    let lastBlockReason: string | undefined;
    let currentHandle: StreamHttpHandle | null = null;
    let firstTokenTimer: ReturnType<typeof setTimeout> | null = null;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;

    function clearTimers(): void {
      if (firstTokenTimer !== null) {
        clearTimeout(firstTokenTimer);
        firstTokenTimer = null;
      }
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
    }

    function clearFirstTokenTimer(): void {
      if (firstTokenTimer !== null) {
        clearTimeout(firstTokenTimer);
        firstTokenTimer = null;
      }
    }

    function cleanup(): void {
      clearTimers();
      setActiveHandle(null);
    }

    function triggerTimeout(kind: 'first_token' | 'total', seconds: number): void {
      if (settled) return;
      settled = true;
      const toAbort = currentHandle;
      cleanup();
      if (toAbort) void toAbort.abort().catch(() => {});
      reject(new ModelTimeoutError(kind, seconds));
    }

    if (firstTokenTimeoutSec !== null) {
      firstTokenTimer = setTimeout(
        () => triggerTimeout('first_token', firstTokenTimeoutSec),
        firstTokenTimeoutSec * 1000,
      );
    }
    if (totalTimeoutSec !== null) {
      totalTimer = setTimeout(
        () => triggerTimeout('total', totalTimeoutSec),
        totalTimeoutSec * 1000,
      );
    }

    function accept(events: SseEvent[]): void {
      for (const ev of events) {
        if (ev.data.trim()) {
          receivedData = true;
          sseEventCount += 1;
        }
        const delta = extract(ev);
        if (!delta) continue;
        const safeFinish = safeFinishCode(delta.finishReason);
        if (safeFinish) lastFinishReason = safeFinish;
        const safeBlock = safeFinishCode(delta.blockReason);
        if (safeBlock) lastBlockReason = safeBlock;
        let outContent = delta.content;
        let outReasoning = delta.reasoning;
        if (delta.toolCallArgDelta) {
          usedToolCalls = true;
          const extractedTool = toolExtractor.feed(delta.toolCallArgDelta);
          outContent += extractedTool.content;
          outReasoning += extractedTool.reasoning;
        }
        if (!outContent && !outReasoning) continue;
        if (!receivedFirstToken) {
          receivedFirstToken = true;
          clearFirstTokenTimer();
        }
        accContent += outContent;
        accReasoning += outReasoning;
        onDelta({ content: outContent, reasoning: outReasoning });
      }
    }

    function fail(error: unknown): void {
      if (settled) return;
      settled = true;
      cleanup();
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
          timeoutMs: nativeTimeoutMs,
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
              format = rawChunk.startsWith('{') || rawChunk.startsWith('[') ? 'json' : 'sse';
            }
            if (format === 'json') jsonBody += rawChunk;
            else accept(parser.feed(rawChunk));
          },
          onDone: () => {
            if (settled) return;
            settled = true;
            cleanup();
            if (httpStatus < 200 || httpStatus >= 300) {
              reject(new HttpRejection(httpStatus));
              return;
            }
            accept(format === 'json' ? [{ event: 'message', data: jsonBody }] : parser.flush());
            if (usedToolCalls) {
              const tail = toolExtractor.flush();
              if (tail.content || tail.reasoning) {
                accContent += tail.content;
                accReasoning += tail.reasoning;
                onDelta(tail);
              }
            }
            if (!accContent.trim()) {
              const reasonCode = lastBlockReason ?? lastFinishReason;
              if (
                reasonCode === 'SAFETY' ||
                reasonCode === 'PROHIBITED_CONTENT' ||
                reasonCode === 'BLOCKLIST' ||
                reasonCode === 'SPII' ||
                reasonCode === 'IMAGE_SAFETY' ||
                reasonCode === 'content_filter'
              ) {
                reject(
                  new ModelResponseError(
                    httpStatus,
                    false,
                    `触发上游内容安全拦截（${reasonCode}）导致空回，可微调措辞或切换路线后点「从这里续写」`,
                  ),
                );
                return;
              }
              if (accReasoning.trim()) {
                reject(
                  new ModelResponseError(
                    httpStatus,
                    false,
                    `仅输出了思考过程但正文为空${reasonCode ? `（${reasonCode}）` : ''}（可调低思考强度如 Low/None 或增大 max_tokens 后点「从这里续写」）`,
                  ),
                );
                return;
              }
              if (reasonCode === 'length' || reasonCode === 'MAX_TOKENS') {
                reject(
                  new ModelResponseError(
                    httpStatus,
                    false,
                    `输出触及上限（${reasonCode}）且正文为空（请调低思考强度或增大预设 max_tokens 后点「从这里续写」）`,
                  ),
                );
                return;
              }
              if (reasonCode === 'RECITATION') {
                reject(
                  new ModelResponseError(
                    httpStatus,
                    false,
                    '触发上游原文复述拦截（RECITATION）导致空回，可换一种提问方式后重试',
                  ),
                );
                return;
              }
              if (chunkCount === 0 || sseEventCount === 0) {
                reject(
                  new ModelResponseError(
                    httpStatus,
                    false,
                    '上游返回了空白响应体（多见于中转站超时、限流静默空回或思考额度耗尽）',
                  ),
                );
                return;
              }
              reject(new ModelResponseError(httpStatus));
              return;
            }
            resolve({ content: accContent, reasoning: accReasoning, chunkCount });
          },
          onError: fail,
        },
      )
      .then((handle) => {
        if (settled) {
          void handle.abort().catch(() => {});
          return;
        }
        currentHandle = handle;
        const wrappedHandle: StreamHttpHandle = {
          streamId: handle.streamId,
          completed: handle.completed,
          abort: async () => {
            clearTimers();
            await handle.abort();
          },
        };
        setActiveHandle(wrappedHandle);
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
  customExcludeBody?: readonly string[],
  transport?: StreamTransportOptions,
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
          customExcludeBody,
          callbacks.finalRequestBodyOverride,
          transport,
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
