/**
 * Background AI Dialogue Speaker Attribution Runner.
 *
 * Strictly routes through the user's configured `summary` (auxiliary/fast) route,
 * never mutates saved prose, and commits via `workspace.settleSession` so parallel
 * background jobs (Cast Review / Chronicler) never clobber each other.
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
import { cleanRecapProse } from '@core/theater/actNumbering.js';
import { extractSpokenQuoteRanges } from '@core/theater/proseChunker.js';
import { estimateMessagesTokens, type RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import {
  buildSpeakerAttributionMessages,
  parseSpeakerAttributionJson,
} from '@core/theater/speakerAttribution.js';
import { chatEndpoint } from '@core/theater/stageActions.js';

export interface RunAiSpeakerAttributionOptions {
  session: TheaterSession;
  turnId: string;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  workspace: TavernWorkspaceStore;
  requestLogStore: RequestLogStore;
  onSaveSession: (next: TheaterSession, base?: TheaterSession) => Promise<void>;
  signal?: AbortSignal;
}

export interface RunAiSpeakerAttributionOutcome {
  ok: boolean;
  taggedCount: number;
  message: string;
}

export async function runAiSpeakerAttribution(
  opts: RunAiSpeakerAttributionOptions,
): Promise<RunAiSpeakerAttributionOutcome> {
  const {
    session,
    turnId,
    profiles,
    profileStore,
    http,
    workspace,
    requestLogStore,
    onSaveSession,
    signal,
  } = opts;

  if (session.pureTavernMode) {
    return { ok: false, taggedCount: 0, message: '纯酒馆模式下跳过 AI 说话人识别。' };
  }
  const targetTurn = session.messages.find((m) => m.id === turnId && m.role === 'assistant');
  if (!targetTurn || !targetTurn.content.trim()) {
    return { ok: false, taggedCount: 0, message: '未找到待识别的正文楼层。' };
  }

  const cleanProse = cleanRecapProse(targetTurn.content);
  if (!cleanProse || extractSpokenQuoteRanges(cleanProse).length === 0) {
    return { ok: true, taggedCount: 0, message: '本幕无对白需要识别。' };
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
    return { ok: false, taggedCount: 0, message: '尚未配置可用摘要/文字模型。' };
  }

  const routes: RouteAttemptEntry[] = await Promise.all(
    orderedProfiles.map(async (profile) => ({
      profile,
      apiKey: await profileStore.getProfileApiKey(profile.id, profile),
    })),
  );
  if (signal?.aborted) {
    return { ok: false, taggedCount: 0, message: '已取消说话人识别。' };
  }

  const knownCastNames = (session.castDossiers ?? [])
    .map((c) => c.name.trim())
    .filter(Boolean);
  const messages = buildSpeakerAttributionMessages({
    prose: cleanProse,
    knownCastNames,
    protagonistName: session.protagonistProfile?.name?.trim() || session.userName.trim(),
  });
  const sampling = { temperature: 0.05, maxTokens: 1200 };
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

  handle = streamWithFallbackRouting(http, routes, messages, sampling, undefined, {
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
  });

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
          id: `req_spk_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: startedAt,
          sessionId: session.id,
          purpose: '对白归属',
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
    return { ok: false, taggedCount: 0, message: '已取消说话人识别。' };
  }
  if (failure) {
    appendLog('error', failure.message);
    return { ok: false, taggedCount: 0, message: `识别失败：${failure.message}` };
  }

  appendLog('ok');
  const tags = parseSpeakerAttributionJson(rawContent, targetTurn.content);
  if (tags.length === 0) {
    return { ok: true, taggedCount: 0, message: '未检测到可补充的说话人标签。' };
  }

  const latest = await workspace.settleSession(session);
  const idx = latest.messages.findIndex((m) => m.id === turnId);
  if (idx === -1) {
    return { ok: false, taggedCount: 0, message: '目标楼层已变动，已跳过写入。' };
  }

  const target = latest.messages[idx];
  const nextMessages = latest.messages.slice();
  nextMessages[idx] = {
    ...target,
    dialogueSpeakers: tags,
  };
  await onSaveSession(
    {
      ...latest,
      messages: nextMessages,
    },
    latest,
  );
  return {
    ok: true,
    taggedCount: tags.length,
    message: `已识别 ${tags.length} 句台词的说话人。`,
  };
}
