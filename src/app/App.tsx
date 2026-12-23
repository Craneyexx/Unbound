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
import { DEFAULT_UNBOUND_PRESET, type TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import { TavernWorkspaceStore, type TheaterSession } from '@core/theater/sessionStore.js';
import { CinemaGalleryStore } from '@core/theater/cinemaDirector.js';
import { AppPreferencesStore, toSessionCinemaConfig } from '@core/theater/appPreferences.js';
import { DEFAULT_FATE_DICE_CONFIG } from '@core/theater/fateDice.js';
import { DataBankStore } from '@core/theater/dataBankAndRecap.js';
import { RequestLogStore } from '@core/theater/requestLog.js';
import type { UnsavedTurn } from '@ui/theater/useNarration.js';
import { BookshelfView } from '@ui/bookshelf/BookshelfView.js';
import { UnboundMark } from '@ui/components/UnboundMark.js';
import { ToastProvider, useSlidingIndicator } from '@ui/components/primitives/index.js';
import { FeedbackProvider, tactile } from '@ui/feedback/tactileFeedback.js';
import { BookReaderView } from '@ui/reader/BookReaderView.js';

import type { WorkshopResource, WorkshopChange } from '@ui/tavern/Workshop.js';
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

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [stageReady, setStageReady] = useState<'loading' | 'ready' | 'error'>('loading');
  const [theaterBusy, setTheaterBusy] = useState(false);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<TabId | null>(null);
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
  // Outlive the workshop tab. A committed change can still be missing from
  // React if reloading the collection failed or the reader navigated away.
  const [workshopChange, setWorkshopChange] = useState<WorkshopChange>();
  const [profiles, setProfiles] = useState<ModelProfile[]>([]);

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
    const [sList, pList, cList, wbList, rxList, qrList, gVars, selected] = await Promise.all([
      workspace.listSessions(),
      workspace.listPresets(),
      workspace.listCharacterCards(),
      workspace.listWorldBooks(),
      workspace.listRegexScripts(),
      workspace.listQuickReplySets(),
      workspace.getGlobalVars(),
      workspace.lastSelected(),
    ]);
    setSessions(sList);
    setPresets(pList);
    setCards(cList);
    setWorldBooks(wbList);
    setRegexScripts(rxList);
    setQuickReplySets(qrList);
    setGlobalVars(gVars);
    setActiveSessionId((prev) =>
      prev && sList.some((s) => s.id === prev)
        ? prev
        : (sList.find((s) => s.id === selected)?.id ?? sList[0]?.id ?? null),
    );
  }, [workspace]);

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
    const [cinemaDefaults, tavernCompat] = await Promise.all([
      appPreferencesStore.loadCinemaDefaults().catch(() => null),
      appPreferencesStore.loadTavernCompat().catch(() => null),
    ]);
    return {
      pureTavernMode: tavernCompat?.defaultPureTavernMode ?? false,
      enableCanonRecall: tavernCompat?.defaultCanonRecall ?? true,
      enableMemoryLedger: tavernCompat?.defaultMemoryLedger ?? true,
      enableCast: tavernCompat?.defaultCastDossier ?? true,
      ...(tavernCompat?.defaultFateDice
        ? { fateDiceConfig: { ...DEFAULT_FATE_DICE_CONFIG, enabled: true } }
        : {}),
      ...(cinemaDefaults ? { cinemaConfig: toSessionCinemaConfig(cinemaDefaults) } : {}),
    };
  }, [appPreferencesStore]);

  const handleCreateFreeSession = useCallback(async (
    opening?: { draft: string; send: boolean },
  ): Promise<TheaterSession> => {
    const now = Date.now();
    const defaults = await readSessionDefaults();
    const session: TheaterSession = {
      id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: `未完剧场 · ${new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      userName: '你',
      characterName: '叙事者',
      persona: '',
      presetId: presets[0]?.id ?? DEFAULT_UNBOUND_PRESET.id,
      characterCardId: null,
      worldBookPolicy: 'all',
      enabledWorldBookIds: [],
      canon: null,
      messages: [],
      localVars: {},
      ...defaults,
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
        presetId: presets[0]?.id ?? DEFAULT_UNBOUND_PRESET.id,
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
      const allGreetings = [card.firstMes, ...card.alternateGreetings].filter((g) => g.trim());
      const choice = allGreetings[greetingIndex] !== undefined ? greetingIndex : 0;
      const openingVariables = allGreetings.map(():Record<string,string> => ({}));
      const expandedGreetings = allGreetings.map((text, index) => expandTavernMacros(text, {
        charName: card.name,
        userName: '你',
        scenario: card.scenario,
        localVars: openingVariables[index],
        globalVars: { ...globalVars },
      }));
      const expandedGreeting = expandedGreetings[choice] ?? '';

      const session: TheaterSession = {
        id: `session_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title: `${card.name} · 剧场`,
        userName: '你',
        characterName: card.name,
        persona: '',
        presetId: presetId ?? presets[0]?.id ?? DEFAULT_UNBOUND_PRESET.id,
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
                createdAt: now,
              },
            ]
          : [],
        localVars: { ...openingVariables[choice] },
        ...defaults,
        createdAt: now,
        updatedAt: now,
      };

      await handleSaveSession(session);
      if (navigation.current !== origin) return;
      setActiveSessionId(session.id);
      setTab('theater');
    },
    [globalVars, handleSaveSession, presets, readSessionDefaults],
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

  const handleOpenBook = useCallback((book: BookRecord) => {
    tactile.page();
    setShelfJustSettled(false);
    setReadingBook(book);
  }, []);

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
      desktopLabel: '偏好设置',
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
      className={`ub-shell ${isDesktop ? 'is-desktop-rail' : 'is-mobile-dock'}`}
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
                onGoSettings={() => requestTabChange('settings')}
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
              change={workshopChange}
              onChangeStatus={setWorkshopChange}
              retryChange={retryWorkshopChange}
              bookStore={bookStore}
              books={books}
              sessions={sessions}
              activeSessionId={activeSessionId}
              dataBankStore={dataBankStore}
              workspace={workspace}
              presets={presets}
              cards={cards}
              worldBooks={worldBooks}
              regexScripts={regexScripts}
              quickReplySets={quickReplySets}
              globalVars={globalVars}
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
              profileStore={profileStore}
              workspace={workspace}
              cinemaStore={cinemaStore}
              appPreferencesStore={appPreferencesStore}
              profiles={profiles}
              books={books}
              sessions={sessions}
              presets={presets}
              cards={cards}
              worldBooks={worldBooks}
              regexScripts={regexScripts}
              quickReplySets={quickReplySets}
              globalVars={globalVars}
              onProfilesChanged={reloadProfiles}
              onWorkspaceReload={reloadWorkspace}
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
          <nav className="ub-tabbar ub-tabbar-floating" role="tablist" aria-label="主导航">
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
                  data-testid={item.testId}
                  onClick={() => requestTabChange(item.id)}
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
