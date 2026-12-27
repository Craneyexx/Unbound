import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getRuntimePorts } from '@adapters/runtime.js';
import { ModelProfileStore, type ModelProfile } from '@core/ai/modelProfiles.js';
import { BookStore, type BookRecord, type CanonHandoff } from '@core/books/bookStore.js';
import { shelfOpening } from '@ui/tavern/readCanon.js';
import { UserFontStore } from '@core/books/readerExtras.js';
import { BookBookmarkStore } from '@core/books/readerSearchBookmarks.js';
import { ReadingTimeStore } from '@core/books/readingTimeLedger.js';
import { BUILTIN_THEMES, BUILTIN_THEME_ORDER } from '@core/theme/tokens.js';
import type { AppRuntimePorts } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import {
  TavernPluginStore,
  type InstalledTavernPlugin,
} from '@core/tavern/pluginImporter.js';
import { DEFAULT_UNBOUND_PRESET, type TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import {
  DEFAULT_XIAOBAI_RUNTIME_PREFS,
  ScheduledTaskStore,
  type ScheduledTaskRunLog,
  type XiaobaiRuntimePrefs,
  type XiaobaiScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import type { TavernRuntimeLogEntry } from '@core/tavern/tavernHostRuntime.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import { TavernWorkspaceStore, type TheaterSession } from '@core/theater/sessionStore.js';
import { formatPersonaPromptText, PersonaStore } from '@core/theater/personaStore.js';
import { CinemaGalleryStore } from '@core/theater/cinemaDirector.js';
import {
  AppPreferencesStore,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
  toSessionCinemaConfig,
  type TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import { DEFAULT_FATE_DICE_CONFIG } from '@core/theater/fateDice.js';
import {
  buildOpeningCompanionDossier,
  composeOfflineOpeningProse,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import { DataBankStore } from '@core/theater/dataBankAndRecap.js';
import { createInitialProgressionState } from '@core/theater/progressionEngine.js';
import { resolveEffectiveWorldGenre } from '@core/theater/progressionEngine.js';
import { isTauriRuntime } from '@adapters/tauri/detect.js';
import { onLanSyncRemoteUpdated } from '@adapters/tauri/tauriLanSync.js';
import { RequestLogStore } from '@core/theater/requestLog.js';
import { SyncSessionController } from '@core/sync/syncConfigStore.js';
import type { UnsavedTurn } from '@ui/theater/useNarration.js';
import { BookshelfView } from '@ui/bookshelf/BookshelfView.js';
import { UnboundMark } from '@ui/components/UnboundMark.js';
import { ToastProvider, useSlidingIndicator } from '@ui/components/primitives/index.js';
import { FeedbackProvider, tactile } from '@ui/feedback/tactileFeedback.js';
import { BookReaderView } from '@ui/reader/BookReaderView.js';

import type { WorkbenchArtifactId } from '@core/tavern/workbench3dLogic.js';
import type {
  WorkshopResource,
  WorkshopChange,
  WorkshopNavigationTarget,
} from '@ui/tavern/Workshop.js';
import { ThemeProvider, useTheme } from './ThemeProvider.js';

const SettingsView = React.lazy(async () => ({
  default: (await import('@ui/settings/SettingsView.js')).SettingsView,
}));

const TavernHubView = React.lazy(async () => ({
  default: (await import('@ui/tavern/TavernHubView.js')).TavernHubView,
}));

const TheaterView = React.lazy(async () => ({
  default: (await import('@ui/theater/TheaterView.js')).TheaterView,
}));

const stageOpening = <p role="status" className="ub-muted" style={{ margin: 'auto' }}>正在打开剧场…</p>;

type TabId = 'bookshelf' | 'theater' | 'tavern' | 'settings';

function useIsDesktopRail(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(min-width: 900px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 900px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return isDesktop;
}

const AppShell: React.FC<{ runtime: AppRuntimePorts }> = ({ runtime }) => {
  const [tab, setTab] = useState<TabId>('bookshelf');
  const navigation = useRef(0);
  React.useLayoutEffect(() => { navigation.current++; }, [tab]);
  const [readingBook, setReadingBook] = useState<BookRecord | null>(null);
  const [shelfJustSettled, setShelfJustSettled] = useState(false);
  const settleTimerRef = useRef<number | null>(null);
  const { presetId, setPresetId, tokens } = useTheme();
  const isDesktop = useIsDesktopRail();

  const bookStore = useMemo(
    () => new BookStore(runtime.storage, runtime.files),
    [runtime.files, runtime.storage],
  );
  const bookmarkStore = useMemo(
    () => new BookBookmarkStore(runtime.storage),
    [runtime.storage],
  );
  const userFontStore = useMemo(
    () => new UserFontStore(runtime.storage, runtime.files),
    [runtime.files, runtime.storage],
  );
  const readingTimeStore = useMemo(
    () => new ReadingTimeStore(runtime.storage),
    [runtime.storage],
  );
  const workspace = useMemo(
    () => new TavernWorkspaceStore(runtime.storage, runtime.files),
    [runtime.storage, runtime.files],
  );
  const profileStore = useMemo(
    () => new ModelProfileStore(runtime.storage, runtime.vault),
    [runtime.storage, runtime.vault],
  );
  const cinemaStore = useMemo(
    () => new CinemaGalleryStore(runtime.storage, runtime.files),
    [runtime.files, runtime.storage],
  );
  const appPreferencesStore = useMemo(
    () => new AppPreferencesStore(runtime.storage),
    [runtime.storage],
  );
  const dataBankStore = useMemo(
    () => new DataBankStore(runtime.storage, runtime.files),
    [runtime.storage, runtime.files],
  );
  const requestLogStore = useMemo(
    () => new RequestLogStore(runtime.storage),
    [runtime.storage],
  );
  const pluginStore = useMemo(
    () => new TavernPluginStore(runtime.storage, runtime.files),
    [runtime.files, runtime.storage],
  );
  const scheduledTaskStore = useMemo(
    () => new ScheduledTaskStore(runtime.storage),
    [runtime.storage],
  );
  const syncController = useMemo(
    () =>
      runtime.syncTracker
        ? new SyncSessionController(
            runtime.syncTracker,
            runtime.files,
            runtime.http,
            runtime.vault,
          )
        : undefined,
    [runtime.files, runtime.http, runtime.syncTracker, runtime.vault],
  );

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [stageReady, setStageReady] = useState<'loading' | 'ready' | 'error'>('loading');
  const [theaterBusy, setTheaterBusy] = useState(false);
  const [theaterImmersive, setTheaterImmersive] = useState(false);
  const [theaterInLobby, setTheaterInLobby] = useState(false);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<TabId | null>(null);
  const [workshopTarget, setWorkshopTarget] = useState<WorkshopNavigationTarget | null>(null);
  const workshopNavNonceRef = useRef(0);
  const [sessions, setSessions] = useState<TheaterSession[]>([]);
  // Keep a reply in RAM if storage rejects the first write, including a tab
  // switch while the native write is in flight. Never retry a model call here.
  const [recoveries, setRecoveries] = useState(() => new Map<string, UnsavedTurn>());
  const rememberTurn = useCallback((id: string, turn: UnsavedTurn | null) => {
    setRecoveries((old) => {
      const next = new Map(old);
      if (turn) next.set(id, turn);
      else next.delete(id);
      return next;
    });
  }, []);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [presets, setPresets] = useState<TavernPreset[]>([DEFAULT_UNBOUND_PRESET]);
  const [cards, setCards] = useState<TavernCharacterCard[]>([]);
  const [worldBooks, setWorldBooks] = useState<TavernWorldBook[]>([]);
  const [regexScripts, setRegexScripts] = useState<TavernRegexScript[]>([]);
  const [quickReplySets, setQuickReplySets] = useState<QuickReplySet[]>([]);
  const [globalVars, setGlobalVars] = useState<Record<string, string>>({});
  const [installedPlugins, setInstalledPlugins] = useState<InstalledTavernPlugin[]>([]);
  const [tavernExtensionSettings, setTavernExtensionSettings] = useState<Record<string, unknown>>({});
  const [tavernVirtualStorage, setTavernVirtualStorage] = useState<Record<string, string>>({});
  const [customTasks, setCustomTasks] = useState<XiaobaiScheduledTask[]>([]);
  const [xiaobaiPrefs, setXiaobaiPrefs] = useState<XiaobaiRuntimePrefs>(
    DEFAULT_XIAOBAI_RUNTIME_PREFS,
  );
  const xiaobaiPrefsRef = useRef<XiaobaiRuntimePrefs>(DEFAULT_XIAOBAI_RUNTIME_PREFS);
  const [runtimeLogs, setRuntimeLogs] = useState<TavernRuntimeLogEntry[]>([]);
  const [taskRunLogs, setTaskRunLogs] = useState<ScheduledTaskRunLog[]>([]);
  const [tavernCompat, setTavernCompat] = useState<TavernCompatPreferences>(
    DEFAULT_TAVERN_COMPAT_PREFERENCES,
  );
  const tavernCompatRef = useRef<TavernCompatPreferences>(DEFAULT_TAVERN_COMPAT_PREFERENCES);
  // Outlive the workshop tab. A committed change can still be missing from
  // React if reloading the collection failed or the reader navigated away.
  const [workshopChange, setWorkshopChange] = useState<WorkshopChange>();
  const [profiles, setProfiles] = useState<ModelProfile[]>([]);

  const handleUpdateTavernCompat = useCallback(
    async (patch: Partial<TavernCompatPreferences>): Promise<TavernCompatPreferences> => {
      const merged: TavernCompatPreferences = {
        ...tavernCompatRef.current,
        ...patch,
      };
      tavernCompatRef.current = merged;
      setTavernCompat(merged);
      const saved = await appPreferencesStore.saveTavernCompat(merged);
      tavernCompatRef.current = saved;
      setTavernCompat(saved);
      return saved;
    },
    [appPreferencesStore],
  );

  const handleSavePlugin = useCallback(
    async (plugin: InstalledTavernPlugin) => {
      const saved = await pluginStore.savePlugin(plugin);
      setInstalledPlugins((prev) => {
        const idx = prev.findIndex((p) => p.id === saved.id);
        if (idx === -1) return [...prev, saved];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
    },
    [pluginStore],
  );

  const handleDeletePlugin = useCallback(
    async (id: string) => {
      await pluginStore.deletePlugin(id);
      setInstalledPlugins((prev) => prev.filter((p) => p.id !== id));
    },
    [pluginStore],
  );

  const handleSaveTask = useCallback(
    async (task: XiaobaiScheduledTask) => {
      const saved = await scheduledTaskStore.saveTask(task);
      setCustomTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === saved.id);
        if (idx === -1) return [...prev, saved];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
    },
    [scheduledTaskStore],
  );

  const handleDeleteTask = useCallback(
    async (id: string) => {
      await scheduledTaskStore.deleteTask(id);
      setCustomTasks((prev) => prev.filter((t) => t.id !== id));
    },
    [scheduledTaskStore],
  );

  const handleSaveExtensionSettings = useCallback(
    async (next: Record<string, unknown>) => {
      setTavernExtensionSettings(next);
      await runtime.storage.put('settings', 'tavern_extension_settings_v1', next);
    },
    [runtime.storage],
  );

  const handleSaveVirtualStorage = useCallback(
    async (next: Record<string, string>) => {
      setTavernVirtualStorage(next);
      await runtime.storage.put('settings', 'tavern_virtual_storage_v1', next);
    },
    [runtime.storage],
  );

  const handleUpdateXiaobaiPrefs = useCallback(
    async (patch: Partial<XiaobaiRuntimePrefs>) => {
      const merged: XiaobaiRuntimePrefs = {
        ...xiaobaiPrefsRef.current,
        ...patch,
      };
      xiaobaiPrefsRef.current = merged;
      setXiaobaiPrefs(merged);
      const saved = await scheduledTaskStore.savePrefs(merged);
      xiaobaiPrefsRef.current = saved;
      setXiaobaiPrefs(saved);
    },
    [scheduledTaskStore],
  );

  const handleAppendRuntimeLog = useCallback(
    (entry: Omit<TavernRuntimeLogEntry, 'id' | 'createdAt'>) => {
      setRuntimeLogs((prev) => [
        {
          ...entry,
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: Date.now(),
        },
        ...prev,
      ].slice(0, 120));
    },
    [],
  );

  const handleClearRuntimeLogs = useCallback(() => {
    setRuntimeLogs([]);
  }, []);

  const handleAppendTaskRunLog = useCallback(
    (entry: Omit<ScheduledTaskRunLog, 'id' | 'createdAt'>) => {
      setTaskRunLogs((prev) => [
        {
          ...entry,
          id: `tlog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: Date.now(),
        },
        ...prev,
      ].slice(0, 80));
    },
    [],
  );

  const reloadBooks = useCallback(async () => {
    setBooks(await bookStore.listBooks());
  }, [bookStore]);

  const reloadProfiles = useCallback(async () => {
    setProfiles(await profileStore.listProfiles());
  }, [profileStore]);

  const refreshPart = useCallback(async (resource: WorkshopResource) => {
    switch (resource) {
      case 'card': setCards(await workspace.listCharacterCards()); break;
      case 'preset': setPresets(await workspace.listPresets()); break;
      case 'worldbook': setWorldBooks(await workspace.listWorldBooks()); break;
      case 'regex': setRegexScripts(await workspace.listRegexScripts()); break;
      case 'qr': setQuickReplySets(await workspace.listQuickReplySets()); break;
      case 'vars': setGlobalVars(await workspace.getGlobalVars()); break;
    }
  }, [workspace]);

  const retryWorkshopChange = useCallback(async () => {
    if (workshopChange?.phase !== 'stale') return false;
    setWorkshopChange({ ...workshopChange, phase: 'retrying' });
    try {
      await refreshPart(workshopChange.resource);
      setWorkshopChange(undefined);
      return true;
    } catch {
      setWorkshopChange(workshopChange);
      return false;
    }
  }, [workshopChange, refreshPart]);

  const reloadWorkspace = useCallback(async () => {
    const [sList, pList, cList, wbList, rxList, qrList, gVars, selected, compat, plugins, tasks, xbPrefs, extSettingsRec, vStorageRec] =
      await Promise.all([
        workspace.listSessions(),
        workspace.listPresets(),
        workspace.listCharacterCards(),
        workspace.listWorldBooks(),
        workspace.listRegexScripts(),
        workspace.listQuickReplySets(),
        workspace.getGlobalVars(),
        workspace.lastSelected(),
        appPreferencesStore.loadTavernCompat().catch(() => ({ ...DEFAULT_TAVERN_COMPAT_PREFERENCES })),
        pluginStore.listPlugins().catch(() => []),
        scheduledTaskStore.listTasks().catch(() => []),
        scheduledTaskStore.loadPrefs().catch(() => ({ ...DEFAULT_XIAOBAI_RUNTIME_PREFS, presetTaskOverrides: {} })),
        runtime.storage.get('settings', 'tavern_extension_settings_v1').catch(() => null),
        runtime.storage.get('settings', 'tavern_virtual_storage_v1').catch(() => null),
      ]);
    setSessions(sList);
    setPresets(pList);
    setCards(cList);
    setWorldBooks(wbList);
    setRegexScripts(rxList);
    setQuickReplySets(qrList);
    setGlobalVars(gVars);
    setInstalledPlugins(plugins);
    setCustomTasks(tasks);
    setTavernExtensionSettings(
      extSettingsRec?.payload && typeof extSettingsRec.payload === 'object' && !Array.isArray(extSettingsRec.payload)
        ? (extSettingsRec.payload as Record<string, unknown>)
        : {},
    );
    setTavernVirtualStorage(
      vStorageRec?.payload && typeof vStorageRec.payload === 'object' && !Array.isArray(vStorageRec.payload)
        ? (vStorageRec.payload as Record<string, string>)
        : {},
    );
    xiaobaiPrefsRef.current = xbPrefs;
    setXiaobaiPrefs(xbPrefs);
    tavernCompatRef.current = compat;
    setTavernCompat(compat);
    setActiveSessionId((prev) =>
      prev && sList.some((s) => s.id === prev)
        ? prev
        : (sList.find((s) => s.id === selected)?.id ?? sList[0]?.id ?? null),
    );
  }, [appPreferencesStore, pluginStore, runtime.storage, scheduledTaskStore, workspace]);

  const openWorkspace = useCallback(() => {
    setStageReady('loading');
    // Do not expose a blank composer while native storage is still restoring the last branch.
    void Promise.all([reloadWorkspace(), reloadProfiles()]).then(
      () => setStageReady('ready'),
      () => setStageReady('error'),
    );
  }, [reloadProfiles, reloadWorkspace]);
  useEffect(() => {
    openWorkspace();
    void reloadBooks();
  }, [reloadBooks, openWorkspace]);

  useEffect(() => {
    if (!syncController) return;
    syncController.scheduler.setOnPulledChanges(() => {
      void reloadWorkspace();
      void reloadProfiles();
      void reloadBooks();
    });
  }, [reloadBooks, reloadProfiles, reloadWorkspace, syncController]);

  useEffect(() => {
    if (!syncController) return;
    const timer = window.setTimeout(() => {
      syncController.scheduler.notifyForeground();
    }, 1500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncController.scheduler.notifyForeground();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    let unsubLan: (() => void) | null = null;
    if (isTauriRuntime()) {
      void onLanSyncRemoteUpdated(() => {
        syncController.scheduler.notifyLocalChange();
      }).then((fn) => {
        unsubLan = fn;
      });
    }
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubLan?.();
      syncController.dispose();
    };
  }, [syncController]);

  useEffect(() => {
    if (!activeSessionId) return;
    void workspace.selectSession(activeSessionId).catch(() => {
      window.alert('未能记住当前存档，下次打开可从存档列表选择。');
    });
  }, [activeSessionId, workspace]);

  const handleSaveSession = useCallback(
    async (session: TheaterSession, base?: TheaterSession) => {
      const saved = await workspace.saveSession(
        session,
        base ?? sessions.find((item) => item.id === session.id),
      );
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === saved.id);
        if (idx === -1) return [saved, ...prev];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
    },
    [workspace, sessions],
  );

  const handleDeleteSession = useCallback(
    async (id: string) => {
      rememberTurn(id, null);
      try {
        const surviving = sessions.filter((item) => item.id !== id);
        const referencedPaths = new Set<string>();
        for (const item of surviving) {
          for (const person of item.castDossiers ?? []) {
            if (person.portraitFilePath) referencedPaths.add(person.portraitFilePath);
          }
        }
        const allShots = await cinemaStore.listShots();
        for (const shot of allShots) {
          if (shot.sessionId !== id) continue;
          if (referencedPaths.has(shot.filePath)) {
            await runtime.storage.remove('cinema_shots', shot.id);
          } else {
            await cinemaStore.deleteShot(shot);
          }
        }
      } catch {
        // Non-fatal cleanup
      }
      try {
        const docs = await dataBankStore.listDocuments();
        for (const doc of docs) {
          if (doc.scope === 'session' && doc.sessionId === id) {
            await dataBankStore.deleteDocument(doc.id);
          }
        }
      } catch {
        // Non-fatal cleanup
      }
      await workspace.deleteSession(id);
      await reloadWorkspace();
    },
    [cinemaStore, dataBankStore, reloadWorkspace, rememberTurn, runtime.storage, sessions, workspace],
  );

  const readSessionDefaults = useCallback(async () => {
    const [cinemaDefaults, loadedCompat] = await Promise.all([
      appPreferencesStore.loadCinemaDefaults().catch(() => null),
      appPreferencesStore.loadTavernCompat().catch(() => tavernCompatRef.current),
    ]);
    const pureTavernMode = loadedCompat.defaultPureTavernMode;
    return {
      presetId: resolveGlobalPresetId(loadedCompat, presets),
      pureTavernMode,
      enableCanonRecall: loadedCompat.defaultCanonRecall,
      enableMemoryLedger: loadedCompat.defaultMemoryLedger,
      enableCast: loadedCompat.defaultCastDossier,
      fateDiceConfig: {
        ...DEFAULT_FATE_DICE_CONFIG,
        enabled: !pureTavernMode && loadedCompat.defaultFateDice,
        mode: loadedCompat.defaultFateMode,
        intensity: loadedCompat.defaultFateIntensity,
      },
      ...(cinemaDefaults ? { cinemaConfig: toSessionCinemaConfig(cinemaDefaults) } : {}),
    };
  }, [appPreferencesStore, presets]);

  const handleCreateFreeSession = useCallback(async (
    opening?: { draft: string; send: boolean; groupChatMode?: boolean },
  ): Promise<TheaterSession> => {
    const now = Date.now();
    const defaults = await readSessionDefaults();
    const defaultPersona = await new PersonaStore(runtime.storage).getDefaultPersona().catch(() => null);
    const isGroup = opening?.groupChatMode === true;
    const session: TheaterSession = {
      id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: isGroup
        ? `多角色群聊 · ${new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
        : `未完剧场 · ${new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      userName: defaultPersona?.name || '你',
      characterName: isGroup ? '群聊主持' : '叙事者',
      persona: defaultPersona ? formatPersonaPromptText(defaultPersona) : '',
      activePersonaId: defaultPersona?.id ?? null,
      characterCardId: null,
      worldBookPolicy: 'all',
      enabledWorldBookIds: [],
      canon: null,
      messages: [],
      localVars: {},
      ...defaults,
      ...(isGroup ? { groupChatMode: true, enableCast: true } : {}),
      createdAt: now,
      updatedAt: now,
    };
    if (opening?.draft) {
      if (opening.send) {
        session.messages.push({
          id: 'msg_' + now + '_user',
          role: 'user',
          name: session.userName,
          content: opening.draft,
          swipes: [opening.draft],
          swipeIndex: 0,
          createdAt: now,
        });
      } else {
        await workspace.writeDraft(session.id, opening.draft);
      }
    }
    // The initiating view owns selection and draft clearing. A late write can
    // finish after navigation, when neither action would still be appropriate.
    await handleSaveSession(session);
    return session;
  }, [handleSaveSession, presets, readSessionDefaults, workspace]);

  const handleStartTheaterFromBook = useCallback(
    async (handoff: CanonHandoff) => {
      const now = Date.now();
      const defaults = await readSessionDefaults();
      const openingText = [
        `【原著切入 · 《${handoff.bookTitle}》 · ${handoff.chapterTitle}】`,
        handoff.excerpt,
        '命运的书页在此停顿。你可以直接写下接下来的行动、插话或改写这一刻。',
      ].join('\n\n');

      const session: TheaterSession = {
        id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title: `《${handoff.bookTitle}》· ${handoff.chapterTitle}`,
        userName: '你',
        characterName: `《${handoff.bookTitle}》叙事者`,
        persona: '',
        characterCardId: null,
        worldBookPolicy: 'all',
        enabledWorldBookIds: [],
        canon: handoff,
        messages: [
          {
            id: `msg_${now}_opening`,
            role: 'assistant',
            name: `《${handoff.bookTitle}》`,
            content: openingText,
            swipes: [openingText],
            swipeIndex: 0,
            isOpening: true,
            createdAt: now,
          },
        ],
        localVars: {},
        ...defaults,
        createdAt: now,
        updatedAt: now,
      };
      await handleSaveSession(session);
      setActiveSessionId(session.id);
      setReadingBook(null);
      setTheaterInLobby(false);
      setTab('theater');
      void reloadBooks();
    },
    [handleSaveSession, presets, readSessionDefaults, reloadBooks],
  );

  const handleStartSessionWithCard = useCallback(
    async (card: TavernCharacterCard, greetingIndex: number, presetId?: string) => {
      const origin = navigation.current;
      const now = Date.now();
      const defaults = await readSessionDefaults();
      const defaultPersona = await new PersonaStore(runtime.storage).getDefaultPersona().catch(() => null);
      const activeUserName = defaultPersona?.name || '你';
      const activePersonaText = defaultPersona ? formatPersonaPromptText(defaultPersona) : '';
      const allGreetings = [card.firstMes, ...card.alternateGreetings].filter((g) => g.trim());
      const choice = allGreetings[greetingIndex] !== undefined ? greetingIndex : 0;
      const openingVariables = allGreetings.map(():Record<string,string> => ({}));
      const expandedGreetings = allGreetings.map((text, index) => {
        const preservedUserTokens: string[] = [];
        const shielded = text.replace(
          /<(options|choices|small)(?=\s|>)[^>]*>[\s\S]*?<\/\1\s*>/gi,
          (block) =>
            block.replace(/<user>|\{\{user\}\}/gi, (token) => {
              const marker = `__UB_OPT_USER_${now}_${index}_${preservedUserTokens.length}__`;
              preservedUserTokens.push(token);
              return marker;
            }),
        );
        const expanded = expandTavernMacros(shielded, {
          charName: card.name,
          userName: activeUserName,
          persona: activePersonaText,
          scenario: card.scenario,
          localVars: openingVariables[index],
          globalVars: { ...globalVars },
        });
        if (!preservedUserTokens.length) return expanded;
        return expanded.replace(
          new RegExp(`__UB_OPT_USER_${now}_${index}_(\\d+)__`, 'g'),
          (_m, idxStr: string) => preservedUserTokens[Number(idxStr)] ?? _m,
        );
      });
      const expandedGreeting = expandedGreetings[choice] ?? '';

      const chosenPresetId = presetId ?? defaults.presetId;
      if (presetId && presetId !== tavernCompatRef.current.activePresetId) {
        await handleUpdateTavernCompat({ activePresetId: presetId }).catch(() => {});
      }

      const session: TheaterSession = {
        id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title: `${card.name} · 剧场`,
        userName: activeUserName,
        characterName: card.name,
        persona: activePersonaText,
        activePersonaId: defaultPersona?.id ?? null,
        characterCardId: card.id,
        worldBookPolicy: 'all',
        enabledWorldBookIds: [],
        canon: null,
        messages: expandedGreetings.length
          ? [
              {
                id: `msg_${now}_greeting`,
                role: 'assistant',
                name: card.name,
                content: expandedGreeting,
                swipes: expandedGreetings,
                openingVariables,
                swipeIndex: choice,
                isOpening: true,
                createdAt: now,
              },
            ]
          : [],
        localVars: { ...openingVariables[choice] },
        ...defaults,
        presetId: chosenPresetId,
        createdAt: now,
        updatedAt: now,
      };

      await handleSaveSession(session);
      if (navigation.current !== origin) return;
      setActiveSessionId(session.id);
      setTheaterInLobby(false);
      setTab('theater');
    },
    [globalVars, handleSaveSession, handleUpdateTavernCompat, readSessionDefaults],
  );

  const handleStartTheaterFromWizard = useCallback(
    async (launch: {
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
    }): Promise<TheaterSession> => {
      const now = Date.now();
      const defaults = await readSessionDefaults();
      const bookTitle = launch.handoff?.bookTitle ?? launch.book?.title ?? '原创穿书世界';
      const chapterTitle = launch.handoff?.chapterTitle ?? launch.book?.progress.chapterTitle ?? '第一幕';
      const roleName = launch.profile.name.trim() || '你';
      const openingText =
        launch.customOpening.trim() ||
        composeOfflineOpeningProse({
          bookTitle,
          chapterTitle,
          excerpt: launch.handoff?.excerpt ?? '',
          profile: launch.profile,
          worldSummary: launch.worldSummary,
        });
      const companionDossier = buildOpeningCompanionDossier(launch.profile.companion, now);
      const attrFortune = launch.profile.attributes.enabled
        ? launch.profile.attributes.scores.fortune
        : 5;

      const initialGenre = resolveEffectiveWorldGenre({
        profile: launch.profile,
        bookTitle,
        excerpt: launch.handoff?.excerpt ?? '',
      });
      const initialProgression = createInitialProgressionState({
        genre: initialGenre,
        profile: launch.profile,
      });

      const session: TheaterSession = {
        id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title: launch.book ? `《${bookTitle}》· ${roleName}` : `${roleName} · 穿书剧场`,
        userName: roleName,
        characterName: launch.book ? `《${bookTitle}》叙事者` : '叙事者',
        persona: [launch.profile.identity, launch.profile.appearanceNote].filter(Boolean).join('；'),
        characterCardId: null,
        worldBookPolicy: 'all',
        enabledWorldBookIds: [],
        canon: launch.handoff,
        protagonistProfile: launch.profile,
        progression: initialProgression,
        castDossiers: companionDossier ? [companionDossier] : [],
        messages: [
          {
            id: `msg_${now}_opening`,
            role: 'assistant',
            name: launch.book ? `《${bookTitle}》` : '序幕',
            content: openingText,
            swipes: [openingText],
            swipeIndex: 0,
            isOpening: true,
            createdAt: now,
          },
        ],
        localVars: {},
        ...defaults,
        fateDiceConfig: {
          ...defaults.fateDiceConfig,
          fortune: Math.max(1, Math.min(10, Math.round(attrFortune))),
        },
        createdAt: now,
        updatedAt: now,
      };

      await handleSaveSession(session);
      setActiveSessionId(session.id);
      setTheaterInLobby(false);
      setTab('theater');
      return session;
    },
    [handleSaveSession, presets, readSessionDefaults],
  );

  const handleQuickTheaterFromShelfBook = useCallback(
    async (selected: BookRecord) => {
      const origin = ++navigation.current;
      const book = await bookStore.getBook(selected.id).catch(() => null);
      if (!book || navigation.current !== origin) return;
      const excerpt = await shelfOpening(book, bookStore).catch(() => '');
      if (navigation.current !== origin) return;
      await handleStartTheaterFromBook({
        bookId: book.id,
        bookTitle: book.title,
        author: book.author,
        chapterTitle: book.progress.chapterTitle || '正文',
        chapterIndex: book.progress.chapterIndex || 0,
        fraction: book.progress.fraction || 0,
        readAnchor: book.progress.readAnchor ?? null,
        encoding: book.encoding,
        excerpt: excerpt || `当前正在阅读《${book.title}》的「${book.progress.chapterTitle || '正文'}」。`,
      });
    },
    [bookStore, handleStartTheaterFromBook],
  );

  const mainRef = useRef<HTMLElement | null>(null);
  const railNavRef = useRef<HTMLElement | null>(null);
  const dockCapsuleRef = useRef<HTMLDivElement | null>(null);

  const railIndicator = useSlidingIndicator(
    railNavRef,
    '[aria-selected="true"]',
    `${tab}:${isDesktop ? 'd' : 'm'}`,
  );
  const dockIndicator = useSlidingIndicator(
    dockCapsuleRef,
    '[aria-selected="true"]',
    `${tab}:${isDesktop ? 'd' : 'm'}`,
  );

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
    if (tab !== 'theater') {
      setTheaterImmersive(false);
    }
  }, [tab]);

  const lockViewportScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop !== 0) el.scrollTop = 0;
    if (el.scrollLeft !== 0) el.scrollLeft = 0;
  }, []);

  const requestTabChange = useCallback(
    (next: TabId) => {
      if (next === tab) return;
      if (tab === 'theater' && theaterBusy) {
        setPendingTabSwitch(next);
        return;
      }
      setPendingTabSwitch(null);
      tactile.select();
      setTab(next);
    },
    [tab, theaterBusy],
  );

  const openWorkshopTarget = useCallback(
    (artifact: WorkbenchArtifactId, subTab?: string) => {
      if (tab === 'theater' && theaterBusy) {
        setPendingTabSwitch('tavern');
        return;
      }
      setPendingTabSwitch(null);
      workshopNavNonceRef.current += 1;
      setWorkshopTarget({
        artifact,
        subTab,
        nonce: workshopNavNonceRef.current,
      });
      tactile.select();
      setTab('tavern');
    },
    [tab, theaterBusy],
  );

  const clearWorkshopTarget = useCallback(() => {
    setWorkshopTarget(null);
  }, []);

  const handleOpenBook = useCallback(
    (book: BookRecord) => {
      tactile.page();
      setShelfJustSettled(false);
      void (async () => {
        try {
          const exists = await runtime.files.exists(book.filePath);
          if (!exists && syncController) {
            await syncController.ensureLocalBlob(book.filePath);
          }
        } catch (err) {
          window.alert(
            err instanceof Error
              ? `未能从同步端拉取书籍文件：${err.message}`
              : '书籍文件不在本机，请检查同步设置后重试。',
          );
          return;
        }
        setReadingBook(book);
      })();
    },
    [runtime.files, syncController],
  );

  const handleCloseReader = useCallback(() => {
    tactile.page();
    setReadingBook(null);
    setShelfJustSettled(true);
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      setShelfJustSettled(false);
    }, 260);
    void reloadBooks();
  }, [reloadBooks]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, []);

  const hideMobileDock = !isDesktop && tab === 'theater' && theaterImmersive;

  useEffect(() => {
    if (
      hideMobileDock &&
      dockCapsuleRef.current &&
      document.activeElement instanceof HTMLElement &&
      dockCapsuleRef.current.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
  }, [hideMobileDock]);

  if (readingBook) {
    return (
      <div className="ub-reader-shell is-folio-unfold" onScroll={lockViewportScroll}>
        <BookReaderView
          book={readingBook}
          bookStore={bookStore}
          bookmarkStore={bookmarkStore}
          userFontStore={userFontStore}
          readingTimeStore={readingTimeStore}
          storage={runtime.storage}
          onBack={handleCloseReader}
          onStartTheaterFromBook={(handoff) => void handleStartTheaterFromBook(handoff)}
        />
      </div>
    );
  }

  const cycleBuiltinTheme = () => {
    const idx = BUILTIN_THEME_ORDER.indexOf(presetId);
    const next = BUILTIN_THEME_ORDER[(idx + 1) % BUILTIN_THEME_ORDER.length];
    tactile.select();
    setPresetId(next);
  };

  const navItems: Array<{
    id: TabId;
    label: string;
    desktopLabel: string;
    testId: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'bookshelf',
      label: '书架',
      desktopLabel: '藏书阁',
      testId: 'tab-bookshelf',
      icon: (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      ),
    },
    {
      id: 'theater',
      label: '剧场',
      desktopLabel: '文学剧场',
      testId: 'tab-theater',
      icon: (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      ),
    },
    {
      id: 'tavern',
      label: '工坊',
      desktopLabel: '酒馆工坊',
      testId: 'tab-tavern',
      icon: (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
          <polyline points="2 12 12 17 22 12" />
        </svg>
      ),
    },
    {
      id: 'settings',
      label: '设置',
      desktopLabel: '书斋设置',
      testId: 'tab-settings',
      icon: (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      ),
    },
  ];

  return (
    <div
      className={`ub-shell ${isDesktop ? 'is-desktop-rail' : 'is-mobile-dock'} ${hideMobileDock ? 'is-theater-immersive' : ''}`}
      data-theater-immersive={hideMobileDock ? 'true' : 'false'}
      onScroll={lockViewportScroll}
    >
      {isDesktop && (
        <aside className="ub-sidebar" aria-label="未完主导航栏">
          <div className="ub-sidebar-brand">
            <UnboundMark size={36} />
            <div className="ub-sidebar-brand-text">
              <h1 className="ub-brand-title">未完</h1>
              <span className="ub-sidebar-tagline">UNBOUND</span>
            </div>
          </div>

          <nav
            ref={railNavRef}
            className="ub-tabbar ub-tabbar-rail"
            role="tablist"
            aria-label="主导航"
          >
            {railIndicator.ready && (
              <span
                className="ub-rail-bookmark-bar"
                aria-hidden="true"
                style={{
                  transform: `translate3d(0, ${railIndicator.y + Math.round((railIndicator.height - 20) / 2)}px, 0)`,
                }}
              />
            )}
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                className="ub-tab"
                aria-selected={tab === item.id}
                data-testid={item.testId}
                onClick={() => requestTabChange(item.id)}
              >
                {item.icon}
                <span>{item.desktopLabel}</span>
              </button>
            ))}
          </nav>

          <div className="ub-sidebar-footer">
            <div className="ub-rail-inkdrops" role="group" aria-label="三色墨滴外观切换">
              <div className="ub-inkdrop-row">
                {BUILTIN_THEME_ORDER.map((id) => {
                  const t = BUILTIN_THEMES[id];
                  const selected = presetId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`ub-inkdrop-btn ${selected ? 'is-selected' : ''}`}
                      data-testid={`rail-inkdrop-${id}`}
                      onClick={() => {
                        if (!selected) {
                          tactile.select();
                          setPresetId(id);
                        }
                      }}
                      aria-pressed={selected}
                      aria-label={`${t.name}外观（${t.subtitle}）`}
                      title={`${t.name} · ${t.subtitle}`}
                    >
                      <span
                        className="ub-inkdrop-bead"
                        style={{
                          background: t.bgCanvas,
                          borderColor: t.accentPrimary,
                        }}
                      >
                        <span
                          className="ub-inkdrop-core"
                          style={{ background: t.accentPrimary }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="ub-rail-theme-name-btn"
                data-testid="btn-quick-theme-toggle"
                title={`轮换外观（当前：${tokens.name} · ${tokens.subtitle}）`}
                aria-label={`轮换外观，当前${tokens.name}`}
                onClick={cycleBuiltinTheme}
              >
                <span>{tokens.name}</span>
              </button>
            </div>
          </div>
        </aside>
      )}

      <div className="ub-workspace">
        <main ref={mainRef} className={tab === 'theater' ? 'ub-main-theater' : 'ub-main'}>
          {tab === 'bookshelf' && (
            <BookshelfView
              books={books}
              bookStore={bookStore}
              readingTimeStore={readingTimeStore}
              isDesktop={isDesktop}
              themeName={tokens.name}
              themeSubtitle={tokens.subtitle}
              justSettled={shelfJustSettled}
              onCycleTheme={cycleBuiltinTheme}
              onBooksChanged={reloadBooks}
              onOpenBook={handleOpenBook}
              onStartTheaterFromBook={(book) => void handleQuickTheaterFromShelfBook(book)}
              onOpenTheater={() => setTab('theater')}
              onOpenTavern={() => setTab('tavern')}
            />
          )}
          {tab === 'theater' && (stageReady === 'error' ? (
            <div role="alert" style={{ margin: 'auto', padding: 24 }}>
              <p>未能读取剧场存档或模型配置，原稿未改动。</p>
              <button className="ub-btn" onClick={openWorkspace}>重新读取</button>
            </div>
          ) : stageReady !== 'ready' ? stageOpening : (
            <React.Suspense fallback={stageOpening}>
              <TheaterView
                workshopChange={workshopChange}
                retryWorkshopChange={retryWorkshopChange}
                runtime={runtime}
                bookStore={bookStore}
                books={books}
                cinemaStore={cinemaStore}
                dataBankStore={dataBankStore}
                requestLogStore={requestLogStore}
                workspace={workspace}
                profileStore={profileStore}
                sessions={sessions}
                activeSessionId={activeSessionId}
                recovery={activeSessionId ? recoveries.get(activeSessionId) : undefined}
                rememberTurn={rememberTurn}
                presets={presets}
                cards={cards}
                worldBooks={worldBooks}
                regexScripts={regexScripts}
                quickReplySets={quickReplySets}
                globalVars={globalVars}
                profiles={profiles}
                tavernCompat={tavernCompat}
                onUpdateTavernCompat={handleUpdateTavernCompat}
                installedPlugins={installedPlugins}
                customTasks={customTasks}
                xiaobaiPrefs={xiaobaiPrefs}
                runtimeLogs={runtimeLogs}
                taskRunLogs={taskRunLogs}
                tavernExtensionSettings={tavernExtensionSettings}
                tavernVirtualStorage={tavernVirtualStorage}
                onSaveExtensionSettings={handleSaveExtensionSettings}
                onSaveVirtualStorage={handleSaveVirtualStorage}
                onSaveTask={handleSaveTask}
                onDeleteTask={handleDeleteTask}
                onUpdateXiaobaiPrefs={handleUpdateXiaobaiPrefs}
                onAppendRuntimeLog={handleAppendRuntimeLog}
                onAppendTaskRunLog={handleAppendTaskRunLog}
                onSelectSession={setActiveSessionId}
                onSaveSession={handleSaveSession}
                onDeleteSession={handleDeleteSession}
                onCreateFreeSession={handleCreateFreeSession}
                onSaveGlobalVars={async (vars) => {
                  await workspace.saveGlobalVars(vars);
                  setGlobalVars(vars);
                }}
                onReloadWorkspace={reloadWorkspace}
                onReloadWorldBooks={() => refreshPart('worldbook')}
                onBusyChange={setTheaterBusy}
                onImmersiveChange={setTheaterImmersive}
                inLobby={theaterInLobby}
                onLobbyChange={setTheaterInLobby}
                onStartTheaterFromBook={(book) => void handleQuickTheaterFromShelfBook(book)}
                onStartTheaterFromWizard={handleStartTheaterFromWizard}
                onBooksChanged={reloadBooks}
                onStartSessionWithCard={handleStartSessionWithCard}
                onGoBookshelf={() => requestTabChange('bookshelf')}
                onGoTavern={() => requestTabChange('tavern')}
                onGoSettings={() => openWorkshopTarget('compass', 'routes')}
                onOpenLogCenter={() => openWorkshopTarget('compass', 'logs')}
              />
            </React.Suspense>
          ))}
          {tab === 'tavern' && (stageReady === 'error' ? (
            <div role="alert"><p>工坊读取失败，原有资料未改动。</p>
              <button className="ub-btn" onClick={openWorkspace}>重新读取</button>
            </div>
          ) : stageReady !== 'ready' ? <p role="status">正在整理工坊…</p> : (
            <React.Suspense fallback={<p role="status">正在打开工坊…</p>}>
            <TavernHubView
              runtime={runtime}
              profileStore={profileStore}
              cinemaStore={cinemaStore}
              appPreferencesStore={appPreferencesStore}
              profiles={profiles}
              onProfilesChanged={reloadProfiles}
              onWorkspaceReload={reloadWorkspace}
              change={workshopChange}
              onChangeStatus={setWorkshopChange}
              retryChange={retryWorkshopChange}
              bookStore={bookStore}
              books={books}
              sessions={sessions}
              activeSessionId={activeSessionId}
              dataBankStore={dataBankStore}
              requestLogStore={requestLogStore}
              workspace={workspace}
              presets={presets}
              cards={cards}
              worldBooks={worldBooks}
              regexScripts={regexScripts}
              quickReplySets={quickReplySets}
              globalVars={globalVars}
              tavernCompat={tavernCompat}
              onUpdateTavernCompat={handleUpdateTavernCompat}
              installedPlugins={installedPlugins}
              tavernExtensionSettings={tavernExtensionSettings}
              tavernVirtualStorage={tavernVirtualStorage}
              onSaveExtensionSettings={handleSaveExtensionSettings}
              onSaveVirtualStorage={handleSaveVirtualStorage}
              customTasks={customTasks}
              xiaobaiPrefs={xiaobaiPrefs}
              runtimeLogs={runtimeLogs}
              taskRunLogs={taskRunLogs}
              onSavePlugin={handleSavePlugin}
              onDeletePlugin={handleDeletePlugin}
              onSaveTask={handleSaveTask}
              onDeleteTask={handleDeleteTask}
              onUpdateXiaobaiPrefs={handleUpdateXiaobaiPrefs}
              onClearRuntimeLogs={handleClearRuntimeLogs}
              navigationTarget={workshopTarget}
              onNavigationTargetConsumed={clearWorkshopTarget}
              onReload={refreshPart}
              onStartSessionWithCard={handleStartSessionWithCard}
            />
            </React.Suspense>
          ))}
          {tab === 'settings' && (
            <React.Suspense fallback={<p role="status">正在打开设置…</p>}>
            <SettingsView
              runtime={runtime}
              dataBankStore={dataBankStore}
              requestLogStore={requestLogStore}
              activeSessionId={activeSessionId}
              profileStore={profileStore}
              workspace={workspace}
              cinemaStore={cinemaStore}
              appPreferencesStore={appPreferencesStore}
              readingTimeStore={readingTimeStore}
              isDesktop={isDesktop}
              profiles={profiles}
              books={books}
              sessions={sessions}
              presets={presets}
              cards={cards}
              worldBooks={worldBooks}
              regexScripts={regexScripts}
              quickReplySets={quickReplySets}
              globalVars={globalVars}
              tavernCompat={tavernCompat}
              onUpdateTavernCompat={handleUpdateTavernCompat}
              onProfilesChanged={reloadProfiles}
              onWorkspaceReload={reloadWorkspace}
              onBooksReload={reloadBooks}
              onOpenWorkshop={openWorkshopTarget}
              syncController={syncController}
            />
            </React.Suspense>
          )}
        </main>

        {pendingTabSwitch && (
          <div className="ub-tab-guard-banner" role="alertdialog" aria-label="确认切换页签" data-testid="tab-switch-guard">
            <span>剧场正在生成正文，切换页签将中止当前接收。</span>
            <div className="ub-tab-guard-actions">
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                onClick={() => setPendingTabSwitch(null)}
              >
                继续停留
              </button>
              <button
                type="button"
                className="ub-btn ub-btn-primary"
                data-testid="btn-confirm-tab-switch"
                onClick={() => {
                  const targetTab = pendingTabSwitch;
                  setPendingTabSwitch(null);
                  setTheaterBusy(false);
                  setTab(targetTab);
                }}
              >
                中止并切换
              </button>
            </div>
          </div>
        )}

        {!isDesktop && (
          <nav
            className={`ub-tabbar ub-tabbar-floating ${hideMobileDock ? 'is-dock-hidden' : ''}`}
            data-testid="mobile-floating-dock"
            data-dock-hidden={hideMobileDock ? 'true' : 'false'}
            aria-hidden={hideMobileDock}
            role="tablist"
            aria-label="主导航"
          >
            <div
              ref={dockCapsuleRef}
              className="ub-dock-capsule"
              data-sliding-ready={dockIndicator.ready ? 'true' : 'false'}
            >
              {dockIndicator.ready && (
                <span
                  aria-hidden="true"
                  className="ub-dock-pill"
                  data-testid="mobile-dock-pill"
                  style={{
                    width: `${dockIndicator.width}px`,
                    height: `${dockIndicator.height}px`,
                    transform: `translate3d(${dockIndicator.x}px, ${dockIndicator.y}px, 0)`,
                  }}
                />
              )}
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  className="ub-tab"
                  aria-selected={tab === item.id}
                  tabIndex={hideMobileDock ? -1 : undefined}
                  data-testid={item.testId}
                  onClick={() => {
                    if (tab === item.id && mainRef.current && mainRef.current.scrollTop > 0) {
                      tactile.tap();
                      mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    requestTabChange(item.id);
                  }}
                >
                  <span className="ub-tab-icon">{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </nav>
        )}
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const [runtime, setRuntime] = useState<AppRuntimePorts | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void getRuntimePorts()
      .then((ports) => {
        if (mounted) setRuntime(ports);
      })
      .catch((err) => {
        if (mounted) setBootError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <ThemeProvider storage={runtime?.storage ?? null}>
      <FeedbackProvider storage={runtime?.storage ?? null}>
        <ToastProvider>
          {bootError ? (
            <div
              style={{
                padding: 'calc(24px + env(safe-area-inset-top, 0px)) 20px 24px',
                height: '100%',
                background: 'var(--ub-bg-canvas)',
                color: 'var(--ub-text-primary)',
              }}
            >
              初始化失败：{bootError}
            </div>
          ) : runtime ? (
            <AppShell runtime={runtime} />
          ) : (
            <div
              style={{
                padding: 'calc(24px + env(safe-area-inset-top, 0px)) 20px 24px',
                height: '100%',
                background: 'var(--ub-bg-canvas)',
                color: 'var(--ub-text-primary)',
              }}
            >
              正在唤醒未完底座...
            </div>
          )}
        </ToastProvider>
      </FeedbackProvider>
    </ThemeProvider>
  );
};
