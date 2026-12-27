/**
 * Unified 3-in-1 Post-Turn Auxiliary Analyzer Runner.
 *
 * Replaces 3 concurrent auxiliary `summary` calls with ONE call per turn (zero extra token waste),
 * automatically piggybacking up to 1 preceding untagged assistant turn's `dialogueSpeakers`.
 * Strictly fault-isolated: errors/timeouts NEVER affect saved prose or emit `待补记` alerts.
 */

import {
  buildGeminiRequestBody,
  buildOpenAIRequestBody,
  streamWithFallbackRouting,
  type RouteAttemptEntry,
} from '@core/ai/client.js';
import {
  DEFAULT_TRANSPORT_SETTINGS,
  resolveFeatureProfiles,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import { countNarrativeActs, isOpeningTurn } from '@core/theater/actNumbering.js';
import {
  detectPrematureCanonCandidates,
  type CanonSearchIndex,
} from '@core/theater/canonRecall.js';
import { cleanRecapProse } from '@core/theater/actNumbering.js';
import {
  applyUnifiedPostTurnResult,
  buildUnifiedPostTurnMessages,
  parseUnifiedPostTurnJson,
  type ApplyUnifiedPostTurnResult,
  type PostTurnAnalyzerScope,
} from '@core/theater/postTurnAnalyzer.js';
import { estimateMessagesTokens, type RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { chatEndpoint } from '@core/theater/stageActions.js';

export interface RunUnifiedPostTurnOptions {
  session: TheaterSession;
  primaryTurnId: string;
  scope: PostTurnAnalyzerScope;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  workspace: TavernWorkspaceStore;
  requestLogStore: RequestLogStore;
  onSaveSession: (next: TheaterSession, base?: TheaterSession) => Promise<void>;
  onStart?: (info: { modelName: string; routeLabel: string }) => void;
  canonSearchIndex?: CanonSearchIndex | null;
  signal?: AbortSignal;
  maxRecentTurns?: number;
}

export interface RunUnifiedPostTurnOutcome {
  ok: boolean;
  message: string;
  result?: ApplyUnifiedPostTurnResult;
  modelName?: string;
  routeLabel?: string;
  requestSent?: boolean;
}

export async function runUnifiedPostTurnAnalysis(
  opts: RunUnifiedPostTurnOptions,
): Promise<RunUnifiedPostTurnOutcome> {
  const {
    session,
    primaryTurnId,
    scope,
    profiles,
    profileStore,
    http,
    workspace,
    requestLogStore,
    onSaveSession,
    signal,
    maxRecentTurns = 3,
  } = opts;

  if (session.pureTavernMode) {
    return { ok: false, message: '纯酒馆模式下跳过幕后整理。' };
  }
  if (!scope.includeCast && !scope.includeChronicle && !scope.includeSpeakers) {
    return { ok: false, message: '当前未开启任何幕后整理项目。' };
  }
  if (session.messages.length === 0) {
    return { ok: false, message: '本局尚无正文可供整理。' };
  }

  const [routing, assistance, transport] = await Promise.all([
    profileStore.getFeatureRouting().catch(() => null),
    profileStore.getAssistance().catch(() => null),
    profileStore.getTransportSettings().catch(() => ({ ...DEFAULT_TRANSPORT_SETTINGS })),
  ]);
  const orderedProfiles = resolveFeatureProfiles(
    profiles,
    routing,
    'summary',
    assistance?.fallback === true,
  );
  if (orderedProfiles.length === 0) {
    return { ok: false, message: '尚未配置可用摘要/文字模型。', requestSent: false };
  }

  const routes: RouteAttemptEntry[] = await Promise.all(
    orderedProfiles.map(async (profile) => ({
      profile,
      apiKey: await profileStore.getProfileApiKey(profile.id, profile),
    })),
  );
  if (signal?.aborted) {
    return { ok: false, message: '幕后整理已取消。' };
  }

  const { messages, speakerTargetTurnIds } = buildUnifiedPostTurnMessages(session, {
    scope,
    primaryTurnId,
    maxRecentTurns,
  });
  const effectiveScope: PostTurnAnalyzerScope = {
    ...scope,
    includeSpeakers: scope.includeSpeakers && speakerTargetTurnIds.length > 0,
  };
  if (
    !effectiveScope.includeCast &&
    !effectiveScope.includeChronicle &&
    !effectiveScope.includeSpeakers
  ) {
    return { ok: true, message: '暂无需要整理的条目。' };
  }

  const primaryTurn = session.messages.find((m) => m.id === primaryTurnId);
  const anachronismCandidates =
    effectiveScope.includeChronicle &&
    opts.canonSearchIndex &&
    session.canon &&
    primaryTurn?.role === 'assistant'
      ? detectPrematureCanonCandidates({
          proseText: cleanRecapProse(primaryTurn.content),
          index: opts.canonSearchIndex,
          currentChapterIndex: session.canon.chapterIndex,
          knownCanonRoles: (session.castDossiers ?? []).flatMap((c) => [c.name, ...(c.aliases ?? [])]),
        })
      : [];
  const finalBuild =
    anachronismCandidates.length > 0
      ? buildUnifiedPostTurnMessages(session, {
          scope: effectiveScope,
          primaryTurnId,
          maxRecentTurns,
          anachronismCandidates,
        })
      : { messages, speakerTargetTurnIds };
  const promptMessages = finalBuild.messages;

  const sampling = { temperature: 0.15, maxTokens: 2600 };
  const startedAt = Date.now();
  let usedProfile = routes[0].profile;
  opts.onStart?.({ modelName: usedProfile.model, routeLabel: usedProfile.label });
  let rawContent = '';
  let failure: Error | undefined;
  let requestSent = false;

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
    {
      backendKind: http.backendKind,
      startStream: (req, cb) => {
        requestSent = true;
        return http.startStream(req, cb);
      },
    },
    routes,
    promptMessages,
    sampling,
    undefined,
    {
      fallbackOnHttpRejectionOnly: true,
      onRouteStart: (p) => {
        usedProfile = p;
        opts.onStart?.({ modelName: p.model, routeLabel: p.label });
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
    undefined,
    transport,
  );

  try {
    await donePromise;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  const logBody =
    usedProfile.provider === 'gemini'
      ? buildGeminiRequestBody(
          promptMessages,
          sampling,
          usedProfile.reasoningEffort,
          usedProfile.model,
        )
      : buildOpenAIRequestBody(
          usedProfile.model,
          promptMessages,
          sampling,
          undefined,
          usedProfile.reasoningEffort,
        );

  const appendLog = (status: 'ok' | 'error' | 'aborted', errorMessage?: string) =>
    void requestLogStore
      .appendLog(
        {
          id: `req_post_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '幕后整理',
          endpointUrl: chatEndpoint(usedProfile),
          model: usedProfile.model,
          provider: usedProfile.provider,
          messages: promptMessages,
          body: logBody,
          messageCount: promptMessages.length,
          estimatedTokens: estimateMessagesTokens(promptMessages),
          activatedLoreCount: 0,
          recallHitCount: 0,
          memoryFactCount: 0,
          durationMs: Date.now() - startedAt,
          status,
          errorMessage,
        },
        routes.map((r) => r.apiKey ?? ''),
      )
      .catch(() => {});

  if (signal?.aborted) {
    appendLog('aborted');
    return {
      ok: false,
      message: '幕后整理已取消。',
      modelName: usedProfile.model,
      routeLabel: usedProfile.label,
      requestSent,
    };
  }
  if (failure) {
    appendLog('error', failure.message);
    return {
      ok: false,
      message: `幕后整理未完成（正文不受影响）：${failure.message}`,
      modelName: usedProfile.model,
      routeLabel: usedProfile.label,
      requestSent,
    };
  }

  appendLog('ok');

  const latest = await workspace.settleSession(session);
  const parsed = parseUnifiedPostTurnJson(
    rawContent,
    latest,
    speakerTargetTurnIds,
    effectiveScope,
  );
  const primaryIdx = latest.messages.findIndex((m) => m.id === primaryTurnId);
  const turnIndex =
    primaryIdx >= 0 && isOpeningTurn(latest.messages[primaryIdx], primaryIdx)
      ? 0
      : Math.max(1, countNarrativeActs(latest.messages));

  const applied = applyUnifiedPostTurnResult(latest, parsed, {
    scope: effectiveScope,
    turnIndex,
    anachronismCandidates,
  });

  if (applied.nextSession !== latest) {
    await onSaveSession(applied.nextSession, latest);
  }

  return {
    ok: true,
    message: applied.summaryMessage,
    result: applied,
    modelName: usedProfile.model,
    routeLabel: usedProfile.label,
    requestSent: true,
  };
}
