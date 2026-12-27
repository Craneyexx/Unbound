import { useLayoutEffect, useRef, useState } from 'react';
import {
  applyGlobalEngineSettings,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
} from '@core/theater/appPreferences.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import {
  DEFAULT_UNBOUND_PRESET,
  getPresetCustomExcludeBody,
  getPresetSPresetConfig,
} from '@core/tavern/preset.js';
import { countNarrativeActs, isOpeningTurn } from '@core/theater/actNumbering.js';
import { usesChatHistory } from '@core/tavern/promptLayout.js';
import {
  applyOutputPreprocessing,
  stripDirectiveMarkers,
} from '@core/tavern/spresetEngine.js';
import { buildOpenAIRequestBody } from '@core/ai/client.js';
import {
  DEFAULT_GEMINI_DECISION_MODEL,
  evaluateFateWithGeminiDecision2,
} from '@core/ai/decisionClient.js';
import { usesWorldBook } from '@core/theater/sessionStore.js';
import { chatProfiles, resolveFeatureProfiles } from '@core/ai/modelProfiles.js';
import { readWholeBookEpubCanonChunks } from '@ui/tavern/readCanon.js';
import { assembleWithRecall } from '@core/theater/semanticRecall.js';
import { assembleTheaterPrompt, type AssemblePromptInput } from '@core/theater/promptAssembler.js';
import {
  buildCanonSearchIndex,
  buildSpoilerSafeTxtChunks,
  buildWholeBookCanonChunks,
  type CanonPassageChunk,
  type CanonSearchIndex,
} from '@core/theater/canonRecall.js';
import {
  WorldDeconstructionCacheStore,
  type WorldDeconstructionResult,
} from '@core/theater/worldDeconstruction.js';
import { parseCanonTxt } from '@core/theater/canonDistiller.js';
import { cleanRecapProse } from '@core/theater/actNumbering.js';
import {
  advanceFateMomentum,
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  rollInlineFateOutcome,
  type FateRollOutcome,
} from '@core/theater/fateDice.js';
import { getPresentCastMembers } from '@core/theater/groupTheater.js';
import {
  buildCanonMapCard,
  computeEffectiveHorizonTone,
  computeHorizonAdvanceDecision,
  createDefaultDivergenceProfile,
  detectCanonTouch,
  didLocationChange,
  findTargetedHorizonSlice,
  isActiveExplorationAction,
  normalizeDivergenceProfile,
  type CanonHorizonWindow,
} from '@core/theater/canonTimeline.js';
import {
  mergeContinuityDelta,
  type ContinuityFactKind,
  type ContinuityLedgerDelta,
} from '@core/theater/continuityLedger.js';
import { projectSessionVisualSheets } from '@core/theater/visualConsistency.js';
import {
  evaluateTurnMemory,
  splitCompletedResponseProtocol,
  sliceMemoryLedgerForFork,
  stripStreamingProtocolTail,
  upsertTurnMemoryRecord,
  type BranchMemoryFact,
} from '@core/theater/memoryLedger.js';
import { combineTurnThoughtView, extractThoughtAndProse } from '@core/theater/thoughtPanelParser.js';
import { changeTurn } from '@core/theater/stageActions.js';
import type { ModelActivityItem } from '@core/theater/modelActivity.js';
import {
  hydrateSessionProgression,
  rollbackProgressionForTurn,
  type SeclusionDirective,
} from '@core/theater/progressionEngine.js';
import type { DataBankDocument } from '@core/theater/dataBankAndRecap.js';
import type { TheaterViewProps } from './TheaterView.js';
import { StageRequestError, useStageRequest } from './useStageRequest.js';
import { runUnifiedPostTurnAnalysis } from './usePostTurnAnalyzer.js';
import { runProgressionSettlement } from './useProgressionAnalyzer.js';

export function useStageDraft(
  app: TheaterViewProps,
  s: TheaterSession | null,
  notice: (s: string) => void,
) {
  const key = s?.id ?? '@opening';
  const keyRef = useRef(key);
  keyRef.current = key;
  const edits = useRef(new Map<string, number>());
  const draftRef = useRef<{ id: string; text: string }>({ id: key, text: '' });
  const version = edits.current.get(key) ?? 0;
  const [value, setValue] = useState<{ id: string; text: string }>();
  useLayoutEffect(() => {
    let active = true;
    void app.workspace.readDraft(key).then(
      (text) => {
        if (active && keyRef.current === key) {
          draftRef.current = { id: key, text };
          setValue({ id: key, text });
        }
      },
      () => {
        if (active && keyRef.current === key) {
          notice('草稿读取失败，请重新进入本局，原稿仍在本机。');
        }
      },
    );
    return () => {
      active = false;
    };
  }, [app.workspace, key]);
  const writeForKey = (targetKey: string, text: string) => {
    edits.current.set(targetKey, (edits.current.get(targetKey) ?? 0) + 1);
    if (keyRef.current === targetKey) {
      draftRef.current = { id: targetKey, text };
      setValue({ id: targetKey, text });
    }
    void app.workspace
      .writeDraft(targetKey, text)
      .catch(() => notice('草稿暂未保存，请复制保留并检查本机空间。'));
  };
  const setDraft = (text: string) => {
    writeForKey(key, text);
  };
  const captureClearSubmitted = (submittedText?: string) => {
    const targetKey = keyRef.current;
    const capturedVersion = edits.current.get(targetKey) ?? 0;
    const normalizedSubmitted = submittedText?.trim();
    return () => {
      const unchanged = (edits.current.get(targetKey) ?? 0) === capturedVersion;
      const matchesSubmitted =
        normalizedSubmitted !== undefined &&
        draftRef.current.id === targetKey &&
        draftRef.current.text.trim() === normalizedSubmitted;
      if (unchanged || matchesSubmitted) {
        if (draftRef.current.id === targetKey && draftRef.current.text === '') {
          return;
        }
        writeForKey(targetKey, '');
      }
    };
  };
  const clearSubmitted = () => {
    if ((edits.current.get(key) ?? 0) === version) {
      writeForKey(key, '');
    }
  };
  return {
    draft: value?.id === key ? value.text : '',
    ready: value?.id === key,
    setDraft,
    clearSubmitted,
    captureClearSubmitted,
  };
}

function mapMemoryFactKindToContinuity(kind: BranchMemoryFact['kind']): ContinuityFactKind {
  switch (kind) {
    case 'knowledge':
      return 'characterBelief';
    case 'agreement':
      return 'relationshipShift';
    default:
      return 'establishedFact';
  }
}

function buildHorizonWindowFromChunks(
  session: TheaterSession,
  chunks: CanonPassageChunk[] | undefined,
  chapterTitles: readonly string[] = [],
  actionText = '',
): CanonHorizonWindow | null {
  if (!session.canon || !session.canonDivergence) return null;
  const profile = normalizeDivergenceProfile(session.canonDivergence);
  if (profile.horizon.pace === 'silent') return null;

  const usable = chunks && chunks.length > 0 ? chunks : [];
  if (usable.length === 0) {
    const fallback = session.canon.excerpt.trim();
    if (!fallback) return null;
    return {
      chapterIndex: session.canon.chapterIndex,
      totalChapters: session.canon.chapterIndex + 1,
      segmentIndex: 0,
      totalSegments: 1,
      chapterTitle: session.canon.chapterTitle,
      currentExcerpt: fallback,
      upcomingExcerpt: '',
      nearbyChapterTitles: [session.canon.chapterTitle].filter(Boolean),
      spoilerGuarded: profile.references.scope === 'guarded',
    };
  }

  const segIdx = Math.max(0, Math.min(profile.horizon.segmentIndex, usable.length - 1));
  const cur = usable[segIdx];
  const nextSeg = segIdx + 1 < usable.length ? usable[segIdx + 1] : undefined;
  const titles =
    chapterTitles.length > 0
      ? chapterTitles
      : Array.from(new Set(usable.map((c) => c.chapterTitle).filter(Boolean)));
  const allowUnread =
    profile.references.scope === 'guarded' || profile.references.scope === 'unrestricted';
  const targeted = actionText
    ? findTargetedHorizonSlice({
        chunks: usable,
        chapterTitles: titles,
        actionText,
        currentChapterIndex: cur.chapterIndex,
        allowUnread,
      })
    : null;
  const nearbyStart = Math.max(0, cur.chapterIndex - 1);
  return {
    chapterIndex: cur.chapterIndex,
    totalChapters: Math.max(1, titles.length),
    segmentIndex: segIdx,
    totalSegments: usable.length,
    chapterTitle: cur.chapterTitle || session.canon.chapterTitle,
    currentExcerpt: cur.text,
    upcomingExcerpt: nextSeg?.text ?? '',
    nearbyChapterTitles: titles.slice(nearbyStart, nearbyStart + 6),
    spoilerGuarded: profile.references.scope === 'guarded',
    targetedChapterTitle: targeted?.chapterTitle,
    targetedExcerpt: targeted?.excerpt,
  };
}

// The promise only resolves to log success and never holds model credentials.
export type UnsavedTurn = {
  base: TheaterSession;
  next: TheaterSession;
  content: string;
  turnId: string;
  turnSequence: number;
  rawResponse: string;
  memoryEnabled: boolean;
  expectProtocolTail?: boolean;
  logged: Promise<boolean>;
  globalVarsPatch?: Record<string, string>;
  actionText?: string;
  horizonWindow?: CanonHorizonWindow | null;
  seclusionDirective?: SeclusionDirective | null;
};

type Operation = { sessionId?: string; cancel?: () => void; vectorSent?: boolean };

export interface NarrationScriptHooks {
  runPromptReadyHooks?: (
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  ) => Promise<{
    messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    extensionPrompts?: Array<{ key: string; value: string; position?: number; depth?: number }>;
  } | null>;
  runFetchIntercept?: (
    requestBody: Record<string, unknown>,
  ) => Promise<{ interceptId: string; body: Record<string, unknown> | null } | null>;
  pushFetchStreamChunk?: (
    interceptId: string,
    delta: { contentDelta?: string; reasoningDelta?: string; model?: string },
  ) => void;
  endFetchStream?: (
    interceptId: string,
    info?: {
      model?: string;
      finishReason?: string;
      promptTokens?: number;
      completionTokens?: number;
      error?: string;
    },
  ) => void;
  runFinalRequestProcessing?: (
    script: string,
    request: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
  runOutputPreprocessing?: (script: string, buffer: string) => Promise<string | null>;
  emitEvent?: (eventName: string, payload?: unknown) => void;
  aiSpeakerAttributionEnabled?: boolean;
  onBackgroundNotice?: (message: string, tone?: 'default' | 'success' | 'warning') => void;
  activity?: {
    start: (item: Omit<ModelActivityItem, 'id' | 'startedAt'>) => string;
    update: (id: string, patch: Partial<ModelActivityItem>) => void;
    finish: (id: string, patch: Partial<ModelActivityItem>) => void;
  };
}

export function useNarration(
  app: TheaterViewProps,
  session: TheaterSession | null,
  readDocs: () => Promise<DataBankDocument[]>,
  notice: (s: string) => void,
  scriptHooks?: NarrationScriptHooks,
) {
  const { bookStore, books, onSaveSession } = app;
  const api = useStageRequest({ ...app, http: app.runtime.http });
  const [pending, setPending] = useState<ChatTurnMessage>();
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [retryError, setRetryError] = useState('');
  const operation = useRef<Operation | null>(null);
  const mountedSessionRef = useRef<string | undefined>(session?.id);
  mountedSessionRef.current = session?.id;
  const canonCache = useRef<{
    key: string;
    chunks: CanonPassageChunk[];
    chapterTitles: string[];
    searchIndex: CanonSearchIndex;
    deconstruction: WorldDeconstructionResult | null;
  } | null>(null);
  async function canon(s: TheaterSession, current: () => boolean) {
    if (!s.canon || s.pureTavernMode || s.enableCanonRecall === false) return null;
    const book = books.find((b) => b.id === s.canon!.bookId);
    if (!book) return null;
    const scope = s.canonDivergence?.references.scope ?? 'guarded';
    const includeUnread = scope === 'guarded' || scope === 'unrestricted';
    const encoding = s.canon.encoding ?? book.encoding;
    const key = JSON.stringify([
      book.id, encoding, s.canon.chapterIndex, s.canon.readAnchor, s.canon.openingAnchor, includeUnread,
    ]);
    if (canonCache.current?.key === key) return canonCache.current;
    const [bytes, deconstruction] = await Promise.all([
      bookStore.readBookBytes(book),
      new WorldDeconstructionCacheStore(app.runtime.storage).get(book.id).catch(() => null),
    ]);
    if (!bytes || !current()) return null;
    let chunks: CanonPassageChunk[] = [];
    let chapterTitles: string[] = [];
    if (book.format === 'txt') {
      const parsed = parseCanonTxt(bytes, encoding);
      if (includeUnread) {
        const whole = buildWholeBookCanonChunks(parsed, s.canon);
        chunks = whole.chunks;
        chapterTitles = whole.chapterTitles;
      } else {
        chunks = buildSpoilerSafeTxtChunks(parsed, s.canon);
        chapterTitles = parsed.chapters.map((c) => c.title).slice(0, s.canon.chapterIndex + 1);
      }
    } else {
      const res = await readWholeBookEpubCanonChunks(bytes, s.canon, current, includeUnread);
      chunks = res.chunks;
      chapterTitles = res.chapterTitles;
    }
    if (!current()) return null;
    const knownEntities = [
      ...(deconstruction?.canonRoles ?? []),
      ...(s.castDossiers ?? []).flatMap((c) => [c.name, ...(c.aliases ?? [])]),
    ];
    const searchIndex = buildCanonSearchIndex(chunks, knownEntities);
    const entry = { key, chunks, chapterTitles, searchIndex, deconstruction };
    canonCache.current = entry;
    return entry;
  }
  useLayoutEffect(() => {
    const current = operation.current;
    if (current && current.sessionId !== session?.id) {
      current.cancel?.();
      operation.current = null;
      api.cancel();
      setPending(undefined);
      setBusy(false);
      setCommitting(false);
    }
    setRetryError('');
  }, [session?.id]);
  useLayoutEffect(
    () => () => {
      operation.current?.cancel?.();
      operation.current = null;
      mountedSessionRef.current = undefined;
    },
    [],
  );
  // Only the first write is retried. If it commits, a failure in derived
  // memory, variables or logs must never cause another model request.
  async function persist(turn: UnsavedTurn, token: Operation, retry = false): Promise<TheaterSession | null> {
    const { base, next, turnId, turnSequence, memoryEnabled, rawResponse, globalVarsPatch } = turn;
    const current = () => operation.current === token;
    let persistedSession: TheaterSession = next;
    try {
      await onSaveSession(next, base);
    } catch {
      app.rememberTurn(base.id, turn);
      if (current()) {
        notice('');
        if (retry) setRetryError('仍未能保存，请检查本机空间，或先复制正文。');
      }
      scriptHooks?.activity?.start({
        sessionId: base.id,
        kind: 'narration',
        title: '本机保存',
        phase: '保存失败',
        modelName: '',
        routeLabel: '本机存储',
        status: 'error',
        errorMessage: '正文已收到，但本机存储写入失败（点重试不会重复计费）',
        requestSent: true,
        retryMode: 'narration_save_only',
      });
      return null;
    }
    if (retry) app.rememberTurn(base.id, null);
    try {
      let needsRepair = false;
      let addedConflictCount = 0;
      let derivedChanged = false;
      let nextMemoryLedger = next.memoryLedger;
      let nextContinuity = next.continuityLedger;
      let nextDivergence = next.canonDivergence;

      if (memoryEnabled) {
        const { record } = evaluateTurnMemory({
          turnId,
          turnSequence,
          rawResponse,
          expectProtocolTail: turn.expectProtocolTail ?? true,
        });
        needsRepair = record.status === 'pending';
        nextMemoryLedger = upsertTurnMemoryRecord(next.memoryLedger, record);
        derivedChanged = true;

        // Stage 7D: Feed verified turn facts into branch-isolated Continuity Ledger with contradiction guard
        if (record.facts.length > 0) {
          const delta: ContinuityLedgerDelta = {
            effectiveTurnIndex: turnSequence,
            facts: record.facts.map((fact) => ({
              kind: mapMemoryFactKindToContinuity(fact.kind),
              subject: fact.subject,
              detail: fact.value,
              turnSequence,
              locked: false,
            })),
          };
          const locFact = [...record.facts].reverse().find((f) => f.kind === 'location');
          if (locFact?.value) {
            delta.currentLocation = locFact.value;
          }
          const merged = mergeContinuityDelta(nextContinuity, delta, turnSequence);
          nextContinuity = merged.ledger;
          addedConflictCount = merged.addedContradictions.length;
        }
      }

      // Stage 7D: Independently advance canon horizon pacing on branch if configured (never coupled to memory toggle)
      if (nextDivergence && !next.pureTavernMode) {
        const normProfile = normalizeDivergenceProfile(nextDivergence);
        const currentLocation = nextContinuity?.stateAnchor.currentLocation ?? '';
        const locChanged = didLocationChange(normProfile.horizon.lastObservedLocation, currentLocation);
        const touched = detectCanonTouch({
          action: turn.actionText ?? '',
          narration: turn.content,
          window: turn.horizonWindow,
        });
        const advanced = computeHorizonAdvanceDecision({
          state: normProfile.horizon,
          currentTurn: turnSequence,
          currentLocation,
          canonTouched: touched,
          locationChanged: locChanged,
          chapterTitle: turn.horizonWindow?.chapterTitle,
          maxSegmentIndex: turn.horizonWindow ? Math.max(0, turn.horizonWindow.totalSegments - 1) : undefined,
        });
        nextDivergence = { ...normProfile, horizon: advanced.nextState };
        derivedChanged = true;
      }

      if (derivedChanged) {
        persistedSession = {
          ...next,
          memoryLedger: nextMemoryLedger,
          continuityLedger: nextContinuity,
          canonDivergence: nextDivergence,
        };
        await onSaveSession(persistedSession, next);
      }
      if (globalVarsPatch && Object.keys(globalVarsPatch).length > 0) {
        const latestGlobal = await app.workspace.getGlobalVars().catch(() => app.globalVars);
        await app.onSaveGlobalVars({ ...latestGlobal, ...globalVarsPatch });
      }
      const logged = await turn.logged;
      if (current())
        notice(
          !logged
            ? '正文已保存，日志写入失败。'
            : addedConflictCount > 0
              ? `正文已保存 · 检测到 ${addedConflictCount} 处连续性冲突待纠偏`
              : needsRepair
                ? '正文已保存 · 记忆待补记'
                : '',
        );

      // Single 3-in-1 background auxiliary call (Cast + Chronicle + Dialogue Speakers)
      // Piggybacks up to 1 preceding untagged turn's speakers at zero extra API cost!
      if (!retry && !next.pureTavernMode && chatProfiles(app.profiles).length > 0) {
        const launchProgressionSettlement = () => {
          const activeProg = hydrateSessionProgression(next);
          if (activeProg.mode === 'off') return;
          const progActivityId = scriptHooks?.activity?.start({
            sessionId: next.id,
            kind: 'progression',
            title: '成长结算',
            phase: '结算境界与行囊',
            modelName: '',
            routeLabel: '摘要模型',
            status: 'running',
            retryMode: 'none',
          });
          void runProgressionSettlement({
            session: next.progression ? persistedSession : { ...persistedSession, progression: activeProg },
            primaryTurnId: turnId,
            profiles: app.profiles,
            profileStore: app.profileStore,
            http: app.runtime.http,
            workspace: app.workspace,
            requestLogStore: app.requestLogStore,
            onSaveSession,
            onStart: ({ modelName, routeLabel }) => {
              if (progActivityId) {
                scriptHooks?.activity?.update(progActivityId, {
                  modelName,
                  routeLabel,
                  phase: '成长结算',
                });
              }
            },
          })
            .then((progOut) => {
              if (!progActivityId) return;
              if (progOut.ok) {
                scriptHooks?.activity?.finish(progActivityId, {
                  status: 'done',
                  modelName: progOut.modelName || '',
                  routeLabel: progOut.routeLabel || '摘要模型',
                  detail: progOut.message,
                  retryMode: 'none',
                });
              } else {
                scriptHooks?.activity?.finish(progActivityId, {
                  status: 'error',
                  modelName: progOut.modelName || '',
                  routeLabel: progOut.routeLabel || '摘要模型',
                  errorMessage: progOut.message,
                  requestSent: progOut.requestSent ?? true,
                  retryMode: 'progression',
                  retryPayload: {
                    sessionId: next.id,
                    primaryTurnId: turnId,
                  },
                });
              }
            })
            .catch((progErr) => {
              if (!progActivityId) return;
              scriptHooks?.activity?.finish(progActivityId, {
                status: 'error',
                errorMessage: progErr instanceof Error ? progErr.message : '成长结算失败',
                requestSent: true,
                retryMode: 'progression',
                retryPayload: {
                  sessionId: next.id,
                  primaryTurnId: turnId,
                },
              });
            });
        };
        const assistance = await app.profileStore.getAssistance().catch(() => null);
        const includeCast = Boolean(assistance?.people && next.enableCast !== false);
        const includeChronicle = Boolean(assistance?.chronicle);
        const includeSpeakers = Boolean(
          scriptHooks?.aiSpeakerAttributionEnabled !== false && next.dialogueLayering !== false,
        );
        if (includeCast || includeChronicle || includeSpeakers) {
          const postScope = { includeCast, includeChronicle, includeSpeakers };
          const postActivityId = scriptHooks?.activity?.start({
            sessionId: next.id,
            kind: 'post_turn',
            title: '幕后整理',
            phase: '整理人物与场记',
            modelName: '',
            routeLabel: '摘要模型',
            status: 'running',
            retryMode: 'none',
          });
          void runUnifiedPostTurnAnalysis({
            session: persistedSession,
            primaryTurnId: turnId,
            scope: postScope,
            profiles: app.profiles,
            profileStore: app.profileStore,
            http: app.runtime.http,
            workspace: app.workspace,
            requestLogStore: app.requestLogStore,
            onSaveSession,
            canonSearchIndex: canonCache.current?.searchIndex ?? null,
            maxRecentTurns: 3,
            onStart: ({ modelName, routeLabel }) => {
              if (postActivityId) {
                scriptHooks?.activity?.update(postActivityId, {
                  modelName,
                  routeLabel,
                  phase: '幕后整理',
                });
              }
            },
          })
            .then((outcome) => {
              const hasChanges = Boolean(
                outcome.ok &&
                  outcome.result &&
                  (outcome.result.speakersTaggedCount > 0 ||
                    Boolean(
                      outcome.result.castSummary &&
                        (outcome.result.castSummary.added.length > 0 ||
                          outcome.result.castSummary.updated.length > 0 ||
                          outcome.result.castSummary.bondShifts.length > 0),
                    ) ||
                    Boolean(
                      outcome.result.chronicleSummary &&
                        (outcome.result.chronicleSummary.conflictsDetected > 0 ||
                          (outcome.result.chronicleSummary.anachronismsDetected ?? 0) > 0 ||
                          outcome.result.chronicleSummary.factsMerged > 0 ||
                          outcome.result.chronicleSummary.anchorUpdated ||
                          outcome.result.chronicleSummary.causesAdded > 0 ||
                          outcome.result.chronicleSummary.eventsUpdated > 0 ||
                          outcome.result.chronicleSummary.offstageUpdated),
                    )),
              );
              const needsWarning = Boolean(
                outcome.result?.hasConflicts || outcome.result?.hasAnachronisms,
              );
              const activeProg = hydrateSessionProgression(next);
              const triggerProgression = Boolean(
                !next.pureTavernMode &&
                  activeProg.mode !== 'off' &&
                  (outcome.result?.hasProgressionEvent || turn.seclusionDirective),
              );
              if (triggerProgression) {
                launchProgressionSettlement();
              }
              if (postActivityId) {
                if (outcome.ok) {
                  scriptHooks?.activity?.finish(postActivityId, {
                    status: needsWarning ? 'degraded' : 'done',
                    persistentWarning: needsWarning || undefined,
                    modelName: outcome.modelName || '',
                    routeLabel: outcome.routeLabel || '摘要模型',
                    detail: hasChanges ? outcome.result?.compactSummaryMessage : '幕后已同步',
                    retryMode: 'none',
                  });
                } else {
                  scriptHooks?.activity?.finish(postActivityId, {
                    status: 'error',
                    modelName: outcome.modelName || '',
                    routeLabel: outcome.routeLabel || '摘要模型',
                    errorMessage: outcome.message,
                    requestSent: outcome.requestSent ?? true,
                    retryMode: 'post_turn',
                    retryPayload: {
                      sessionId: next.id,
                      primaryTurnId: turnId,
                      scope: postScope,
                    },
                  });
                }
                return;
              }
              if (mountedSessionRef.current === next.id && hasChanges && outcome.result) {
                if (scriptHooks?.onBackgroundNotice) {
                  scriptHooks.onBackgroundNotice(
                    outcome.result.compactSummaryMessage,
                    needsWarning ? 'warning' : 'success',
                  );
                } else {
                  notice(outcome.result.compactSummaryMessage);
                }
              }
            })
            .catch((err) => {
              if (turn.seclusionDirective) {
                launchProgressionSettlement();
              }
              if (postActivityId) {
                scriptHooks?.activity?.finish(postActivityId, {
                  status: 'error',
                  errorMessage:
                    err instanceof Error ? err.message : '幕后整理失败（正文不受影响）',
                  requestSent: true,
                  retryMode: 'post_turn',
                  retryPayload: {
                    sessionId: next.id,
                    primaryTurnId: turnId,
                    scope: postScope,
                  },
                });
              }
              // Strictly fault-isolated: saved prose is completely unaffected
            });
        } else if (turn.seclusionDirective) {
          launchProgressionSettlement();
        }
      }
    } catch {
      if (current()) notice('正文已保存，衍生记录未能同步。请检查本机空间。');
    }
    return persistedSession;
  }
  const retry = async () => {
    const turn = app.recovery;
    if (operation.current || !session || !turn || turn.base.id !== session.id) return;
    const token = { sessionId: session.id };
    operation.current = token;
    setBusy(true);
    setCommitting(true);
    setRetryError('');
    try {
      const latest = await app.workspace.settleSession(session);
      if (operation.current !== token) return;
      if (
        latest.messages !== turn.base.messages &&
        JSON.stringify(latest.messages) !== JSON.stringify(turn.base.messages)
      ) {
        setRetryError('本局正文已有变化。为保留新内容，请先复制这份回复。');
        return;
      }
      await persist(turn, token, true);
    } catch {
      if (operation.current === token) setRetryError('本局读取失败，请先复制这份回复。');
    } finally {
      if (operation.current === token) {
        operation.current = null;
        setCommitting(false);
        setBusy(false);
      }
    }
  };
  const discard = () => {
    if (!app.recovery || operation.current) return;
    app.rememberTurn(app.recovery.base.id, null);
    setRetryError('');
  };

  const abort = () => {
    if (committing) return;
    const job = operation.current;
    job?.cancel?.();
    operation.current = null;
    api.cancel();
    scriptHooks?.emitEvent?.('GENERATION_STOPPED');
    setPending(undefined);
    setBusy(false);
    notice('已停止，原行动与已保存的正文均已保留。' + (job?.vectorSent ? '向量检索已交给服务，可能计费。' : ''));
  };
  async function generate(
    options:
      | {
          text: string;
          onSaved: () => void;
          overrideSpeakerCastId?: string | null;
          preRolledOutcome?: FateRollOutcome | null;
          seclusionDirective?: SeclusionDirective | null;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        }
      | {
          target: ChatTurnMessage;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        }
      | {
          resume: true;
          overrideSpeakerCastId?: string | null;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        },
  ): Promise<{ ok: boolean; savedSession?: TheaterSession; assistantTurnId?: string }> {
    if (operation.current || app.recovery) return { ok: false };
    if (app.workshopChange) {
      notice('工坊资料尚未更新，未发出请求。请重读后再续写。');
      return { ok: false };
    }
    const enabled = chatProfiles(app.profiles);
    if (!enabled.length) {
      notice('请先在设置中启用模型，未发出请求。');
      return { ok: false };
    }
    const token: Operation = { sessionId: session?.id };
    operation.current = token;
    const current = () => operation.current === token;
    setBusy(true);
    notice('准备本幕…');
    let frame = 0,
      sent = false;
    let narrationActivityId = '';
    let targetIdForRetry: string | undefined;
    try {
      if ('text' in options) setCommitting(true);
      const [{ fallback }, routing] = await Promise.all([
        app.profileStore.getAssistance(),
        app.profileStore.getFeatureRouting().catch(() => null),
      ]);
      if (!current()) return { ok: false };
      const profiles = resolveFeatureProfiles(app.profiles, routing, 'chat', fallback);
      const settledInitial = session
        ? await app.workspace.settleSession(session)
        : await app.onCreateFreeSession(
            'text' in options ? { draft: options.text, send: true } : undefined,
          );
      const initial = applyGlobalEngineSettings(
        settledInitial,
        app.tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
        app.presets,
      );
      if (!current()) return { ok: false };
      if (!session) {
        token.sessionId = initial.id;
        app.onSelectSession(initial.id);
      }
      const preset = app.presets.find((p) => p.id === initial.presetId);
      const card = app.cards.find((c) => c.id === initial.characterCardId);
      if (!preset || app.workspace.missingRecords('preset').has(initial.presetId) ||
          (initial.characterCardId && !card)) {
        notice('绑定的预设或角色卡不可用，未发出请求。请在工坊重新读取，或在本局设置中重新选择。');
        return { ok: false };
      }
      const generationType = 'target' in options ? 'regenerate' : 'normal';
      const enhanced = !initial.pureTavernMode && usesChatHistory(preset, generationType);
      let docs: DataBankDocument[] = [];
      if (enhanced) {
        try { docs = await readDocs(); }
        catch {
          if (current()) notice('参考资料库读取失败，未发出请求。请在本局资料库重新读取。');
          return { ok: false };
        }
        if (!current()) return { ok: false };
      }
      if (app.workspace.missingRecords('regex').size ||
          Array.from(app.workspace.missingRecords('worldbook').keys()).some(id => usesWorldBook(initial,id))) {
        notice('工坊规则或关联世界书读取失败，未发出请求。请在工坊重新读取。');
        return { ok: false };
      }
      let base = initial;
      if (session && 'text' in options) {
        const text = options.text;
        const tail = initial.messages[initial.messages.length - 1];
        // If the previous attempt failed with an empty 200 and left an identical
        // unanswered user turn at the end, reuse it instead of creating duplicates.
        if (tail && tail.role === 'user' && tail.content.trim() === text.trim()) {
          base = initial;
        } else {
          const user: ChatTurnMessage = {
            id: 'msg_' + Date.now() + '_user',
            role: 'user',
            name: initial.userName,
            content: text,
            swipes: [text],
            swipeIndex: 0,
            createdAt: Date.now(),
          };
          base = { ...initial, messages: [...initial.messages, user], polishedRecap: undefined };
          await onSaveSession(base);
          if (!current()) return { ok: false };
        }
      }
      if ('text' in options) options.onSaved();
      setCommitting(false);
      const target =
        'target' in options ? initial.messages.find((m) => m.id === options.target.id) : undefined;
      if ('target' in options && !target) return { ok: false };
      targetIdForRetry = target?.id;
      const index = target
        ? base.messages.findIndex((m) => m.id === target.id)
        : base.messages.length;
      if (index < 0) return { ok: false };
      const history = base.messages.slice(0, index);
      const memoryLedger = target
        ? sliceMemoryLedgerForFork(base.memoryLedger, new Set(history.map((m) => m.id)))
        : base.memoryLedger;
      const canonBundle = enhanced ? await canon(base, current) : null;
      const canonChunks = canonBundle?.chunks;
      const canonSearchIndex = canonBundle?.searchIndex;
      const canonDeconstruction = canonBundle?.deconstruction ?? null;
      const canonChapterTitles = canonBundle?.chapterTitles ?? [];
      if (!current()) return { ok: false };
      const config = base.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG;
      const momentum = base.fateMomentum ?? createInitialFateMomentum();
      const action = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
      const lastAssistantTurn = [...history].reverse().find((m) => m.role === 'assistant');
      const recentProse = lastAssistantTurn
        ? cleanRecapProse(lastAssistantTurn.content).slice(-600)
        : '';
      let activeSceneTension = base.lastSceneTension ?? 'calm';
      let decisionForceRoll: boolean | null = null;
      const preRolled =
        'text' in options &&
        options.preRolledOutcome &&
        config.mode === 'hybrid'
          ? options.preRolledOutcome
          : null;
      const routedDecisionProfileId = routing?.decisionProfileId || null;
      const decisionGateEnabled = Boolean(routedDecisionProfileId || config.decisionGate?.enabled);
      if (
        enhanced &&
        config.enabled &&
        config.mode === 'hybrid' &&
        !preRolled &&
        decisionGateEnabled &&
        action.trim()
      ) {
        const enabledChatForDecision = app.profiles.filter(
          (p) => p.enabled && (p.purpose ?? 'chat') === 'chat',
        );
        const preferredDecisionId = routedDecisionProfileId ?? config.decisionGate?.profileId ?? null;
        const decisionProfile =
          (preferredDecisionId
            ? enabledChatForDecision.find((p) => p.id === preferredDecisionId)
            : undefined) ?? (config.decisionGate?.enabled ? enabledChatForDecision[0] : undefined);
        if (decisionProfile) {
          const decisionModelName =
            decisionProfile.model || routing?.decisionModel || config.decisionGate?.model || DEFAULT_GEMINI_DECISION_MODEL;
          const decisionActId = scriptHooks?.activity?.start({
            sessionId: base.id,
            kind: 'decision',
            title: '命运裁决',
            phase: '裁决中',
            modelName: decisionModelName,
            routeLabel: decisionProfile.label,
            status: 'running',
            retryMode: 'none',
          });
          const decisionKey = await app.profileStore
            .getProfileApiKey(decisionProfile.id, decisionProfile)
            .catch(() => null);
          const decisionRes = await evaluateFateWithGeminiDecision2({
            http: app.runtime.http,
            profile: decisionProfile,
            apiKey: decisionKey,
            model: decisionModelName,
            actionText: action,
            recentContext: recentProse,
            timeoutMs: decisionProfile.provider === 'gemini' ? 2000 : 4000,
          });
          if (!current()) {
            if (decisionActId) scriptHooks?.activity?.finish(decisionActId, { status: 'done', dismissed: true });
            return { ok: false };
          }
          if (decisionActId) {
            if (decisionRes.ok) {
              scriptHooks?.activity?.finish(decisionActId, {
                status: 'done',
                detail: decisionRes.shouldRoll ? '触发因果检定' : '免检定',
                retryMode: 'none',
              });
            } else {
              scriptHooks?.activity?.finish(decisionActId, {
                status: 'degraded',
                detail: '已降级本地裁决',
                errorMessage: decisionRes.error || '命运裁决超时或未响应，已使用本地规则兜底',
                requestSent: true,
                retryMode: 'none',
              });
            }
          }
          void app.requestLogStore
            .appendLog(
              {
                id: `req_dec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                createdAt: Date.now(),
                sessionId: base.id,
                purpose: '命运裁决',
                endpointUrl: decisionRes.endpointUrl,
                model: decisionRes.model,
                provider: decisionProfile.provider,
                messages: [{ role: 'user', content: action }],
                body: decisionRes.requestBody,
                messageCount: 1,
                estimatedTokens: 0,
                activatedLoreCount: 0,
                recallHitCount: 0,
                memoryFactCount: 0,
                durationMs: decisionRes.latencyMs,
                status: decisionRes.ok ? 'ok' : 'error',
                errorMessage: decisionRes.ok ? undefined : decisionRes.error,
              },
              [decisionKey ?? ''],
            )
            .catch(() => {});
          if (decisionRes.ok) {
            decisionForceRoll = decisionRes.shouldRoll;
            if (decisionRes.sceneTension) {
              activeSceneTension = decisionRes.sceneTension;
            }
          }
        }
      }
      const outcome =
        enhanced && config.enabled
          ? (preRolled ??
            rollInlineFateOutcome({
              config,
              momentum,
              actionText: action,
              protagonistProfile: base.protagonistProfile,
              sceneTension: activeSceneTension,
              recentProse,
              forceRoll: decisionForceRoll,
            }))
          : null;
      if (outcome && outcome.mode === 'hybrid' && !outcome.isTrivialCalm) {
        options.onFateRolled?.(outcome, preRolled ? 'manual' : 'auto');
      }
      const cast = base.pureTavernMode || base.enableCast === false ? [] : base.castDossiers;
      const present = getPresentCastMembers(cast);
      const sameName = target ? present.filter((person) => person.name === target.name) : [];
      const explicitSpeakerId =
        'overrideSpeakerCastId' in options && options.overrideSpeakerCastId !== undefined
          ? options.overrideSpeakerCastId
          : (target?.speakerCastId ?? base.activeSpeakerCastId);
      const speaker =
        target && !target.speakerCastId
          ? sameName.length === 1
            ? sameName[0]
            : undefined
          : present.find((person) => person.id === explicitSpeakerId);
      const visualSheets =
        enhanced && base.cinemaConfig?.enabled !== false
          ? projectSessionVisualSheets({
              userName: base.userName,
              protagonistProfile: base.protagonistProfile,
              castDossiers: cast,
              storedSheets: base.visualSheets,
            })
          : undefined;
      const canonDivergence =
        enhanced && (base.canonDivergence || base.canon)
          ? normalizeDivergenceProfile(
              base.canonDivergence ??
                createDefaultDivergenceProfile(
                  base.canon?.chapterIndex ?? 0,
                  base.canon?.chapterTitle ?? '',
                ),
            )
          : undefined;
      const horizonWindow =
        enhanced && canonDivergence
          ? buildHorizonWindowFromChunks(base, canonChunks, canonChapterTitles, action)
          : null;
      const horizonTone = canonDivergence
        ? computeEffectiveHorizonTone(
            canonDivergence.horizon,
            didLocationChange(
              canonDivergence.horizon.lastObservedLocation,
              base.continuityLedger?.stateAnchor.currentLocation ?? '',
            ),
            isActiveExplorationAction(action),
          )
        : undefined;
      const knownCastNames = (cast ?? []).flatMap((c) => [c.name, ...(c.aliases ?? [])]);
      const knownCastKeys = new Set(
        knownCastNames.map((n) => n.trim().toLowerCase()).filter(Boolean),
      );
      const canonRolePool = canonDeconstruction?.canonRoles ?? [];
      const discoveryRoles = canonRolePool.filter(
        (role) => role.trim() && !knownCastKeys.has(role.trim().toLowerCase()),
      );
      const allowDiscovery = Boolean(
        enhanced &&
          !target &&
          canonDivergence &&
          canonDivergence.horizon.pace !== 'silent' &&
          (horizonTone === 'gentleBreeze' || horizonTone === 'activeCue'),
      );
      const canonMapCard =
        enhanced && base.canon && canonDivergence
          ? buildCanonMapCard({
              bookTitle: base.canon.bookTitle,
              deconstruction: canonDeconstruction,
              nearbyChapterTitles: horizonWindow?.nearbyChapterTitles,
              knownCastNames,
            })
          : undefined;
      const input: AssemblePromptInput = {
        generationType,
        preset,
        characterCard: card,
        canon: base.canon,
        canonChunks,
        canonSearchIndex,
        knownCanonRoles: Array.from(new Set([...canonRolePool, ...knownCastNames])),
        discoveryRoles,
        allowDiscovery,
        discoveryTurnSeed: history.length,
        pureTavernMode: base.pureTavernMode,
        enableCanonRecall: base.enableCanonRecall,
        enableMemoryLedger: base.enableMemoryLedger,
        memoryLedger,
        continuityLedger: enhanced ? base.continuityLedger : undefined,
        canonDivergence,
        canonHorizonWindow: horizonWindow,
        canonHorizonTone: horizonTone,
        canonMapCard,
        interactionMode: base.interactionMode ?? 'roleplay',
        castDossiers: cast,
        protagonistProfile: base.protagonistProfile,
        progression: enhanced ? hydrateSessionProgression(base) : undefined,
        seclusionDirective:
          enhanced && 'text' in options ? options.seclusionDirective ?? null : null,
        visualSheets,
        worldVisualProfile: base.worldVisualProfile ?? base.cinemaConfig?.worldVisualProfile,
        worldTitle: base.canon?.bookTitle ?? base.title,
        activeSpeakerCastId: speaker?.id,
        fateOutcome: outcome,
        dataBankDocs: docs,
        sessionId: base.id,
        worldBooks: app.worldBooks.filter((w) => w.enabled && usesWorldBook(base, w)),
        regexScripts: app.regexScripts,
        history,
        contextTokenBudget: app.tavernCompat?.contextTokenBudget ?? null,
        userName: base.userName,
        characterName: base.characterName,
        persona: base.persona,
        localVars: base.localVars,
        globalVars: app.globalVars,
      };
      let embedActivityId = '';
      const activeEmbedProfile = app.profiles.find((p) => p.enabled && p.purpose === 'embedding');
      const assembled = ('text' in options || 'resume' in options) && enhanced
        ? await assembleWithRecall(input, {
            http: app.runtime.http, profileStore: app.profileStore, current,
            onAbortReady: stop => { token.cancel = stop; if (!current()) stop(); },
            onSend: () => {
              token.vectorSent = true;
              if (current()) notice('正在检索 · 向量路线');
              embedActivityId = scriptHooks?.activity?.start({
                sessionId: base.id,
                kind: 'embedding',
                title: '向量检索',
                phase: '检索中',
                modelName: activeEmbedProfile?.model || 'Embedding',
                routeLabel: activeEmbedProfile?.label || '向量路线',
                status: 'running',
                retryMode: 'none',
              }) ?? '';
            },
          })
        : assembleTheaterPrompt(input);
      if (embedActivityId) {
        scriptHooks?.activity?.finish(embedActivityId, {
          status: assembled ? 'done' : 'degraded',
          detail: assembled ? '检索完成' : '已降级本机检索',
          retryMode: 'none',
        });
      }
      if (!current() || !assembled) return { ok: false };
      token.cancel = undefined;
      if (!assembled.messages.some(message => message.content.trim())) {
        notice('预设没有生成可用消息，未发出请求。请在工坊检查历史槽位与条目开关，已保存的发言仍在本局。');
        return { ok: false };
      }
      const placeholder: ChatTurnMessage = {
        id: target?.id ?? 'msg_' + Date.now() + '_ai',
        role: 'assistant',
        speakerCastId: speaker?.id,
        name: speaker?.name || target?.name || card?.name || base.characterName,
        content: '',
        swipes: [''],
        swipeIndex: 0,
        createdAt: Date.now(),
      };
      setPending(placeholder);
      let raw = '';
      let rawReasoning = '';
      let routeLabel = '';
      let proseStarted = false;
      let outgoingMessages = assembled.messages;
      let finalRequestBodyOverride: Record<string, unknown> | undefined;
      const spresetCfg = getPresetSPresetConfig(preset);
      const customExcludeBody = getPresetCustomExcludeBody(preset);
      const primaryProfile = profiles[0];

      scriptHooks?.emitEvent?.('GENERATION_STARTED', generationType);

      if (scriptHooks?.runPromptReadyHooks) {
        const hookResult = await scriptHooks.runPromptReadyHooks(outgoingMessages);
        if (!current()) return { ok: false };
        if (hookResult?.messages && Array.isArray(hookResult.messages) && hookResult.messages.length > 0) {
          outgoingMessages = hookResult.messages;
        }
        if (hookResult?.extensionPrompts?.length) {
          const extras = hookResult.extensionPrompts
            .filter((item) => item && typeof item.value === 'string' && item.value.trim())
            .map((item) => ({
              role: 'system' as const,
              content: item.value,
            }));
          if (extras.length > 0) {
            outgoingMessages = [...outgoingMessages, ...extras];
          }
        }
      }

      if (
        spresetCfg.finalRequestProcessing?.enabled &&
        spresetCfg.finalRequestProcessing.script &&
        scriptHooks?.runFinalRequestProcessing &&
        primaryProfile
      ) {
        const candidateBody: Record<string, unknown> = {
          ...buildOpenAIRequestBody(
            primaryProfile.model,
            outgoingMessages,
            preset.sampling,
            preset.customIncludeBody,
            primaryProfile.reasoningEffort,
            customExcludeBody,
          ),
          chat_completion_source: primaryProfile.provider === 'gemini' ? 'makersuite' : 'openai',
        };
        const transformed = await scriptHooks.runFinalRequestProcessing(
          spresetCfg.finalRequestProcessing.script,
          candidateBody,
        );
        if (!current()) return { ok: false };
        if (transformed && Array.isArray(transformed.messages) && transformed.messages.length > 0) {
          finalRequestBodyOverride = transformed;
        }
      }

      if (!finalRequestBodyOverride) {
        outgoingMessages = outgoingMessages.map((m) => ({
          ...m,
          content: stripDirectiveMarkers(m.content),
        }));
      }

      let activeFetchInterceptId = '';
      let fetchStreamEnded = false;
      const finishFetchStream = (info?: {
        finishReason?: string;
        promptTokens?: number;
        completionTokens?: number;
        error?: string;
      }) => {
        if (!activeFetchInterceptId || fetchStreamEnded) return;
        fetchStreamEnded = true;
        scriptHooks?.endFetchStream?.(activeFetchInterceptId, {
          model: primaryProfile?.model,
          ...info,
        });
      };

      if (scriptHooks?.runFetchIntercept && primaryProfile) {
        const candidateForFetch: Record<string, unknown> = finalRequestBodyOverride
          ? {
              ...finalRequestBodyOverride,
              model: primaryProfile.model,
              stream: true,
              chat_completion_source: primaryProfile.provider === 'gemini' ? 'makersuite' : 'openai',
            }
          : {
              ...buildOpenAIRequestBody(
                primaryProfile.model,
                outgoingMessages,
                preset.sampling,
                preset.customIncludeBody,
                primaryProfile.reasoningEffort,
                customExcludeBody,
              ),
              chat_completion_source: primaryProfile.provider === 'gemini' ? 'makersuite' : 'openai',
            };
        const intercepted = await scriptHooks.runFetchIntercept(candidateForFetch);
        if (!current()) return { ok: false };
        if (intercepted) {
          activeFetchInterceptId = intercepted.interceptId;
          if (
            intercepted.body &&
            Array.isArray(intercepted.body.messages) &&
            intercepted.body.messages.length > 0
          ) {
            finalRequestBodyOverride = {
              ...intercepted.body,
              model: primaryProfile.model,
              stream: true,
            };
          }
        }
      } else {
        scriptHooks?.emitEvent?.('CHAT_COMPLETION_SETTINGS_READY', {
          messages: finalRequestBodyOverride?.messages ?? outgoingMessages,
          model: primaryProfile?.model,
        });
      }

      let result;
      narrationActivityId =
        scriptHooks?.activity?.start({
          sessionId: base.id,
          kind: 'narration',
          title: target ? '重生成本幕' : '主叙事',
          phase: '连接中',
          modelName: primaryProfile?.model ?? '',
          routeLabel: primaryProfile?.label ?? '默认路线',
          status: 'running',
          retryMode: 'none',
        }) ?? '';
      try {
        result = await api.run({
          sessionId: base.id,
          purpose: target ? '重生成' : '续写',
          profiles,
          assembled,
          messages: outgoingMessages,
          sampling: preset.sampling,
          customBody: preset.customIncludeBody,
          customExcludeBody,
          finalRequestBodyOverride,
          onRoute: (p) => {
            routeLabel = p.label;
            notice('正在落笔 · ' + p.label);
            if (narrationActivityId) {
              scriptHooks?.activity?.update(narrationActivityId, {
                modelName: p.model,
                routeLabel: p.label,
                phase: '连接中',
              });
            }
          },
          onDelta: (delta) => {
            if (!current()) return;
            raw += delta.content;
            rawReasoning += delta.reasoning;
            if (activeFetchInterceptId && (delta.content || delta.reasoning)) {
              scriptHooks?.pushFetchStreamChunk?.(activeFetchInterceptId, {
                contentDelta: delta.content || undefined,
                reasoningDelta: delta.reasoning || undefined,
                model: primaryProfile?.model,
              });
            }
            if (frame) return;
            frame = requestAnimationFrame(() => {
              frame = 0;
              if (!current()) return;
              const liveThought = combineTurnThoughtView({
                rawReasoning,
                rawContent: stripStreamingProtocolTail(raw),
                streaming: true,
              });
              const liveContent = liveThought.visibleProse;
              const liveReasoning = liveThought.reasoningText;
              if (!liveContent.trim() && liveReasoning) {
                notice('思考中（' + liveReasoning.length + ' 字）…');
                if (narrationActivityId) {
                  scriptHooks?.activity?.update(narrationActivityId, {
                    phase: '思考 ' + liveReasoning.length + ' 字',
                  });
                }
              } else if (liveContent.trim() && !proseStarted && routeLabel) {
                proseStarted = true;
                notice('正在落笔 · ' + routeLabel);
                if (narrationActivityId) {
                  scriptHooks?.activity?.update(narrationActivityId, {
                    phase: '落笔中',
                  });
                }
              }
              setPending({
                ...placeholder,
                content: liveContent,
                reasoning: liveReasoning || undefined,
              });
            });
          },
        });
      } catch (err) {
        finishFetchStream({ error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
      if (!current() || !result) {
        finishFetchStream({ finishReason: 'stop' });
        if (narrationActivityId) {
          scriptHooks?.activity?.finish(narrationActivityId, { status: 'done', dismissed: true });
        }
        return { ok: false };
      }
      finishFetchStream({
        finishReason: 'stop',
        promptTokens: Math.ceil(JSON.stringify(finalRequestBodyOverride?.messages ?? outgoingMessages).length / 4),
        completionTokens: Math.ceil((result.content.length + result.reasoning.length) / 3),
      });
      sent = true;
      scriptHooks?.emitEvent?.('GENERATION_ENDED');
      cancelAnimationFrame(frame);
      const split = extractThoughtAndProse(result.content, { allowUnclosed: false });
      const reasoning =
        [result.reasoning.trim(), split.thinking.trim()]
          .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
          .join('\n\n') || undefined;
      let preprocessed = applyOutputPreprocessing(split.prose, spresetCfg);
      if (
        spresetCfg.outputPreprocessing?.enabled &&
        spresetCfg.outputPreprocessing.script &&
        scriptHooks?.runOutputPreprocessing
      ) {
        const scriptOut = await scriptHooks.runOutputPreprocessing(
          spresetCfg.outputPreprocessing.script,
          preprocessed,
        );
        if (!current()) return { ok: false };
        if (typeof scriptOut === 'string') {
          preprocessed = scriptOut;
        }
      }
      const content = splitCompletedResponseProtocol(preprocessed).visibleProse.trimStart();
      if (!content.trim()) {
        notice('请求已发出，未收到有效正文。原有记录未改动。');
        return { ok: false };
      }
      setCommitting(true);
      const withVars = {
        ...base,
        localVars: assembled.localVars,
        polishedRecap: undefined,
        fateMomentum: outcome
          ? advanceFateMomentum(momentum, outcome.quadrant, outcome.wonderOffered)
          : base.fateMomentum,
        lastFateOutcome: outcome ?? base.lastFateOutcome,
      };
      const isRegeneratingOpening = Boolean(target && isOpeningTurn(target, index));
      const memoryEnabled = enhanced && base.enableMemoryLedger !== false && !isRegeneratingOpening;
      const isThirdPartyPreset =
        preset.id !== DEFAULT_UNBOUND_PRESET.id && preset.source !== 'builtin';
      const expectProtocolTail = !isThirdPartyPreset;
      const nextActSequence = Math.max(
        1,
        target
          ? countNarrativeActs(base.messages.slice(0, index + 1))
          : countNarrativeActs(base.messages) + 1,
      );
      // Persist visible prose with a recoverable marker before processing any facts.
      const pendingRecord = {
        turnId: placeholder.id,
        turnSequence: nextActSequence,
        status: (expectProtocolTail ? 'pending' : 'done') as 'pending' | 'done',
        facts: [],
        recallClips: [],
        updatedAt: Date.now(),
      };
      const rolledBase =
        target && withVars.progression
          ? rollbackProgressionForTurn(withVars, nextActSequence)
          : withVars;
      const next = target
        ? changeTurn(rolledBase, target.id, {
            append: content,
            reasoning,
            speakerCastId: speaker?.id,
            speakerName: speaker?.name,
            record: memoryEnabled ? pendingRecord : undefined,
          })
        : {
            ...withVars,
            messages: [...base.messages, { ...placeholder, content, swipes: [content], reasoning }],
            memoryLedger: memoryEnabled
              ? upsertTurnMemoryRecord(base.memoryLedger, pendingRecord)
              : base.memoryLedger,
          };
      const globalVarsPatch: Record<string, string> = {};
      for (const [k, v] of Object.entries(assembled.globalVars)) {
        if (app.globalVars[k] !== v) globalVarsPatch[k] = v;
      }
      const savedSession = await persist(
        {
          base,
          next,
          content,
          turnId: placeholder.id,
          turnSequence: nextActSequence,
          memoryEnabled,
          expectProtocolTail,
          rawResponse: split.prose,
          logged: result.logged,
          globalVarsPatch: Object.keys(globalVarsPatch).length ? globalVarsPatch : undefined,
          actionText: action,
          horizonWindow,
          seclusionDirective: 'text' in options ? options.seclusionDirective ?? null : null,
        },
        token,
      );
      if (savedSession) {
        if (narrationActivityId) {
          scriptHooks?.activity?.finish(narrationActivityId, {
            status: 'done',
            modelName: result.profile.model,
            routeLabel: result.profile.label,
            detail: '正文已落盘',
            retryMode: 'none',
          });
        }
        scriptHooks?.emitEvent?.('MESSAGE_RECEIVED', savedSession.messages.length - 1);
        app.onTurnLifecycleEvent?.('MESSAGE_RECEIVED', {
          session: savedSession,
          turnId: placeholder.id,
          content,
        });
      } else if (narrationActivityId) {
        scriptHooks?.activity?.finish(narrationActivityId, { status: 'done', dismissed: true });
      }
      return savedSession
        ? { ok: true, savedSession, assistantTurnId: placeholder.id }
        : { ok: false };
    } catch (e) {
      const errorMsg = sent
        ? '请求已发出，回复处理失败，原记录仍在。'
        : token.vectorSent
          ? '向量请求已交给服务，可能计费。' +
            (e instanceof StageRequestError ? e.message : '本幕未完成，请核对路线。')
          : e instanceof StageRequestError
            ? e.message
            : '准备失败，尚未发送。请检查原著、预设和存储权限。';
      if (narrationActivityId) {
        scriptHooks?.activity?.finish(narrationActivityId, {
          status: 'error',
          errorMessage: errorMsg,
          requestSent: sent || (e instanceof StageRequestError ? e.sent : false),
          retryMode: 'narration_resume',
          retryPayload: { targetId: targetIdForRetry },
        });
      }
      if (current()) notice(errorMsg);
      return { ok: false };
    } finally {
      cancelAnimationFrame(frame);
      if (current()) {
        operation.current = null;
        setBusy(false);
        setCommitting(false);
        setPending(undefined);
      }
    }
  }
  return {
    busy,
    committing,
    pending: operation.current?.sessionId === session?.id ? pending : undefined,
    abort,
    generate,
    retry,
    retryError,
    discard,
    getCanonSearchIndex: () => canonCache.current?.searchIndex ?? null,
  };
}
