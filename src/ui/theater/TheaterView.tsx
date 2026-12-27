import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { streamWithFallbackRouting, type ActiveGenerationHandle } from '@core/ai/client.js';
import {
  chatProfiles,
  DEFAULT_TRANSPORT_SETTINGS,
  type AssistanceSettings,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import {
  DEFAULT_TTS_SETTINGS,
  resolveTtsProfile,
  resolveVoiceForSpeaker,
  synthesizeSpeechBytes,
  TtsSettingsStore,
} from '@core/ai/speechApi.js';
import type { BookRecord, BookStore, CanonHandoff } from '@core/books/bookStore.js';
import {
  buildOpeningGenerationMessages,
  parseOpeningWithDossier,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import { countNarrativeActs, getNarrativeActNumber, isOpeningTurn } from '@core/theater/actNumbering.js';
import { splitNarrationPhrases } from '@core/books/readerExtras.js';
import type { AppRuntimePorts, StreamHttpHandle } from '@core/ports/index.js';
import {
  acceptGroupRoundStep,
  canAdvanceGroupRound,
  getNextGroupRoundStep,
  isGroupRoundComplete,
  pauseGroupRound,
  type GroupRoundState,
} from '@core/theater/groupRound.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import type { InstalledTavernPlugin, TavernScriptButton } from '@core/tavern/pluginImporter.js';
import { currentPresetFields, type TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import {
  buildScheduledTaskMessages,
  DEFAULT_XIAOBAI_RUNTIME_PREFS,
  extractTaskJsBody,
  extractTaggedVariablesFromTaskOutput,
  isTaskJsCommand,
  shouldTriggerScheduledTask,
  type ScheduledTaskRunLog,
  type XiaobaiRuntimePrefs,
  type XiaobaiScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import { executeSTScript, isSTScriptInput } from '@core/tavern/stscriptParser.js';
import {
  computeActiveRuntimeScope,
  createHostRpcDispatcher,
  type TavernActiveButton,
  type TavernHostEventName,
  type TavernHostRpcRequest,
  type TavernRuntimeLogEntry,
} from '@core/tavern/tavernHostRuntime.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import type { WorkshopChange } from '@ui/tavern/Workshop.js';
import {
  insertActionTemplateIntoDraft,
  type ActionTemplateInsertMode,
} from '@core/theater/actionTemplates.js';
import { forkSessionAtTurn } from '@core/theater/branchGraph.js';
import {
  applyCastBondShift,
  type FavorabilityTier,
} from '@core/theater/castBondLogic.js';
import { INTERACTION_MODE_META } from '@core/theater/castDossier.js';
import { extractTurnChoiceBlock } from '@core/theater/choiceBlockParser.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { StageTranscript, type TurnCommand } from './StageTranscript.js';
import {
  reachableCinemaShots,
  type CinemaGalleryStore,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import {
  buildLocalActionSuggestions,
  decideDraftChoiceEdit,
} from '@core/theater/draftChoiceEdit.js';
import type { DataBankDocument, DataBankStore } from '@core/theater/dataBankAndRecap.js';
import type { RequestLogStore } from '@core/theater/requestLog.js';
import {
  usesWorldBook,
  type TavernWorkspaceStore,
  type TheaterSession,
} from '@core/theater/sessionStore.js';
import { changeTurn, visibleText } from '@core/theater/stageActions.js';
import {
  applyGlobalEngineSettings,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
  type TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import { useTheme } from '@app/ThemeProvider.js';
import {
  DEFAULT_THEATER_TYPOGRAPHY_PREFS,
  normalizeTheaterTypographyPrefs,
  resolveStoryWorldPalette,
  resolveTheaterFontFamily,
  STORY_READING_DENSITY_META,
  type TheaterTypographyPrefs,
} from '@core/theater/storyVisualTheme.js';
import { shouldShowTheaterPortalStage } from '@core/theater/theaterPortal3dLogic.js';
import type { CastPresence } from '@core/theater/castDossier.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { useToast } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import {
  TavernScriptHost,
  type ScriptFloatingUiState,
  type TavernScriptHostHandle,
} from '@ui/sandbox/TavernScriptHost.js';
import { ScheduledTasksSheet } from '@ui/tavern/ScheduledTasksSheet.js';
import { TheaterPortalStage } from '@ui/sanctuary3d/index.js';
import { bytesToDataUrl } from '@ui/utils/imageCompress.js';
import { StageMenu, StageSheet, sections, Icon, type Panel } from './StageUI.js';
import { TheaterLobby } from './TheaterLobby.js';
import { StoryLaunchWizard } from './StoryLaunchWizard.js';
import { OpeningCurtainOverlay } from './OpeningCurtainOverlay.js';
import { TheaterFloatingBookmarkOrb } from './TheaterFloatingBookmarkOrb.js';
import { CinemaLightbox } from './CinemaMedia.js';
import { displayTurn } from './StageText.js';
import { StageComposer } from './StageComposer.js';
import {
  branchTitle,
  Branches,
  MemorySheet,
  RecapSheet,
  LogSheet,
  Assist,
} from './StageRecords.js';
import { StageBank, StagePreferences, StageVars } from './StagePreferences.js';
import { CastStudio } from './CastStudio.js';
import { CharacterCodexSheet } from './CharacterCodexSheet.js';
import { CharacterDeckOverlay } from './CharacterDeckOverlay.js';
import { CinemaStudio, type CinemaTarget } from './CinemaStudio.js';
import { ProtagonistCardBook } from './ProtagonistCardBook.js';
import { ActionTemplatesSheet } from './ActionTemplatesSheet.js';
import { PersonaPickerSheet } from './PersonaPickerSheet.js';
import { VisualAnchorSheet } from './VisualAnchorSheet.js';
import { GroupRoundSheet } from './GroupRoundSheet.js';
import { ContinuityLedgerSheet } from './ContinuityLedgerSheet.js';
import { CanonTimelineSheet } from './CanonTimelineSheet.js';
import { buildGreetingOptions, GreetingSwitcher } from './GreetingSwitcher.js';
import './cinema7c.css';
import { CopyButton } from '@ui/components/CopyButton.js';
import {
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  rollInlineFateOutcome,
  type FateRollOutcome,
} from '@core/theater/fateDice.js';
import { formatRollDelta, resolveCausalGlow } from '@core/theater/fateDiceVisual.js';
import { FateDiceStage } from './fateDice/FateDiceStage.js';
import { useNarration, useStageDraft, type UnsavedTurn } from './useNarration.js';
import { runAiCastReview } from './useCastReview.js';
import { runAiStoryChronicler } from './useStoryChronicler.js';
import { runUnifiedPostTurnAnalysis } from './usePostTurnAnalyzer.js';
import { runProgressionSettlement } from './useProgressionAnalyzer.js';
import { getProgressionSkin } from '@core/theater/progressionEngine.js';
import { SeclusionSheet } from './SeclusionSheet.js';
import {
  clearFinishedActivities,
  dismissModelActivity,
  patchModelActivity,
  upsertModelActivity,
  type ModelActivityItem,
} from '@core/theater/modelActivity.js';
import { ModelActivityPill } from './ModelActivityPill.js';
import './theater.css';

export interface TheaterViewProps {
  runtime: AppRuntimePorts;
  bookStore: BookStore;
  books: BookRecord[];
  cinemaStore: CinemaGalleryStore;
  dataBankStore: DataBankStore;
  requestLogStore: RequestLogStore;
  workspace: TavernWorkspaceStore;
  profileStore: ModelProfileStore;
  sessions: TheaterSession[];
  activeSessionId: string | null;
  presets: TavernPreset[];
  cards: TavernCharacterCard[];
  worldBooks: TavernWorldBook[];
  workshopChange?: WorkshopChange;
  retryWorkshopChange: () => Promise<boolean>;
  regexScripts: TavernRegexScript[];
  quickReplySets: QuickReplySet[];
  globalVars: Record<string, string>;
  profiles: ModelProfile[];
  tavernCompat?: TavernCompatPreferences;
  onUpdateTavernCompat?: (patch: Partial<TavernCompatPreferences>) => Promise<TavernCompatPreferences>;
  installedPlugins?: InstalledTavernPlugin[];
  customTasks?: XiaobaiScheduledTask[];
  xiaobaiPrefs?: XiaobaiRuntimePrefs;
  runtimeLogs?: TavernRuntimeLogEntry[];
  taskRunLogs?: ScheduledTaskRunLog[];
  tavernExtensionSettings?: Record<string, unknown>;
  tavernVirtualStorage?: Record<string, string>;
  onSaveExtensionSettings?: (next: Record<string, unknown>) => Promise<void>;
  onSaveVirtualStorage?: (next: Record<string, string>) => Promise<void>;
  onSaveTask?: (task: XiaobaiScheduledTask) => Promise<void>;
  onDeleteTask?: (id: string) => Promise<void>;
  onUpdateXiaobaiPrefs?: (patch: Partial<XiaobaiRuntimePrefs>) => Promise<void>;
  onAppendRuntimeLog?: (entry: Omit<TavernRuntimeLogEntry, 'id' | 'createdAt'>) => void;
  onAppendTaskRunLog?: (entry: Omit<ScheduledTaskRunLog, 'id' | 'createdAt'>) => void;
  onTurnLifecycleEvent?: (
    eventName: TavernHostEventName,
    detail: { session: TheaterSession; turnId?: string; content?: string },
  ) => void;
  onSelectSession: (id: string) => void;
  onSaveSession: (session: TheaterSession, base?: TheaterSession) => Promise<void>;
  recovery?: UnsavedTurn;
  rememberTurn: (id: string, turn: UnsavedTurn | null) => void;
  onDeleteSession: (id: string) => Promise<void>;
  onCreateFreeSession: (opening?: {
    draft: string;
    send: boolean;
    groupChatMode?: boolean;
  }) => Promise<TheaterSession>;
  onSaveGlobalVars: (vars: Record<string, string>) => Promise<void>;
  onReloadWorkspace: () => Promise<void>;
  onReloadWorldBooks?: () => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  onImmersiveChange?: (immersive: boolean) => void;
  inLobby?: boolean;
  onLobbyChange?: (lobby: boolean) => void;
  onStartTheaterFromBook?: (book: BookRecord) => void;
  onStartTheaterFromWizard?: (launch: {
    book: BookRecord | null;
    handoff: CanonHandoff | null;
    profile: ProtagonistBuildProfile;
    customOpening: string;
    worldSummary?: string;
    streamAiOpening?: {
      enabled: boolean;
      presetStyleReference?: string;
      presetName?: string;
    };
  }) => Promise<TheaterSession>;
  onBooksChanged?: () => Promise<void>;
  onStartSessionWithCard?: (
    card: TavernCharacterCard,
    greetingIndex: number,
    presetId?: string,
  ) => Promise<void>;
  onGoBookshelf?: () => void;
  onGoTavern?: () => void;
  onGoSettings: () => void;
  onOpenLogCenter?: () => void;
}

export function TheaterView(app: TheaterViewProps) {
  const {
    sessions,
    activeSessionId,
    cinemaStore,
    onSaveSession,
    onSelectSession,
    profiles,
    requestLogStore,
  } = app;
  const activeSession = sessions.find((x) => x.id === activeSessionId) ?? null;
  const effectiveCompat = app.tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES;
  const globalPresetId = useMemo(
    () => resolveGlobalPresetId(effectiveCompat, app.presets),
    [app.presets, effectiveCompat],
  );
  const s = useMemo(
    () =>
      activeSession
        ? applyGlobalEngineSettings(activeSession, effectiveCompat, app.presets)
        : null,
    [activeSession, app.presets, effectiveCompat],
  );
  const { tokens } = useTheme();
  const { showToast } = useToast();
  const scriptHostRef = useRef<TavernScriptHostHandle | null>(null);
  const [scriptFloatingUi, setScriptFloatingUi] = useState<ScriptFloatingUiState>({
    hasVisibleUi: false,
    hasOpenPanel: false,
    isSelfManagedOverlay: false,
    isOverlayOpen: false,
    label: '',
    avatarUrl: '',
  });
  const [orbAvatarFailed, setOrbAvatarFailed] = useState(false);
  const [showFloatingBookmark, setShowFloatingBookmark] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('unbound.theater.showFloatingBookmark.v1');
      return saved === null ? true : saved !== '0' && saved !== 'false';
    } catch {
      return true;
    }
  });
  const handleToggleFloatingBookmark = useCallback((next: boolean) => {
    setShowFloatingBookmark(next);
    try {
      window.localStorage.setItem('unbound.theater.showFloatingBookmark.v1', next ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
  }, []);
  const [theaterTypography, setTheaterTypography] = useState<TheaterTypographyPrefs>(() => {
    try {
      const saved = window.localStorage.getItem('unbound.theater.typography.v1');
      return saved ? normalizeTheaterTypographyPrefs(JSON.parse(saved)) : { ...DEFAULT_THEATER_TYPOGRAPHY_PREFS };
    } catch {
      return { ...DEFAULT_THEATER_TYPOGRAPHY_PREFS };
    }
  });
  const handleChangeTypography = useCallback((next: TheaterTypographyPrefs) => {
    const normalized = normalizeTheaterTypographyPrefs(next);
    setTheaterTypography(normalized);
    try {
      window.localStorage.setItem('unbound.theater.typography.v1', JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }, []);
  const [orbPos, setOrbPos] = useState<{ side: 'left' | 'right'; ratioY: number }>({
    side: 'right',
    ratioY: 0.68,
  });
  const orbDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRatioY: number;
    moved: boolean;
  } | null>(null);
  const orbSuppressClickRef = useRef(0);
  const virtualStorageRef = useRef<Record<string, string>>(app.tavernVirtualStorage ?? {});
  virtualStorageRef.current = app.tavernVirtualStorage ?? {};
  useEffect(() => {
    setOrbAvatarFailed(false);
  }, [scriptFloatingUi.avatarUrl]);
  const [dynamicButtonOverrides, setDynamicButtonOverrides] = useState<
    Record<string, TavernScriptButton[]>
  >({});
  const dynamicButtonOverridesRef = useRef<Record<string, TavernScriptButton[]>>({});
  dynamicButtonOverridesRef.current = dynamicButtonOverrides;
  const effectiveXiaobaiPrefs = app.xiaobaiPrefs ?? DEFAULT_XIAOBAI_RUNTIME_PREFS;
  const activeGlobalPreset = useMemo(
    () => app.presets.find((p) => p.id === globalPresetId) ?? app.presets[0] ?? null,
    [app.presets, globalPresetId],
  );
  const activePresetFields = useMemo(
    () => (activeGlobalPreset ? currentPresetFields(activeGlobalPreset) : undefined),
    [activeGlobalPreset],
  );
  const [assistance, setAssistance] = useState<AssistanceSettings>();
  useEffect(() => {
    let mounted = true;
    void app.profileStore.getAssistance().then(options => {
      if (mounted) setAssistance(options);
    }, () => {
      if (mounted) setStatusLine('辅助设置读取失败，本次未启用。请在设置中核对。');
    });
    return () => { mounted = false; };
  }, [app.profileStore]);
  const [statusLine, setStatusLine] = useState('');
  const [localInLobby, setLocalInLobby] = useState(false);
  const inLobby = app.inLobby ?? localInLobby;
  const setInLobby = useCallback(
    (next: boolean) => {
      setLocalInLobby(next);
      app.onLobbyChange?.(next);
    },
    [app.onLobbyChange],
  );
  const [coverUrlMap, setCoverUrlMap] = useState<Record<string, string>>({});
  const [panel, setPanel] = useState<Panel | null>(null);
  const [codexTargetId, setCodexTargetId] = useState<string | null>(null);
  const [activities, setActivities] = useState<ModelActivityItem[]>([]);
  const activitySeqRef = useRef(0);
  const activityController = useMemo(
    () => ({
      start: (item: Omit<ModelActivityItem, 'id' | 'startedAt'>) => {
        activitySeqRef.current += 1;
        const id = `act_${Date.now()}_${activitySeqRef.current}`;
        const nextItem: ModelActivityItem = {
          ...item,
          id,
          startedAt: Date.now(),
        };
        setActivities((prev) => upsertModelActivity(prev, nextItem));
        return id;
      },
      update: (id: string, patch: Partial<ModelActivityItem>) => {
        setActivities((prev) => patchModelActivity(prev, id, patch));
      },
      finish: (id: string, patch: Partial<ModelActivityItem>) => {
        setActivities((prev) =>
          patchModelActivity(prev, id, {
            endedAt: Date.now(),
            ...patch,
          }),
        );
      },
    }),
    [],
  );
  const [curtainInfo, setCurtainInfo] = useState<{
    title: string;
    subtitle?: string;
    protagonistName?: string;
  } | null>(null);
  interface OpeningStreamState {
    sessionId: string;
    turnId: string;
    status: 'streaming' | 'error';
    rawContent: string;
    errorMessage?: string;
    presetName?: string;
    presetStyleReference?: string;
    offlineFallback: string;
    bookTitle: string;
    chapterTitle: string;
    excerpt: string;
    profile: ProtagonistBuildProfile;
    worldSummary?: string;
  }
  const [openingStream, setOpeningStream] = useState<OpeningStreamState | null>(null);
  const openingStreamHandleRef = useRef<ActiveGenerationHandle | null>(null);
  const openingStreamRunIdRef = useRef(0);
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    return () => {
      openingStreamRunIdRef.current += 1;
      void openingStreamHandleRef.current?.abort();
      openingStreamHandleRef.current = null;
    };
  }, []);

  const startTheaterAiOpeningStream = useCallback(
    async (ctx: Omit<OpeningStreamState, 'status' | 'rawContent' | 'errorMessage'>) => {
      void openingStreamHandleRef.current?.abort();
      const runId = ++openingStreamRunIdRef.current;

      const enabled = chatProfiles(profiles);
      if (!enabled.length) {
        setOpeningStream({
          ...ctx,
          status: 'error',
          rawContent: '',
          errorMessage: '未配置已启用的文字模型',
        });
        return;
      }

      setOpeningStream({
        ...ctx,
        status: 'streaming',
        rawContent: '',
      });

      const [resolvedRoutes, transport] = await Promise.all([
        Promise.all(
          enabled.map(async (profile) => ({
            profile,
            apiKey: await app.profileStore.getProfileApiKey(profile.id, profile).catch(() => ''),
          })),
        ),
        app.profileStore.getTransportSettings().catch(() => ({ ...DEFAULT_TRANSPORT_SETTINGS })),
      ]);
      if (openingStreamRunIdRef.current !== runId) return;

      const messages = buildOpeningGenerationMessages({
        bookTitle: ctx.bookTitle,
        chapterTitle: ctx.chapterTitle,
        excerpt: ctx.excerpt,
        profile: ctx.profile,
        worldSummary: ctx.worldSummary,
        styleReference: ctx.presetStyleReference,
        includeDossier: true,
      });

      const openingActivityId = activityController.start({
        sessionId: ctx.sessionId,
        kind: 'opening',
        title: '流式序幕',
        phase: '编撰第一幕',
        modelName: resolvedRoutes[0]?.profile.model ?? '',
        routeLabel: resolvedRoutes[0]?.profile.label ?? '主模型',
        status: 'running',
        retryMode: 'none',
      });

      let acc = '';
      const startedAt = Date.now();
      const handle = streamWithFallbackRouting(
        app.runtime.http,
        resolvedRoutes,
        messages,
        activeGlobalPreset?.sampling,
        undefined,
        {
          onRouteStart: (p) => {
            activityController.update(openingActivityId, {
              modelName: p.model,
              routeLabel: p.label,
            });
          },
          onDelta: (delta) => {
            if (openingStreamRunIdRef.current !== runId) return;
            acc += delta.content;
            const snapshot = acc;
            setOpeningStream((prev) =>
              prev && prev.sessionId === ctx.sessionId
                ? { ...prev, status: 'streaming', rawContent: snapshot }
                : prev,
            );
          },
          onComplete: (summary) => {
            if (openingStreamRunIdRef.current !== runId) return;
            openingStreamHandleRef.current = null;
            const finalRaw = summary.content || acc;
            const parsed = parseOpeningWithDossier(finalRaw);
            const cleanOpening = parsed.opening.trim();
            if (!cleanOpening) {
              activityController.finish(openingActivityId, {
                status: 'error',
                modelName: summary.profile.model,
                routeLabel: summary.profile.label,
                errorMessage: '模型未返回有效开场白正文',
                requestSent: true,
                retryMode: 'opening',
              });
              setOpeningStream((prev) =>
                prev && prev.sessionId === ctx.sessionId
                  ? {
                      ...prev,
                      status: 'error',
                      errorMessage: '模型未返回有效开场白正文',
                    }
                  : prev,
              );
              return;
            }
            activityController.finish(openingActivityId, {
              status: 'done',
              modelName: summary.profile.model,
              routeLabel: summary.profile.label,
              detail: '第一幕序幕已生成',
              retryMode: 'none',
            });
            const cur = latestSessionRef.current;
            const targetSession =
              cur && cur.id === ctx.sessionId
                ? cur
                : sessions.find((item) => item.id === ctx.sessionId) ?? null;
            if (targetSession) {
              const first = targetSession.messages[0];
              const updatedMessages =
                first && first.id === ctx.turnId
                  ? [
                      {
                        ...first,
                        content: cleanOpening,
                        swipes: [cleanOpening, ctx.offlineFallback],
                        swipeIndex: 0,
                      },
                      ...targetSession.messages.slice(1),
                    ]
                  : targetSession.messages;
              const nextProfile =
                targetSession.protagonistProfile && parsed.polishedDossier
                  ? {
                      ...targetSession.protagonistProfile,
                      polishedDossier: parsed.polishedDossier,
                    }
                  : targetSession.protagonistProfile;
              void onSaveSession(
                {
                  ...targetSession,
                  messages: updatedMessages,
                  protagonistProfile: nextProfile,
                  updatedAt: Date.now(),
                },
                targetSession,
              );
            }
            void requestLogStore
              .appendLog({
                id: `req_open_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                createdAt: Date.now(),
                sessionId: ctx.sessionId,
                endpointUrl: summary.profile.baseUrl,
                model: summary.profile.model,
                provider: summary.profile.provider,
                messageCount: messages.length,
                estimatedTokens: Math.ceil(
                  messages.reduce((sum, m) => sum + m.content.length, 0) * 0.65,
                ),
                activatedLoreCount: 0,
                recallHitCount: 0,
                memoryFactCount: 0,
                durationMs: Date.now() - startedAt,
                status: 'ok',
                messages,
                purpose: '序幕生成',
              })
              .catch(() => {});
            setOpeningStream(null);
            tactile.confirm();
            if (targetSession && !targetSession.pureTavernMode) {
              const updatedOpeningSession: TheaterSession = {
                ...targetSession,
                messages:
                  targetSession.messages[0]?.id === ctx.turnId
                    ? [
                        {
                          ...targetSession.messages[0],
                          content: cleanOpening,
                          swipes: [cleanOpening, ctx.offlineFallback],
                          swipeIndex: 0,
                        },
                        ...targetSession.messages.slice(1),
                      ]
                    : targetSession.messages,
              };
              void app.profileStore
                .getAssistance()
                .catch(() => null)
                .then((assist) => {
                  const includeCast = Boolean(
                    assist?.people && updatedOpeningSession.enableCast !== false,
                  );
                  const includeChronicle = Boolean(assist?.chronicle);
                  const includeSpeakers = Boolean(
                    updatedOpeningSession.dialogueLayering !== false &&
                      theaterTypography.aiSpeakerAttribution &&
                      theaterTypography.dialogueStyle === 'script',
                  );
                  if (!includeCast && !includeChronicle && !includeSpeakers) return;
                  return runUnifiedPostTurnAnalysis({
                    session: updatedOpeningSession,
                    primaryTurnId: ctx.turnId,
                    scope: { includeCast, includeChronicle, includeSpeakers },
                    profiles,
                    profileStore: app.profileStore,
                    http: app.runtime.http,
                    workspace: app.workspace,
                    requestLogStore,
                    onSaveSession,
                    maxRecentTurns: 2,
                  });
                })
                .catch(() => {});
            }
          },
          onError: (err) => {
            if (openingStreamRunIdRef.current !== runId) return;
            openingStreamHandleRef.current = null;
            const msg = err instanceof Error ? err.message : String(err);
            activityController.finish(openingActivityId, {
              status: 'error',
              errorMessage: msg.slice(0, 140) || '网络异常，请重试',
              requestSent: true,
              retryMode: 'opening',
            });
            setOpeningStream((prev) =>
              prev && prev.sessionId === ctx.sessionId
                ? {
                    ...prev,
                    status: 'error',
                    errorMessage: msg.slice(0, 140) || '网络异常，请重试',
                  }
                : prev,
            );
          },
        },
        undefined,
        transport,
      );
      openingStreamHandleRef.current = handle;
      void handle.completed.catch(() => {});
    },
    [
      activeGlobalPreset?.sampling,
      app.profileStore,
      app.runtime.http,
      onSaveSession,
      profiles,
      requestLogStore,
      sessions,
    ],
  );

  const handleSkipAiOpening = useCallback(() => {
    openingStreamRunIdRef.current += 1;
    void openingStreamHandleRef.current?.abort();
    openingStreamHandleRef.current = null;
    setOpeningStream(null);
    tactile.tap();
    showToast('已改用本地序幕，可直接开始互动', 'default');
  }, [showToast]);
  const [deck, setDeck] = useState(false);
  const [previewCardId, setPreviewCardId] = useState<string | null>(null);
  const [previewGreetingIndex, setPreviewGreetingIndex] = useState(0);
  const readingRef = useRef<HTMLDivElement>(null);

  // Report immersive single-session stage state so AppShell collapses the mobile global Dock (zero double-chin)
  const isImmersiveStage = (Boolean(s) && !inLobby) || wizardOpen;
  useEffect(() => {
    app.onImmersiveChange?.(isImmersiveStage);
      return () => app.onImmersiveChange?.(false);
  }, [app.onImmersiveChange, isImmersiveStage]);

  // Incrementally load real book covers for the 3D doorway book & lobby cards
  useEffect(() => {
    let active = true;
    const needed = app.books.filter((b) => b.coverPath && !coverUrlMap[b.id]);
    if (needed.length === 0) return;
    void Promise.all(
      needed.map(async (b) => {
        try {
          const bytes = await app.bookStore.readBookCoverBytes(b);
          if (!bytes) return null;
          const mime = /\.png$/i.test(b.coverPath || '')
            ? 'image/png'
            : /\.webp$/i.test(b.coverPath || '')
              ? 'image/webp'
              : 'image/jpeg';
          return [b.id, bytesToDataUrl(bytes, mime)] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (!active) return;
      const updates: Record<string, string> = {};
      for (const pair of pairs) {
        if (pair) updates[pair[0]] = pair[1];
      }
      if (Object.keys(updates).length > 0) {
        setCoverUrlMap((prev) => ({ ...prev, ...updates }));
      }
    });
      return () => {
      active = false;
    };
  }, [app.books, app.bookStore, coverUrlMap]);
  const [diceModal, setDiceModal] = useState<
    | null
    | { mode: 'interactive'; previewOnly?: boolean }
    | { mode: 'auto'; outcome: FateRollOutcome }
  >(null);
  const [queuedFate, setQueuedFate] = useState<{
    sessionId: string;
    outcome: FateRollOutcome;
  } | null>(null);
  const [fateLandingPulse, setFateLandingPulse] = useState(false);
  const fatePulseTimerRef = useRef<number | null>(null);
  const [castId, setCastId] = useState<string>();
  const [target, setTarget] = useState<CinemaTarget>({ kind: 'settings' });
  const [lightboxId, setLightboxId] = useState<string>();
  const [migrating, setMigrating] = useState(false);
  const [selected, setSelected] = useState<number>();
  const [editing, setEditing] = useState('');
  const dirty = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [pendingAppendChoice, setPendingAppendChoice] = useState<string | null>(null);
  const [aiChoices, setAI] = useState<string[]>();
  const [docs, setDocs] = useState<DataBankDocument[]>([]);
  const [shots, setShots] = useState<CinemaShotRecord[]>([]);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [ttsLoadingTurnId, setTtsLoadingTurnId] = useState<string | null>(null);
  const speakTurnEpochRef = useRef(0);
  const speakTurnUttRef = useRef<SpeechSynthesisUtterance | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioUrlRef = useRef<string | null>(null);
  const ttsHttpHandleRef = useRef<StreamHttpHandle | null>(null);
  const ttsStore = useMemo(() => new TtsSettingsStore(app.runtime.storage), [app.runtime.storage]);
  const [groupRound, setGroupRound] = useState<GroupRoundState | null>(null);
  const groupRoundRunningRef = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const pinnedRef = useRef(true);
  const userScrolledRef = useRef(false);
  const autoFollowingRef = useRef(false);
  const [pinnedToBottom, setPinnedToBottom] = useState(true);
  const lastScrollTopRef = useRef(0);
  const [headerHidden, setHeaderHidden] = useState(false);
  const [folioTurnKey, setFolioTurnKey] = useState(0);
  const [folioFlipping, setFolioFlipping] = useState(false);
  const folioFlipTimerRef = useRef<number | null>(null);
  const previousId = useRef(s?.id);
  const latestSessionRef = useRef(s);
  latestSessionRef.current = s;
  const { draft, ready, setDraft, clearSubmitted, captureClearSubmitted } = useStageDraft(
    app,
    s,
    setStatusLine,
  );
  const draftStateRef = useRef({ draft, captureClearSubmitted });
  draftStateRef.current = { draft, captureClearSubmitted };
  const documents = useRef<Promise<DataBankDocument[]> | null>(null);
  const loadDocs = useCallback(async () => {
    const snapshot = app.dataBankStore.listDocuments();
    documents.current = snapshot;
    try {
      const result = await snapshot;
      if (documents.current === snapshot) setDocs(result);
      return result;
    } catch (error) {
      if (documents.current === snapshot) documents.current = null;
      throw error;
    }
  }, [app.dataBankStore]);
  const runProxyGenerate = useCallback(
    async (params: Record<string, unknown>): Promise<string> => {
      const enabled = chatProfiles(profiles);
      if (!enabled.length) {
        throw new Error('尚未启用可用模型路线，无法代发请求。');
      }
      const route = enabled[0];
      const apiKey = await app.profileStore.getProfileApiKey(route.id, route);
      const isRaw = params.__raw === true;
      const promptText =
        typeof params.prompt === 'string'
          ? params.prompt
          : typeof params.user_input === 'string'
            ? params.user_input
            : '';
      const sysText =
        typeof params.system_prompt === 'string' ? params.system_prompt : '';
      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
      if (sysText.trim()) messages.push({ role: 'system', content: sysText });
      if (!isRaw && Array.isArray(params.ordered_prompts)) {
        for (const item of params.ordered_prompts) {
          if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).content === 'string') {
            const roleRaw = (item as Record<string, unknown>).role;
            const role = roleRaw === 'system' || roleRaw === 'assistant' ? roleRaw : 'user';
            messages.push({ role, content: String((item as Record<string, unknown>).content) });
          }
        }
      }
      if (promptText.trim()) messages.push({ role: 'user', content: promptText });
      if (!messages.length) messages.push({ role: 'user', content: '请继续。' });

      return new Promise<string>((resolve, reject) => {
        let out = '';
        const handle = streamWithFallbackRouting(
          app.runtime.http,
          [{ profile: route, apiKey }],
          messages,
          activeGlobalPreset?.sampling,
          undefined,
          {
            onDelta: () => {},
            onComplete: (summary) => {
              out = summary.content;
              resolve(out);
            },
            onError: (err) => reject(err),
          },
        );
        void handle.completed;
      });
    },
    [activeGlobalPreset?.sampling, app.profileStore, app.runtime.http, profiles],
  );

  const runScheduledTaskNow = useCallback(
    async (task: XiaobaiScheduledTask) => {
      const cur = latestSessionRef.current;
      if (isTaskJsCommand(task.commands)) {
        const body = extractTaskJsBody(task.commands);
        if (!body || !scriptHostRef.current) return;
        const res = await scriptHostRef.current.runTaskJs(task.id, body);
        app.onAppendTaskRunLog?.({
          taskId: task.id,
          taskName: task.name,
          scope: task.scope,
          sessionId: cur?.id,
          trigger: 'taskjs',
          status: res.ok ? 'ok' : 'error',
          summary: res.ok ? (res.result || '执行完成') : (res.error || '执行失败'),
        });
        if (!res.ok) setStatusLine(`任务「${task.name}」执行失败：${res.error || '未知错误'}`);
        return;
      }

      if (task.scaffold.length > 0 && cur) {
        try {
          const worldText = app.worldBooks
            .filter((w) => w.enabled && usesWorldBook(cur, w))
            .flatMap((w) => w.entries.filter((e) => e.enabled).map((e) => e.content))
            .join('\n');
          const msgs = buildScheduledTaskMessages(task, {
            userName: cur.userName,
            charName: cur.characterName,
            persona: cur.persona,
            messages: cur.messages,
            worldInfoText: worldText,
            localVars: cur.localVars,
          });
          const output = await runProxyGenerate({
            __raw: true,
            ordered_prompts: msgs,
            prompt: msgs.map((m) => m.content).join('\n\n'),
          });
          const extracted = extractTaggedVariablesFromTaskOutput(output, task);
          if (Object.keys(extracted).length > 0) {
            await onSaveSession({
              ...cur,
              localVars: { ...cur.localVars, ...extracted },
            });
          }
          app.onAppendTaskRunLog?.({
            taskId: task.id,
            taskName: task.name,
            scope: task.scope,
            sessionId: cur.id,
            trigger: 'scaffold',
            status: 'ok',
            summary: `提取 ${Object.keys(extracted).length} 项变量`,
          });
        } catch (err) {
          app.onAppendTaskRunLog?.({
            taskId: task.id,
            taskName: task.name,
            scope: task.scope,
            sessionId: cur.id,
            trigger: 'scaffold',
            status: 'error',
            summary: err instanceof Error ? err.message : '模型代发失败',
          });
        }
        return;
      }

      if (task.commands.trim().startsWith('/') && cur) {
        const res = executeSTScript(task.commands, {
          localVars: cur.localVars,
          globalVars: app.globalVars,
          charName: cur.characterName,
          userName: cur.userName,
        });
        await onSaveSession({ ...cur, localVars: res.localVars });
        app.onAppendTaskRunLog?.({
          taskId: task.id,
          taskName: task.name,
          scope: task.scope,
          sessionId: cur.id,
          trigger: 'stscript',
          status: 'ok',
          summary: `已执行 ${res.executed.join(', ') || '指令'}`,
        });
      }
    },
    [app, onSaveSession, runProxyGenerate],
  );

  const handleTurnLifecycleEvent = useCallback(
    (
      eventName: TavernHostEventName,
      detail: { session: TheaterSession; turnId?: string; content?: string },
    ) => {
      scriptHostRef.current?.emitEvent(eventName, {
        sessionId: detail.session.id,
        turnId: detail.turnId,
        message: detail.content,
      });
      if (eventName === 'MESSAGE_RECEIVED' && effectiveXiaobaiPrefs.masterEnabled) {
        const userCount = detail.session.messages.filter((m) => m.role === 'user').length;
        const aiCount = detail.session.messages.filter((m) => m.role === 'assistant').length;
        const activePresetForScope =
          app.presets.find((p) => p.id === globalPresetId) ?? app.presets[0] ?? null;
        const curCard = app.cards.find((c) => c.id === detail.session.characterCardId) ?? null;
        const scope = computeActiveRuntimeScope({
          plugins: app.installedPlugins ?? [],
          activeGlobalPreset: activePresetForScope,
          characterCard: curCard,
          customTasks: app.customTasks ?? [],
          xiaobaiPrefs: effectiveXiaobaiPrefs,
          sessionId: detail.session.id,
        });
        for (const task of scope.activeTasks) {
          if (
            shouldTriggerScheduledTask(
              task,
              {
                timing: 'after_ai',
                totalMessages: detail.session.messages.length,
                userMessages: userCount,
                assistantMessages: aiCount,
              },
              effectiveXiaobaiPrefs,
            )
          ) {
            void runScheduledTaskNow(task).catch(() => {});
          }
        }
      }
    },
    [app.cards, app.customTasks, app.installedPlugins, app.presets, effectiveXiaobaiPrefs, globalPresetId, runScheduledTaskNow],
  );

  const request = useNarration(
    { ...app, onTurnLifecycleEvent: handleTurnLifecycleEvent },
    s,
    () => documents.current ?? loadDocs(),
    setStatusLine,
    {
      runPromptReadyHooks: (messages) =>
        scriptHostRef.current?.runPromptReadyHooks(messages) ?? Promise.resolve(null),
      runFetchIntercept: (requestBody) =>
        scriptHostRef.current?.runFetchIntercept(requestBody) ?? Promise.resolve(null),
      pushFetchStreamChunk: (interceptId, delta) => {
        scriptHostRef.current?.pushFetchStreamChunk(interceptId, delta);
      },
      endFetchStream: (interceptId, info) => {
        scriptHostRef.current?.endFetchStream(interceptId, info);
      },
      runFinalRequestProcessing: (script, reqBody) =>
        scriptHostRef.current?.runFinalRequestProcessing(script, reqBody) ?? Promise.resolve(null),
      runOutputPreprocessing: (script, buffer) =>
        scriptHostRef.current?.runOutputPreprocessing(script, buffer) ?? Promise.resolve(null),
      emitEvent: (eventName, payload) => {
        scriptHostRef.current?.emitEvent(eventName, payload);
      },
      aiSpeakerAttributionEnabled:
        theaterTypography.aiSpeakerAttribution && theaterTypography.dialogueStyle === 'script',
      onBackgroundNotice: (msg, tone = 'success') => showToast(msg, tone, 3400),
      activity: activityController,
    },
  );
  useEffect(() => {
    if (
      !statusLine ||
      request.busy ||
      speakingTurnId ||
      ttsLoadingTurnId ||
      /失败|错误|未配置|不可用|阻止|空间|超时|异常|请先|请检查|未自动重发/.test(statusLine)
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStatusLine((prev) => (prev === statusLine ? '' : prev));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [request.busy, speakingTurnId, statusLine, ttsLoadingTurnId]);
  useEffect(() => {
    app.onBusyChange?.(request.busy);
      return () => app.onBusyChange?.(false);
  }, [app.onBusyChange, request.busy]);
  const context = {
    http: app.runtime.http,
    profileStore: app.profileStore,
    requestLogStore,
    profiles: chatProfiles(profiles),
  };
  useEffect(() => {
    void loadDocs().catch(() => setStatusLine('参考资料库读取失败，请检查本机存储。'));
  }, [loadDocs]);
  const galleryEpoch = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++galleryEpoch.current;
    const currentSession = latestSessionRef.current;
    const list = currentSession
      ? reachableCinemaShots([currentSession], await cinemaStore.listShots())
      : [];
    if (galleryEpoch.current === ticket) setShots(list.sort((a, b) => b.createdAt - a.createdAt));
  }, [cinemaStore]);
  useEffect(() => {
    setShots([]);
    void refresh().catch(() => setStatusLine('本局画廊读取失败，正文可继续使用。'));
      return () => {
      galleryEpoch.current++;
    };
  }, [s?.id, s?.castDossiers, refresh]);
  const adopted = useMemo(() => new Map(shots.map((shot) => [shot.filePath, shot])), [shots]);
  const getPortrait = useCallback(
    async (filePath: string) => {
      if (!/^cinema\//.test(filePath) || filePath.includes('..')) return null;
      const record = adopted.get(filePath);
      if (record) {
        const preview = await cinemaStore.readPreview(record);
        return preview ? bytesToDataUrl(preview.bytes, preview.mimeType) : null;
      }
      const data = await cinemaStore.readShotBytes({ filePath });
      return data
        ? bytesToDataUrl(
            data,
            /.jpe?g$/i.test(filePath)
              ? 'image/jpeg'
              : /.webp$/i.test(filePath)
                ? 'image/webp'
                : 'image/png',
          )
        : null;
    },
    [cinemaStore, adopted],
  );
  const shotsByTurn = useMemo(() => {
    const result = new Map<string, CinemaShotRecord[]>();
    for (const shot of shots)
      if (shot.sessionId === s?.id && shot.turnId && shot.origin === 'scene-shot') {
        const list = result.get(shot.turnId) ?? [];
        list.push(shot);
        result.set(shot.turnId, list);
      }
    return result;
  }, [shots, s?.id]);
  const stopTurnSpeech = useCallback(() => {
    speakTurnEpochRef.current += 1;
    speakTurnUttRef.current = null;
    if (ttsHttpHandleRef.current) {
      void ttsHttpHandleRef.current.abort().catch(() => {});
      ttsHttpHandleRef.current = null;
    }
    if (ttsAudioRef.current) {
      try {
        ttsAudioRef.current.pause();
        ttsAudioRef.current.src = '';
      } catch {
        // Ignore platform pause quirks
      }
      ttsAudioRef.current = null;
    }
    if (ttsAudioUrlRef.current) {
      URL.revokeObjectURL(ttsAudioUrlRef.current);
      ttsAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore platform cancel quirks
      }
    }
    setTtsLoadingTurnId(null);
    setSpeakingTurnId(null);
  }, []);

  const handleSpeakTurn = useCallback(
    (turnId: string, content: string, speakerCastId?: string | null, speakerName?: string | null) => {
      if (speakingTurnId === turnId || ttsLoadingTurnId === turnId) {
        stopTurnSpeech();
        return;
      }
      stopTurnSpeech();
      const cleanText = content.trim();
      if (!cleanText) return;

      const epoch = speakTurnEpochRef.current;

      void (async () => {
        const ttsSettings = await ttsStore
          .load()
          .catch(() => ({ ...DEFAULT_TTS_SETTINGS, castVoiceMap: {} }));
        if (speakTurnEpochRef.current !== epoch) return;

        const ttsProfile = resolveTtsProfile(profiles, ttsSettings.routeProfileId);
        if (ttsProfile) {
          setTtsLoadingTurnId(turnId);
          setStatusLine(`正在用「${ttsProfile.label}」合成语音…`);
          const ttsActivityId = activeSession
            ? activityController.start({
                sessionId: activeSession.id,
                kind: 'tts',
                title: '语音朗读',
                phase: '合成中',
                modelName: ttsProfile.model,
                routeLabel: ttsProfile.label,
                status: 'running',
                retryMode: 'none',
              })
            : '';
          try {
            const apiKey = await app.profileStore.getProfileApiKey(ttsProfile.id, ttsProfile);
            if (speakTurnEpochRef.current !== epoch) {
              if (ttsActivityId) activityController.finish(ttsActivityId, { status: 'done', dismissed: true });
              return;
            }
            const voiceSpec = resolveVoiceForSpeaker(ttsSettings, speakerCastId, speakerName);
            const audioData = await synthesizeSpeechBytes({
              http: app.runtime.http,
              profile: ttsProfile,
              apiKey,
              input: cleanText,
              voice: voiceSpec.voice,
              speed: voiceSpec.speed,
              responseFormat: ttsSettings.responseFormat,
              instructions: voiceSpec.instructions,
              onHandle: (h) => {
                ttsHttpHandleRef.current = h;
              },
              current: () => speakTurnEpochRef.current === epoch,
            });
            if (speakTurnEpochRef.current !== epoch) {
              if (ttsActivityId) activityController.finish(ttsActivityId, { status: 'done', dismissed: true });
              return;
            }
            ttsHttpHandleRef.current = null;
            if (ttsActivityId) {
              activityController.finish(ttsActivityId, {
                status: 'done',
                detail: `语音已合成 · ${voiceSpec.voice}`,
                retryMode: 'none',
              });
            }
            const blob = new Blob([new Uint8Array(audioData.bytes)], { type: audioData.mimeType });
            const url = URL.createObjectURL(blob);
            ttsAudioUrlRef.current = url;
            const audio = new Audio(url);
            ttsAudioRef.current = audio;
            setTtsLoadingTurnId(null);
            setSpeakingTurnId(turnId);
            setStatusLine(`正在播报 · ${voiceSpec.voice}`);
            audio.onended = () => {
              if (speakTurnEpochRef.current === epoch) {
                stopTurnSpeech();
                setStatusLine('');
              }
            };
            audio.onerror = () => {
              if (speakTurnEpochRef.current === epoch) {
                stopTurnSpeech();
                setStatusLine('音频解码失败，可在模型路由「语音」页切换为 MP3 或 WAV 格式。');
              }
            };
            await audio.play().catch(() => {
              if (speakTurnEpochRef.current === epoch) {
                setStatusLine('语音已合成，当前浏览器阻止自动播放，请再次轻触播报按钮。');
              }
            });
          } catch (err) {
            if (speakTurnEpochRef.current !== epoch) return;
            ttsHttpHandleRef.current = null;
            setTtsLoadingTurnId(null);
            setSpeakingTurnId(null);
            const msg =
              err instanceof Error
                ? err.message
                : '自定义语音合成失败，请核对模型路由中的语音接口与密钥。';
            if (ttsActivityId) {
              activityController.finish(ttsActivityId, {
                status: 'error',
                errorMessage: msg,
                requestSent: true,
                retryMode: 'tts',
                retryPayload: {
                  turnId,
                  content: cleanText,
                  speakerCastId: speakerCastId ?? null,
                  speakerName: speakerName ?? null,
                },
              });
            }
            setStatusLine(msg);
          }
          return;
        }

        // No custom TTS route configured: optionally fall back to system speech only if allowed
        if (!ttsSettings.fallbackToSystemSpeech) {
          setStatusLine('尚未配置自定义语音（TTS）路线，请前往「模型路由 → 语音」配置。');
          return;
        }
        const phrases = splitNarrationPhrases(cleanText, 0);
        if (phrases.length === 0) return;

        if (
          typeof window === 'undefined' ||
          !('speechSynthesis' in window) ||
          typeof SpeechSynthesisUtterance === 'undefined'
        ) {
          setStatusLine('尚未配置自定义语音（TTS）API，且当前环境不支持系统朗读。');
          return;
        }

        setSpeakingTurnId(turnId);
        setStatusLine('正在使用系统兜底朗读（可在模型路由 → 语音接入自定义 TTS API）');

        const speakIdx = (idx: number) => {
          if (speakTurnEpochRef.current !== epoch) return;
          if (idx >= phrases.length) {
            speakTurnUttRef.current = null;
            setSpeakingTurnId(null);
            return;
          }
          try {
            const phrase = phrases[idx].text;
            const utt = new SpeechSynthesisUtterance(phrase);
            utt.lang = /[\u3040-\u30ff]/.test(phrase)
              ? 'ja-JP'
              : /[\u4e00-\u9fff]/.test(phrase)
                ? 'zh-CN'
                : 'en-US';
            utt.onend = () => {
              if (speakTurnUttRef.current === utt) speakTurnUttRef.current = null;
              speakIdx(idx + 1);
            };
            utt.onerror = (ev) => {
              const code = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
              if (code === 'canceled' || code === 'interrupted') return;
              if (speakTurnEpochRef.current === epoch) {
                speakTurnUttRef.current = null;
                setSpeakingTurnId(null);
              }
            };
            speakTurnUttRef.current = utt;
            window.speechSynthesis.speak(utt);
          } catch {
            speakTurnUttRef.current = null;
            setSpeakingTurnId(null);
          }
        };
        window.setTimeout(() => speakIdx(0), 40);
      })();
    },
    [app.profileStore, app.runtime.http, profiles, speakingTurnId, stopTurnSpeech, ttsLoadingTurnId, ttsStore],
  );

  useEffect(() => {
      return () => stopTurnSpeech();
  }, [activeSession?.id, stopTurnSpeech]);

  // Clear or pause group round automatically if user switches sessions/branches
  useEffect(() => {
    setGroupRound((prev) => (prev && prev.sessionId !== activeSession?.id ? null : prev));
  }, [activeSession?.id]);

  const card = app.cards.find((c) => c.id === s?.characterCardId);
  const runtimeScope = useMemo(
    () =>
      computeActiveRuntimeScope({
        plugins: app.installedPlugins ?? [],
        activeGlobalPreset,
        characterCard: card,
        customTasks: app.customTasks ?? [],
        xiaobaiPrefs: effectiveXiaobaiPrefs,
        sessionId: s?.id,
        pureTavernMode: s?.pureTavernMode,
      }),
    [
      activeGlobalPreset,
      app.customTasks,
      app.installedPlugins,
      card,
      effectiveXiaobaiPrefs,
      s?.id,
      s?.pureTavernMode,
    ],
  );

  const activeScriptsForHost = useMemo(
    () =>
      effectiveXiaobaiPrefs.tavernHelperEnabled ? runtimeScope.allActiveScripts : [],
    [effectiveXiaobaiPrefs.tavernHelperEnabled, runtimeScope.allActiveScripts],
  );

  const activeScriptButtons = useMemo<TavernActiveButton[]>(() => {
    const out: TavernActiveButton[] = [];
    for (const script of activeScriptsForHost) {
      const overrides = dynamicButtonOverrides[script.id];
      const list = overrides ?? (script.buttonsEnabled ? script.buttons : []);
      for (const btn of list) {
        if (!btn.visible || !btn.name.trim()) continue;
        out.push({
          id: `${script.id}::${btn.name}`,
          scriptId: script.id,
          scriptName: script.name,
          name: btn.name,
          visible: true,
          source: script.source,
        });
      }
    }
    return out;
  }, [activeScriptsForHost, dynamicButtonOverrides]);

  const regexScripts = useMemo(() => {
    const baseIds = new Set(app.regexScripts.map((rx) => rx.id));
    return [
      ...app.regexScripts,
      ...runtimeScope.presetRegexScripts.filter((rx) => !baseIds.has(rx.id)),
      ...(card?.embeddedRegexScripts ?? []),
    ];
  }, [app.regexScripts, card, runtimeScope.presetRegexScripts]);

  const hostBridge = useMemo(() => {
    const dispatch = createHostRpcDispatcher({
        getMessages: () => latestSessionRef.current?.messages ?? [],
        setMessages: async (nextMessages) => {
          const cur = latestSessionRef.current;
          if (!cur) return;
          await onSaveSession({ ...cur, messages: nextMessages });
        },
        getVariables: () => ({
          local: latestSessionRef.current?.localVars ?? {},
          global: app.globalVars,
        }),
        setVariables: async (scope, nextVars) => {
          if (scope === 'global') {
            await app.onSaveGlobalVars(nextVars);
            return;
          }
          const cur = latestSessionRef.current;
          if (!cur) return;
          await onSaveSession({ ...cur, localVars: nextVars });
        },
        getPresets: () => app.presets,
        getActivePreset: () => activeGlobalPreset,
        savePreset: async (nextPreset) => {
          await app.workspace.savePreset(nextPreset);
          await app.onReloadWorkspace();
        },
        getWorldBooks: () => app.worldBooks,
        saveWorldBook: async (nextWb) => {
          await app.workspace.saveWorldBook(nextWb);
          await app.onReloadWorldBooks?.();
        },
        getCharacterCard: () => card ?? null,
        getRegexScripts: () => app.regexScripts,
        getModelList: () => app.profiles.filter((p) => p.enabled).map((p) => p.model),
        getScriptButtons: (scriptId) => {
          if (scriptId && dynamicButtonOverridesRef.current[scriptId]) {
            return dynamicButtonOverridesRef.current[scriptId];
          }
          const found = runtimeScope.allActiveScripts.find((sc) => sc.id === scriptId);
          return found?.buttons ?? [];
        },
        setScriptButtons: (scriptId, buttons) => {
          setDynamicButtonOverrides((prev) => ({ ...prev, [scriptId]: buttons }));
        },
        triggerSlash: async (command) => {
          const cur = latestSessionRef.current;
          const res = executeSTScript(command, {
            localVars: cur?.localVars ?? {},
            globalVars: app.globalVars,
            charName: card?.name || cur?.characterName || '叙事者',
            userName: cur?.userName || '你',
            persona: cur?.persona,
            scenario: card?.scenario,
          });
          if (cur && JSON.stringify(res.localVars) !== JSON.stringify(cur.localVars)) {
            await onSaveSession({ ...cur, localVars: res.localVars });
          }
          if (JSON.stringify(res.globalVars) !== JSON.stringify(app.globalVars)) {
            await app.onSaveGlobalVars(res.globalVars);
          }
          for (const eff of res.effects) {
            if (eff.kind === 'echo') {
              showToast(eff.text, 'default');
              setStatusLine(eff.text);
            } else if (eff.kind === 'sys' && cur) {
              const now = Date.now();
              await onSaveSession({
                ...cur,
                localVars: res.localVars,
                messages: [
                  ...cur.messages,
                  {
                    id: `msg_sys_${now}`,
                    role: 'system',
                    name: '系统',
                    content: eff.text,
                    swipes: [eff.text],
                    swipeIndex: 0,
                    createdAt: now,
                  },
                ],
              });
            } else if (eff.kind === 'send' || eff.kind === 'sendas') {
              const now = Date.now();
              const latest = latestSessionRef.current;
              if (latest) {
                const role = eff.kind === 'sendas' ? 'assistant' : 'user';
                await onSaveSession({
                  ...latest,
                  localVars: res.localVars,
                  messages: [
                    ...latest.messages,
                    {
                      id: `msg_slash_${now}`,
                      role,
                      name: eff.speaker || (role === 'user' ? latest.userName : latest.characterName),
                      content: eff.text,
                      swipes: [eff.text],
                      swipeIndex: 0,
                      createdAt: now,
                    },
                  ],
                });
                if (
                  role === 'user' &&
                  draftStateRef.current.draft.trim() &&
                  draftStateRef.current.draft.trim() === eff.text.trim()
                ) {
                  draftStateRef.current.captureClearSubmitted(eff.text)();
                }
              }
            }
          }
          return res.pipe;
        },
        toast: (level, message) => {
          showToast(
            message,
            level === 'success' ? 'success' : level === 'warning' || level === 'error' ? 'warning' : 'default',
          );
          setStatusLine(message);
        },
        generate: runProxyGenerate,
        getPluginStorage: () => ({ ...virtualStorageRef.current }),
        setPluginStorage: (_scriptId, key, value) => {
          const next = { ...virtualStorageRef.current };
          if (key === '__ALL__' && value === null) {
            for (const k of Object.keys(next)) delete next[k];
          } else if (value === null) {
            delete next[key];
          } else {
            next[key] = value;
          }
          virtualStorageRef.current = next;
          void app.onSaveVirtualStorage?.(next);
        },
        log: app.onAppendRuntimeLog,
      });
    return async (req: TavernHostRpcRequest) => {
      if (effectiveXiaobaiPrefs.verboseScriptLogs && req.method !== 'log') {
        app.onAppendRuntimeLog?.({
          source: req.scriptId || 'TavernHelper',
          level: 'info',
          message: `RPC ${req.method}(${req.args.length} 参数)`,
        });
      }
      return dispatch(req);
    };
  }, [
      activeGlobalPreset,
      app,
      card,
      effectiveXiaobaiPrefs.verboseScriptLogs,
      onSaveSession,
      runProxyGenerate,
      runtimeScope.allActiveScripts,
      showToast,
    ],
  );

  const handleTriggerScriptButton = useCallback((btn: TavernActiveButton) => {
    scriptHostRef.current?.triggerButton(btn.scriptId, btn.name);
    showToast(`已触发脚本按钮「${btn.name}」`, 'default', 2400);
  }, [showToast]);

  useEffect(() => {
    if (s?.id) {
      scriptHostRef.current?.emitEvent('CHAT_CHANGED', { sessionId: s.id });
    }
  }, [s?.id]);
  const depthById = useMemo(
    () => new Map(s?.messages.map((m, i, all) => [m.id, all.length - i - 1])),
    [s?.messages],
  );
  const getDisplayText = useCallback(
    (turn: ChatTurnMessage) =>
      s
        ? displayTurn({
            turn,
            s,
            depth: depthById.get(turn.id) ?? 0,
            card,
            regexScripts,
            globalVars: app.globalVars,
          })
        : '',
    [s, depthById, card, regexScripts, app.globalVars],
  );
  const choices = useMemo(() => {
    if (aiChoices) return aiChoices;
    const lastAssistant = [...(s?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    if (lastAssistant && s) {
      const extracted = extractTurnChoiceBlock(getDisplayText(lastAssistant), {
        allowTrailingNumbered: true,
        userName: s.userName,
        characterName: card?.name || s.characterName,
      });
      if (extracted.choices.length > 0) return extracted.choices;
    }
    return buildLocalActionSuggestions({
      canon: s?.canon,
      characterName: card?.name || s?.characterName || '叙事者',
      messages: s?.messages ?? [],
    });
  }, [aiChoices, s, card?.name, getDisplayText]);
  const replies = useMemo(
    () =>
      app.quickReplySets
        .filter((set) => set.enabled)
        .flatMap((set) =>
          set.items.filter((item) => item.showLabel !== false && item.message.trim()),
        ),
    [app.quickReplySets],
  );
  const clearChoices = () => {
    setAI(undefined);
    setPendingAppendChoice(null);
  };
  useLayoutEffect(() => {
    clearChoices();
  }, [s?.id, s?.messages]);
  const selectChoice = (choice: string, confirmed = false) => {
    if (
      (request.busy && !s) ||
      migrating ||
      !ready ||
      (confirmed && choice !== pendingAppendChoice)
    )
      return;
    const isReply = replies.some(
      (r) => r.message.trim().replace(/\r\n?/g, '\n') === choice.trim().replace(/\r\n?/g, '\n'),
    );
    const result = decideDraftChoiceEdit(
      draft,
      choice,
      confirmed,
      isReply ? 'quickReply' : 'action',
    );
    if (result.kind === 'offerAppend') {
      setPendingAppendChoice(result.choice);
      return;
    }
    if (result.kind === 'ignore') return;
    if (result.kind === 'fill') setDraft(result.nextDraft);
    setPendingAppendChoice(null);
    composerRef.current?.focus({ preventScroll: true });
  };
  const live = useRef({ s, request, selectChoice, panel, deck });
  live.current = { s, request, selectChoice, panel, deck };
  const suggest = useCallback((value: string) => {
    if (!live.current.panel && !live.current.deck) live.current.selectChoice(value);
  }, []);
  const queuedVars = useRef<{ id: string; values: Record<string, string> } | null>(null);
  const setVar = useCallback(
    (k: string, v: string) => {
      const active = live.current;
      if (!active.s || active.s.id !== s?.id) return;
      if (active.request.busy) {
        queuedVars.current = { id: active.s.id, values: { ...queuedVars.current?.values, [k]: v } };
        return;
      }
      if (active.s.localVars[k] === v) return;
      void onSaveSession({ ...active.s, localVars: { ...active.s.localVars, [k]: v } }).catch(() =>
        setStatusLine('前端卡片的变量未能保存，请检查本机空间。'),
      );
    },
    [onSaveSession, s?.id],
  );
  useLayoutEffect(() => {
    const queued = queuedVars.current;
    if (request.busy || !queued) return;
    queuedVars.current = null;
    if (!s || s.id !== queued.id) return;
    void onSaveSession({ ...s, localVars: { ...s.localVars, ...queued.values } }).catch(() =>
      setStatusLine('前端卡片的变量未能保存，请检查本机空间。'),
    );
  }, [request.busy, s, onSaveSession]);
  const showPortalStage = shouldShowTheaterPortalStage(s, Boolean(request.pending));
  const showPortalRef = useRef(showPortalStage);
  showPortalRef.current = showPortalStage;

  const follow = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    // Never yank the user back to the top once they have scrolled or jumped to bottom.
    if (showPortalRef.current && !userScrolledRef.current && !pinnedRef.current) {
      if (el.scrollTop !== 0) {
        autoFollowingRef.current = true;
        el.scrollTop = 0;
        requestAnimationFrame(() => {
          autoFollowingRef.current = false;
        });
      }
      return;
    }
    if (pinnedRef.current) {
      autoFollowingRef.current = true;
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => {
        autoFollowingRef.current = false;
      });
    }
  }, []);
  const jumpToEnd = () => {
    userScrolledRef.current = true;
    pinnedRef.current = true;
    setPinnedToBottom(true);
    setHeaderHidden(false);
    follow();
  };
  const handleScroll = () => {
    const el = stageRef.current;
    if (!el || autoFollowingRef.current) return;
    userScrolledRef.current = true;
    const top = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - top - el.clientHeight;
    const pinned = distanceFromBottom <= 24;
    pinnedRef.current = pinned;
    setPinnedToBottom(pinned);

    const delta = top - lastScrollTopRef.current;
    lastScrollTopRef.current = top;

    // Auto-hide the floating brow only when actively scrolling down mid-transcript on tall stories.
    // Always reveal near top, near bottom, or on upward scroll so controls remain effortlessly reachable.
    if (top <= 48 || distanceFromBottom <= 48 || el.scrollHeight <= el.clientHeight + 180) {
      setHeaderHidden(false);
    } else if (delta > 16) {
      setHeaderHidden(true);
    } else if (delta < -10) {
      setHeaderHidden(false);
    }
  };
  useLayoutEffect(() => {
    if (previousId.current && previousId.current !== s?.id) {
      setStatusLine('');
      setPanel(null);
      setDeck(false);
      setLightboxId(undefined);
      setDiceModal(null);
      setHeaderHidden(false);
      setFolioTurnKey((k) => k + 1);
      setFolioFlipping(true);
      if (folioFlipTimerRef.current !== null) {
        window.clearTimeout(folioFlipTimerRef.current);
      }
      folioFlipTimerRef.current = window.setTimeout(() => {
        folioFlipTimerRef.current = null;
        setFolioFlipping(false);
      }, 280);
      tactile.page();
    }
    previousId.current = s?.id;
    lastScrollTopRef.current = 0;
    if (showPortalRef.current) {
      userScrolledRef.current = false;
      pinnedRef.current = false;
      setPinnedToBottom(false);
      setHeaderHidden(false);
      const el = stageRef.current;
      if (el) {
        autoFollowingRef.current = true;
        el.scrollTop = 0;
        requestAnimationFrame(() => {
          autoFollowingRef.current = false;
        });
      }
    } else {
      jumpToEnd();
    }
  }, [s?.id]);
  useEffect(() => {
      return () => {
      if (fatePulseTimerRef.current !== null) {
        window.clearTimeout(fatePulseTimerRef.current);
      }
      if (folioFlipTimerRef.current !== null) {
        window.clearTimeout(folioFlipTimerRef.current);
      }
    };
  }, []);
  const pulseFateBadge = useCallback(() => {
    setFateLandingPulse(true);
    if (fatePulseTimerRef.current !== null) {
      window.clearTimeout(fatePulseTimerRef.current);
    }
    fatePulseTimerRef.current = window.setTimeout(() => {
      fatePulseTimerRef.current = null;
      setFateLandingPulse(false);
    }, 460);
  }, []);
  useLayoutEffect(() => {
    const syncBottom = () => {
      if (pinnedRef.current) follow();
    };
    const observer = new ResizeObserver(syncBottom);
    if (stageRef.current) observer.observe(stageRef.current);
    if (paper.current) observer.observe(paper.current);
    window.visualViewport?.addEventListener('resize', syncBottom);
      return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', syncBottom);
    };
  }, [follow]);
  useLayoutEffect(follow, [follow, s?.messages, request.pending, expanded, showPortalStage, inLobby]);
  const jump = (i: number) => {
    setPanel(null);
    pinnedRef.current = false;
    setPinnedToBottom(false);
    requestAnimationFrame(() => {
      const el = stageRef.current;
      const row = el?.querySelector<HTMLElement>('[data-turn-index="' + i + '"]');
      if (el && row) {
        el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
        handleScroll();
      }
    });
  };
  // Saving can outlive a sheet. A completed write may update its own story, but
  // only the view that started it may change the user's selection or close a sheet.
  const generation = useRef(0);
  const creating = useRef(false);
  const [savingTurn, setSavingTurn] = useState(false);
  const [saveProblem, setSaveProblem] = useState('');
  const [pendingLeave, setPendingLeave] = useState<{ label: string; run: () => void } | null>(null);
  const [confirmDeleteTurn, setConfirmDeleteTurn] = useState(false);
  const [confirmDiscardRecovery, setConfirmDiscardRecovery] = useState(false);
  useLayoutEffect(() => {
    setSaveProblem('');
    setSavingTurn(false);
    setPendingLeave(null);
    setConfirmDeleteTurn(false);
    setConfirmDiscardRecovery(false);
    // Closing the initiating sheet cancels automatic selection. The old write
    // can finish in the background, but it no longer owns this view's draft.
    creating.current = false;
    setMigrating(false);
      return () => {
      generation.current++;
    };
  }, [s?.id, panel]);
  const sameView = () => {
    const ticket = generation.current;
      return () => generation.current === ticket;
  };
  const saveInline = async (next: TheaterSession) => {
    const current = sameView();
    try {
      await onSaveSession(next);
    } catch {
      if (current()) setStatusLine('本次修改未能保存，原记录仍在。请检查本机空间。');
    }
  };
  const saveTurn = async (editOrDelete: { edit: string } | { delete: true }) => {
    if (!s || selected == null || !s.messages[selected] || savingTurn) return;
    const current = sameView();
    const turn = s.messages[selected];
    stopTurnSpeech();
    setSavingTurn(true);
    setSaveProblem('');
    try {
      await onSaveSession(changeTurn(s, turn.id, editOrDelete));
      if (current()) {
        dirty.current = false;
        setPanel(null);
      }
    } catch {
      if (current()) setSaveProblem('未能保存，请检查本机空间后重试。');
    } finally {
      if (current()) setSavingTurn(false);
    }
  };
  const performGo = (p: Panel | null) => {
    dirty.current = false;
    setPendingLeave(null);
    if (p) {
      setHeaderHidden(false);
      setDiceModal((prev) => (prev?.mode === 'auto' ? null : prev));
    }
    if (p === 'cast') setCastId(undefined);
    if (p === 'cardPicker') {
      setPreviewCardId(null);
      setPreviewGreetingIndex(0);
    }
    if (p === 'gallery' || p === 'cinema')
      setTarget({ kind: p === 'gallery' ? 'gallery' : 'settings' });
    setPanel(p);
  };
  const go = (p: Panel | null) => {
    if (savingTurn) return;
    if (dirty.current) {
      setPendingLeave({ label: '放弃尚未保存的修改？', run: () => performGo(p) });
      return;
    }
    performGo(p);
  };
  const openCodex = (targetId?: string | null) => {
    setCodexTargetId(targetId ?? null);
    go('codex');
  };
  const cinema = (next: CinemaTarget) => {
    if (next.kind === 'lightbox') {
      setLightboxId(next.shotId);
      return;
    }
    if (request.busy) return;
    setDeck(false);
    setPanel(next.kind === 'gallery' ? 'gallery' : 'cinema');
    setTarget(next);
  };
  const returnTo = panel === 'cinema' && target.kind === 'settings' ? target.returnTo : undefined;
  const returnToShoot = () => {
    if (!returnTo) return;
    if (dirty.current) {
      setPendingLeave({
        label: '放弃尚未保存的导演设置？',
        run: () => {
          dirty.current = false;
          setPendingLeave(null);
          cinema(returnTo);
        },
      });
      return;
    }
    dirty.current = false;
    cinema(returnTo);
  };
  const close = () => go(null);
  const reportDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const settings = () => {
    close();
    app.onGoSettings();
  };
  const select = (id: string) => {
    setPanel(null);
    setInLobby(false);
    onSelectSession(id);
  };
  const create = async (openCast = false) => {
    if (creating.current || request.busy || !ready) return;
    const current = sameView();
    creating.current = true;
    setMigrating(true);
    try {
      const created = await app.onCreateFreeSession(!s ? { draft, send: false } : undefined);
      if (!current()) return;
      if (!s) clearSubmitted();
      select(created.id);
      if (openCast) go('cast');
    } catch {
      if (current()) setStatusLine('新存档未能保存，请检查本机空间。');
    } finally {
      if (current()) {
        creating.current = false;
        setMigrating(false);
      }
    }
  };
  const fork = async (i: number) => {
    if (!s || request.busy) return;
    if (creating.current) return;
    const current = sameView();
    creating.current = true;
    // No keystroke belongs to the parent after choosing "fork". Wait until
    // the child is saved and its own draft has been read before accepting input.
    setMigrating(true);
    try {
      const source = await app.workspace.settleSession(s);
      const child = await cinemaStore.inheritAdoptedPortraits(source, forkSessionAtTurn(source, i));
      await onSaveSession(child);
      if (current()) select(child.id);
    } catch {
      if (current()) setSaveProblem('分叉未能保存，请检查本机空间。');
    } finally {
      if (current()) {
        creating.current = false;
        setMigrating(false);
      }
    }
  };
  const handleFateRolled = useCallback(
    (outcome: FateRollOutcome, source: 'auto' | 'manual') => {
      if (source === 'manual') {
        pulseFateBadge();
      } else {
        setDiceModal({ mode: 'auto', outcome });
      }
    },
    [pulseFateBadge],
  );
  const runGroupRoundStep = useCallback(
    async (roundSnapshot: GroupRoundState) => {
      if (groupRoundRunningRef.current || request.busy) return;
      const curSession = latestSessionRef.current;
      if (!canAdvanceGroupRound(roundSnapshot, curSession)) {
        setGroupRound(pauseGroupRound(roundSnapshot));
        setStatusLine('本局内容或名单已变动，群聊轮次已自动暂停。');
        return;
      }
      const step = getNextGroupRoundStep(roundSnapshot);
      if (!step) {
        setGroupRound(null);
        return;
      }
      groupRoundRunningRef.current = true;
      try {
        const result = step.playerAction
          ? await request.generate({
              text: step.playerAction,
              overrideSpeakerCastId: step.castId,
              onSaved: captureClearSubmitted(step.playerAction),
              onFateRolled: handleFateRolled,
            })
          : await request.generate({
              resume: true,
              overrideSpeakerCastId: step.castId,
              onFateRolled: handleFateRolled,
            });
        if (!result.ok || !result.savedSession || !result.assistantTurnId) {
          setGroupRound((prev) => (prev?.id === roundSnapshot.id ? pauseGroupRound(prev) : prev));
          return;
        }
        const advanced = acceptGroupRoundStep(
          roundSnapshot,
          step,
          result.savedSession,
          result.assistantTurnId,
        );
        if (isGroupRoundComplete(advanced)) {
          setGroupRound(null);
          setStatusLine(`群聊轮次已完成（共 ${advanced.queue.length} 位角色接龙）。`);
        } else {
          setGroupRound(advanced);
        }
      } catch (err) {
        setGroupRound((prev) => (prev?.id === roundSnapshot.id ? pauseGroupRound(prev) : prev));
        setStatusLine(err instanceof Error ? err.message : '群聊轮次已暂停。');
      } finally {
        groupRoundRunningRef.current = false;
      }
    },
    [captureClearSubmitted, handleFateRolled, request],
  );

  useEffect(() => {
    if (!groupRound || groupRound.paused || !groupRound.autoAdvance || request.busy) return;
    if (isGroupRoundComplete(groupRound) || groupRoundRunningRef.current) return;
    if (!canAdvanceGroupRound(groupRound, s)) return;
    const timer = window.setTimeout(() => {
      void runGroupRoundStep(groupRound);
    }, 120);
      return () => window.clearTimeout(timer);
  }, [groupRound, request.busy, runGroupRoundStep, s]);

  const send = () => {
    if (!ready || request.busy || migrating || !draft.trim()) return;
    setPendingAppendChoice(null);
    if (isSTScriptInput(draft) && s) {
      const cmd = draft;
      clearSubmitted();
      void hostBridge({
        reqId: `composer_${Date.now()}`,
        method: 'triggerSlash',
        args: [cmd],
        scriptId: 'composer',
      });
      return;
    }
    const preRolledOutcome =
      s && queuedFate && queuedFate.sessionId === s.id ? queuedFate.outcome : null;
    if (preRolledOutcome) setQueuedFate(null);
    void request.generate({
      text: draft,
      onSaved: captureClearSubmitted(draft),
      preRolledOutcome,
      onFateRolled: handleFateRolled,
    });
  };
  const worldPalette = useMemo(
    () =>
      s
        ? resolveStoryWorldPalette(
            s.worldMotif ?? 'auto',
            tokens.colorScheme === 'dark',
            s.canon?.bookTitle ?? s.title,
            s.canon?.excerpt,
          )
        : null,
    [s?.worldMotif, tokens.colorScheme, s?.canon, s?.title],
  );
  const density = STORY_READING_DENSITY_META[s?.readingDensity ?? 'comfortable'];
  const style = {
    '--ub-stage-bg': worldPalette?.pageBg,
    '--ub-stage-surface': worldPalette?.surfaceBg,
    '--ub-stage-accent': worldPalette?.accent,
    '--st-tint': worldPalette?.accentSoft,
    '--st-quote-tint': worldPalette?.quoteTint,
    '--st-prose-size': `${theaterTypography.fontSizePx}px`,
    '--st-prose-font': resolveTheaterFontFamily(
      theaterTypography.fontPreset,
      tokens.fontReading,
      tokens.fontUi,
    ),
    '--ub-stage-lh': String(density.lineHeight),
    '--ub-stage-gap': density.paraGap,
    '--ub-stage-px': density.paddingX,
  } as CSSProperties;
  const rows = s?.messages ?? [];
  const dispatchTurn = (idx: number, command: TurnCommand) => {
    const turn = s?.messages[idx];
    if (!s || !turn || request.busy) return;
    switch (command) {
      case 'resume':
        void request.generate({ resume: true, onFateRolled: handleFateRolled });
        break;
      case 'regenerate':
        void request.generate({ target: turn, onFateRolled: handleFateRolled });
        break;
      case 'more':
        setSelected(idx);
        go('tools');
        break;
      default:
        stopTurnSpeech();
        void saveInline(
          changeTurn(s, turn.id, {
            swipe: (turn.swipeIndex + command + turn.swipes.length) % turn.swipes.length,
          }),
        );
    }
  };
  // These two handlers always use the latest selection, profile and draft.
  const stageActions = useRef({ dispatchTurn, cinema });
  useLayoutEffect(() => {
    stageActions.current = { dispatchTurn, cinema };
  });
  const onCommand = useCallback(
    (idx: number, c: TurnCommand) => stageActions.current.dispatchTurn(idx, c),
    [],
  );
  const onCinema = useCallback((next: CinemaTarget) => stageActions.current.cinema(next), []);
  const selectedTurn = selected == null ? undefined : rows[selected];
  const titles = {
    ...sections,
    menu: '舞台菜单',
    recovery: '暂存的回复',
    suggestions: 'AI 情境建议',
    edit: '编辑本幕',
    tools: '本幕操作',
    bookPicker: '从藏书阁选书开局',
    cardPicker: '以酒馆角色卡开局',
    cinema:
      target.kind === 'portrait'
        ? '定妆室'
        : target.kind === 'retake'
          ? '导演，请再拍一条'
          : target.kind === 'inline-tag'
            ? '正文分镜直拍'
            : target.kind === 'scene'
              ? '为此幕取景'
              : '导演摄影棚',
  };
  const recordProps = s
    ? { session: s, save: onSaveSession, context, goSettings: settings, getDisplayText }
    : null;
  const lightbox = lightboxId
    ? shots.find((x) => x.id === lightboxId && x.sessionId === s?.id)
    : undefined;
  const displayTitle = s ? branchTitle(s) : { base: '未完剧场', label: undefined };
  const studio =
    s && (panel === 'cinema' || panel === 'gallery') ? (
      <CinemaStudio
        onDirtyChange={reportDirty}
        session={s}
        save={onSaveSession}
        target={target}
        store={cinemaStore}
        storage={app.runtime.storage}
        profiles={profiles}
        profileStore={app.profileStore}
        http={app.runtime.http}
        shots={shots}
        onRefresh={refresh}
        onTarget={cinema}
        onOpenVisualAnchor={() => go('visualAnchor')}
        onSettings={settings}
        onCaptured={close}
        getDisplayText={getDisplayText}
      />
    ) : null;
  const mode = s?.pureTavernMode
    ? '纯酒馆'
    : INTERACTION_MODE_META[s?.interactionMode ?? 'roleplay'].title;
  const fate =
    s?.lastFateOutcome && !s.pureTavernMode && s.fateDiceConfig?.enabled ? s.lastFateOutcome : null;
  const canRollPhysicalDice =
    Boolean(s) &&
    !s?.pureTavernMode &&
    s?.fateDiceConfig?.enabled === true &&
    s.fateDiceConfig.mode === 'hybrid';
  const queuedForSession =
    s && queuedFate && queuedFate.sessionId === s.id ? queuedFate.outcome : null;
  const displayedFate = queuedForSession ?? fate;
  const displayedFateGlow = displayedFate
    ? resolveCausalGlow(displayedFate.quadrant, tokens.colorScheme === 'dark')
    : null;
  const pendingPeopleCount = 0;
  const hasChatModel = chatProfiles(profiles).length > 0;
  const handleRunAiCastReview = useCallback(async () => {
    const cur = latestSessionRef.current;
    if (!cur) return { ok: false, message: '请先选择或创建一局故事。' };
    return runAiCastReview({
      session: cur,
      profiles,
      profileStore: app.profileStore,
      http: app.runtime.http,
      workspace: app.workspace,
      requestLogStore,
      onSaveSession,
    });
  }, [app.profileStore, app.runtime.http, app.workspace, onSaveSession, profiles, requestLogStore]);
  const handleRunAiChronicler = useCallback(async () => {
    const cur = latestSessionRef.current;
    if (!cur) return { ok: false, message: '请先选择或创建一局故事。' };
    return runAiStoryChronicler({
      session: cur,
      profiles,
      profileStore: app.profileStore,
      http: app.runtime.http,
      workspace: app.workspace,
      requestLogStore,
      onSaveSession,
      canonSearchIndex: request.getCanonSearchIndex?.() ?? null,
    });
  }, [app.profileStore, app.runtime.http, app.workspace, onSaveSession, profiles, requestLogStore]);
  const handleRunProgressionSettlement = useCallback(async () => {
    const cur = latestSessionRef.current;
    if (!cur) return { ok: false, message: '请先选择或创建一局故事。' };
    const lastAssistant = [...cur.messages].reverse().find((m) => m.role === 'assistant');
    if (!lastAssistant) return { ok: false, message: '本局尚无正文可供成长结算。' };
    return runProgressionSettlement({
      session: cur,
      primaryTurnId: lastAssistant.id,
      profiles,
      profileStore: app.profileStore,
      http: app.runtime.http,
      workspace: app.workspace,
      requestLogStore,
      onSaveSession,
    });
  }, [app.profileStore, app.runtime.http, app.workspace, onSaveSession, profiles, requestLogStore]);
  const pendingMemoryCount = useMemo(() => {
    if (!s || s.pureTavernMode || s.enableMemoryLedger === false) return 0;
    return Object.values(s.memoryLedger?.turns ?? {}).filter((r) => r.status === 'pending').length;
  }, [s]);
  const continuityConflictCount = useMemo(() => {
    if (!s || s.pureTavernMode) return 0;
    return (
      (s.continuityLedger?.contradictions.length ?? 0) +
      (s.continuityLedger?.anachronisms?.length ?? 0)
    );
  }, [s]);
  const handleDeleteLightboxShot = useCallback(
    async (shot: CinemaShotRecord) => {
      await cinemaStore.deleteShot(shot);
      const cur = latestSessionRef.current;
      if (cur && shot.origin === 'cast-portrait') {
        const affected = (cur.castDossiers ?? []).some((c) => c.portraitFilePath === shot.filePath);
        if (affected) {
          const fallback = shots.find(
            (other) =>
              other.id !== shot.id &&
              other.origin === 'cast-portrait' &&
              other.targetCastIds[0] === shot.targetCastIds[0],
          );
          await onSaveSession({
            ...cur,
            castDossiers: (cur.castDossiers ?? []).map((c) =>
              c.portraitFilePath === shot.filePath
                ? { ...c, portraitFilePath: fallback?.filePath ?? null, updatedAt: Date.now() }
                : c,
            ),
          });
        }
      }
      await refresh();
    },
    [cinemaStore, onSaveSession, refresh, shots],
  );
  const handleDeckPresenceChange = useCallback(
    (id: string, presence: CastPresence) => {
      const cur = latestSessionRef.current;
      if (!cur) return;
      const nextCast = (cur.castDossiers ?? []).map((person) =>
        person.id === id ? { ...person, presence, updatedAt: Date.now() } : person,
      );
      const clearSpeaker = cur.activeSpeakerCastId === id && presence !== 'present';
      void saveInline({
        ...cur,
        castDossiers: nextCast,
        activeSpeakerCastId: clearSpeaker ? null : cur.activeSpeakerCastId,
      });
    },
    [],
  );
  const handleDeckBondTierChange = useCallback((id: string, tier: FavorabilityTier) => {
    const cur = latestSessionRef.current;
    if (!cur) return;
    const nextCast = (cur.castDossiers ?? []).map((person) =>
      person.id === id
        ? applyCastBondShift(person, {
            nextTier: tier,
            turnIndex: Math.max(1, countNarrativeActs(cur.messages)),
          })
        : person,
    );
    void saveInline({
      ...cur,
      castDossiers: nextCast,
    });
  }, []);
  const handleSelectOpeningGreeting = useCallback((nextIndex: number) => {
    const cur = latestSessionRef.current;
    if (!cur || cur.messages.length !== 1) return;
    const first = cur.messages[0];
    if (!first || first.role !== 'assistant' || nextIndex === first.swipeIndex) return;
    stopTurnSpeech();
    void saveInline(changeTurn(cur, first.id, { swipe: nextIndex }));
  }, [stopTurnSpeech]);
  const handleInsertActionTemplate = useCallback(
    (templateText: string, mode: ActionTemplateInsertMode) => {
      if (!ready || migrating) return;
      const next = insertActionTemplateIntoDraft(templateText, draft, mode);
      setDraft(next);
      setPendingAppendChoice(null);
      setPanel(null);
      requestAnimationFrame(() => {
        composerRef.current?.focus({ preventScroll: true });
      });
    },
    [draft, migrating, ready, setDraft],
  );
  const handleAnalyzeTurn = useCallback(
    async (turnId: string) => {
      const cur = latestSessionRef.current;
      if (!cur || cur.pureTavernMode) return '纯酒馆模式下跳过幕后整理。';
      const assist = await app.profileStore.getAssistance().catch(() => null);
      const outcome = await runUnifiedPostTurnAnalysis({
        session: cur,
        primaryTurnId: turnId,
        scope: {
          includeCast: cur.enableCast !== false && (assist?.people ?? true),
          includeChronicle: assist?.chronicle ?? true,
          includeSpeakers:
            cur.dialogueLayering !== false && theaterTypography.dialogueStyle === 'script',
        },
        profiles,
        profileStore: app.profileStore,
        http: app.runtime.http,
        workspace: app.workspace,
        requestLogStore,
        onSaveSession,
        maxRecentTurns: 3,
      });
      return outcome.result?.compactSummaryMessage ?? outcome.message;
    },
    [
      app.profileStore,
      app.runtime.http,
      app.workspace,
      onSaveSession,
      profiles,
      requestLogStore,
      theaterTypography.dialogueStyle,
    ],
  );

  const handleRunAiSpeakerAttributionAll = useCallback(async () => {
    const cur = latestSessionRef.current;
    if (!cur || cur.pureTavernMode) return '当前模式暂不支持幕后整理。';
    const lastAssistant = [...cur.messages].reverse().find((m) => m.role === 'assistant');
    if (!lastAssistant) return '本局尚无正文楼层。';
    return handleAnalyzeTurn(lastAssistant.id);
  }, [handleAnalyzeTurn]);

  const isHeaderAutoHidden = headerHidden && !panel && !deck && !diceModal && !request.busy;
  const canonBookCoverUrl = s?.canon ? coverUrlMap[s.canon.bookId] : undefined;
  const variableCount = s ? Object.keys(s.localVars || {}).length : 0;
  const isOpeningStreamingForSession = Boolean(
    openingStream && s && openingStream.sessionId === s.id && openingStream.status === 'streaming',
  );
  const stageSession = useMemo(() => {
    if (!s || !openingStream || openingStream.sessionId !== s.id || openingStream.status !== 'streaming') {
      return s;
    }
    const first = s.messages[0];
    if (!first || first.id !== openingStream.turnId) return s;
    const liveOpening = parseOpeningWithDossier(openingStream.rawContent).opening;
    const displayText = liveOpening || '正在铺开第一幕书卷…';
    return {
      ...s,
      messages: [
        {
          ...first,
          content: displayText,
          swipes: [displayText],
          swipeIndex: 0,
        },
        ...s.messages.slice(1),
      ],
    };
  }, [openingStream, s]);

  return (
    <div
      className={'ub-theater-page' + (inLobby ? ' is-lobby-view' : ' is-stage-view')}
      style={inLobby ? undefined : style}
      data-world-motif={worldPalette?.motif ?? 'plain'}
      data-theater-view={inLobby ? 'lobby' : 'stage'}
      data-header-hidden={isHeaderAutoHidden ? 'true' : 'false'}
      data-paper-sheet={theaterTypography.paperSheet ? 'true' : 'false'}
      data-prose-indent={theaterTypography.firstLineIndent ? 'true' : 'false'}
      data-prose-justify={theaterTypography.justifyProse ? 'true' : 'false'}
      data-dialogue-style={
        s?.dialogueLayering === false ? 'plain' : theaterTypography.dialogueStyle
      }
      data-has-custom-css={tokens.customCss.trim() ? 'true' : undefined}
    >
      {inLobby ? (
        <TheaterLobby
          sessions={sessions}
          activeSessionId={activeSessionId}
          books={app.books}
          coverUrlMap={coverUrlMap}
          cards={app.cards}
          hasConfiguredModel={chatProfiles(profiles).length > 0}
          activePresetName={
            app.presets.find((p) => p.id === globalPresetId)?.name ?? app.presets[0]?.name
          }
          busy={request.busy || migrating}
          onEnterSession={(id) => {
            setInLobby(false);
            if (id !== activeSessionId) onSelectSession(id);
          }}
          onCreateFreeSession={() => void create(false)}
          onCreateGroupSession={() => {
            void app
              .onCreateFreeSession({ draft: '', send: false, groupChatMode: true })
              .then((created) => {
                onSelectSession(created.id);
                setInLobby(false);
              });
          }}
          onOpenBookPicker={() => {
            if (app.onStartTheaterFromWizard) setWizardOpen(true);
            else go('bookPicker');
          }}
          onOpenCardPicker={() => go('cardPicker')}
          onOpenImportBranches={() => go('branches')}
          onOpenConfigure={app.onGoTavern ?? app.onGoSettings}
          onDeleteSession={async (id) => {
            await app.onDeleteSession(id);
            await requestLogStore.clearLogs(id);
          }}
          onRenameSession={async (target, nextTitle) => {
            await onSaveSession({ ...target, title: nextTitle }, target);
          }}
        />
      ) : (
        <>
          <header
            className={'ub-theater-header' + (isHeaderAutoHidden ? ' is-auto-hidden' : '')}
            data-testid="theater-header"
            onFocus={() => setHeaderHidden(false)}
          >
            <div className="st-top">
              <button
                type="button"
                className="st-back-lobby"
                data-testid="btn-theater-back-lobby"
                aria-label="返回剧场书案大厅"
                title="返回剧场书案大厅"
                disabled={request.busy || migrating}
                onClick={() => {
                  tactile.tap();
                  setPanel(null);
                  setDeck(false);
                  setInLobby(true);
                }}
              >
                <Icon name="prev" size={16} />
                <span>书案</span>
              </button>
              <button
                className="ub-theater-title"
                data-testid="btn-open-branches"
                title={s?.title}
                aria-label={s ? s.title + '，切换存档或分支' : '切换存档或分支'}
                disabled={request.busy || migrating}
                onClick={() => {
                  tactile.tap();
                  go('branches');
                }}
              >
                <span className="st-title-text">{displayTitle.base}</span>
                {displayTitle.label && (
                  <small className="st-branch-folio-tag" data-testid="branch-folio-tag">
                    分支
                  </small>
                )}
                <Icon name="down" size={15} />
              </button>
              <button
                className={`st-mode ${fateLandingPulse ? 'is-fate-landing' : ''}`}
                disabled={request.busy || !s || migrating || !!app.workshopChange}
                data-testid={displayedFate ? 'fate-outcome-badge' : 'mode-badge'}
                title={displayedFate?.badgeText}
                aria-label={(displayedFate?.badgeText || mode) + '，互动与预设'}
                onClick={() => go('mode')}
              >
                {displayedFate ? (
                  <>
                    {displayedFateGlow ? (
                      <span
                        className="st-fate-tone-pip"
                        style={{ background: displayedFateGlow.glowHex }}
                        aria-hidden="true"
                      />
                    ) : (
                      <Icon name="mode" size={14} />
                    )}
                    {displayedFate.badgeText.split('（')[0].replace(/^\S+\s+/, '')}
                  </>
                ) : (
                  mode
                )}
              </button>
              {canRollPhysicalDice && (
                <button
                  type="button"
                  className={`st-dice-trigger ${queuedForSession ? 'has-queued' : ''}`}
                  disabled={request.busy || migrating || !!app.workshopChange}
                  data-testid="btn-open-fate-dice"
                  title={queuedForSession ? '已手掷因果，点击重掷无相因果骰' : '手掷无相因果骰'}
                  aria-label={queuedForSession ? '已手掷因果，点击重掷无相因果骰' : '手掷无相因果骰'}
                  onClick={() => setDiceModal({ mode: 'interactive' })}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <polygon
                      points="12,2.4 20.6,8.7 17.3,18.9 6.7,18.9 3.4,8.7"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinejoin="round"
                    />
                    <polygon
                      points="12,6.8 16.6,10.2 14.8,15.6 9.2,15.6 7.4,10.2"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinejoin="round"
                      opacity="0.72"
                    />
                  </svg>
                  {queuedForSession && <span className="st-dice-queued-dot" aria-hidden="true" />}
                </button>
              )}
              <button
                type="button"
                className="st-icon st-codex"
                aria-label="角色志（主角与配角信息）"
                title="角色志"
                disabled={request.busy || migrating || !ready || !s}
                data-testid="btn-open-character-codex"
                onClick={() => openCodex(null)}
              >
                <Icon name="codex" size={19} />
                <span>角色志</span>
              </button>
              <button
                className="st-icon st-hand"
                aria-label={pendingPeopleCount ? `手牌（${pendingPeopleCount} 条待确认人物建议）` : '手牌'}
                disabled={request.busy || migrating || !ready}
                data-testid="btn-open-character-deck"
                onClick={() =>
                  (s?.castDossiers?.length || s?.protagonistProfile) && !pendingPeopleCount
                    ? setDeck(true)
                    : go('cast')
                }
              >
                <Icon name="deck" size={20} />
                <span>手牌</span>
                {pendingPeopleCount > 0 && (
                  <i className="st-dot-badge" data-testid="badge-pending-people" aria-hidden="true">
                    {pendingPeopleCount}
                  </i>
                )}
              </button>
              <button
                className="st-icon st-menu-trigger"
                aria-label={
                  pendingMemoryCount || pendingPeopleCount || continuityConflictCount
                    ? `舞台菜单（${pendingMemoryCount + pendingPeopleCount + continuityConflictCount} 项待核对）`
                    : '舞台菜单'
                }
                title="舞台菜单"
                disabled={request.busy || migrating || !ready}
                data-testid="btn-open-theater-drawer"
                onClick={() => go('menu')}
              >
                <Icon name="menu" size={21} />
                {(pendingMemoryCount > 0 || pendingPeopleCount > 0 || continuityConflictCount > 0) && (
                  <i className="st-dot-pip" data-testid="badge-pending-menu" aria-hidden="true" />
                )}
              </button>
            </div>
          </header>
          {app.workshopChange && <div className="st-workshop-sync" role="alert">
            {app.workshopChange.phase==='stale'?<>
              <span>工坊资料未能刷新，重读后再续写。草稿已保留。</span>
              <button className="ub-btn" data-testid="workshop-retry" onClick={async()=>{
                const current=sameView();
                const restored=await app.retryWorkshopChange();
                if(current())setStatusLine(restored?'工坊资料已更新。':'工坊仍不可读，请检查本机存储。');
              }}>重新读取</button>
            </>:<span>正在更新工坊资料…</span>}
          </div>}
          <div className="st-reading" ref={readingRef}>
            <div
              className="ub-theater-scroll"
              data-testid="theater-stage"
              ref={stageRef}
              onScroll={handleScroll}
            >
              <div
                ref={paper}
                className={'st-paper' + (folioFlipping ? ' is-folio-flip' : '') + (showPortalStage ? ' has-portal-stage' : '')}
                data-folio-turn={folioTurnKey}
              >
                {showPortalStage && (
                  <TheaterPortalStage
                    session={s}
                    books={app.books}
                    canonBookCoverUrl={canonBookCoverUrl}
                    cardCount={app.cards.length}
                    disabled={migrating || request.busy || !ready}
                    onPickBookStart={() => {
                      if (app.onStartTheaterFromWizard) setWizardOpen(true);
                      else go('bookPicker');
                    }}
                    onPickCardStart={() => go('cardPicker')}
                    onOpenCastOrCreate={() => {
                      if (s) go('cast');
                      else void create(false);
                    }}
                    onOpenImportBranches={() => go('branches')}
                  />
                )}
                {stageSession && (
                  <StageTranscript
                    s={stageSession}
                    card={card}
                    globalVars={app.globalVars}
                    regexScripts={regexScripts}
                    cinemaStore={cinemaStore}
                    shotsByTurn={shotsByTurn}
                    pending={request.pending}
                    busy={request.busy || isOpeningStreamingForSession}
                    speakingTurnId={speakingTurnId}
                    ttsLoadingTurnId={ttsLoadingTurnId}
                    onSpeakTurn={(turn) =>
                      handleSpeakTurn(
                        turn.id,
                        visibleText(getDisplayText(turn)),
                        turn.speakerCastId,
                        turn.name,
                      )
                    }
                    cinema={onCinema}
                    onCommand={onCommand}
                    onSelectOpeningGreeting={handleSelectOpeningGreeting}
                    suggest={suggest}
                    setVar={setVar}
                    inlineHtmlRenderEnabled={effectiveXiaobaiPrefs.inlineHtmlRenderEnabled}
                    allowExternalCdn={effectiveXiaobaiPrefs.allowExternalCdn}
                    currentDraft={draft}
                    extensionSettings={app.tavernExtensionSettings}
                    virtualStorage={app.tavernVirtualStorage}
                    onReplaceDraft={(text) => setDraft(text)}
                    onSendDirect={(text) => {
                      const trimmed = text.trim();
                      if (!trimmed || request.busy || request.committing) return;
                      setPendingAppendChoice(null);
                      const preRolledOutcome =
                        s && queuedFate && queuedFate.sessionId === s.id
                          ? queuedFate.outcome
                          : null;
                      if (preRolledOutcome) setQueuedFate(null);
                      void request.generate({
                        text: trimmed,
                        onSaved: captureClearSubmitted(trimmed),
                        preRolledOutcome,
                        onFateRolled: handleFateRolled,
                      });
                    }}
                    onSaveExtensionSettings={(next) => {
                      void app.onSaveExtensionSettings?.(next);
                    }}
                    renderDepth={effectiveXiaobaiPrefs.renderDepth}
                    ignoreHiddenFloors={effectiveXiaobaiPrefs.ignoreHiddenFloors}
                    codeBlockCollapseMode={effectiveXiaobaiPrefs.codeBlockCollapseMode}
                    allowStreamingHtmlRender={effectiveXiaobaiPrefs.allowStreamingHtmlRender}
                    dialogueStyle={
                      s?.dialogueLayering === false ? 'plain' : theaterTypography.dialogueStyle
                    }
                    floorDisplayRange={effectiveXiaobaiPrefs.floorDisplayRange}
                    hostBridge={hostBridge}
                  />
                )}
                {openingStream && s && openingStream.sessionId === s.id && openingStream.status === 'streaming' && (
                  <div
                    className="ub-opening-stream-bar"
                    data-testid="theater-opening-stream-bar"
                    role="status"
                  >
                    <div className="ub-opening-stream-meta">
                      <span className="ub-opening-stream-dot" aria-hidden="true" />
                      <span>
                        正在以「{openingStream.presetName || '当前预设'}」编撰第一幕…
                      </span>
                    </div>
                    <button
                      type="button"
                      className="ub-opening-stream-skip"
                      data-testid="btn-skip-ai-opening"
                      onClick={handleSkipAiOpening}
                    >
                      跳过 · 改用本地序幕
                    </button>
                  </div>
                )}
                {openingStream && s && openingStream.sessionId === s.id && openingStream.status === 'error' && (
                  <div
                    className="ub-opening-stream-bar is-error"
                    data-testid="theater-opening-error-bar"
                    role="alert"
                  >
                    <div className="ub-opening-stream-meta">
                      <span>
                        AI 编撰第一幕未完成（{openingStream.errorMessage || '请求中断'}），当前已保留本地序幕。
                      </span>
                    </div>
                    <div className="ub-opening-stream-actions">
                      <button
                        type="button"
                        className="ub-opening-stream-retry"
                        data-testid="btn-retry-ai-opening"
                        onClick={() => {
                          void startTheaterAiOpeningStream({
                            sessionId: openingStream.sessionId,
                            turnId: openingStream.turnId,
                            presetName: openingStream.presetName,
                            presetStyleReference: openingStream.presetStyleReference,
                            offlineFallback: openingStream.offlineFallback,
                            bookTitle: openingStream.bookTitle,
                            chapterTitle: openingStream.chapterTitle,
                            excerpt: openingStream.excerpt,
                            profile: openingStream.profile,
                            worldSummary: openingStream.worldSummary,
                          });
                        }}
                      >
                        重试 AI 编撰
                      </button>
                      <button
                        type="button"
                        className="ub-opening-stream-skip"
                        data-testid="btn-dismiss-opening-error"
                        onClick={() => setOpeningStream(null)}
                      >
                        使用本地序幕
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {showFloatingBookmark && (
              <TheaterFloatingBookmarkOrb
                containerRef={readingRef}
                disabled={migrating || !ready}
                isBusy={request.busy}
                hasQueuedFate={Boolean(queuedForSession)}
                castCount={s?.castDossiers?.length ?? 0}
                pendingPeopleCount={pendingPeopleCount}
                continuityConflictCount={continuityConflictCount}
                variableCount={variableCount}
                onOpenCodex={() => (s ? openCodex(null) : void create(false))}
                onOpenCardBook={() => (s ? go('cardBook') : void create(false))}
                onOpenSeclusion={
                  s && !s.pureTavernMode && s.progression && s.progression.mode !== 'off'
                    ? () => go('seclusion')
                    : undefined
                }
                seclusionLabel={getProgressionSkin(s?.progression?.genreSkin).seclusionTitle}
                onOpenContinuity={() => (s ? go('continuity') : void create(false))}
                onOpenCanonTimeline={s?.canon ? () => go('canonTimeline') : undefined}
                onOpenTemplates={() => go('templates')}
                onOpenVariables={() => (s ? go('session') : go('branches'))}
                onOpenMoreTools={() => setPanel('menu')}
                scriptButtons={activeScriptButtons}
                onTriggerScriptButton={handleTriggerScriptButton}
              />
            )}
            {groupRound && !isGroupRoundComplete(groupRound) && (() => {
              const nextStep = getNextGroupRoundStep(groupRound);
              if (!nextStep) return null;
                return (
                <div className="ub-group-round-banner" data-testid="group-round-banner" role="region" aria-label="群聊轮次进度">
                  <div className="ub-group-round-info">
                    <span className="ub-7c-pill">
                      群聊 {nextStep.position} / {nextStep.total}
                    </span>
                    <strong>下一位：{nextStep.name}</strong>
                    {groupRound.paused && <small className="ub-7c-muted">已暂停</small>}
                  </div>
                  <div className="ub-group-round-actions">
                    {!request.busy && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-primary ub-btn-pill"
                        data-testid="btn-group-round-next"
                        onClick={() => void runGroupRoundStep(groupRound)}
                      >
                        让「{nextStep.name}」发言
                      </button>
                    )}
                    {groupRound.autoAdvance && !groupRound.paused && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-pill"
                        data-testid="btn-group-round-pause"
                        onClick={() => setGroupRound((prev) => (prev ? pauseGroupRound(prev) : null))}
                      >
                        暂停连续
                      </button>
                    )}
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      data-testid="btn-group-round-cancel"
                      disabled={request.busy}
                      onClick={() => setGroupRound(null)}
                    >
                      结束本轮
                    </button>
                  </div>
                </div>
              );
            })()}
            <div className="st-status" data-testid="theater-status" role="status">
              {statusLine && <span>{statusLine}</span>}
              {statusLine && !request.busy && (
                <button
                  type="button"
                  className="st-status-dismiss"
                  data-testid="btn-dismiss-status"
                  aria-label="关闭提示"
                  onClick={() => setStatusLine('')}
                >
                  ×
                </button>
              )}
              {(speakingTurnId || ttsLoadingTurnId) && (
                <button
                  type="button"
                  className="st-text"
                  data-testid="btn-stop-turn-speech"
                  onClick={stopTurnSpeech}
                >
                  {ttsLoadingTurnId ? '取消合成' : '停止播报'}
                </button>
              )}
              {!pinnedToBottom && <span className="st-sr">回看保护中</span>}
            </div>
          </div>
          <StageComposer
            onSaveSession={saveInline}
            onReturn={pinnedToBottom ? undefined : jumpToEnd}
            {...{
              activeSession,
              composerRef,
              draft,
              setDraft,
              ready: ready && !migrating,
              pendingAppendChoice,
              setPendingAppendChoice,
              choices,
              expanded,
            }}
            enabledQuickReplies={replies}
            handleSelectDraftChoice={selectChoice}
            streaming={request.busy}
            committing={request.committing}
            abortGeneration={() => {
              setGroupRound((prev) => (prev ? pauseGroupRound(prev) : null));
              request.abort();
            }}
            onSend={send}
            onGoSettings={settings}
            enabledProfileCount={chatProfiles(profiles).length}
            ai={!!aiChoices}
            onAi={() => go('suggestions')}
            onLocal={clearChoices}
            onOpenTemplates={() => go('templates')}
            onOpenGroupRound={() => go('groupRound')}
            scriptButtons={
              effectiveXiaobaiPrefs.showScriptButtonsBar ? activeScriptButtons : []
            }
            onTriggerScriptButton={handleTriggerScriptButton}
            activitySlot={
              activeSession ? (
                <ModelActivityPill
                  sessionId={activeSession.id}
                  activities={activities}
                  compact={!pinnedToBottom}
                  onDismiss={(id) => setActivities((prev) => dismissModelActivity(prev, id))}
                  onClearFinished={() =>
                    setActivities((prev) => clearFinishedActivities(prev, activeSession.id))
                  }
                  onOpenContinuity={() => go('continuity')}
                  onOpenLogs={() => {
                    if (app.onOpenLogCenter) app.onOpenLogCenter();
                    else go('logs');
                  }}
                  onRetry={(item) => {
                    if (item.retryMode === 'post_turn') {
                      const payload = item.retryPayload as
                        | {
                            sessionId?: string;
                            primaryTurnId?: string;
                            scope?: {
                              includeCast: boolean;
                              includeChronicle: boolean;
                              includeSpeakers: boolean;
                            };
                          }
                        | undefined;
                      if (!s || !payload?.primaryTurnId || !payload.scope) return;
                      activityController.update(item.id, {
                        status: 'running',
                        phase: '重跑幕后整理',
                        errorMessage: undefined,
                        endedAt: undefined,
                      });
                      void runUnifiedPostTurnAnalysis({
                        session: s,
                        primaryTurnId: payload.primaryTurnId,
                        scope: payload.scope,
                        profiles,
                        profileStore: app.profileStore,
                        http: app.runtime.http,
                        workspace: app.workspace,
                        requestLogStore,
                        onSaveSession,
                        canonSearchIndex: request.getCanonSearchIndex?.() ?? null,
                        maxRecentTurns: 3,
                        onStart: ({ modelName, routeLabel }) => {
                          activityController.update(item.id, { modelName, routeLabel });
                        },
                      })
                        .then((outcome) => {
                          if (outcome.ok) {
                            const needsWarning = Boolean(
                              outcome.result?.hasConflicts || outcome.result?.hasAnachronisms,
                            );
                            activityController.finish(item.id, {
                              status: needsWarning ? 'degraded' : 'done',
                              persistentWarning: needsWarning || undefined,
                              modelName: outcome.modelName || item.modelName,
                              routeLabel: outcome.routeLabel || item.routeLabel,
                              detail: outcome.result?.compactSummaryMessage || '幕后已同步',
                              errorMessage: undefined,
                              retryMode: 'none',
                            });
                          } else {
                            activityController.finish(item.id, {
                              status: 'error',
                              modelName: outcome.modelName || item.modelName,
                              routeLabel: outcome.routeLabel || item.routeLabel,
                              errorMessage: outcome.message,
                              requestSent: outcome.requestSent ?? true,
                              retryMode: 'post_turn',
                            });
                          }
                        })
                        .catch((err) => {
                          activityController.finish(item.id, {
                            status: 'error',
                            errorMessage: err instanceof Error ? err.message : '重跑整理失败',
                            requestSent: true,
                            retryMode: 'post_turn',
                          });
                        });
                      return;
                    }
                    if (item.retryMode === 'progression') {
                      const payload = item.retryPayload as
                        | { sessionId?: string; primaryTurnId?: string }
                        | undefined;
                      if (!s || !payload?.primaryTurnId) return;
                      activityController.update(item.id, {
                        status: 'running',
                        phase: '重跑成长结算',
                        errorMessage: undefined,
                        endedAt: undefined,
                      });
                      void runProgressionSettlement({
                        session: s,
                        primaryTurnId: payload.primaryTurnId,
                        profiles,
                        profileStore: app.profileStore,
                        http: app.runtime.http,
                        workspace: app.workspace,
                        requestLogStore,
                        onSaveSession,
                        onStart: ({ modelName, routeLabel }) => {
                          activityController.update(item.id, { modelName, routeLabel });
                        },
                      })
                        .then((outcome) => {
                          if (outcome.ok) {
                            activityController.finish(item.id, {
                              status: 'done',
                              modelName: outcome.modelName || item.modelName,
                              routeLabel: outcome.routeLabel || item.routeLabel,
                              detail: outcome.message,
                              errorMessage: undefined,
                              retryMode: 'none',
                            });
                          } else {
                            activityController.finish(item.id, {
                              status: 'error',
                              modelName: outcome.modelName || item.modelName,
                              routeLabel: outcome.routeLabel || item.routeLabel,
                              errorMessage: outcome.message,
                              requestSent: outcome.requestSent ?? true,
                              retryMode: 'progression',
                            });
                          }
                        })
                        .catch((err) => {
                          activityController.finish(item.id, {
                            status: 'error',
                            errorMessage: err instanceof Error ? err.message : '成长结算重试失败',
                            requestSent: true,
                            retryMode: 'progression',
                          });
                        });
                      return;
                    }
                    if (item.retryMode === 'narration_save_only') {
                      setActivities((prev) => dismissModelActivity(prev, item.id));
                      void request.retry();
                      return;
                    }
                    if (item.retryMode === 'narration_resume') {
                      setActivities((prev) => dismissModelActivity(prev, item.id));
                      const targetId =
                        typeof item.retryPayload?.targetId === 'string'
                          ? item.retryPayload.targetId
                          : undefined;
                      const target = targetId
                        ? s?.messages.find((m) => m.id === targetId)
                        : undefined;
                      if (target) void request.generate({ target });
                      else void request.generate({ resume: true });
                      return;
                    }
                    if (item.retryMode === 'opening' && openingStream) {
                      setActivities((prev) => dismissModelActivity(prev, item.id));
                      void startTheaterAiOpeningStream({
                        sessionId: openingStream.sessionId,
                        turnId: openingStream.turnId,
                        presetName: openingStream.presetName,
                        presetStyleReference: openingStream.presetStyleReference,
                        offlineFallback: openingStream.offlineFallback,
                        bookTitle: openingStream.bookTitle,
                        chapterTitle: openingStream.chapterTitle,
                        excerpt: openingStream.excerpt,
                        profile: openingStream.profile,
                        worldSummary: openingStream.worldSummary,
                      });
                      return;
                    }
                    if (item.retryMode === 'tts') {
                      const payload = item.retryPayload as
                        | {
                            turnId?: string;
                            content?: string;
                            speakerCastId?: string | null;
                            speakerName?: string | null;
                          }
                        | undefined;
                      if (!payload?.turnId || !payload.content) return;
                      setActivities((prev) => dismissModelActivity(prev, item.id));
                      handleSpeakTurn(
                        payload.turnId,
                        payload.content,
                        payload.speakerCastId,
                        payload.speakerName,
                      );
                    }
                  }}
                />
              ) : undefined
            }
            toggle={() => setExpanded(!expanded)}
          />
        </>
      )}

      {s && deck && (
        <CharacterDeckOverlay
          session={s}
          files={app.runtime.files}
          getPortrait={getPortrait}
          onClose={() => setDeck(false)}
          onSelectSpeaker={(id) =>
            void saveInline({
              ...s,
              activeSpeakerCastId: id,
              ...(id ? { groupChatMode: true } : {}),
            })
          }
          onUpdatePresence={handleDeckPresenceChange}
          onUpdateBondTier={handleDeckBondTierChange}
          onOpenCardBook={() => go('cardBook')}
          onOpenCodex={(targetId) => openCodex(targetId)}
          onEdit={(id) => {
            setDeck(false);
            setCastId(id);
            setPanel('cast');
          }}
          onDirectPortrait={(castId) => cinema({ kind: 'portrait', castId })}
        />
      )}
      {lightbox && (
        <CinemaLightbox
          shots={shots}
          shot={lightbox}
          store={cinemaStore}
          onClose={() => setLightboxId(undefined)}
          onSelectShot={setLightboxId}
          onRetake={(shotId) => {
            setLightboxId(undefined);
            cinema({ kind: 'retake', shotId });
          }}
          onDeleteShot={handleDeleteLightboxShot}
        />
      )}
      {app.recovery && (
        <StageSheet
          panel="recovery"
          title="暂存的回复"
          compact
          onClose={() => setConfirmDiscardRecovery(true)}
        >
          <div className="st-stack st-preview" data-testid="unsaved-turn">
            <p role="alert">本机未能保存这份回复，模型请求已完成。退出应用后暂存内容将丢失。</p>
            <div className="st-report" tabIndex={0} role="region" aria-label="未保存的正文">
              <pre>{app.recovery.content}</pre>
            </div>
            {request.retryError && <p role="alert">{request.retryError}</p>}
            {confirmDiscardRecovery ? (
              <div className="st-notice" role="alertdialog" aria-label="确认放弃未保存的回复">
                <p>放弃这份尚未保存的回复？此操作无法撤销。</p>
                <div className="st-row">
                  <button
                    type="button"
                    className="ub-btn ub-btn-ghost"
                    onClick={() => setConfirmDiscardRecovery(false)}
                  >
                    保留
                  </button>
                  <button
                    type="button"
                    className="ub-btn st-danger"
                    data-testid="btn-confirm-discard-recovery"
                    onClick={() => {
                      setConfirmDiscardRecovery(false);
                      request.discard();
                    }}
                  >
                    确认放弃
                  </button>
                </div>
              </div>
            ) : (
              <div className="st-row st-confirm">
                <button
                  className="ub-btn ub-btn-primary"
                  disabled={request.committing}
                  data-testid="btn-retry-turn-save"
                  onClick={() => void request.retry()}
                >
                  {request.committing ? '保存中…' : '重试本机保存'}
                </button>
                <CopyButton label="复制正文" value={app.recovery.content} />
              </div>
            )}
            <small>重试只写入本机，不会再次请求模型。</small>
          </div>
        </StageSheet>
      )}
      {panel && !app.recovery && (
        <StageSheet
          title={titles[panel]}
          panel={panel}
          compact={panel === 'tools' || panel === 'edit'}
          onClose={returnTo ? returnToShoot : close}
          backLabel={returnTo ? '返回拍摄' : undefined}
          onBack={
            returnTo
              ? returnToShoot
              : panel === 'menu' || panel === 'tools' || panel === 'edit' || panel === 'bookPicker' || panel === 'cardPicker'
                ? undefined
                : () => go('menu')
          }
        >
          {pendingLeave && (
            <div className="st-notice" role="alertdialog" aria-label="确认放弃修改">
              <p>{pendingLeave.label}</p>
              <div className="st-row">
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost"
                  onClick={() => setPendingLeave(null)}
                >
                  继续编辑
                </button>
                <button
                  type="button"
                  className="ub-btn st-danger"
                  data-testid="btn-confirm-discard-sheet"
                  onClick={pendingLeave.run}
                >
                  放弃并离开
                </button>
              </div>
            </div>
          )}
          {panel === 'bookPicker' && (
            <div className="st-stack" data-testid="theater-book-picker">
              {app.books.length > 0 ? (
                <>
                  <p className="ub-muted">
                    选择一卷书，从当前阅读进度章节「推门入书」展开新局（绝不修改原书进度）。
                  </p>
                  <div className="st-picker-list">
                    {app.books.map((book) => {
                      const pct = Math.round((book.progress.fraction || 0) * 100);
                        return (
                        <button
                          key={book.id}
                          type="button"
                          className="st-picker-item ub-yue-paper"
                          data-testid="picker-book-item"
                          onClick={() => {
                            tactile.page();
                            close();
                            app.onStartTheaterFromBook?.(book);
                          }}
                        >
                          <BookCoverArtwork
                            title={book.title}
                            author={book.author}
                            format={book.format}
                            coverUrl={coverUrlMap[book.id]}
                            size="sm"
                            isReading={pct > 0}
                            disableTestId
                          />
                          <div className="st-picker-item-copy">
                            <strong>{book.title}</strong>
                            <small>
                              {book.progress.chapterTitle || '第一章'}
                              {pct > 0 ? ` · ${pct}%` : ''}
                            </small>
                          </div>
                          <Icon name="next" size={16} />
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="st-stack">
                  <p className="ub-muted">藏书阁目前还没有私藏原著。导入 TXT 或 EPUB 后即可从任意章节推门入戏。</p>
                  {app.onGoBookshelf && (
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary"
                      onClick={() => {
                        close();
                        app.onGoBookshelf?.();
                      }}
                    >
                      前往藏书阁导入原著
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {panel === 'cardPicker' && (
            <div className="st-stack" data-testid="theater-card-picker">
              {app.cards.length > 0 ? (
                (() => {
                  const previewing = previewCardId
                    ? app.cards.find((c) => c.id === previewCardId) ?? null
                    : null;
                  if (previewing) {
                    const greetingOpts = buildGreetingOptions(
                      previewing.firstMes,
                      previewing.alternateGreetings,
                    ).map((opt) => ({
                      ...opt,
                      text: expandTavernMacros(opt.text, {
                        charName: previewing.name,
                        userName: s?.userName || '你',
                        scenario: previewing.scenario,
                        localVars: {},
                        globalVars: { ...app.globalVars },
                      }),
                    }));
                      return (
                      <div className="st-stack" data-testid="card-picker-greeting-preview">
                        <p className="ub-muted">
                          该角色卡自带 {greetingOpts.length} 条开场白，可左右翻阅预览后再入戏。
                        </p>
                        <GreetingSwitcher
                          variant="preview"
                          speaker={previewing.name}
                          options={greetingOpts}
                          currentIndex={previewGreetingIndex}
                          onSelectIndex={setPreviewGreetingIndex}
                        />
                        <div className="st-row">
                          <button
                            type="button"
                            className="ub-btn ub-btn-ghost"
                            onClick={() => {
                              setPreviewCardId(null);
                              setPreviewGreetingIndex(0);
                            }}
                          >
                            返回重选角色卡
                          </button>
                          <button
                            type="button"
                            className="ub-btn ub-btn-primary"
                            data-testid="btn-start-card-with-greeting"
                            onClick={() => {
                              tactile.page();
                              const idx = previewGreetingIndex;
                              setPreviewCardId(null);
                              setPreviewGreetingIndex(0);
                              close();
                              void app.onStartSessionWithCard?.(previewing, idx);
                            }}
                          >
                            以此开场白入戏
                          </button>
                        </div>
                      </div>
                    );
                  }
                    return (
                    <>
                      <p className="ub-muted">
                        选择一张酒馆角色卡，沿用其开场白与绑定世界书即刻开局；含多条备选开场白的卡片支持先预览再入戏。
                      </p>
                      <div className="st-picker-list">
                        {app.cards.map((item) => {
                          const greetingCount = buildGreetingOptions(
                            item.firstMes,
                            item.alternateGreetings,
                          ).length;
                            return (
                            <button
                              key={item.id}
                              type="button"
                              className="st-picker-item ub-yue-paper"
                              data-testid="picker-card-item"
                              onClick={() => {
                                tactile.page();
                                if (greetingCount > 1) {
                                  setPreviewCardId(item.id);
                                  setPreviewGreetingIndex(0);
                                  return;
                                }
                                close();
                                void app.onStartSessionWithCard?.(item, 0);
                              }}
                            >
                              <div className="st-picker-item-copy">
                                <strong>
                                  {item.name}
                                  {greetingCount > 1 ? `（${greetingCount} 条开场）` : ''}
                                </strong>
                                <small>
                                  {(item.firstMes || item.description || '已导入角色卡')
                                    .replace(/\s+/g, ' ')
                                    .slice(0, 64)}
                                </small>
                              </div>
                              <Icon name="next" size={16} />
                            </button>
                          );
                        })}
                      </div>
                    </>
                  );
                })()
              ) : (
                <div className="st-stack">
                  <p className="ub-muted">酒馆工坊尚未导入角色卡。支持 PNG V2/V3 与 JSON 角色卡。</p>
                  {app.onGoTavern && (
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary"
                      onClick={() => {
                        close();
                        app.onGoTavern?.();
                      }}
                    >
                      前往酒馆工坊导入角色卡
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {panel === 'menu' && (
            <StageMenu
              session={s}
              onNew={() => void create()}
              onOpen={go}
              onOpenLogCenter={
                app.onOpenLogCenter
                  ? () => {
                      setPanel(null);
                      app.onOpenLogCenter?.();
                    }
                  : undefined
              }
              badges={{
                cast: pendingPeopleCount,
                memory: pendingMemoryCount,
                continuity: continuityConflictCount,
              }}
            />
          )}
          {panel === 'branches' && (
            <Branches
              key={s?.id}
              s={s}
              sessions={sessions}
              activePresetId={globalPresetId}
              dependencyWorkspace={{
                cards: app.cards,
                worldBooks: app.worldBooks,
                presets: app.presets,
                plugins: app.installedPlugins,
              }}
              save={onSaveSession}
              select={select}
              create={() => void create()}
              remove={async (id) => {
                const deletingCurrent = id === s?.id;
                const willBeEmpty = sessions.length <= 1;
                await app.onDeleteSession(id);
                await requestLogStore.clearLogs(id);
                if (deletingCurrent) {
                  setPanel(null);
                  if (willBeEmpty) setInLobby(true);
                }
              }}
            />
          )}
          {!s && panel === 'cast' && (
            <div className="st-stack">
              <p>每个故事都有自己的手牌。新建后即可添加人物，开场草稿也会一同保留。</p>
              <button
                className="ub-btn ub-btn-primary"
                disabled={migrating || !ready}
                onClick={() => void create(true)}
              >
                新建故事并添加人物
              </button>
            </div>
          )}
          {!s && panel === 'suggestions' && (
            <div className="st-stack">
              <p>开场可以先用本地建议。写完第一场戏后，就能用正文生成情境建议。</p>
              <button className="ub-btn" onClick={close}>
                查看本地建议
              </button>
            </div>
          )}
          {panel === 'templates' && (
            <ActionTemplatesSheet
              storage={app.runtime.storage}
              currentDraft={draft}
              onInsertTemplate={handleInsertActionTemplate}
            />
          )}
          {panel === 'tasks' && (
            <ScheduledTasksSheet
              presetTasks={runtimeScope.presetTasks}
              customTasks={app.customTasks ?? []}
              xiaobaiPrefs={effectiveXiaobaiPrefs}
              activeGlobalPreset={activeGlobalPreset}
              activeSession={s}
              activeCard={card}
              runLogs={app.taskRunLogs}
              onSaveTask={app.onSaveTask ?? (async () => {})}
              onDeleteTask={app.onDeleteTask ?? (async () => {})}
              onUpdatePrefs={app.onUpdateXiaobaiPrefs ?? (async () => {})}
              onRunTask={runScheduledTaskNow}
            />
          )}
          {s && recordProps && (
            <>
              {panel === 'codex' && (
                <CharacterCodexSheet
                  session={s}
                  runtime={app.runtime}
                  getPortrait={getPortrait}
                  initialTargetId={codexTargetId}
                  hasModel={hasChatModel}
                  onSaveSession={onSaveSession}
                  onRunProgressionSettlement={handleRunProgressionSettlement}
                  onRunAiCastReview={handleRunAiCastReview}
                  onOpenSeclusion={() => go('seclusion')}
                  onOpenCardBook={() => go('cardBook')}
                  onOpenCast={(id) => {
                    setCastId(id);
                    setPanel('cast');
                  }}
                  onDirectPortrait={(id) => cinema({ kind: 'portrait', castId: id })}
                  onSelectSpeaker={(id) =>
                    void saveInline({
                      ...s,
                      activeSpeakerCastId: id,
                      ...(id ? { groupChatMode: true } : {}),
                    })
                  }
                />
              )}
              {panel === 'cardBook' && (
                <ProtagonistCardBook
                  session={s}
                  runtime={app.runtime}
                  getPortrait={getPortrait}
                  hasModel={hasChatModel}
                  onRunAiReview={handleRunAiCastReview}
                  onRunProgressionSettlement={handleRunProgressionSettlement}
                  onOpenSeclusion={() => go('seclusion')}
                  onSaveSession={onSaveSession}
                  onDirtyChange={reportDirty}
                  onOpenDeck={() => {
                    setPanel(null);
                    setDeck(true);
                  }}
                  onOpenCast={(id) => {
                    setCastId(id);
                    setPanel('cast');
                  }}
                  onOpenCodex={(id) => openCodex(id ?? null)}
                  onSelectSpeaker={(id) =>
            void saveInline({
              ...s,
              activeSpeakerCastId: id,
              ...(id ? { groupChatMode: true } : {}),
            })
          }
                />
              )}
              {panel === 'persona' && (
                <PersonaPickerSheet
                  storage={app.runtime.storage}
                  session={s}
                  onSaveSession={onSaveSession}
                />
              )}
              {panel === 'visualAnchor' && (
                <VisualAnchorSheet
                  storage={app.runtime.storage}
                  session={s}
                  onSaveSession={onSaveSession}
                />
              )}
              {panel === 'groupRound' && (
                <GroupRoundSheet
                  session={s}
                  draft={draft}
                  hasModel={hasChatModel}
                  onOpenCast={() => go('cast')}
                  onGoSettings={settings}
                  onStartRound={(round) => {
                    setGroupRound(round);
                    close();
                    if (!round.autoAdvance) {
                      void runGroupRoundStep(round);
                    }
                  }}
                />
              )}
              {panel === 'seclusion' && (
                <SeclusionSheet
                  session={s}
                  busy={request.busy}
                  onStartSeclusion={(text, directive) => {
                    close();
                    setPendingAppendChoice(null);
                    const preRolledOutcome =
                      queuedFate && queuedFate.sessionId === s.id ? queuedFate.outcome : null;
                    if (preRolledOutcome) setQueuedFate(null);
                    void request.generate({
                      text,
                      onSaved: () => {},
                      preRolledOutcome,
                      seclusionDirective: directive,
                      onFateRolled: handleFateRolled,
                    });
                  }}
                />
              )}
              {panel === 'memory' && <MemorySheet {...recordProps} />}
              {panel === 'continuity' && (
                <ContinuityLedgerSheet
                  session={s}
                  profiles={profiles}
                  profileStore={app.profileStore}
                  onRunAiChronicler={handleRunAiChronicler}
                  onSaveSession={onSaveSession}
                  onWarningsCleared={() =>
                    setActivities((prev) =>
                      prev.map((a) =>
                        a.sessionId === s.id && a.kind === 'post_turn' && a.persistentWarning
                          ? { ...a, dismissed: true }
                          : a,
                      ),
                    )
                  }
                />
              )}
              {panel === 'canonTimeline' && (
                <CanonTimelineSheet
                  session={s}
                  profiles={profiles}
                  profileStore={app.profileStore}
                  onRunAiChronicler={handleRunAiChronicler}
                  onSaveSession={onSaveSession}
                  onDirtyChange={reportDirty}
                />
              )}
              {panel === 'recap' && <RecapSheet {...recordProps} allowPolish={!!assistance?.recap} jump={jump} />}
              {panel === 'logs' && <LogSheet store={requestLogStore} id={s.id} />}
              {panel === 'suggestions' && (
                <Assist
                  {...recordProps}
                  onCancel={close}
                  choices={(items) => {
                    setPendingAppendChoice(null);
                    setAI(items);
                    setExpanded(true);
                    close();
                  }}
                />
              )}
              {panel === 'cast' && (
                <CastStudio
                  suggest={!!assistance?.people}
                  hasModel={hasChatModel}
                  onRunAiReview={handleRunAiCastReview}
                  session={s}
                  editId={castId}
                  getPortrait={getPortrait}
                  save={onSaveSession}
                  onPortrait={(castId) => cinema({ kind: 'portrait', castId })}
                  onOpenCodex={(id) => openCodex(id)}
                  onDirtyChange={reportDirty}
                />
              )}
              {studio}
              {panel === 'session' && (
                <StageVars
                  key={s.id}
                  onDirtyChange={reportDirty}
                  activeSession={s}
                  onSaveSession={onSaveSession}
                />
              )}
              {panel === 'bank' && (
                <StageBank
                  key={s.id}
                  onDirtyChange={reportDirty}
                  s={s}
                  app={app}
                  docs={docs}
                  refresh={async () => { await loadDocs(); }}
                />
              )}
              {(panel === 'visual' || panel === 'mode') && (
                <StagePreferences
                  s={s}
                  panel={panel}
                  app={app}
                  showFloatingBookmark={showFloatingBookmark}
                  onToggleFloatingBookmark={handleToggleFloatingBookmark}
                  theaterTypography={theaterTypography}
                  onChangeTypography={handleChangeTypography}
                  onRunAiSpeakerAttribution={handleRunAiSpeakerAttributionAll}
                  onPreviewFateDice={
                    panel === 'mode'
                      ? () => {
                          setPanel(null);
                          setDiceModal({ mode: 'interactive', previewOnly: true });
                        }
                      : undefined
                  }
                />
              )}
              {panel === 'tools' && selectedTurn && selected != null && (() => {
                const selectedIsOpening = isOpeningTurn(selectedTurn, selected);
                const selectedActNum = getNarrativeActNumber(s.messages, selected);
                const forkLabel = selectedIsOpening
                  ? '从序幕分叉'
                  : selectedActNum !== null
                    ? `从第 ${selectedActNum} 幕分叉`
                    : '从此处分叉（你的行动）';
                const deleteConfirmLabel = selectedIsOpening
                  ? '删除序幕？'
                  : selectedActNum !== null
                    ? `删除第 ${selectedActNum} 幕及该幕候选和记忆？`
                    : '删除这条行动记录？';
                  return (
                <div className="st-tools">
                  <CopyButton
                    value={visibleText(getDisplayText(selectedTurn))}
                    label="复制正文"
                    testId="btn-copy-turn"
                  />
                  <button
                    data-testid="btn-speak-turn"
                    onClick={() => {
                      handleSpeakTurn(
                        selectedTurn.id,
                        visibleText(getDisplayText(selectedTurn)),
                        selectedTurn.speakerCastId,
                        selectedTurn.name,
                      );
                      close();
                    }}
                  >
                    {speakingTurnId === selectedTurn.id ? '停读' : '朗读'}
                  </button>
                  <button
                    data-testid="btn-toggle-hide-turn"
                    disabled={savingTurn}
                    onClick={() => {
                      const nextHidden = !selectedTurn.hiddenFromAi;
                      const nextMessages = s.messages.map((m, idx) =>
                        idx === selected ? { ...m, hiddenFromAi: nextHidden } : m,
                      );
                      void onSaveSession({ ...s, messages: nextMessages }, s).then(() => {
                        tactile.toggle(nextHidden);
                        setStatusLine(
                          nextHidden
                            ? '已对 AI 隐藏该楼层（正文保留可见，不参与后续上下文与世界书扫描）'
                            : '已恢复将该楼层发送给 AI',
                        );
                        close();
                      });
                    }}
                  >
                    {selectedTurn.hiddenFromAi ? '恢复发送给 AI' : '对 AI 隐藏此楼层'}
                  </button>
                  <button data-testid="btn-fork-turn" disabled={migrating} onClick={() => void fork(selected)}>
                    {forkLabel}
                  </button>
                  {selectedTurn.role === 'assistant' && !s.pureTavernMode && (
                    <button
                      data-testid="btn-analyze-turn"
                      disabled={request.busy || savingTurn}
                      onClick={() => {
                        close();
                        showToast('正在整理本幕…', 'default', 2200);
                        void handleAnalyzeTurn(selectedTurn.id)
                          .then((msg) => {
                            showToast(msg, msg.includes('冲突') ? 'warning' : 'success', 3400);
                          })
                          .catch(() => {
                            showToast('幕后整理未完成，正文不受影响', 'warning', 3200);
                          });
                      }}
                    >
                      整理本幕（人物/场记/说话人）
                    </button>
                  )}
                  <button
                    data-testid="btn-edit-turn"
                    onClick={() => {
                      setEditing(selectedTurn.content);
                      go('edit');
                    }}
                  >
                    编辑
                  </button>
                  {confirmDeleteTurn ? (
                    <div className="st-notice" role="alertdialog" aria-label="确认删除本幕">
                      <p>{deleteConfirmLabel}</p>
                      <div className="st-row">
                        <button
                          type="button"
                          className="ub-btn ub-btn-ghost"
                          disabled={savingTurn}
                          onClick={() => setConfirmDeleteTurn(false)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="ub-btn st-danger"
                          disabled={savingTurn}
                          data-testid="btn-confirm-delete-turn"
                          onClick={() => void saveTurn({ delete: true })}
                        >
                          {savingTurn ? '删除中…' : '确认删除'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="st-danger"
                      disabled={savingTurn}
                      data-testid="btn-delete-turn"
                      onClick={() => setConfirmDeleteTurn(true)}
                    >
                      删除
                    </button>
                  )}
                </div>
                );
              })()}
              {panel === 'edit' && selectedTurn && (
                <div className="st-stack">
                  <textarea
                    readOnly={savingTurn}
                    aria-label="本幕正文"
                    className="ub-textarea st-edit"
                    value={editing}
                    onChange={(e) => {
                      setEditing(e.target.value);
                      dirty.current = e.target.value !== selectedTurn.content;
                    }}
                  />
                  <button
                    className="ub-btn ub-btn-primary"
                    disabled={savingTurn}
                    onClick={() => void saveTurn({ edit: editing })}
                  >
                    {savingTurn ? '保存中…' : '保存修改'}
                  </button>
                </div>
              )}
            </>
          )}
          {saveProblem && <p role="alert">{saveProblem}</p>}
        </StageSheet>
      )}
      {diceModal && s && (
        <FateDiceStage
          mode={diceModal.mode}
          outcome={
            diceModal.mode === 'auto'
              ? diceModal.outcome
              : (queuedForSession ?? s.lastFateOutcome ?? null)
          }
          previewOnly={diceModal.mode === 'interactive' ? diceModal.previewOnly : false}
          onRollRequest={() =>
            rollInlineFateOutcome({
              config: s.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG,
              momentum: s.fateMomentum ?? createInitialFateMomentum(),
              actionText: draft.trim() || '于此幕试探眼前局势',
              protagonistProfile: s.protagonistProfile,
            })
          }
          onCommitOutcome={(rolled) => {
            setQueuedFate({ sessionId: s.id, outcome: rolled });
            const glow = resolveCausalGlow(rolled.quadrant, tokens.colorScheme === 'dark');
            showToast(
              `已手掷因果：${glow.title}（${formatRollDelta(rolled.rollDelta)}），下一幕生效`,
              'success',
              3200,
            );
            pulseFateBadge();
          }}
          onClose={() => {
            if (diceModal.mode === 'auto') pulseFateBadge();
            setDiceModal(null);
          }}
        />
      )}
      {!inLobby &&
        activeScriptsForHost.length > 0 &&
        scriptFloatingUi.hasVisibleUi &&
        !scriptFloatingUi.isOverlayOpen && (
          <button
            type="button"
            className="ub-script-floating-orb"
            data-testid="btn-script-floating-panel"
            aria-label={scriptFloatingUi.label || '悬浮球'}
            title={scriptFloatingUi.label || '悬浮球'}
            style={{
              top: `clamp(72px, ${Math.round(orbPos.ratioY * 100)}vh, calc(100vh - 180px))`,
              left: orbPos.side === 'left' ? '14px' : 'auto',
              right: orbPos.side === 'right' ? '14px' : 'auto',
            }}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              orbDragRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startRatioY: orbPos.ratioY,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const drag = orbDragRef.current;
              if (!drag || drag.pointerId !== e.pointerId) return;
              const dx = e.clientX - drag.startX;
              const dy = e.clientY - drag.startY;
              if (!drag.moved && Math.hypot(dx, dy) < 6) return;
              drag.moved = true;
              e.currentTarget.classList.add('is-dragging');
              const vh = Math.max(window.innerHeight || 800, 320);
              const nextRatio = Math.min(0.78, Math.max(0.14, drag.startRatioY + dy / vh));
              const nextSide = e.clientX < (window.innerWidth || 390) / 2 ? 'left' : 'right';
              setOrbPos({ side: nextSide, ratioY: nextRatio });
            }}
            onPointerUp={(e) => {
              const drag = orbDragRef.current;
              if (!drag || drag.pointerId !== e.pointerId) return;
              e.currentTarget.classList.remove('is-dragging');
              orbDragRef.current = null;
              if (drag.moved) {
                orbSuppressClickRef.current = Date.now() + 300;
              }
            }}
            onPointerCancel={(e) => {
              e.currentTarget.classList.remove('is-dragging');
              orbDragRef.current = null;
            }}
            onClick={() => {
              if (Date.now() < orbSuppressClickRef.current) return;
              tactile.select();
              scriptHostRef.current?.openModal(scriptFloatingUi.label || '悬浮球');
            }}
          >
            {scriptFloatingUi.avatarUrl && !orbAvatarFailed ? (
              <img
                src={scriptFloatingUi.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setOrbAvatarFailed(true)}
              />
            ) : (
              <span className="ub-script-floating-orb-glyph" aria-hidden="true">
                ✦
              </span>
            )}
          </button>
        )}
      {activeScriptsForHost.length > 0 && (
        <TavernScriptHost
          ref={scriptHostRef}
          scripts={activeScriptsForHost}
          sessionVars={s?.localVars ?? {}}
          sessionId={s?.id ?? ''}
          chatMessages={s?.messages ?? []}
          charName={card?.name || s?.characterName || '叙事者'}
          userName={s?.userName || '你'}
          presetName={activeGlobalPreset?.name ?? '默认预设'}
          activePresetRaw={activePresetFields}
          extensionSettings={app.tavernExtensionSettings}
          virtualStorage={app.tavernVirtualStorage}
          allowExternalCdn={effectiveXiaobaiPrefs.allowExternalCdn}
          http={app.runtime.http}
          hostBridge={hostBridge}
          onScriptLog={app.onAppendRuntimeLog}
          onFloatingUiChange={setScriptFloatingUi}
        />
      )}
      {wizardOpen && app.onStartTheaterFromWizard && (
        <StoryLaunchWizard
          runtime={app.runtime}
          bookStore={app.bookStore}
          books={app.books}
          coverUrlMap={coverUrlMap}
          workspace={app.workspace}
          profileStore={app.profileStore}
          requestLogStore={app.requestLogStore}
          profiles={profiles}
          activePreset={activeGlobalPreset}
          onBooksChanged={app.onBooksChanged}
          onReloadWorldBooks={app.onReloadWorldBooks}
          onQuickStartBook={app.onStartTheaterFromBook}
          onOpenModelConfig={() => {
            setWizardOpen(false);
            app.onGoSettings();
          }}
          onLaunchSession={async (launch) => {
            const created = await app.onStartTheaterFromWizard!(launch);
            const firstMsg = created.messages[0];
            if (launch.streamAiOpening?.enabled && firstMsg) {
              void startTheaterAiOpeningStream({
                sessionId: created.id,
                turnId: firstMsg.id,
                presetName: launch.streamAiOpening.presetName ?? activeGlobalPreset?.name,
                presetStyleReference: launch.streamAiOpening.presetStyleReference,
                offlineFallback: firstMsg.content,
                bookTitle: launch.handoff?.bookTitle ?? launch.book?.title ?? '原创穿书世界',
                chapterTitle: launch.handoff?.chapterTitle ?? launch.book?.progress.chapterTitle ?? '第一幕',
                excerpt: launch.handoff?.excerpt ?? '',
                profile: launch.profile,
                worldSummary: launch.worldSummary,
              });
              return created;
            }
            const curtainOn = (app.tavernCompat?.openingCurtainEnabled ?? true) !== false;
            const reduced =
              typeof window !== 'undefined' &&
              (document.documentElement.dataset.reducedMotion === 'true' ||
                document.documentElement.dataset.perfTier === 'lite' ||
                window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
            if (curtainOn && !reduced) {
              setCurtainInfo({
                title: created.title,
                subtitle: launch.handoff?.chapterTitle || launch.book?.title || '原创穿书世界',
                protagonistName: launch.profile.name,
              });
            }
            return created;
          }}
          onClose={() => setWizardOpen(false)}
        />
      )}
      {curtainInfo && (
        <OpeningCurtainOverlay
          title={curtainInfo.title}
          subtitle={curtainInfo.subtitle}
          protagonistName={curtainInfo.protagonistName}
          onDone={() => setCurtainInfo(null)}
        />
      )}
    </div>
  );
}
