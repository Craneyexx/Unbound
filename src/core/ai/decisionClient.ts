/**
 * Pure-TS client for Google's Gemini Decisions API (`/v1beta/decisions`).
 *
 * Uses `gemini-decision-2` (or user-specified decision model) for ultra-fast (~120ms),
 * zero-output-token calibrated probability gating of Fate Dice rolls and scene tension.
 * Strictly BYOK and fault-isolated: any timeout, unsupported relay (404), or malformed
 * response gracefully returns `{ ok: false }` so callers fall back immediately to zero-cost
 * local heuristics.
 *
 * Zero React, DOM, or Capacitor imports.
 */

import { deriveGeminiBaseUrl } from '@core/ai/client.js';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import {
  deriveOpenAIChatUrl,
  isCleartextApproved,
  normalizeEndpointUrl,
} from '@core/net/endpointPolicy.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import type { SceneTension } from '@core/theater/fateDice.js';

export const DEFAULT_GEMINI_DECISION_MODEL = 'gemini-decision-2';
export const DEFAULT_DECISION_ROLL_THRESHOLD = 0.55;

export function deriveGeminiDecisionsUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/decisions$/i.test(clean)) return clean;
  return `${deriveGeminiBaseUrl(clean)}/decisions`;
}

function isGoogleOfficialHost(urlStr: string): boolean {
  try {
    return new URL(urlStr).hostname.toLowerCase() === 'generativelanguage.googleapis.com';
  } catch {
    return false;
  }
}

export interface ParsedGeminiDecision {
  ok: true;
  shouldRoll: boolean;
  probability: number;
  sceneTension?: SceneTension;
}

export interface ParsedGeminiDecisionError {
  ok: false;
  error: string;
}

export function parseGeminiDecisionResponse(
  rawText: string,
  threshold = DEFAULT_DECISION_ROLL_THRESHOLD,
): ParsedGeminiDecision | ParsedGeminiDecisionError {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '决策接口返回空内容。' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: '决策接口返回非合法 JSON。' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '决策接口返回格式异常。' };
  }
  const obj = parsed as Record<string, unknown>;
  const answers = obj.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return { ok: false, error: '决策接口缺少 answers 字段。' };
  }
  const answersMap = answers as Record<string, unknown>;
  const rollAnswer = answersMap.needs_fate_roll;
  if (!rollAnswer || typeof rollAnswer !== 'object' || Array.isArray(rollAnswer)) {
    return { ok: false, error: '决策接口缺少 needs_fate_roll 回答。' };
  }
  const noul = Number((rollAnswer as Record<string, unknown>).noul);
  if (!Number.isFinite(noul) || noul < 0 || noul > 1) {
    return { ok: false, error: 'needs_fate_roll.noul 概率值无效。' };
  }

  let sceneTension: SceneTension | undefined;
  const tensionAnswer = answersMap.scene_tension;
  if (tensionAnswer && typeof tensionAnswer === 'object' && !Array.isArray(tensionAnswer)) {
    const rawChoice = (tensionAnswer as Record<string, unknown>).choice;
    if (rawChoice === 'calm' || rawChoice === 'tense' || rawChoice === 'crisis') {
      sceneTension = rawChoice;
    }
  }

  return {
    ok: true,
    shouldRoll: noul >= threshold,
    probability: noul,
    sceneTension,
  };
}

/**
 * Parses an OpenAI-compatible `/chat/completions` JSON response (or a proxied Gemini
 * Decisions JSON payload) into a calibrated fate-roll decision.
 */
export function parseOpenAIDecisionResponse(
  rawText: string,
  threshold = DEFAULT_DECISION_ROLL_THRESHOLD,
): ParsedGeminiDecision | ParsedGeminiDecisionError {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '决策接口返回空内容。' };
  }
  let outer: unknown;
  try {
    outer = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: '决策接口返回非合法 JSON。' };
  }
  if (!outer || typeof outer !== 'object' || Array.isArray(outer)) {
    return { ok: false, error: '决策接口返回格式异常。' };
  }
  const outerObj = outer as Record<string, unknown>;
  if (outerObj.answers && typeof outerObj.answers === 'object') {
    return parseGeminiDecisionResponse(trimmed, threshold);
  }

  let content = '';
  if (Array.isArray(outerObj.choices) && outerObj.choices.length > 0) {
    const first = outerObj.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === 'string') {
      content = msg.content;
    } else if (typeof first?.text === 'string') {
      content = first.text;
    }
  }
  if (!content.trim()) {
    return { ok: false, error: '决策模型未返回有效文本。' };
  }

  const cleaned = content
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return { ok: false, error: '决策模型未返回可解析的 JSON 对象。' };
  }

  let decisionObj: Record<string, unknown>;
  try {
    decisionObj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return { ok: false, error: '决策模型返回的 JSON 格式无效。' };
  }

  const rawProb = decisionObj.probability ?? decisionObj.noul;
  const parsedProb =
    typeof rawProb === 'number' && Number.isFinite(rawProb)
      ? Math.max(0, Math.min(1, rawProb))
      : undefined;
  let shouldRoll: boolean;
  if (typeof decisionObj.needs_fate_roll === 'boolean') {
    shouldRoll = decisionObj.needs_fate_roll;
  } else if (parsedProb !== undefined) {
    shouldRoll = parsedProb >= threshold;
  } else {
    return { ok: false, error: '决策 JSON 缺少 needs_fate_roll 或 probability 字段。' };
  }

  const rawTension = decisionObj.scene_tension;
  const sceneTension: SceneTension | undefined =
    rawTension === 'calm' || rawTension === 'tense' || rawTension === 'crisis'
      ? rawTension
      : undefined;

  return {
    ok: true,
    shouldRoll,
    probability: parsedProb ?? (shouldRoll ? 0.8 : 0.2),
    sceneTension,
  };
}

export interface EvaluateFateWithDecision2Options {
  http: StreamHttpPort;
  profile: ModelProfile;
  apiKey: string | null;
  model?: string;
  actionText: string;
  recentContext: string;
  timeoutMs?: number;
  threshold?: number;
}

export type EvaluateFateWithDecision2Result =
  | {
      ok: true;
      shouldRoll: boolean;
      probability: number;
      sceneTension?: SceneTension;
      latencyMs: number;
      endpointUrl: string;
      model: string;
      requestBody: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
      latencyMs: number;
      endpointUrl: string;
      model: string;
      requestBody: Record<string, unknown>;
    };

export async function evaluateFateWithGeminiDecision2(
  opts: EvaluateFateWithDecision2Options,
): Promise<EvaluateFateWithDecision2Result> {
  const startedAt = Date.now();
  const isGemini = opts.profile.provider === 'gemini';
  const cleanBase = opts.profile.baseUrl.replace(/\/+$/, '');
  const endpointUrl = opts.profile.exactEndpoint
    ? cleanBase
    : isGemini || /\/decisions$/i.test(cleanBase)
      ? deriveGeminiDecisionsUrl(cleanBase)
      : deriveOpenAIChatUrl(cleanBase);
  const useDecisionsPayload = isGemini || /\/decisions$/i.test(endpointUrl);
  const model =
    opts.model?.trim() ||
    (useDecisionsPayload
      ? DEFAULT_GEMINI_DECISION_MODEL
      : opts.profile.model.trim() || DEFAULT_GEMINI_DECISION_MODEL);
  const timeoutMs = Math.max(200, opts.timeoutMs ?? (useDecisionsPayload ? 2000 : 4000));

  const inputParts = [
    opts.recentContext.trim() ? `【最近剧情与局势】\n${opts.recentContext.trim()}` : '',
    `【主角本轮行动】\n${opts.actionText.trim()}`,
  ].filter(Boolean);

  const requestBody: Record<string, unknown> = useDecisionsPayload
    ? {
        model,
        input: inputParts.join('\n\n'),
        questions: {
          needs_fate_roll: {
            type: 'noul',
            instructions:
              "Is the protagonist's current action an uncertain, risky, contested, investigative, persuasive, deceptive, or high-stakes attempt whose outcome could meaningfully succeed or fail, rather than casual conversation, routine movement, or passive listening?",
          },
          scene_tension: {
            type: 'choice',
            instructions: 'What is the dramatic tension level of the current scene and action?',
            criteria: {
              calm: 'Everyday conversation, safe resting, or routine low-stakes interaction',
              tense:
                'Suspicion, hidden danger, verbal confrontation, investigation, or delicate negotiation',
              crisis:
                'Active combat, life-threatening supernatural anomaly, pursuit, or immediate high-stakes conflict',
            },
          },
        },
      }
    : {
        model,
        stream: false,
        temperature: 0,
        max_tokens: 120,
        messages: [
          {
            role: 'system',
            content:
              'You are a fast story fate-roll gate. Respond with JSON only: {"needs_fate_roll": boolean, "probability": number (0..1), "scene_tension": "calm"|"tense"|"crisis"}. Set needs_fate_roll=true only when the action is uncertain, risky, contested, investigative, persuasive, deceptive, or high-stakes. Everyday conversation/routine movement should be false.',
          },
          { role: 'user', content: inputParts.join('\n\n') },
        ],
      };

  const normalized = normalizeEndpointUrl(opts.profile.baseUrl);
  if (!normalized.ok) {
    return {
      ok: false,
      error: `端点地址无效：${normalized.message}`,
      latencyMs: Date.now() - startedAt,
      endpointUrl,
      model,
      requestBody,
    };
  }
  if (!isCleartextApproved(normalized.endpoint, opts.profile.approvedCleartextBaseUrl)) {
    return {
      ok: false,
      error: `明文 HTTP 地址 ${normalized.endpoint.baseUrl} 尚未确认，已回退本地判定。`,
      latencyMs: Date.now() - startedAt,
      endpointUrl,
      model,
      requestBody,
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const trimmedKey = opts.apiKey?.trim();
  if (trimmedKey) {
    if (isGoogleOfficialHost(endpointUrl)) {
      headers['x-goog-api-key'] = trimmedKey;
    } else if (useDecisionsPayload) {
      // Custom/local relays on Gemini/Decisions endpoints vary on auth header convention.
      headers['x-goog-api-key'] = trimmedKey;
      headers.Authorization = `Bearer ${trimmedKey}`;
    } else {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }
  }

  let status = 0;
  let bodyText = '';
  let streamErr: string | null = null;
  let timedOut = false;

  let handle: Awaited<ReturnType<StreamHttpPort['startStream']>> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    let settleDone!: () => void;
    const done = new Promise<void>((resolve) => {
      settleDone = resolve;
    });

    timer = setTimeout(() => {
      timedOut = true;
      void handle?.abort().catch(() => {});
      settleDone();
    }, timeoutMs);

    handle = await opts.http.startStream(
      {
        url: endpointUrl,
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        timeoutMs,
      },
      {
        onOpen: (ev) => {
          status = ev.status;
        },
        onChunk: (chunk) => {
          bodyText += chunk;
        },
        onDone: () => {
          settleDone();
        },
        onError: (err) => {
          streamErr = err.message;
          settleDone();
        },
      },
    );

    if (!timedOut) {
      await done;
    }
  } catch (err) {
    streamErr = err instanceof Error ? err.message : String(err);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }

  const latencyMs = Date.now() - startedAt;
  if (timedOut) {
    return {
      ok: false,
      error: `决策接口超时（>${timeoutMs}ms），已回退本地判定。`,
      latencyMs,
      endpointUrl,
      model,
      requestBody,
    };
  }
  if (streamErr) {
    return {
      ok: false,
      error: streamErr,
      latencyMs,
      endpointUrl,
      model,
      requestBody,
    };
  }
  if (status >= 400) {
    return {
      ok: false,
      error: `决策接口返回 HTTP ${status}，已回退本地判定。`,
      latencyMs,
      endpointUrl,
      model,
      requestBody,
    };
  }

  const parsed = useDecisionsPayload
    ? (() => {
        const g = parseGeminiDecisionResponse(bodyText, opts.threshold);
        return g.ok ? g : parseOpenAIDecisionResponse(bodyText, opts.threshold);
      })()
    : parseOpenAIDecisionResponse(bodyText, opts.threshold);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      latencyMs,
      endpointUrl,
      model,
      requestBody,
    };
  }

  return {
    ok: true,
    shouldRoll: parsed.shouldRoll,
    probability: parsed.probability,
    sceneTension: parsed.sceneTension,
    latencyMs,
    endpointUrl,
    model,
    requestBody,
  };
}
