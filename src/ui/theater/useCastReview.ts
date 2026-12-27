/**
 * Shared runner for AI Cast Review & Dynamic Bond Sync.
 *
 * - Routes through FeatureModelRouting (`summary` fast/auxiliary model -> fallback to main `chat` model).
 * - Strictly non-blocking & fault-isolated: errors never affect saved prose.
 * - Re-reads latest settled session before committing cast updates to avoid stale overwrites.
 */

import {
  buildGeminiRequestBody,
  buildOpenAIRequestBody,
  streamWithFallbackRouting,
  type RouteAttemptEntry,
} from '@core/ai/client.js';
import {
  resolveFeatureProfiles,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import {
  applyCastReviewResult,
  buildCastReviewMessages,
  formatCastReviewSummaryMessage,
  parseCastReviewJson,
  type ApplyCastReviewSummary,
} from '@core/theater/castReview.js';
import { countNarrativeActs } from '@core/theater/actNumbering.js';
import { estimateMessagesTokens, type RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { chatEndpoint } from '@core/theater/stageActions.js';

export interface RunAiCastReviewOptions {
  session: TheaterSession;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  workspace: TavernWorkspaceStore;
  requestLogStore: RequestLogStore;
  onSaveSession: (next: TheaterSession, base?: TheaterSession) => Promise<void>;
  signal?: AbortSignal;
  maxRecentTurns?: number;
}

export interface RunAiCastReviewOutcome {
  ok: boolean;
  message: string;
  summary?: ApplyCastReviewSummary;
}

export async function runAiCastReview(
  opts: RunAiCastReviewOptions,
): Promise<RunAiCastReviewOutcome> {
  const {
    session,
    profiles,
    profileStore,
    http,
    workspace,
    requestLogStore,
    onSaveSession,
    signal,
    maxRecentTurns = 4,
  } = opts;

  if (session.pureTavernMode) {
    return { ok: false, message: '纯酒馆模式下已暂停 AI 人物审阅。' };
  }
  if (session.enableCast === false) {
    return { ok: false, message: '本局已关闭人物档案增强。' };
  }
  if (session.messages.length === 0) {
    return { ok: false, message: '本局尚无正文可供 AI 识别人物。' };
  }

  const [routing, assistance] = await Promise.all([
    profileStore.getFeatureRouting().catch(() => null),
    profileStore.getAssistance().catch(() => null),
  ]);
  const orderedProfiles = resolveFeatureProfiles(
    profiles,
    routing,
    'summary',
    assistance?.fallback === true,
  );
  if (orderedProfiles.length === 0) {
    return { ok: false, message: '尚未配置可用文字模型，请先在工坊/设置中配置模型路线。' };
  }

  const routes: RouteAttemptEntry[] = await Promise.all(
    orderedProfiles.map(async (profile) => ({
      profile,
      apiKey: await profileStore.getProfileApiKey(profile.id, profile),
    })),
  );
  if (signal?.aborted) {
    return { ok: false, message: 'AI 人物审阅已取消。' };
  }

  const messages = buildCastReviewMessages(session, { maxRecentTurns });
  const sampling = { temperature: 0.2, maxTokens: 2048 };
  const startedAt = Date.now();
  let usedProfile = routes[0].profile;
  let rawContent = '';
  let failure: Error | undefined;

  let handle: ReturnType<typeof streamWithFallbackRouting> | null = null;
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const onAbort = () => {
    void handle?.abort().catch(() => {});
    resolveDone();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  handle = streamWithFallbackRouting(
    http,
    routes,
    messages,
    sampling,
    undefined,
    {
      fallbackOnHttpRejectionOnly: true,
      onRouteStart: (p) => {
        usedProfile = p;
      },
      onDelta: (delta) => {
        if (delta.content) rawContent += delta.content;
      },
      onComplete: (res) => {
        if (res.content) rawContent = res.content;
        resolveDone();
      },
      onError: (err) => {
        failure = err;
        resolveDone();
      },
    },
  );

  try {
    await donePromise;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  const logBody =
    usedProfile.provider === 'gemini'
      ? buildGeminiRequestBody(messages, sampling, usedProfile.reasoningEffort, usedProfile.model)
      : buildOpenAIRequestBody(
          usedProfile.model,
          messages,
          sampling,
          undefined,
          usedProfile.reasoningEffort,
        );

  if (signal?.aborted) {
    void requestLogStore
      .appendLog(
        {
          id: `req_cast_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '人物审阅',
          endpointUrl: chatEndpoint(usedProfile),
          model: usedProfile.model,
          provider: usedProfile.provider,
          messages,
          body: logBody,
          messageCount: messages.length,
          estimatedTokens: estimateMessagesTokens(messages),
          activatedLoreCount: 0,
          recallHitCount: 0,
          memoryFactCount: 0,
          durationMs: Date.now() - startedAt,
          status: 'aborted',
        },
        routes.map((r) => r.apiKey ?? ''),
      )
      .catch(() => {});
    return { ok: false, message: 'AI 人物审阅已取消。' };
  }

  if (failure) {
    void requestLogStore
      .appendLog(
        {
          id: `req_cast_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '人物审阅',
          endpointUrl: chatEndpoint(usedProfile),
          model: usedProfile.model,
          provider: usedProfile.provider,
          messages,
          body: logBody,
          messageCount: messages.length,
          estimatedTokens: estimateMessagesTokens(messages),
          activatedLoreCount: 0,
          recallHitCount: 0,
          memoryFactCount: 0,
          durationMs: Date.now() - startedAt,
          status: 'error',
          errorMessage: failure.message,
        },
        routes.map((r) => r.apiKey ?? ''),
      )
      .catch(() => {});
    return { ok: false, message: `AI 人物审阅失败（正文不受影响）：${failure.message}` };
  }

  void requestLogStore
    .appendLog(
      {
        id: `req_cast_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: startedAt,
        sessionId: session.id,
        purpose: '人物审阅',
        endpointUrl: chatEndpoint(usedProfile),
        model: usedProfile.model,
        provider: usedProfile.provider,
        messages,
        body: logBody,
        messageCount: messages.length,
        estimatedTokens: estimateMessagesTokens(messages),
        activatedLoreCount: 0,
        recallHitCount: 0,
        memoryFactCount: 0,
        durationMs: Date.now() - startedAt,
        status: 'ok',
      },
      routes.map((r) => r.apiKey ?? ''),
    )
    .catch(() => {});

  const protagonistNames = [
    session.userName,
    session.protagonistProfile?.name ?? '',
  ].filter(Boolean);

  const parsed = parseCastReviewJson(rawContent, { protagonistNames });

  // Re-read the latest settled session snapshot so background review never overwrites newer turns
  const latest = await workspace.settleSession(session);
  const { nextSession, summary } = applyCastReviewResult(latest, parsed, {
    turnIndex: Math.max(1, countNarrativeActs(latest.messages)),
    includeMinor: false,
  });

  const hasChanges =
    summary.added.length > 0 ||
    summary.updated.length > 0 ||
    summary.departed.length > 0 ||
    summary.bondShifts.length > 0;

  if (hasChanges) {
    await onSaveSession(nextSession, latest);
  }

  return {
    ok: true,
    message: formatCastReviewSummaryMessage(summary),
    summary,
  };
}
