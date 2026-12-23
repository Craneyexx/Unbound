import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { chatProfiles, type AssistanceSettings, type ModelProfile, type ModelProfileStore } from '@core/ai/modelProfiles.js';
import type { BookRecord, BookStore } from '@core/books/bookStore.js';
import { splitNarrationPhrases } from '@core/books/readerExtras.js';
import type { AppRuntimePorts } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import type { WorkshopChange } from '@ui/tavern/Workshop.js';
import { forkSessionAtTurn } from '@core/theater/branchGraph.js';
import { INTERACTION_MODE_META } from '@core/theater/castDossier.js';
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
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { changeTurn, visibleText } from '@core/theater/stageActions.js';
import { useTheme } from '@app/ThemeProvider.js';
import {
  resolveStoryWorldPalette,
  STORY_READING_DENSITY_META,
} from '@core/theater/storyVisualTheme.js';
import type { CastPresence } from '@core/theater/castDossier.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { bytesToDataUrl } from '@ui/utils/imageCompress.js';
import { StageMenu, StageSheet, sections, Icon, type Panel } from './StageUI.js';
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
import { CharacterDeckOverlay } from './CharacterDeckOverlay.js';
import { CinemaStudio, type CinemaTarget } from './CinemaStudio.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { suggestPeople } from '@core/theater/peopleSuggestions.js';
import {
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  rollInlineFateOutcome,
  type FateRollOutcome,
} from '@core/theater/fateDice.js';
import { formatRollDelta, resolveCausalGlow } from '@core/theater/fateDiceVisual.js';
import { FateDiceStage } from './fateDice/FateDiceStage.js';
import { useNarration, useStageDraft, type UnsavedTurn } from './useNarration.js';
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
  onSelectSession: (id: string) => void;
  onSaveSession: (session: TheaterSession, base?: TheaterSession) => Promise<void>;
  recovery?: UnsavedTurn;
  rememberTurn: (id: string, turn: UnsavedTurn | null) => void;
  onDeleteSession: (id: string) => Promise<void>;
  onCreateFreeSession: (opening?: { draft: string; send: boolean }) => Promise<TheaterSession>;
  onSaveGlobalVars: (vars: Record<string, string>) => Promise<void>;
  onReloadWorkspace: () => Promise<void>;
  onReloadWorldBooks?: () => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  onGoSettings: () => void;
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
  const s = activeSession;
  const { tokens } = useTheme();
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
  const [panel, setPanel] = useState<Panel | null>(null);
  const [deck, setDeck] = useState(false);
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
  const speakTurnEpochRef = useRef(0);
  const speakTurnUttRef = useRef<SpeechSynthesisUtterance | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const pinnedRef = useRef(true);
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
  const { draft, ready, setDraft, clearSubmitted } = useStageDraft(app, s, setStatusLine);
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
  const request = useNarration(app, s, () => documents.current ?? loadDocs(), setStatusLine);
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
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore platform cancel quirks
      }
    }
    setSpeakingTurnId(null);
  }, []);

  const handleSpeakTurn = useCallback(
    (turnId: string, content: string) => {
      if (speakingTurnId === turnId) {
        stopTurnSpeech();
        return;
      }
      stopTurnSpeech();
      const phrases = splitNarrationPhrases(content, 0);
      if (phrases.length === 0) return;

      const epoch = speakTurnEpochRef.current;
      setSpeakingTurnId(turnId);

      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        typeof SpeechSynthesisUtterance === 'undefined'
      ) {
        setSpeakingTurnId(null);
        setStatusLine('当前环境暂不支持语音播报');
        return;
      }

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
    },
    [speakingTurnId, stopTurnSpeech],
  );

  useEffect(() => {
    return () => stopTurnSpeech();
  }, [activeSession?.id, stopTurnSpeech]);

  const card = app.cards.find((c) => c.id === s?.characterCardId);
  const regexScripts = useMemo(
    () => [...app.regexScripts, ...(card?.embeddedRegexScripts ?? [])],
    [app.regexScripts, card],
  );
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
  const choices = useMemo(
    () =>
      aiChoices ??
      buildLocalActionSuggestions({
        canon: s?.canon,
        characterName: card?.name || s?.characterName || '叙事者',
        messages: s?.messages ?? [],
      }),
    [aiChoices, s?.messages, s?.canon, s?.characterName, card?.name],
  );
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
  const follow = useCallback(() => {
    const el = stageRef.current;
    if (el && pinnedRef.current) {
      autoFollowingRef.current = true;
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => {
        autoFollowingRef.current = false;
      });
    }
  }, []);
  const jumpToEnd = () => {
    pinnedRef.current = true;
    setPinnedToBottom(true);
    setHeaderHidden(false);
    follow();
  };
  const handleScroll = () => {
    const el = stageRef.current;
    if (!el || autoFollowingRef.current) return;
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
    jumpToEnd();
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
  useLayoutEffect(follow, [follow, s?.messages, request.pending, expanded]);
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
  const send = () => {
    if (!ready || request.busy || migrating || !draft.trim()) return;
    setPendingAppendChoice(null);
    const preRolledOutcome =
      s && queuedFate && queuedFate.sessionId === s.id ? queuedFate.outcome : null;
    if (preRolledOutcome) setQueuedFate(null);
    void request.generate({
      text: draft,
      onSaved: clearSubmitted,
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
    cinema:
      target.kind === 'portrait'
        ? '定妆室'
        : target.kind === 'retake'
          ? '重拍此镜'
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
        profiles={profiles}
        profileStore={app.profileStore}
        http={app.runtime.http}
        shots={shots}
        onRefresh={refresh}
        onTarget={cinema}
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
  const pendingPeopleCount = useMemo(() => {
    if (!s || !assistance?.people || s.pureTavernMode || s.enableCast === false) return 0;
    const ignored = new Set(s.ignoredPeople ?? []);
    return suggestPeople(s).filter((p) => !ignored.has(p.id)).length;
  }, [assistance?.people, s]);
  const pendingMemoryCount = useMemo(() => {
    if (!s || s.pureTavernMode || s.enableMemoryLedger === false) return 0;
    return Object.values(s.memoryLedger?.turns ?? {}).filter((r) => r.status === 'pending').length;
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
  const isHeaderAutoHidden = headerHidden && !panel && !deck && !diceModal && !request.busy;
  return (
    <div
      className="ub-theater-page"
      style={style}
      data-world-motif={worldPalette?.motif ?? 'plain'}
      data-header-hidden={isHeaderAutoHidden ? 'true' : 'false'}
    >
      <header
        className={'ub-theater-header' + (isHeaderAutoHidden ? ' is-auto-hidden' : '')}
        data-testid="theater-header"
        onFocus={() => setHeaderHidden(false)}
      >
        <div className="st-top">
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
            className="st-icon st-hand"
            aria-label={pendingPeopleCount ? `手牌（${pendingPeopleCount} 条待确认人物建议）` : '手牌'}
            disabled={request.busy || migrating || !ready}
            data-testid="btn-open-character-deck"
            onClick={() => (s?.castDossiers?.length && !pendingPeopleCount ? setDeck(true) : go('cast'))}
          >
            <Icon name="deck" size={21} />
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
              pendingMemoryCount || pendingPeopleCount
                ? `舞台菜单（${pendingMemoryCount + pendingPeopleCount} 项待核对）`
                : '舞台菜单'
            }
            title="舞台菜单"
            disabled={request.busy || migrating || !ready}
            data-testid="btn-open-theater-drawer"
            onClick={() => go('menu')}
          >
            <Icon name="menu" size={22} />
            {(pendingMemoryCount > 0 || pendingPeopleCount > 0) && (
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
      <div className="st-reading">
        <div
          className="ub-theater-scroll"
          data-testid="theater-stage"
          ref={stageRef}
          onScroll={handleScroll}
        >
          <div
            ref={paper}
            className={'st-paper' + (folioFlipping ? ' is-folio-flip' : '')}
            data-folio-turn={folioTurnKey}
          >
            {!rows.length && !request.pending && (
              <div className="st-opening" data-testid="theater-opening-folio">
                <div className="st-opening-crest" aria-hidden="true">
                  <svg width="52" height="52" viewBox="0 0 52 52" fill="none">
                    <path
                      d="M11 9.5h23.5c3 0 5.5 2.5 5.5 5.5v27.5H16.5c-3 0-5.5-2.5-5.5-5.5V9.5Z"
                      stroke="currentColor"
                      strokeWidth="1.35"
                    />
                    <path
                      d="M16 9.5v33"
                      stroke="currentColor"
                      strokeWidth="1.1"
                      opacity="0.48"
                    />
                    <path
                      d="M28.5 9.5v13l3.2-2.4 3.3 2.4v-13"
                      fill="var(--ub-seal-accent)"
                      opacity="0.9"
                    />
                  </svg>
                </div>
                <span className="st-opening-rule" aria-hidden="true" />
                <h2>这一幕，等你落笔</h2>
                <p>写下第一句台词，或从行动建议里选一个开场。</p>
                <div className="st-row st-opening-actions">
                  <button
                    disabled={migrating || request.busy || !ready}
                    className="ub-btn ub-btn-primary ub-btn-pill"
                    onClick={() => {
                      tactile.tap();
                      if (s) go('cast');
                      else void create();
                    }}
                  >
                    {s ? '添加人物' : '新建故事'}
                  </button>
                  <button
                    disabled={migrating || request.busy}
                    className="ub-btn ub-btn-ghost"
                    onClick={() => {
                      tactile.tap();
                      go('branches');
                    }}
                  >
                    导入聊天记录
                  </button>
                </div>
              </div>
            )}
            {s && (
              <StageTranscript
                s={s}
                card={card}
                globalVars={app.globalVars}
                regexScripts={regexScripts}
                cinemaStore={cinemaStore}
                shotsByTurn={shotsByTurn}
                pending={request.pending}
                busy={request.busy}
                cinema={onCinema}
                onCommand={onCommand}
                suggest={suggest}
                setVar={setVar}
              />
            )}
          </div>
        </div>
        <div className="st-status" data-testid="theater-status" role="status">
          {statusLine && <span>{statusLine}</span>}
          {speakingTurnId && (
            <button
              type="button"
              className="st-text"
              data-testid="btn-stop-turn-speech"
              onClick={stopTurnSpeech}
            >
              停止朗读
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
        abortGeneration={request.abort}
        onSend={send}
        onGoSettings={settings}
        enabledProfileCount={chatProfiles(profiles).length}
        ai={!!aiChoices}
        onAi={() => go('suggestions')}
        onLocal={clearChoices}
        toggle={() => setExpanded(!expanded)}
      />

      {s && deck && (
        <CharacterDeckOverlay
          session={s}
          getPortrait={getPortrait}
          onClose={() => setDeck(false)}
          onSelectSpeaker={(id) => void saveInline({ ...s, activeSpeakerCastId: id })}
          onUpdatePresence={handleDeckPresenceChange}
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
              : panel === 'menu' || panel === 'tools' || panel === 'edit'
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
          {panel === 'menu' && (
            <StageMenu
              session={s}
              onNew={() => void create()}
              onOpen={go}
              badges={{ cast: pendingPeopleCount, memory: pendingMemoryCount }}
            />
          )}
          {panel === 'branches' && (
            <Branches
              key={s?.id}
              s={s}
              sessions={sessions}
              save={onSaveSession}
              select={select}
              create={() => void create()}
              remove={async (id) => {
                await app.onDeleteSession(id);
                await requestLogStore.clearLogs(id);
                setPanel(null);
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
          {s && recordProps && (
            <>
              {panel === 'memory' && <MemorySheet {...recordProps} />}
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
                  session={s}
                  editId={castId}
                  getPortrait={getPortrait}
                  save={onSaveSession}
                  onPortrait={(castId) => cinema({ kind: 'portrait', castId })}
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
              {panel === 'tools' && selectedTurn && selected != null && (
                <div className="st-tools">
                  <CopyButton
                    value={visibleText(getDisplayText(selectedTurn))}
                    label="复制正文"
                    testId="btn-copy-turn"
                  />
                  <button
                    data-testid="btn-speak-turn"
                    onClick={() => {
                      handleSpeakTurn(selectedTurn.id, visibleText(getDisplayText(selectedTurn)));
                      close();
                    }}
                  >
                    {speakingTurnId === selectedTurn.id ? '停读' : '朗读'}
                  </button>
                  <button data-testid="btn-fork-turn" disabled={migrating} onClick={() => void fork(selected)}>
                    从第 {selected + 1} 幕分叉
                  </button>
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
                      <p>删除第 {selected + 1} 幕及该幕候选和记忆？</p>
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
              )}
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
            })
          }
          onCommitOutcome={(rolled) => {
            setQueuedFate({ sessionId: s.id, outcome: rolled });
            const glow = resolveCausalGlow(rolled.quadrant, tokens.colorScheme === 'dark');
            setStatusLine(
              `已手掷因果：${glow.title}（偏折 ${formatRollDelta(rolled.rollDelta)}），将于下一幕续写生效。`,
            );
            pulseFateBadge();
          }}
          onClose={() => {
            if (diceModal.mode === 'auto') pulseFateBadge();
            setDiceModal(null);
          }}
        />
      )}
    </div>
  );
}
