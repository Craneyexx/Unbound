/**
 * Track 2 On-Demand Progression & Inventory Settlement Runner.
 *
 * Runs strictly on the user's configured `summary` model ONLY when Track 1 chronicle flags
 * `hasProgressionEvent === true`, when the user executes a Seclusion / Breakthrough action,
 * or when manually clicked inside the Protagonist Card Book.
 * Completely fault-isolated: errors never affect saved prose.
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
import { countNarrativeActs } from '@core/theater/actNumbering.js';
import {
  applyProgressionSettlement,
  buildProgressionSettlementMessages,
  formatProgressionSettlementSummary,
  parseProgressionSettlementJson,
} from '@core/theater/progressionAnalyzer.js';
import {
  hydrateSessionProgression,
  type ApplyProgressionSummary,
} from '@core/theater/progressionEngine.js';
import { estimateMessagesTokens, type RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { chatEndpoint } from '@core/theater/stageActions.js';

export interface RunProgressionSettlementOptions {
  session: TheaterSession;
  primaryTurnId: string;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  workspace: TavernWorkspaceStore;
  requestLogStore: RequestLogStore;
  onSaveSession: (next: TheaterSession, base?: TheaterSession) => Promise<void>;
  onStart?: (info: { modelName: string; routeLabel: string }) => void;
  signal?: AbortSignal;
}

export interface RunProgressionSettlementOutcome {
  ok: boolean;
  message: string;
  summary?: ApplyProgressionSummary;
  modelName?: string;
  routeLabel?: string;
  requestSent?: boolean;
}

export async function runProgressionSettlement(
  opts: RunProgressionSettlementOptions,
): Promise<RunProgressionSettlementOutcome> {
  const {
    session,
    primaryTurnId,
    profiles,
    profileStore,
    http,
    workspace,
    requestLogStore,
    onSaveSession,
    signal,
  } = opts;

  const hydratedProg = hydrateSessionProgression(session);
  if (session.pureTavernMode || hydratedProg.mode === 'off') {
    return { ok: false, message: '当前局未开启成长与行囊追踪。', requestSent: false };
  }
  const activeSession = session.progression ? session : { ...session, progression: hydratedProg };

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
    return { ok: false, message: '成长结算已取消。' };
  }

  const promptMessages = buildProgressionSettlementMessages(activeSession, primaryTurnId);
  const sampling = { temperature: 0.1, maxTokens: 2048 };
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
          id: `req_prog_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '成长结算',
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
      message: '成长结算已取消。',
      modelName: usedProfile.model,
      routeLabel: usedProfile.label,
      requestSent,
    };
  }
  if (failure) {
    appendLog('error', failure.message);
    return {
      ok: false,
      message: `成长结算未完成（正文不受影响）：${failure.message}`,
      modelName: usedProfile.model,
      routeLabel: usedProfile.label,
      requestSent,
    };
  }

  appendLog('ok');

  const delta = parseProgressionSettlementJson(rawContent);
  const latestRaw = await workspace.settleSession(session);
  const latest = latestRaw.progression ? latestRaw : { ...latestRaw, progression: hydratedProg };
  const turnIndex = Math.max(1, countNarrativeActs(latest.messages));
  const applied = applyProgressionSettlement(latest, delta, turnIndex);

  if (applied.nextSession !== latest) {
    await onSaveSession(applied.nextSession, latest);
  }

  return {
    ok: true,
    message: formatProgressionSettlementSummary(applied.summary),
    summary: applied.summary,
    modelName: usedProfile.model,
    routeLabel: usedProfile.label,
    requestSent: true,
  };
}
