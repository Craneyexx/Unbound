/**
 * Background AI Story Chronicler Runner (Stage 7D).
 *
 * - Strictly routes through the user's configured `summary` (auxiliary/fast) model route so it
 *   NEVER steals token budget from the main narration model.
 * - Completely non-blocking & fault-isolated: errors never impact saved story prose.
 * - Re-reads latest settled session via `workspace.settleSession` before committing updates so
 *   concurrent background jobs (e.g. AI Cast Review) never clobber each other.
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
import {
  detectPrematureCanonCandidates,
  type CanonSearchIndex,
} from '@core/theater/canonRecall.js';
import {
  applyStoryChroniclerResult,
  buildStoryChroniclerMessages,
  formatStoryChroniclerSummary,
  parseStoryChroniclerJson,
  type ApplyStoryChroniclerSummary,
} from '@core/theater/storyChronicler.js';
import { cleanRecapProse, countNarrativeActs } from '@core/theater/actNumbering.js';
import { estimateMessagesTokens, type RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { chatEndpoint } from '@core/theater/stageActions.js';

export interface RunAiStoryChroniclerOptions {
  session: TheaterSession;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  workspace: TavernWorkspaceStore;
  requestLogStore: RequestLogStore;
  onSaveSession: (next: TheaterSession, base?: TheaterSession) => Promise<void>;
  canonSearchIndex?: CanonSearchIndex | null;
  signal?: AbortSignal;
  maxRecentTurns?: number;
}

export interface RunAiStoryChroniclerOutcome {
  ok: boolean;
  message: string;
  modelLabel?: string;
  summary?: ApplyStoryChroniclerSummary;
}

export async function runAiStoryChronicler(
  opts: RunAiStoryChroniclerOptions,
): Promise<RunAiStoryChroniclerOutcome> {
  const {
    session,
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
    return { ok: false, message: '纯酒馆模式下已暂停 AI 场记复盘。' };
  }
  if (session.messages.length === 0) {
    return { ok: false, message: '本局尚无正文可供 AI 场记复盘。' };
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
    return { ok: false, message: '尚未配置可用文字/摘要模型，请先在工坊模型路由配置。' };
  }

  const routes: RouteAttemptEntry[] = await Promise.all(
    orderedProfiles.map(async (profile) => ({
      profile,
      apiKey: await profileStore.getProfileApiKey(profile.id, profile),
    })),
  );
  if (signal?.aborted) {
    return { ok: false, message: 'AI 场记复盘已取消。' };
  }

  const lastAssistant = [...session.messages].reverse().find((m) => m.role === 'assistant');
  const anachronismCandidates =
    opts.canonSearchIndex && session.canon && lastAssistant
      ? detectPrematureCanonCandidates({
          proseText: cleanRecapProse(lastAssistant.content),
          index: opts.canonSearchIndex,
          currentChapterIndex: session.canon.chapterIndex,
          knownCanonRoles: (session.castDossiers ?? []).flatMap((c) => [c.name, ...(c.aliases ?? [])]),
        })
      : [];
  const messages = buildStoryChroniclerMessages(session, {
    maxRecentTurns,
    anachronismCandidates,
  });
  const sampling = { temperature: 0.15, maxTokens: 2048 };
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
      ? buildGeminiRequestBody(messages, sampling, usedProfile.reasoningEffort, usedProfile.model)
      : buildOpenAIRequestBody(
          usedProfile.model,
          messages,
          sampling,
          undefined,
          usedProfile.reasoningEffort,
        );

  const appendLog = (status: 'ok' | 'error' | 'aborted', errorMessage?: string) =>
    void requestLogStore
      .appendLog(
        {
          id: `req_chron_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '场记复盘',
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
          status,
          errorMessage,
        },
        routes.map((r) => r.apiKey ?? ''),
      )
      .catch(() => {});

  if (signal?.aborted) {
    appendLog('aborted');
    return { ok: false, message: 'AI 场记复盘已取消。', modelLabel: usedProfile.label };
  }

  if (failure) {
    appendLog('error', failure.message);
    return {
      ok: false,
      message: `AI 场记复盘失败（正文不受影响）：${failure.message}`,
      modelLabel: usedProfile.label,
    };
  }

  appendLog('ok');

  const parsed = parseStoryChroniclerJson(rawContent);

  // Re-read latest settled session snapshot so parallel background jobs never clobber each other
  const latest = await workspace.settleSession(session);
  const { nextSession, summary } = applyStoryChroniclerResult(latest, parsed, {
    turnIndex: Math.max(1, countNarrativeActs(latest.messages)),
    anachronismCandidates,
  });

  if (nextSession !== latest) {
    await onSaveSession(nextSession, latest);
  }

  return {
    ok: true,
    message: formatStoryChroniclerSummary(summary),
    modelLabel: usedProfile.label,
    summary,
  };
}
