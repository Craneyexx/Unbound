import { useEffect, useRef, useState } from 'react';
import {
  ModelResponseError,
  buildGeminiRequestBody,
  buildOpenAIRequestBody,
  streamWithFallbackRouting,
  type ActiveGenerationHandle,
  type PromptChatMessage,
  type RouteAttemptEntry,
} from '@core/ai/client.js';
import {
  DEFAULT_TRANSPORT_SETTINGS,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import type { TavernSamplingParams } from '@core/tavern/preset.js';
import { chatEndpoint } from '@core/theater/stageActions.js';
import type { AssembledPromptResult } from '@core/theater/promptAssembler.js';
import {
  estimateMessagesTokens,
  scrubReport,
  type RequestLogStore,
  type TheaterRequestLogEntry,
} from '@core/theater/requestLog.js';

export class StageRequestError extends Error {
  readonly sent: boolean;

  constructor(message: string, sent: boolean) {
    super(message);
    this.name = 'StageRequestError';
    this.sent = sent;
  }
}

export type RequestContext = {
  http: StreamHttpPort;
  profileStore: ModelProfileStore;
  requestLogStore: RequestLogStore;
  profiles: ModelProfile[];
};
type RequestSpec = {
  sessionId: string;
  purpose: NonNullable<TheaterRequestLogEntry['purpose']>;
  profiles: ModelProfile[];
  messages: PromptChatMessage[];
  sampling?: TavernSamplingParams;
  customBody?: Record<string, unknown>;
  customExcludeBody?: readonly string[];
  finalRequestBodyOverride?: Record<string, unknown>;
  assembled?: AssembledPromptResult;
  onDelta?: (delta: { content: string; reasoning: string }) => void;
  onRoute?: (profile: ModelProfile) => void;
};
type RequestJob = { handle?: ActiveGenerationHandle; stop?: () => void };
function hitDetails(a: AssembledPromptResult) {
  const { activatedLore, recallResult, dataBankHits } = a;
  return {
    lore: activatedLore.map(({ bookName, entry, matchedBy, matchedKeys, matchedSecondaryKeys, text }) =>
      [
        bookName,
        entry.comment,
        matchedBy === 'constant' ? '常驻' : '关键词 ' + [...matchedKeys, ...matchedSecondaryKeys].join(' / '),
        entry.position,
        text,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    recall: [
      ...recallResult.canonHits.map(
        ({ chunk, matchedTerms, hop }) =>
          chunk.chapterTitle +
          ' · 第 ' +
          hop +
          ' 跳 · ' +
          matchedTerms.join(' / ') +
          '\n' +
          chunk.text,
      ),
      ...recallResult.reunionHits.map(
        (r) => '第 ' + r.turnSequence + ' 幕 · ' + r.entity + ' · ' + r.reason + '\n' + r.quote,
      ),
    ],
    bank: dataBankHits.map((h) => h.title + ' · ' + h.score + '\n' + h.excerpt),
  };
}
export function useStageRequest({ http, profileStore, requestLogStore }: RequestContext) {
  const [busy, setBusy] = useState(false);
  const job = useRef<RequestJob | null>(null);
  const cancel = () => {
    const old = job.current;
    job.current = null;
    old?.stop?.();
    void old?.handle?.abort().catch(() => {});
    setBusy(false);
  };
  useEffect(
    () => () => {
      cancel();
    },
    [],
  );
  async function run(spec: RequestSpec) {
    if (job.current) return null;
    const current: RequestJob = {};
    job.current = current;
    setBusy(true);
    const active = () => job.current === current;
    let submitted = false;
    try {
      const [enabled, transport] = await Promise.all([
        profileStore.listProfiles(),
        profileStore.getTransportSettings().catch(() => ({ ...DEFAULT_TRANSPORT_SETTINGS })),
      ]);
      if (!active()) return null;
      const routes: RouteAttemptEntry[] = await Promise.all(
        spec.profiles.map(async (p) => {
          const target = enabled.find(
            (x) =>
              x.id === p.id &&
              x.enabled &&
              (x.purpose ?? 'chat') === 'chat' &&
              x.updatedAt === p.updatedAt &&
              x.model === p.model &&
              x.baseUrl === p.baseUrl &&
              x.provider === p.provider,
          );
          if (!target) throw new Error('模型配置已变化');
          return { profile: target, apiKey: await profileStore.getProfileApiKey(target.id, target) };
        }),
      );
      if (!active() || !routes.length) return null;
      const started = Date.now();
      let profile = routes[0].profile;
      let content = '',
        reasoning = '',
        failure: Error | undefined;
      const record = (status: TheaterRequestLogEntry['status'], errorMessage?: string) => {
        const hits = spec.assembled ? hitDetails(spec.assembled) : undefined;
        const body =
          spec.finalRequestBodyOverride && profile.provider !== 'gemini'
            ? {
                ...spec.finalRequestBodyOverride,
                model: profile.model,
                stream: transport.streamEnabled,
                ...(profile.reasoningEffort && profile.reasoningEffort !== 'default'
                  ? { reasoning_effort: profile.reasoningEffort }
                  : {}),
              }
            : profile.provider === 'gemini'
              ? buildGeminiRequestBody(
                  spec.messages,
                  spec.sampling,
                  profile.reasoningEffort,
                  profile.model,
                )
              : buildOpenAIRequestBody(
                  profile.model,
                  spec.messages,
                  spec.sampling,
                  spec.customBody,
                  profile.reasoningEffort,
                  spec.customExcludeBody,
                  { stream: transport.streamEnabled },
                );
        return requestLogStore.appendLog(
          {
            id: 'req_' + started + '_' + Math.random().toString(36).slice(2),
            createdAt: started,
            sessionId: spec.sessionId,
            purpose: spec.purpose,
            endpointUrl: chatEndpoint(profile),
            model: profile.model,
            provider: profile.provider,
            messages: spec.messages,
            body,
            hits,
            retrieval: spec.assembled?.retrieval,
            messageCount: spec.messages.length,
            estimatedTokens: estimateMessagesTokens(spec.messages),
            activatedLoreCount: hits?.lore.length ?? 0,
            recallHitCount: hits?.recall.length ?? 0,
            memoryFactCount: spec.assembled?.memoryFactCount ?? 0,
            durationMs: Date.now() - started,
            status,
            errorMessage,
          },
          routes.map((r) => r.apiKey ?? ''),
        );
      };
      const safeError = (err: Error) => {
        if (err instanceof ModelResponseError) return err.message;
        const httpMatch = err.message.match(/HTTP \d{3}/)?.[0];
        return httpMatch
          ? httpMatch + '，请求已发出，请核对路线和配额。'
          : '连接中断或没有收到有效响应，可能已发出请求。请检查服务后再试。';
      };
      current.stop = () => {
        if (submitted) void record('aborted').catch(() => {});
      };
      const handle = streamWithFallbackRouting(
        {
          backendKind: http.backendKind,
          startStream: (req, callbacks) => {
            submitted = true;
            return http.startStream(req, callbacks);
          },
        },
        routes,
        spec.messages,
        spec.sampling,
        spec.customBody,
        {
          fallbackOnHttpRejectionOnly: true,
          finalRequestBodyOverride: spec.finalRequestBodyOverride,
          onRouteStart: (p) => {
            profile = p;
            if (active()) spec.onRoute?.(p);
          },
          onRouteFallback: () => {
            if (active() && submitted)
              void record('error', '该路线未返回内容，已按配置切换备用路线。').catch(() => {});
            submitted = false;
          },
          onDelta: (d) => {
            if (active()) spec.onDelta?.(d);
          },
          onComplete: (result) => {
            content = result.content;
            reasoning = result.reasoning;
          },
          onError: (err) => {
            failure = err;
          },
        },
        spec.customExcludeBody,
        transport,
      );
      current.handle = handle;
      await handle.completed;
      if (!active()) return null;
      current.stop = undefined;
      if (!failure && !content.trim()) failure = new Error('未收到正文');
      const problem = failure
        ? submitted
          ? safeError(failure)
          : scrubReport('请求未发出。' + failure.message)
        : undefined;
      const logged = record(problem ? 'error' : 'ok', problem).then(
        () => true,
        () => false,
      );
      if (problem) throw new StageRequestError(problem, submitted);
      return { content, reasoning, profile, logged };
    } catch (err) {
      if (!active()) return null;
      if (err instanceof StageRequestError) throw err;
      throw new StageRequestError(
        submitted && err instanceof Error
          ? err.message
          : '请求未发出。请核对当前模型、端点和密钥权限后重新预览。',
        submitted,
      );
    } finally {
      if (active()) {
        job.current = null;
        setBusy(false);
      }
    }
  }
  return { busy, run, cancel };
}
