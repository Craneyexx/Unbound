import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import type { BookReadAnchor, BookRecord, BookStore, CanonHandoff } from '@core/books/bookStore.js';
import {
  getChapterText,
  parseTxtBook,
  type ParsedTxtBook,
} from '@core/books/txtParser.js';
import {
  createAutoReadAccumulator,
  splitNarrationPhrases,
  stepAutoReadScroll,
  type NarrationPhrase,
  type UserFontRecord,
  type UserFontStore,
} from '@core/books/readerExtras.js';
import {
  DEFAULT_READER_PREFERENCES,
  getReaderPaperTheme,
  ReaderPreferencesStore,
  readerThemeToCssVariables,
  type ReaderPaperTheme,
  type ReaderPreferences,
} from '@core/books/readerPreferences.js';
import {
  searchBookSections,
  searchTxtBook,
  type BookBookmark,
  type BookBookmarkStore,
  type BookSearchHit,
  type BookSearchResult,
  type SearchableBookSection,
} from '@core/books/readerSearchBookmarks.js';
import type { ReadingTimeStore } from '@core/books/readingTimeLedger.js';
import type { StoragePort } from '@core/ports/index.js';
import type {
  FoliateBook,
  FoliateTocItem,
  FoliateViewElement,
} from 'foliate-js/view.js';
import { ReaderTypographySheet } from './ReaderTypographySheet.js';
import { wrapFoliateBookPassive } from './epubSanitize.js';
import { firstScreenAnchor, pageOpeningAnchor, pageStartAnchor, scrolledReadAnchor } from './readAnchor.js';
import { epubOpening, txtOpening } from '@ui/tavern/readCanon.js';
import { TxtEncodingSheet } from './TxtEncodingSheet.js';
import { useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

interface BookReaderViewProps {
  book: BookRecord;
  bookStore: BookStore;
  bookmarkStore: BookBookmarkStore;
  userFontStore: UserFontStore;
  readingTimeStore?: ReadingTimeStore;
  storage?: StoragePort;
  onBack: () => void;
  onStartTheaterFromBook: (handoff: CanonHandoff) => void;
}

interface LoadedEpubSection {
  index: number;
  title: string;
  srcUrl: string;
}

function flattenToc(
  items: FoliateTocItem[] | undefined,
  depth = 0,
): Array<{ label: string; href: string; depth: number }> {
  if (!items) return [];
  const out: Array<{ label: string; href: string; depth: number }> = [];
  for (const item of items) {
    out.push({ label: item.label || '未命名章节', href: item.href, depth });
    if (item.subitems?.length) {
      out.push(...flattenToc(item.subitems, depth + 1));
    }
  }
  return out;
}

function extractEpubMetaString(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object') {
    const first = Object.values(raw as Record<string, unknown>).find(
      (v) => typeof v === 'string' && v.trim(),
    );
    if (typeof first === 'string') return first.trim();
  }
  return undefined;
}

function buildAuthorPreservingThemeCss(
  paperTheme: ReaderPaperTheme,
  prefs: ReaderPreferences,
  fallbackReadingFont: string,
  customFontFamily?: string | null,
): string {
  const isDark = paperTheme.colorScheme === 'dark';
  const isReaderOverride = prefs.epubLayoutSource === 'reader';
  const fontRule = customFontFamily
    ? `font-family: "${customFontFamily}", ${fallbackReadingFont} !important;`
    : `font-family: ${fallbackReadingFont};`;

  const typographyBlock = isReaderOverride
    ? `
      font-size: ${prefs.fontSizePx}px !important;
      line-height: ${prefs.lineHeight} !important;
    `
    : `
      font-size: ${prefs.fontSizePx}px;
      line-height: 1.78;
    `;

  const readerParagraphBlock = isReaderOverride
    ? `
      p {
        line-height: ${prefs.lineHeight} !important;
        margin-bottom: ${prefs.paragraphGapEm}em !important;
      }
    `
    : '';

  return `
    html {
      background: transparent !important;
      margin: 0 !important;
      padding: 0 !important;
      height: auto !important;
      min-height: 0 !important;
      overflow: hidden !important;
      -webkit-text-size-adjust: 100%;
    }
    body {
      background: transparent !important;
      color: ${paperTheme.ink} !important;
      ${fontRule}
      ${typographyBlock}
      margin: 0 !important;
      padding: 8px 2px 24px !important;
      height: auto !important;
      min-height: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    ${readerParagraphBlock}
    ${customFontFamily ? `p, div, span, li, blockquote { font-family: "${customFontFamily}", ${fallbackReadingFont} !important; }` : ''}
    ${
      isDark
        ? `body, p, div, span, li, blockquote, td, th, h1, h2, h3, h4, h5, h6 {
      color: ${paperTheme.ink} !important;
      background-color: transparent !important;
    }`
        : `body {
      color: ${paperTheme.ink};
    }`
    }
    img, svg {
      max-width: 100% !important;
      height: auto !important;
    }
    a {
      color: ${paperTheme.accent} !important;
    }
  `;
}

async function injectFontIntoDoc(
  doc: Document,
  spec: { family: string; bytes: Uint8Array } | null | undefined,
): Promise<void> {
  if (!spec || typeof FontFace === 'undefined' || !doc.fonts) return;
  try {
    const already = Array.from(doc.fonts).some((f) => f.family === spec.family);
    if (!already) {
      const copy = new Uint8Array(spec.bytes.byteLength);
      copy.set(spec.bytes);
      const face = new FontFace(spec.family, copy);
      await face.load();
      doc.fonts.add(face);
    }
  } catch {
    // Fallback gracefully to original book font on corrupt/unsupported glyph face
  }
}

/**
 * Seamless auto-height iframe for a single EPUB spine section.
 * Uses `foliate-js`'s `section.load()` Blob URL so 100% of EPUB author CSS stylesheets,
 * text-align (centering/right), indents, embedded fonts, and images are faithfully preserved
 * without leaking styles to the host UI — while stacking vertically inside ONE continuous receipt.
 */
const EpubReceiptSectionFrame: React.FC<{
  section: LoadedEpubSection;
  themeCss: string;
  customFontSpec?: { family: string; bytes: Uint8Array } | null;
  onTapContent: () => void;
  onNavigateHref: (href: string) => void;
  onPlainTextReady: (index: number, plainText: string, detectedTitle?: string) => void;
  onLayoutHeight?: (index: number, height: number, loaded: boolean) => void;
}> = React.memo(
  ({ section, themeCss, customFontSpec, onTapContent, onNavigateHref, onPlainTextReady, onLayoutHeight }) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const [height, setHeight] = useState(240);
    const loadedRef = useRef(false);
    const onLayoutHeightRef = useRef(onLayoutHeight);
    onLayoutHeightRef.current = onLayoutHeight;
    const themeCssRef = useRef(themeCss);
    themeCssRef.current = themeCss;
    const fontSpecRef = useRef(customFontSpec);
    fontSpecRef.current = customFontSpec;

    const applyIframeFont = useCallback(async (doc: Document) => {
      await injectFontIntoDoc(doc, fontSpecRef.current);
    }, []);

  const measureHeight = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc?.body || !doc.documentElement) return;
    const bodyStyle = doc.defaultView?.getComputedStyle(doc.body);
    const padBottom = bodyStyle ? parseFloat(bodyStyle.paddingBottom) || 0 : 24;
    let contentBottom = 0;
    const kids = doc.body.children;
    for (let i = 0; i < kids.length; i += 1) {
      const rect = kids[i].getBoundingClientRect();
      if (rect.bottom > contentBottom) contentBottom = rect.bottom;
    }
    const bodyRectH = Math.ceil(doc.body.getBoundingClientRect().height);
    const measured = contentBottom > 0 ? Math.ceil(contentBottom + padBottom) : bodyRectH;
    const nextH = Math.max(48, Math.max(measured, bodyRectH));
    setHeight((prev) => (Math.abs(prev - nextH) >= 2 ? nextH : prev));
  }, []);

  React.useLayoutEffect(() => {
    if (loadedRef.current) {
      onLayoutHeightRef.current?.(section.index, height, true);
    }
  }, [height, section.index]);

  // Live update reader theme CSS & user body font without reloading the EPUB chapter
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc?.head) return;
    let styleEl = doc.getElementById('unbound-reader-theme') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'unbound-reader-theme';
      doc.head.appendChild(styleEl);
    }
    styleEl.textContent = themeCss;
    void applyIframeFont(doc).then(() => requestAnimationFrame(measureHeight));
  }, [applyIframeFont, customFontSpec, measureHeight, themeCss]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    let resizeObserver: ResizeObserver | null = null;
    let initializedDoc: Document | null = null;
    const handleLoad = () => {
      const doc = iframe.contentDocument;
      if (!doc?.body) return;
      const alreadyBound = initializedDoc === doc;
      initializedDoc = doc;

      // Inject reader theme stylesheet while keeping author CSS rules intact
      if (doc.head) {
        let styleEl = doc.getElementById('unbound-reader-theme') as HTMLStyleElement | null;
        if (!styleEl) {
          styleEl = doc.createElement('style');
          styleEl.id = 'unbound-reader-theme';
          doc.head.appendChild(styleEl);
        }
        styleEl.textContent = themeCssRef.current;
      }
      void applyIframeFont(doc).then(() => requestAnimationFrame(measureHeight));

      const detectedTitle = doc.body.querySelector('h1, h2, h3')?.textContent?.trim();
      const plain = (doc.body.innerText || doc.body.textContent || '').trim();
      loadedRef.current = true;
      onPlainTextReady(section.index, plain, detectedTitle);

      if (!alreadyBound) {
        // Click handler: links navigate internally; plain tap toggles reader HUD
        doc.addEventListener('click', (e: MouseEvent) => {
          const target = e.target as HTMLElement | null;
          const link = target?.closest('a[href]') as HTMLAnchorElement | null;
          if (link) {
            const href = (link.getAttribute('href') || '').trim();
            e.preventDefault();
            if (href && !/^https?:|^mailto:|^tel:|^javascript:/i.test(href)) {
              onNavigateHref(href);
            }
            return;
          }
          const sel = doc.getSelection?.();
          if (sel && sel.toString().trim().length > 0) return;
          onTapContent();
        });
      }

      // Re-measure when images or web fonts finish loading
      doc.querySelectorAll('img').forEach((img) => {
        if (!img.complete) {
          img.addEventListener('load', measureHeight, { once: true });
          img.addEventListener('error', measureHeight, { once: true });
        }
      });
      void doc.fonts?.ready?.then(measureHeight);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver?.disconnect();
        resizeObserver = new ResizeObserver(measureHeight);
        resizeObserver.observe(doc.body);
      }

      measureHeight();
      setTimeout(measureHeight, 120);
      requestAnimationFrame(() => {
        const frameH = iframeRef.current?.clientHeight ?? 0;
        if (frameH > 0) onLayoutHeightRef.current?.(section.index, frameH, true);
      });
    };

    iframe.addEventListener('load', handleLoad);
    if (
      iframe.contentDocument?.readyState === 'complete' &&
      iframe.contentDocument.body &&
      iframe.contentDocument.body.childNodes.length > 0
    ) {
      handleLoad();
    }
    return () => {
      iframe.removeEventListener('load', handleLoad);
      resizeObserver?.disconnect();
    };
  }, [measureHeight, onNavigateHref, onPlainTextReady, onTapContent, section.index, section.srcUrl]);

  return (
    <section className="ub-receipt-chapter" data-section-index={section.index}>
      <iframe
        ref={iframeRef}
        src={section.srcUrl}
        title={section.title}
        sandbox="allow-same-origin"
        scrolling="no"
        className="ub-epub-section-frame"
        data-testid={`epub-section-frame-${section.index}`}
        style={{ height: `${height}px` }}
      />
    </section>
  );
});

export const BookReaderView: React.FC<BookReaderViewProps> = ({
  book,
  bookStore,
  bookmarkStore,
  userFontStore,
  readingTimeStore,
  storage,
  onBack,
  onStartTheaterFromBook,
}) => {
  const { tokens } = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showToc, setShowToc] = useState(false);
  const [tocPanelTab, setTocPanelTab] = useState<'toc' | 'bookmarks' | 'search'>('toc');
  const tocTabsRef = useRef<HTMLDivElement | null>(null);
  const tocSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [tocDragOffsetX, setTocDragOffsetX] = useState(0);
  const [showTypographySheet, setShowTypographySheet] = useState(false);
  const [showEncodingSheet, setShowEncodingSheet] = useState(false);
  const [encodingNotice, setEncodingNotice] = useState<string | null>(null);
  const [quickToast, setQuickToast] = useState<string | null>(null);
  // Start in clean distraction-free reading mode (zero bars covering text); tap reading area or footer "菜单" to reveal solid HUD
  const [hudVisible, setHudVisible] = useState(false);

  // Independent Reader Paper Theme & Typography Preferences (decoupled from App theme!)
  const prefsStore = useMemo(
    () => (storage ? new ReaderPreferencesStore(storage) : null),
    [storage],
  );
  const [readerPrefs, setReaderPrefs] = useState<ReaderPreferences>(DEFAULT_READER_PREFERENCES);
  const prefsDirtyRef = useRef(false);
  const paperTheme = useMemo(
    () => getReaderPaperTheme(readerPrefs.themeId),
    [readerPrefs.themeId],
  );
  const readerThemeStyle = useMemo(
    () => readerThemeToCssVariables(paperTheme) as React.CSSProperties,
    [paperTheme],
  );

  useEffect(() => {
    if (!prefsStore) return;
    let active = true;
    void prefsStore.load().then((loaded) => {
      if (active && !prefsDirtyRef.current) {
        setReaderPrefs(loaded);
        if (loaded.epubFlowMode) setEpubMode(loaded.epubFlowMode);
      }
    });
    return () => {
      active = false;
    };
  }, [prefsStore]);

  const handleUpdateReaderPrefs = useCallback(
    (next: ReaderPreferences) => {
      prefsDirtyRef.current = true;
      setReaderPrefs(next);
      if (prefsStore) {
        void prefsStore.save(next);
      }
    },
    [prefsStore],
  );

  // Throttled progress persistence (avoids 60Hz SQLite/IndexedDB churn during scroll/auto-read)
  const receiptScrollRef = useRef<HTMLDivElement | null>(null);
  const pageAnchorRef = useRef<BookReadAnchor | null>(null);
  const pageOpeningRef = useRef<BookReadAnchor | null>(null);
  const lastValidReadAnchorRef = useRef<BookReadAnchor | null>(book.progress.readAnchor ?? null);
  const lastCfiRef = useRef<string | undefined>(book.progress.cfi);
  const pageSnippetRef = useRef<string>('');
  const pendingProgressRef = useRef<{
    chapterIndex: number;
    chapterTitle: string;
    scrollRatio?: number;
    fraction: number;
  } | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const pendingRestoreRef = useRef<{
    chapterIndex: number;
    scrollRatio: number;
    highlightText?: string;
    fragmentId?: string;
  } | null>(null);
  const restoringScrollRef = useRef(false);
  const restoreGuardEpochRef = useRef(0);
  const markScrollRestoring = useCallback((frames = 2) => {
    const epoch = ++restoreGuardEpochRef.current;
    restoringScrollRef.current = true;
    const step = (remaining: number) => {
      if (restoreGuardEpochRef.current !== epoch) return;
      if (remaining <= 0) {
        restoringScrollRef.current = false;
        return;
      }
      requestAnimationFrame(() => step(remaining - 1));
    };
    step(frames);
  }, []);
  const restoreSettleTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastScrollStateRef = useRef<{ idx: number; title: string; fracMilli: number }>({
    idx: book.progress.chapterIndex || 0,
    title: book.progress.chapterTitle || '正文',
    fracMilli: Math.round((book.progress.fraction || 0) * 1000),
  });
  const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const searchEpochRef = useRef(0);
  const quickToastTimerRef = useRef<number | null>(null);
  const ttsStartTimerRef = useRef<number | null>(null);
  const ttsUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const cancelPendingRestore = useCallback(() => {
    pendingRestoreRef.current = null;
    if (restoreSettleTimerRef.current !== null) {
      window.clearTimeout(restoreSettleTimerRef.current);
      restoreSettleTimerRef.current = null;
    }
  }, []);

  const persistScroll = useCallback(
    (patch: NonNullable<typeof pendingProgressRef.current>) => {
      let readAnchor = scrolledReadAnchor(receiptScrollRef.current, book.format, patch.chapterIndex);
      if (readAnchor) {
        lastValidReadAnchorRef.current = readAnchor;
      } else if (
        lastValidReadAnchorRef.current &&
        lastValidReadAnchorRef.current.chapterIndex === patch.chapterIndex &&
        (patch.scrollRatio ?? 0) > 0.01
      ) {
        // Preserve last valid same-chapter readAnchor when viewport edge falls in a paragraph gap.
        readAnchor = lastValidReadAnchorRef.current;
      } else if ((patch.scrollRatio ?? 0) <= 0.005) {
        lastValidReadAnchorRef.current = null;
      }
      return bookStore.updateProgress(book.id, { ...patch, readAnchor });
    },
    [book.id, book.format, bookStore],
  );

  const cancelPendingProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    pendingProgressRef.current = null;
  }, []);

  const flushPendingProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    const pending = pendingProgressRef.current;
    if (pending) {
      pendingProgressRef.current = null;
      return persistScroll(pending);
    }
    return Promise.resolve(null);
  }, [persistScroll]);

  const handleBack = useCallback(async () => {
    cancelPendingRestore();
    try {
      await flushPendingProgress();
    } finally {
      onBack();
    }
  }, [cancelPendingRestore, flushPendingProgress, onBack]);

  const scheduleProgressSave = useCallback(
    (patch: { chapterIndex: number; chapterTitle: string; scrollRatio?: number; fraction: number }) => {
      pendingProgressRef.current = patch;
      if (progressTimerRef.current === null) {
        progressTimerRef.current = window.setTimeout(() => {
          progressTimerRef.current = null;
          const latest = pendingProgressRef.current;
          if (latest) {
            pendingProgressRef.current = null;
            persistScroll(latest);
          }
        }, 450);
      }
    },
    [persistScroll],
  );

  // Capture the last pending text position before React detaches the receipt.
  React.useLayoutEffect(() => {
    return () => {
      searchEpochRef.current += 1;
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (quickToastTimerRef.current !== null) {
        window.clearTimeout(quickToastTimerRef.current);
        quickToastTimerRef.current = null;
      }
      if (ttsStartTimerRef.current !== null) {
        window.clearTimeout(ttsStartTimerRef.current);
        ttsStartTimerRef.current = null;
      }
      cancelPendingRestore();
      void flushPendingProgress();
    };
  }, [cancelPendingRestore, flushPendingProgress]);

  useEffect(() => {
    if (!showToc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowToc(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showToc]);

  // M3: Independent Text-Anchor Bookmarks & In-Book Search + Return-from-Search origin
  const [bookmarks, setBookmarks] = useState<BookBookmark[]>([]);
  const tocTabPill = useSlidingIndicator(
    tocTabsRef,
    '[aria-selected="true"]',
    `${showToc ? 'open' : 'closed'}:${tocPanelTab}:${bookmarks.length}`,
  );
  const [bookmarkNotice, setBookmarkNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResult, setSearchResult] = useState<BookSearchResult | null>(null);
  const [searchLimit, setSearchLimit] = useState(100);
  const [returnFromSearchAnchor, setReturnFromSearchAnchor] = useState<{
    chapterIndex: number;
    chapterTitle: string;
    chapterRatio: number;
    cfi?: string;
  } | null>(null);

  // M3 Phase 2: Per-book Custom Body Font, Smooth Auto-Read, and System Narration (TTS)
  const [userFonts, setUserFonts] = useState<UserFontRecord[]>([]);
  const [selectedFontId, setSelectedFontId] = useState<string | null>(null);
  const [activeFontSpec, setActiveFontSpec] = useState<{ family: string; bytes: Uint8Array } | null>(
    null,
  );
  const activeFontSpecRef = useRef<{ family: string; bytes: Uint8Array } | null>(null);
  activeFontSpecRef.current = activeFontSpec;
  const [fontNotice, setFontNotice] = useState<string | null>(null);

  const [autoReadActive, setAutoReadActive] = useState(false);
  const [autoReadPaused, setAutoReadPaused] = useState(false);
  const [autoReadSpeedPx, setAutoReadSpeedPx] = useState(38);
  const autoReadAccRef = useRef(createAutoReadAccumulator());

  const [ttsActive, setTtsActive] = useState(false);
  const [ttsPaused, setTtsPaused] = useState(false);
  const [ttsRate, setTtsRate] = useState(1.0);
  const [ttsCurrentText, setTtsCurrentText] = useState('');
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const ttsQueueRef = useRef<NarrationPhrase[]>([]);
  const ttsIndexRef = useRef(0);
  const ttsEpochRef = useRef(0);

  const [currentTitle, setCurrentTitle] = useState(book.progress.chapterTitle || '正文');
  const [activeIndex, setActiveIndex] = useState(book.progress.chapterIndex || 0);
  const [fraction, setFraction] = useState(book.progress.fraction || 0);

  useEffect(() => {
    if (!showToc || tocPanelTab !== 'toc') return;
    requestAnimationFrame(() => {
      const activeEl = tocListRef.current?.querySelector<HTMLElement>('.ub-toc-item.is-active');
      activeEl?.scrollIntoView({ block: 'center' });
    });
  }, [showToc, tocPanelTab, activeIndex]);

  // TXT continuous receipt state
  const [txtBook, setTxtBook] = useState<ParsedTxtBook | null>(null);
  const txtRawBytesRef = useRef<Uint8Array | null>(null);
  const [txtEncoding, setTxtEncoding] = useState<string>(book.encoding || 'auto');
  const [txtRange, setTxtRange] = useState<{ start: number; end: number }>({ start: 0, end: 1 });
  const [searchingBook, setSearchingBook] = useState(false);

  // EPUB continuous receipt state (full author CSS via section.load())
  const [epubMode, setEpubMode] = useState<'scrolled' | 'paginated'>('scrolled');
  const [epubBytes, setEpubBytes] = useState<Uint8Array | null>(null);
  const epubBookRef = useRef<FoliateBook | null>(null);
  const [epubSectionCount, setEpubSectionCount] = useState(0);
  const [epubSections, setEpubSections] = useState<LoadedEpubSection[]>([]);
  const epubPlainTextMapRef = useRef<Map<number, string>>(new Map());
  const loadingNextSecRef = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [epubToc, setEpubToc] = useState<
    Array<{ label: string; href: string; depth: number; sectionIndex?: number }>
  >([]);
  const tocListRef = useRef<HTMLDivElement | null>(null);
  const tocTitleBySectionRef = useRef<Map<number, string>>(new Map());

  // EPUB paginated foliate-view refs
  const epubPaginatedHostRef = useRef<HTMLDivElement | null>(null);
  const foliateViewRef = useRef<FoliateViewElement | null>(null);
  const paginatedCleanupsRef = useRef<Array<() => void>>([]);

  const closePaginatedView = useCallback(() => {
    const view = foliateViewRef.current;
    if (!view) return;
    foliateViewRef.current = null;
    pageAnchorRef.current = null;
    pageOpeningRef.current = null;
    // Paginator.destroy requires a section view. A reader closed while its
    // first section is loading has only the local archive to release.
    if (view.renderer?.getContents?.().some(({ doc }) => doc?.body)) view.close();
    view.book?.destroy?.();
  }, []);

  const bindPaginatedHost = useCallback((host: HTMLDivElement | null) => {
    // Foliate needs the iframe document to unobserve its body. Closing here
    // precedes DOM removal on both reader exit and a switch back to scrolling.
    if (!host) closePaginatedView();
    epubPaginatedHostRef.current = host;
  }, [closePaginatedView]);

  const authorPreservingCss = useMemo(
    () =>
      buildAuthorPreservingThemeCss(
        paperTheme,
        readerPrefs,
        tokens.fontReading,
        activeFontSpec?.family,
      ),
    [activeFontSpec?.family, paperTheme, readerPrefs, tokens.fontReading],
  );

  const epubPaginatedCss = useMemo(
    () => `
      ${buildAuthorPreservingThemeCss(paperTheme, readerPrefs, tokens.fontReading, activeFontSpec?.family)}
      html, body {
        user-select: none !important;
        -webkit-user-select: none !important;
        cursor: grab;
      }
    `,
    [activeFontSpec?.family, paperTheme, readerPrefs, tokens.fontReading],
  );

  const autoReadSpeedRef = useRef(autoReadSpeedPx);
  autoReadSpeedRef.current = autoReadSpeedPx;
  const ttsRateRef = useRef(ttsRate);
  ttsRateRef.current = ttsRate;

  const loadSingleEpubSection = useCallback(
    async (parsedBook: FoliateBook, idx: number): Promise<LoadedEpubSection | null> => {
      const sec = parsedBook.sections?.[idx];
      if (!sec?.load) return null;
      const srcUrl = await sec.load();
      if (!srcUrl) return null;
      return {
        index: idx,
        title: tocTitleBySectionRef.current.get(idx) ?? `第 ${idx + 1} 节`,
        srcUrl,
      };
    },
    [],
  );

  // Load initial book (TXT or EPUB)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const bytes = await bookStore.readBookBytes(book);
        if (!bytes) throw new Error('找不到本地书文件，可能已被移除。');
        if (cancelled) return;

        if (book.format === 'txt') {
          txtRawBytesRef.current = bytes;
          const initialEncoding =
            book.encoding && book.encoding !== 'utf-8-bom' && book.encoding !== 'utf-8-lossy'
              ? book.encoding
              : undefined;
          const parsed = parseTxtBook(bytes, initialEncoding);
          setTxtBook(parsed);
          setTxtEncoding(parsed.encoding);
          const safeStart = Math.max(
            0,
            Math.min(book.progress.chapterIndex || 0, parsed.chapters.length - 1),
          );
          const safeEnd = Math.min(parsed.chapters.length - 1, safeStart + 1);
          pendingRestoreRef.current =
            book.progress.scrollRatio > 0.005
              ? { chapterIndex: safeStart, scrollRatio: Math.min(0.99, book.progress.scrollRatio) }
              : null;
          setTxtRange({ start: safeStart, end: safeEnd });
          setActiveIndex(safeStart);
          setCurrentTitle(parsed.chapters[safeStart]?.title ?? '正文');
          setFraction(parsed.chapters.length > 0 ? (safeStart + 1) / parsed.chapters.length : 1);
          setLoading(false);
          return;
        }

        setEpubBytes(bytes);
        const { makeBook } = await import('foliate-js/view.js');
        const file = new File([new Uint8Array(bytes)], book.fileName, {
          type: 'application/epub+zip',
        });
        const parsedBook = wrapFoliateBookPassive(await makeBook(file));
        if (cancelled) {
          parsedBook.destroy?.();
          return;
        }
        epubBookRef.current = parsedBook;

        const rawTocList = flattenToc(parsedBook.toc);
        const titleMap = new Map<number, string>();
        const tocWithIdx = rawTocList.map((item) => {
          const resolved = parsedBook.resolveHref?.(item.href);
          if (resolved && !titleMap.has(resolved.index)) {
            titleMap.set(resolved.index, item.label);
          }
          return { ...item, sectionIndex: resolved?.index };
        });
        setEpubToc(tocWithIdx);
        tocTitleBySectionRef.current = titleMap;

        const totalSecs = parsedBook.sections?.length ?? 0;
        setEpubSectionCount(totalSecs);

        const metaTitle = extractEpubMetaString(parsedBook.metadata?.title);
        const rawAuthor = parsedBook.metadata?.author;
        const metaAuthor = Array.isArray(rawAuthor)
          ? rawAuthor
              .map((a) => (typeof a === 'string' ? a : a?.name ?? ''))
              .filter(Boolean)
              .join(' / ')
          : extractEpubMetaString(rawAuthor);
        if (metaTitle || metaAuthor || totalSecs > 0) {
          void bookStore.updateMetadata(book.id, {
            ...(metaTitle ? { title: metaTitle } : {}),
            ...(metaAuthor ? { author: metaAuthor } : {}),
            ...(totalSecs > 0 ? { chapterCount: totalSecs } : {}),
          });
        }

        const startSec = Math.max(
          0,
          Math.min(book.progress.chapterIndex || 0, Math.max(0, totalSecs - 1)),
        );
        const initialLoaded: LoadedEpubSection[] = [];
        for (let idx = startSec; idx < Math.min(totalSecs, startSec + 2); idx += 1) {
          const item = await loadSingleEpubSection(parsedBook, idx);
          if (item) initialLoaded.push(item);
        }

        if (!cancelled) {
          pendingRestoreRef.current =
            book.progress.scrollRatio > 0.005
              ? { chapterIndex: startSec, scrollRatio: Math.min(0.99, book.progress.scrollRatio) }
              : null;
          setEpubSections(initialLoaded);
          setActiveIndex(startSec);
          setCurrentTitle(initialLoaded[0]?.title || titleMap.get(startSec) || book.title);
          setFraction(totalSecs > 0 ? (startSec + 1) / totalSecs : 1);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      closePaginatedView();
      epubBookRef.current?.destroy?.();
      epubBookRef.current = null;
      epubPlainTextMapRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  const unloadRemovedEpubSections = useCallback((removed: LoadedEpubSection[]) => {
    const parsedBook = epubBookRef.current;
    if (!parsedBook?.sections) return;
    for (const item of removed) {
      const sec = parsedBook.sections[item.index] as { unload?: () => void } | undefined;
      try {
        sec?.unload?.();
      } catch {
        // Ignore unload errors
      }
    }
  }, []);

  // Append next EPUB section seamlessly for unbroken continuous receipt scroll
  const appendNextEpubSection = useCallback(async () => {
    const parsedBook = epubBookRef.current;
    if (!parsedBook || loadingNextSecRef.current) return;

    const total = parsedBook.sections?.length ?? 0;
    const lastIdx = epubSections[epubSections.length - 1]?.index ?? -1;
    const nextIdx = lastIdx + 1;
    if (nextIdx >= total) return;

    loadingNextSecRef.current = true;
    setLoadingMore(true);
    try {
      const rendered = await loadSingleEpubSection(parsedBook, nextIdx);
      if (rendered) {
        setEpubSections((prev) => {
          if (prev.some((s) => s.index === rendered.index)) return prev;
          const next = [...prev, rendered];
          // Keep memory bounded on ultra-long continuous sessions by unloading far-away sections
          if (next.length > 20) {
            const dropCount = next.length - 18;
            const dropped = next.slice(0, dropCount);
            const el = receiptScrollRef.current;
            if (el) {
              let removedHeight = 0;
              for (const d of dropped) {
                const node = el.querySelector<HTMLElement>(`[data-section-index="${d.index}"]`);
                if (node) removedHeight += node.offsetHeight;
              }
              if (removedHeight > 0) {
                requestAnimationFrame(() => {
                  if (receiptScrollRef.current) {
                    restoringScrollRef.current = true;
                    receiptScrollRef.current.scrollTop = Math.max(
                      0,
                      receiptScrollRef.current.scrollTop - removedHeight,
                    );
                    requestAnimationFrame(() => {
                      restoringScrollRef.current = false;
                    });
                  }
                });
              }
            }
            unloadRemovedEpubSections(dropped);
            return next.slice(dropCount);
          }
          return next;
        });
      }
    } finally {
      loadingNextSecRef.current = false;
      setLoadingMore(false);
    }
  }, [epubSections, loadSingleEpubSection, unloadRemovedEpubSections]);

  useEffect(() => {
    if (book.format !== 'epub' || epubMode !== 'scrolled' || loading) return;
    const el = receiptScrollRef.current;
    if (!el) return;
    const lastIdx = epubSections[epubSections.length - 1]?.index ?? -1;
    if (lastIdx + 1 < epubSectionCount && el.scrollHeight <= el.clientHeight + 400) {
      void appendNextEpubSection();
    }
  }, [appendNextEpubSection, book.format, epubMode, epubSectionCount, epubSections, loading]);

  const applyPendingSectionScrollRestore = useCallback(
    (sectionIndex: number, keepSettling: boolean) => {
      const pending = pendingRestoreRef.current;
      const el = receiptScrollRef.current;
      if (!pending || pending.chapterIndex !== sectionIndex || !el) return;
      const row = el.querySelector<HTMLElement>(`[data-section-index="${sectionIndex}"]`);
      if (!row || row.clientHeight < 48) return;

      let targetTop = Math.max(
        0,
        el.scrollTop +
          (row.getBoundingClientRect().top - el.getBoundingClientRect().top) +
          row.clientHeight * pending.scrollRatio,
      );

      // Support #fragment anchor scrolling inside EPUB iframes
      if (pending.fragmentId && book.format === 'epub') {
        const iframe = row.querySelector('iframe');
        const doc = iframe?.contentDocument;
        if (iframe && doc) {
          const fragEl =
            doc.getElementById(pending.fragmentId) ??
            doc.querySelector<HTMLElement>(`[name="${CSS.escape(pending.fragmentId)}"]`);
          if (fragEl) {
            targetTop = Math.max(
              0,
              el.scrollTop +
                (iframe.getBoundingClientRect().top - el.getBoundingClientRect().top) +
                fragEl.getBoundingClientRect().top -
                16,
            );
          }
        }
      }

      // If a quote/search highlight needle is supplied, locate the exact matching block
      const needle = pending.highlightText?.trim().slice(0, 24).toLowerCase();
      if (needle) {
        if (book.format === 'txt') {
          const paras = Array.from(row.querySelectorAll<HTMLElement>('p, h2'));
          const hitEl = paras.find((p) => (p.textContent || '').toLowerCase().includes(needle));
          if (hitEl) {
            targetTop = Math.max(
              0,
              el.scrollTop +
                (hitEl.getBoundingClientRect().top - el.getBoundingClientRect().top) -
                el.clientHeight * 0.25,
            );
            hitEl.classList.add('ub-rd-jump-highlight');
            window.setTimeout(() => hitEl.classList.remove('ub-rd-jump-highlight'), 2200);
          }
        } else {
          const iframe = row.querySelector('iframe');
          const doc = iframe?.contentDocument;
          if (iframe && doc?.body) {
            const blocks = Array.from(doc.body.querySelectorAll<HTMLElement>('p, div, h1, h2, h3, li, blockquote'));
            const hitEl = blocks.find((b) => (b.textContent || '').toLowerCase().includes(needle));
            if (hitEl) {
              const offsetInFrame = hitEl.getBoundingClientRect().top;
              targetTop = Math.max(
                0,
                el.scrollTop +
                  (iframe.getBoundingClientRect().top - el.getBoundingClientRect().top) +
                  offsetInFrame -
                  el.clientHeight * 0.25,
              );
              const prevBg = hitEl.style.backgroundColor;
              hitEl.style.backgroundColor = 'rgba(181, 72, 58, 0.16)';
              window.setTimeout(() => {
                hitEl.style.backgroundColor = prevBg;
              }, 2200);
            }
          }
        }
      }

      const maxScrollable = Math.max(0, el.scrollHeight - el.clientHeight);
      markScrollRestoring(1);
      el.scrollTop = targetTop;

      if (!keepSettling) {
        cancelPendingRestore();
      } else if (row.clientHeight > 320 && maxScrollable >= targetTop - 8) {
        if (restoreSettleTimerRef.current !== null) {
          window.clearTimeout(restoreSettleTimerRef.current);
        }
        restoreSettleTimerRef.current = window.setTimeout(() => {
          pendingRestoreRef.current = null;
          restoreSettleTimerRef.current = null;
        }, 650);
      }
    },
    [book.format, cancelPendingRestore],
  );

  // Restore saved within-chapter scroll offset for TXT immediately after initial layout.
  React.useLayoutEffect(() => {
    if (book.format !== 'txt' || loading || !txtBook || !pendingRestoreRef.current) return;
    const targetIdx = pendingRestoreRef.current.chapterIndex;
    applyPendingSectionScrollRestore(targetIdx, false);
  }, [applyPendingSectionScrollRestore, book.format, loading, txtBook, txtRange]);

  // Compensate scrollTop after prepending an earlier chapter so viewport does not jump.
  React.useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    const el = receiptScrollRef.current;
    if (!anchor || !el) return;
    prependAnchorRef.current = null;
    const delta = el.scrollHeight - anchor.scrollHeight;
    if (delta > 0) {
      markScrollRestoring(1);
      el.scrollTop = anchor.scrollTop + delta;
    }
  }, [epubSections, txtRange.start]);

  const handleEpubSectionLayoutHeight = useCallback(
    (sectionIndex: number, _height: number, loaded: boolean) => {
      if (!loaded) return;
      const pending = pendingRestoreRef.current;
      if (!pending || pending.chapterIndex !== sectionIndex) return;
      requestAnimationFrame(() => {
        applyPendingSectionScrollRestore(sectionIndex, true);
      });
    },
    [applyPendingSectionScrollRestore],
  );

  const processReceiptScroll = useCallback(() => {
    const el = receiptScrollRef.current;
    if (!el) return;
    if (restoringScrollRef.current || pendingRestoreRef.current) return;

    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;

    if (book.format === 'txt' && txtBook) {
      if (distanceToBottom < 1400 && txtRange.end < txtBook.chapters.length - 1) {
        setTxtRange((prev) => ({
          start: prev.start,
          end: Math.min(txtBook.chapters.length - 1, prev.end + 1),
        }));
      }
    } else if (book.format === 'epub' && epubMode === 'scrolled') {
      if (distanceToBottom < 1400) {
        void appendNextEpubSection();
      }
    }

    const sectionNodes = Array.from(el.querySelectorAll<HTMLElement>('[data-section-index]'));
    const containerTop = el.getBoundingClientRect().top + 80;
    let visibleIdx = activeIndex;
    for (const node of sectionNodes) {
      const rect = node.getBoundingClientRect();
      if (rect.top <= containerTop) {
        visibleIdx = Number(node.dataset.sectionIndex ?? visibleIdx);
      }
    }

    const activeNode = sectionNodes.find(
      (node) => Number(node.dataset.sectionIndex) === visibleIdx,
    );
    const chapterRatio =
      activeNode && activeNode.clientHeight > 0
        ? Math.max(
            0,
            Math.min(
              1,
              (el.getBoundingClientRect().top - activeNode.getBoundingClientRect().top) /
                activeNode.clientHeight,
            ),
          )
        : 0;

    if (book.format === 'txt' && txtBook) {
      const ch = txtBook.chapters[visibleIdx];
      const nextTitle = ch?.title ?? '正文';
      const overallFrac =
        txtBook.chapters.length > 0
          ? Math.min(1, (visibleIdx + Math.max(0.05, chapterRatio)) / txtBook.chapters.length)
          : chapterRatio;
      const fracMilli = Math.round(overallFrac * 1000);
      if (
        lastScrollStateRef.current.idx !== visibleIdx ||
        lastScrollStateRef.current.title !== nextTitle ||
        lastScrollStateRef.current.fracMilli !== fracMilli
      ) {
        lastScrollStateRef.current = { idx: visibleIdx, title: nextTitle, fracMilli };
        setActiveIndex(visibleIdx);
        if (ch) setCurrentTitle(nextTitle);
        setFraction(overallFrac);
      }
      scheduleProgressSave({
        chapterIndex: visibleIdx,
        chapterTitle: nextTitle,
        scrollRatio: chapterRatio,
        fraction: overallFrac,
      });
    } else if (book.format === 'epub' && epubMode === 'scrolled') {
      const sec = epubSections.find((s) => s.index === visibleIdx);
      const nextTitle = sec?.title ?? currentTitle;
      const overallFrac =
        epubSectionCount > 0
          ? Math.min(1, (visibleIdx + Math.max(0.05, chapterRatio)) / epubSectionCount)
          : 0;
      const fracMilli = Math.round(overallFrac * 1000);
      if (
        lastScrollStateRef.current.idx !== visibleIdx ||
        lastScrollStateRef.current.title !== nextTitle ||
        lastScrollStateRef.current.fracMilli !== fracMilli
      ) {
        lastScrollStateRef.current = { idx: visibleIdx, title: nextTitle, fracMilli };
        setActiveIndex(visibleIdx);
        if (sec) setCurrentTitle(nextTitle);
        setFraction(overallFrac);
      }
      scheduleProgressSave({
        chapterIndex: visibleIdx,
        chapterTitle: nextTitle,
        scrollRatio: chapterRatio,
        fraction: overallFrac,
      });
    }
  }, [
    activeIndex,
    appendNextEpubSection,
    book.format,
    currentTitle,
    epubMode,
    epubSectionCount,
    epubSections,
    scheduleProgressSave,
    txtBook,
    txtRange.end,
  ]);

  const handleReceiptScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      processReceiptScroll();
    });
  }, [processReceiptScroll]);

  const bindPaginatedGestures = useCallback((doc: Document, view: FoliateViewElement) => {
    if ((doc as unknown as Record<string, boolean>).__unboundPaginatedBound) return;
    (doc as unknown as Record<string, boolean>).__unboundPaginatedBound = true;

    let startX = 0;
    let startY = 0;
    let downAt = 0;
    let active = false;
    let draggingHorizontally = false;
    let lastWheel = 0;

    const resetHostOffset = (animate = true) => {
      const host = epubPaginatedHostRef.current;
      if (!host) return;
      host.style.transition =
        animate && !tactile.isReducedMotion()
          ? 'transform 220ms var(--ub-ease-spring, cubic-bezier(0.22, 1, 0.36, 1))'
          : 'none';
      host.style.transform = 'translate3d(0, 0, 0)';
    };

    doc.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      active = true;
      draggingHorizontally = false;
      startX = e.screenX;
      startY = e.screenY;
      downAt = Date.now();
      const host = epubPaginatedHostRef.current;
      if (host) {
        host.style.transition = 'none';
      }
    });

    const onMove = (e: PointerEvent) => {
      if (!active || tactile.isReducedMotion()) return;
      const dx = e.screenX - startX;
      const dy = e.screenY - startY;
      if (!draggingHorizontally) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          draggingHorizontally = true;
        } else {
          return;
        }
      }
      const host = epubPaginatedHostRef.current;
      if (!host) return;
      // Soft damped follow displacement (elastic edge feel, GPU-only translate3d)
      const sign = dx < 0 ? -1 : 1;
      const mag = Math.abs(dx);
      const damped = sign * Math.min(64, mag * 0.42);
      host.style.transform = `translate3d(${damped.toFixed(1)}px, 0, 0)`;
    };

    const finish = (e: PointerEvent) => {
      if (!active) return;
      active = false;
      const dx = e.screenX - startX;
      const dy = e.screenY - startY;
      const elapsed = Date.now() - downAt;
      const wasDragging = draggingHorizontally;
      draggingHorizontally = false;

      if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        doc.getSelection?.()?.removeAllRanges();
        resetHostOffset(true);
        tactile.page();
        if (dx < 0) void view.next();
        else void view.prev();
        return;
      }

      if (wasDragging) {
        resetHostOffset(true);
      }

      const targetEl = e.target as HTMLElement | null;
      if (elapsed < 320 && Math.abs(dx) < 10 && Math.abs(dy) < 10 && !targetEl?.closest('a,button')) {
        const hostRect = epubPaginatedHostRef.current?.getBoundingClientRect();
        const width = hostRect?.width || window.innerWidth;
        const frameEl =
          e.view && e.view !== window
            ? (e.view.frameElement as HTMLElement | null)
            : e.currentTarget === doc
              ? (doc.defaultView?.frameElement as HTMLElement | null)
              : null;
        let relX: number;
        if (frameEl && hostRect) {
          relX = frameEl.getBoundingClientRect().left + e.clientX - hostRect.left;
        } else if (e.view && e.view !== window && width > 0) {
          const scrollX = e.view.scrollX || 0;
          const pageOffset = e.clientX - scrollX;
          relX =
            pageOffset >= 0 && pageOffset <= width
              ? pageOffset
              : ((e.clientX % width) + width) % width;
        } else {
          relX = hostRect ? e.clientX - hostRect.left : e.clientX;
        }
        if (relX >= width * 0.74) {
          tactile.page();
          void view.next();
        } else if (relX <= width * 0.26) {
          tactile.page();
          void view.prev();
        } else {
          tactile.tap();
          setHudVisible((v) => !v);
        }
      }
    };

    const cancelPointer = () => {
      if (!active) return;
      active = false;
      draggingHorizontally = false;
      resetHostOffset(true);
    };
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', finish);
    doc.addEventListener('pointercancel', cancelPointer);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancelPointer);
    paginatedCleanupsRef.current.push(() => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancelPointer);
    });

    doc.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        const now = Date.now();
        if (now - lastWheel < 220) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (Math.abs(delta) < 8) return;
        lastWheel = now;
        if (delta > 0) void view.next();
        else void view.prev();
      },
      { passive: false },
    );

    doc.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        void view.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        void view.prev();
      }
    });
  }, []);

  useEffect(() => {
    if (book.format !== 'epub' || epubMode !== 'paginated' || !epubBytes) return;
    let cancelled = false;

    void (async () => {
      const { makeBook } = await import('foliate-js/view.js');
      if (cancelled || !epubPaginatedHostRef.current) return;

      epubPaginatedHostRef.current.innerHTML = '';
      const view = document.createElement('foliate-view') as FoliateViewElement;
      view.style.position = 'absolute';
      view.style.inset = '0';
      view.style.width = '100%';
      view.style.height = '100%';
      view.style.display = 'block';
      epubPaginatedHostRef.current.appendChild(view);

      const file = new File([new Uint8Array(epubBytes)], book.fileName, {
        type: 'application/epub+zip',
      });
      const passiveBook = wrapFoliateBookPassive(await makeBook(file));
      if (cancelled || !view.isConnected) {
        passiveBook.destroy?.();
        return;
      }
      await view.open(passiveBook as unknown as File);
      if (cancelled || !view.isConnected) {
        view.book?.destroy?.();
        return;
      }
      foliateViewRef.current = view;

      // The paginator observes its container before the new XHTML document
      // has a body. Its normal load path measures the latest dimensions. Gate
      // only premature resize callbacks on this instance, including TOC jumps.
      const renderer = view.renderer;
      if (renderer?.localName === 'foliate-paginator' && renderer.render && renderer.getContents) {
        const render = renderer.render.bind(renderer);
        renderer.render = () => {
          if (foliateViewRef.current !== view || !view.isConnected) return;
          const doc = renderer.getContents?.()[0]?.doc;
          if (doc?.documentElement && doc.body) render();
        };
      }
      view.renderer?.setAttribute('flow', 'paginated');
      view.renderer?.setStyles?.(epubPaginatedCss);

      view.addEventListener('load', (ev) => {
        if (foliateViewRef.current !== view) return;
        const detail = (ev as CustomEvent).detail as { doc?: Document };
        if (detail?.doc) {
          bindPaginatedGestures(detail.doc, view);
          void injectFontIntoDoc(detail.doc, activeFontSpecRef.current);
        }
      });

      view.addEventListener('relocate', (ev) => {
        if (foliateViewRef.current !== view) return;
        const detail = (ev as CustomEvent).detail as {
          cfi?: string;
          fraction?: number;
          index?: number;
          section?: { current?: number };
          range?: Range;
          tocItem?: { label?: string };
        };
        const nextFrac = typeof detail.fraction === 'number' ? detail.fraction : 0;
        // Foliate's view-level relocate event reports section.current. The lower-level
        // paginator uses index. Keep the persisted chapter and its text anchor together.
        const nextIdx = detail.index ?? detail.section?.current ?? activeIndex;
        const nextLabel =
          detail.tocItem?.label || tocTitleBySectionRef.current.get(nextIdx) || book.title;
        setFraction(nextFrac);
        setActiveIndex(nextIdx);
        setCurrentTitle(nextLabel);
        lastCfiRef.current = detail.cfi;
        const rangeText = detail.range?.toString().replace(/\s+/g, ' ').trim();
        if (rangeText) {
          pageSnippetRef.current = rangeText.slice(0, 64);
        }
        pageAnchorRef.current = pageStartAnchor(nextIdx, detail.range);
        pageOpeningRef.current = pageOpeningAnchor(nextIdx, detail.range);
        void bookStore.updateProgress(book.id, {
          cfi: detail.cfi,
          fraction: nextFrac,
          chapterIndex: nextIdx,
          chapterTitle: nextLabel,
          readAnchor: pageAnchorRef.current,
        });
      });

      const savedCfi = lastCfiRef.current;
      if (savedCfi) {
        try {
          await view.goTo(savedCfi);
        } catch {
          await view.goTo(activeIndex);
        }
      } else {
        await view.goTo(activeIndex);
      }
      if (foliateViewRef.current !== view) return;
      for (const item of view.renderer?.getContents?.() ?? []) {
        if (item.doc) {
          bindPaginatedGestures(item.doc, view);
          void injectFontIntoDoc(item.doc, activeFontSpecRef.current);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const cleanup of paginatedCleanupsRef.current) cleanup();
      paginatedCleanupsRef.current = [];
      closePaginatedView();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.format, epubMode, epubBytes]);

  useEffect(() => {
    if (epubMode === 'paginated' && foliateViewRef.current?.renderer) {
      foliateViewRef.current.renderer.setStyles?.(epubPaginatedCss);
      for (const item of foliateViewRef.current.renderer.getContents?.() ?? []) {
        if (item.doc) {
          void injectFontIntoDoc(item.doc, activeFontSpec);
        }
      }
    }
  }, [activeFontSpec, epubMode, epubPaginatedCss]);

  useEffect(() => {
    if (book.format !== 'epub' || epubMode !== 'paginated') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const view = foliateViewRef.current;
      if (!view) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        void view.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        void view.prev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book.format, epubMode]);

  const jumpToTxtChapter = useCallback(
    (idx: number) => {
      if (!txtBook) return;
      cancelPendingRestore();
      cancelPendingProgress();
      const clamped = Math.max(0, Math.min(idx, txtBook.chapters.length - 1));
      setShowToc(false);
      setHudVisible(false);
      setTxtRange({
        start: clamped,
        end: Math.min(txtBook.chapters.length - 1, clamped + 1),
      });
      setActiveIndex(clamped);
      const ch = txtBook.chapters[clamped];
      setCurrentTitle(ch?.title ?? '正文');
      const nextFrac = txtBook.chapters.length > 0 ? (clamped + 1) / txtBook.chapters.length : 1;
      setFraction(nextFrac);
      if (receiptScrollRef.current) {
        markScrollRestoring(2);
        receiptScrollRef.current.scrollTop = 0;
      }
      void bookStore.updateProgress(book.id, {
        chapterIndex: clamped,
        chapterTitle: ch?.title ?? '正文',
        scrollRatio: 0,
        fraction: nextFrac,
      });
    },
    [book.id, bookStore, cancelPendingProgress, cancelPendingRestore, txtBook],
  );

  // Load book-specific bookmarks independently from progress
  const reloadBookmarks = useCallback(async () => {
    setBookmarks(await bookmarkStore.listBookmarks(book.id));
  }, [book.id, bookmarkStore]);

  useEffect(() => {
    void reloadBookmarks();
  }, [reloadBookmarks]);

  // M3 Phase 2: Per-book custom body font library & FontFace binding
  const reloadUserFonts = useCallback(async () => {
    const [fonts, bookPrefId] = await Promise.all([
      userFontStore.listFonts(),
      userFontStore.getBookFontId(book.id),
    ]);
    setUserFonts(fonts);
    setSelectedFontId(bookPrefId && fonts.some((f) => f.id === bookPrefId) ? bookPrefId : null);
  }, [book.id, userFontStore]);

  useEffect(() => {
    void reloadUserFonts();
  }, [reloadUserFonts]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedFontId) {
      setActiveFontSpec(null);
      return;
    }
    const target = userFonts.find((f) => f.id === selectedFontId);
    if (!target) {
      setActiveFontSpec(null);
      return;
    }
    void (async () => {
      const bytes = await userFontStore.readFontBytes(target);
      if (cancelled || !bytes) return;
      const family = `ub_font_${target.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
      if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
        try {
          const already = Array.from(document.fonts).some((f) => f.family === family);
          if (!already) {
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            const face = new FontFace(family, copy);
            await face.load();
            document.fonts.add(face);
          }
        } catch {
          // Keep preference bound; browser gracefully falls back to var(--ub-font-reading) if glyph table is minimal
        }
      }
      if (!cancelled) {
        setActiveFontSpec({ family, bytes });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedFontId, userFontStore, userFonts]);

  const handleImportFont = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await userFontStore.importFont(file.name, bytes);
        await userFontStore.setBookFontId(book.id, res.font.id);
        await reloadUserFonts();
        setFontNotice(
          res.deduplicated
            ? `已复用相同字体「${res.font.displayName}」并应用于本书`
            : `已导入并应用正文字体「${res.font.displayName}」（阅读位置不变）`,
        );
      } catch (err) {
        setFontNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [book.id, reloadUserFonts, userFontStore],
  );

  const handleSelectBookFont = useCallback(
    async (fontId: string | null) => {
      await userFontStore.setBookFontId(book.id, fontId);
      setSelectedFontId(fontId);
      if (!fontId) {
        setFontNotice('已还原为「跟随原书字体」');
      } else {
        const found = userFonts.find((f) => f.id === fontId);
        setFontNotice(`已为本书应用「${found?.displayName ?? '自定义字体'}」（阅读位置不变）`);
      }
    },
    [book.id, userFontStore, userFonts],
  );

  const handleDeleteUserFont = useCallback(
    async (font: UserFontRecord) => {
      await userFontStore.deleteFont(font);
      if (selectedFontId === font.id) {
        await userFontStore.setBookFontId(book.id, null);
        setSelectedFontId(null);
      }
      await reloadUserFonts();
      setFontNotice(`已删除字体「${font.displayName}」`);
    },
    [book.id, reloadUserFonts, selectedFontId, userFontStore],
  );

  // M3 Phase 2: Smooth sub-pixel rAF Auto-Read (continuous receipt mode, drop-frame guard dt > 100ms)
  useEffect(() => {
    if (!autoReadActive || autoReadPaused) return;
    if (book.format === 'epub' && epubMode !== 'scrolled') {
      setAutoReadActive(false);
      return;
    }

    autoReadAccRef.current = createAutoReadAccumulator();
    let rafId = 0;

    const tick = (nowMs: number) => {
      const el = receiptScrollRef.current;
      if (el) {
        const { nextState, deltaPx } = stepAutoReadScroll(
          autoReadAccRef.current,
          nowMs,
          autoReadSpeedRef.current,
          typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
        );
        autoReadAccRef.current = nextState;
        if (deltaPx > 0) {
          el.scrollTop += deltaPx;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [autoReadActive, autoReadPaused, book.format, epubMode]);

  // M3 Phase 2: System Narration TTS (Web Speech API, phrase-by-phrase, multi-chapter, iOS-safe)
  const detectSpeechLang = (sample: string): string => {
    if (/[\u3040-\u30ff]/.test(sample)) return 'ja-JP';
    if (/[\u4e00-\u9fff]/.test(sample)) return 'zh-CN';
    return 'en-US';
  };

  const stopTts = useCallback(() => {
    ttsEpochRef.current += 1;
    if (ttsStartTimerRef.current !== null) {
      window.clearTimeout(ttsStartTimerRef.current);
      ttsStartTimerRef.current = null;
    }
    ttsUtteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore platform synthesis cancel quirks
      }
    }
    ttsQueueRef.current = [];
    ttsIndexRef.current = 0;
    setTtsActive(false);
    setTtsPaused(false);
    setTtsCurrentText('');
    setTtsNotice(null);
  }, []);

  const loadChapterNarrationPhrases = useCallback(
    async (chapterIdx: number): Promise<{ phrases: NarrationPhrase[]; title: string } | null> => {
      if (book.format === 'txt' && txtBook) {
        const ch = txtBook.chapters[chapterIdx];
        if (!ch) return null;
        const raw = `${ch.title}\n${getChapterText(txtBook.text, ch)}`;
        return { phrases: splitNarrationPhrases(raw, chapterIdx), title: ch.title };
      }
      const parsedBook = epubBookRef.current;
      const total = parsedBook?.sections?.length ?? 0;
      if (!parsedBook || chapterIdx < 0 || chapterIdx >= total) return null;
      let plain = epubPlainTextMapRef.current.get(chapterIdx);
      if (!plain) {
        const sec = parsedBook.sections?.[chapterIdx] as
          | { createDocument?: () => Promise<Document | null>; load?: () => Promise<string>; unload?: () => void }
          | undefined;
        try {
          if (sec?.createDocument) {
            const doc = await sec.createDocument();
            plain = (doc?.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
          } else if (sec?.load) {
            const url = await sec.load();
            const html = await (await fetch(url)).text();
            const doc = new DOMParser().parseFromString(html, 'text/html');
            plain = (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (!epubSections.some((s) => s.index === chapterIdx)) {
              sec.unload?.();
            }
          }
        } catch {
          plain = '';
        }
        if (plain) epubPlainTextMapRef.current.set(chapterIdx, plain);
      }
      if (!plain) return null;
      const title = tocTitleBySectionRef.current.get(chapterIdx) ?? `第 ${chapterIdx + 1} 节`;
      return { phrases: splitNarrationPhrases(plain, chapterIdx), title };
    },
    [book.format, epubSections, txtBook],
  );

  const speakPhraseAt = useCallback(
    (phraseIdx: number, epoch: number, needsCancel = false) => {
      if (ttsEpochRef.current !== epoch) return;
      const queue = ttsQueueRef.current;
      if (phraseIdx >= queue.length) {
        const lastChapter = queue[queue.length - 1]?.chapterIndex ?? activeIndex;
        const totalChapters = book.format === 'txt' ? (txtBook?.chapters.length ?? 0) : epubSectionCount;
        const nextChapter = lastChapter + 1;
        if (nextChapter < totalChapters) {
          void loadChapterNarrationPhrases(nextChapter).then((loaded) => {
            if (ttsEpochRef.current !== epoch) return;
            if (!loaded || loaded.phrases.length === 0) {
              stopTts();
              return;
            }
            ttsQueueRef.current = loaded.phrases;
            ttsIndexRef.current = 0;
            setActiveIndex(nextChapter);
            setCurrentTitle(loaded.title);
            const nextFrac = totalChapters > 0 ? Math.min(1, (nextChapter + 1) / totalChapters) : 1;
            setFraction(nextFrac);
            void bookStore.updateProgress(book.id, {
              chapterIndex: nextChapter,
              chapterTitle: loaded.title,
              scrollRatio: 0,
              fraction: nextFrac,
            });
            speakPhraseAt(0, epoch, false);
          });
          return;
        }
        stopTts();
        return;
      }
      ttsIndexRef.current = phraseIdx;
      const phrase = queue[phraseIdx];
      setTtsCurrentText(phrase.text);
      if (phrase.chapterIndex !== activeIndex) {
        const totalChapters = book.format === 'txt' ? (txtBook?.chapters.length ?? 0) : epubSectionCount;
        const nextTitle =
          book.format === 'txt'
            ? txtBook?.chapters[phrase.chapterIndex]?.title ?? currentTitle
            : tocTitleBySectionRef.current.get(phrase.chapterIndex) ?? currentTitle;
        const nextFrac = totalChapters > 0 ? Math.min(1, (phrase.chapterIndex + 1) / totalChapters) : fraction;
        setActiveIndex(phrase.chapterIndex);
        setCurrentTitle(nextTitle);
        setFraction(nextFrac);
        void bookStore.updateProgress(book.id, {
          chapterIndex: phrase.chapterIndex,
          chapterTitle: nextTitle,
          fraction: nextFrac,
        });
      }

      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        typeof SpeechSynthesisUtterance === 'undefined'
      ) {
        setTtsNotice('当前运行环境暂不支持系统语音朗读（已展示当前朗读分句）');
        return;
      }

      const dispatchSpeak = () => {
        if (ttsEpochRef.current !== epoch) return;
        try {
          const utt = new SpeechSynthesisUtterance(phrase.text);
          utt.lang = detectSpeechLang(phrase.text);
          utt.rate = ttsRateRef.current;
          utt.onend = () => {
            if (ttsUtteranceRef.current === utt) ttsUtteranceRef.current = null;
            if (ttsEpochRef.current === epoch) {
              speakPhraseAt(phraseIdx + 1, epoch, false);
            }
          };
          utt.onerror = (ev) => {
            const errCode = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
            if (errCode === 'canceled' || errCode === 'interrupted') return;
            if (ttsEpochRef.current === epoch) {
              setTtsNotice('系统语音引擎中断，可点击继续或停止听书');
              setTtsPaused(true);
            }
          };
          // Retain strong reference so iOS WebKit does not GC the utterance before onend
          ttsUtteranceRef.current = utt;
          window.speechSynthesis.speak(utt);
        } catch {
          setTtsNotice('系统语音引擎初始化失败');
        }
      };

      if (needsCancel) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
        if (ttsStartTimerRef.current !== null) {
          window.clearTimeout(ttsStartTimerRef.current);
        }
        ttsStartTimerRef.current = window.setTimeout(() => {
          ttsStartTimerRef.current = null;
          dispatchSpeak();
        }, 40);
      } else {
        dispatchSpeak();
      }
    },
    [
      activeIndex,
      book.format,
      book.id,
      bookStore,
      currentTitle,
      epubSectionCount,
      fraction,
      loadChapterNarrationPhrases,
      stopTts,
      txtBook,
    ],
  );

  const startTtsFromCurrent = useCallback(() => {
    const phrases: NarrationPhrase[] = [];
    if (book.format === 'txt' && txtBook) {
      for (let i = activeIndex; i < Math.min(txtBook.chapters.length, activeIndex + 2); i += 1) {
        const ch = txtBook.chapters[i];
        phrases.push(...splitNarrationPhrases(`${ch.title}\n${getChapterText(txtBook.text, ch)}`, i));
      }
    } else if (epubMode === 'scrolled') {
      for (const sec of epubSections) {
        if (sec.index >= activeIndex) {
          const plain = epubPlainTextMapRef.current.get(sec.index);
          if (plain) phrases.push(...splitNarrationPhrases(plain, sec.index));
        }
      }
    } else {
      const contents = foliateViewRef.current?.renderer?.getContents?.() ?? [];
      for (const item of contents) {
        const text = item.doc?.body?.innerText?.trim() ?? '';
        if (text) phrases.push(...splitNarrationPhrases(text, item.index ?? activeIndex));
      }
    }

    if (phrases.length === 0) {
      setTtsNotice('当前章节暂无可朗读的正文内容');
      return;
    }

    ttsEpochRef.current += 1;
    const epoch = ttsEpochRef.current;
    ttsQueueRef.current = phrases;
    ttsIndexRef.current = 0;
    setTtsNotice(null);
    setTtsActive(true);
    setTtsPaused(false);
    setHudVisible(false);
    speakPhraseAt(0, epoch, true);
  }, [activeIndex, book.format, epubMode, epubSections, speakPhraseAt, txtBook]);

  const toggleTtsPause = useCallback(() => {
    if (!ttsActive) return;
    if (ttsPaused) {
      setTtsPaused(false);
      setTtsNotice(null);
      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        window.speechSynthesis.paused
      ) {
        window.speechSynthesis.resume();
      } else {
        ttsEpochRef.current += 1;
        speakPhraseAt(ttsIndexRef.current, ttsEpochRef.current, true);
      }
    } else {
      setTtsPaused(true);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.pause();
        } catch {
          window.speechSynthesis.cancel();
        }
      }
    }
  }, [speakPhraseAt, ttsActive, ttsPaused]);

  useEffect(() => {
    return () => {
      stopTts();
    };
  }, [book.id, stopTts]);

  // Offline reading time ledger heartbeat (pauses automatically when screen locks or app backgrounds)
  useEffect(() => {
    if (!readingTimeStore) return;
    let lastMark: number | null =
      typeof document === 'undefined' || document.visibilityState === 'visible' ? Date.now() : null;
    const flush = () => {
      if (lastMark === null) return;
      const now = Date.now();
      const elapsedSec = Math.floor((now - lastMark) / 1000);
      if (elapsedSec >= 3) {
        lastMark = now;
        void readingTimeStore.recordSeconds(book.id, elapsedSec, now);
      }
    };
    const pause = () => {
      flush();
      lastMark = null;
    };
    const resume = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (lastMark === null) lastMark = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') resume();
      else pause();
    };
    const timer = window.setInterval(flush, 15_000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    window.addEventListener('pagehide', pause);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', pause);
      pause();
    };
  }, [book.id, readingTimeStore]);

  const captureCurrentPosition = useCallback((): {
    chapterIndex: number;
    chapterTitle: string;
    quoteAnchor: string;
    chapterRatio: number;
    cfi?: string;
  } => {
    let quoteAnchor = currentTitle;
    let chapterRatio = 0;

    if (book.format === 'epub' && epubMode === 'paginated') {
      if (pageSnippetRef.current) {
        quoteAnchor = pageSnippetRef.current;
      } else {
        const pageBody = foliateViewRef.current?.renderer
          ?.getContents?.()
          .find((item) => item.index === activeIndex)?.doc?.body;
        const pageText = (pageBody?.innerText || pageBody?.textContent || '').replace(/\s+/g, ' ').trim();
        if (pageText) quoteAnchor = pageText.slice(0, 48);
      }
      return {
        chapterIndex: activeIndex,
        chapterTitle: currentTitle,
        quoteAnchor,
        chapterRatio: 0,
        cfi: lastCfiRef.current,
      };
    }

    const el = receiptScrollRef.current;
    const activeNode = el?.querySelector<HTMLElement>(`[data-section-index="${activeIndex}"]`);
    if (el && activeNode && activeNode.clientHeight > 0) {
      const containerTop = el.getBoundingClientRect().top;
      chapterRatio = Math.max(
        0,
        Math.min(1, (containerTop - activeNode.getBoundingClientRect().top) / activeNode.clientHeight),
      );
      if (book.format === 'txt') {
        const paras = Array.from(activeNode.querySelectorAll<HTMLElement>('p'));
        const visiblePara = paras.find((p) => p.getBoundingClientRect().bottom > containerTop + 8);
        const text = visiblePara?.textContent?.replace(/\s+/g, ' ').trim();
        if (text) {
          quoteAnchor = text.slice(0, 48);
        } else if (txtBook?.chapters[activeIndex]) {
          quoteAnchor =
            getChapterText(txtBook.text, txtBook.chapters[activeIndex]).trim().slice(0, 48) ||
            currentTitle;
        }
      } else {
        const iframe = activeNode.querySelector('iframe');
        const doc = iframe?.contentDocument;
        if (iframe && doc?.body) {
          const yInFrame = Math.max(0, containerTop - iframe.getBoundingClientRect().top + 12);
          const blocks = Array.from(
            doc.body.querySelectorAll<HTMLElement>('p, h1, h2, h3, li, blockquote, div'),
          );
          const visibleBlock = blocks.find(
            (b) =>
              b.children.length === 0 &&
              b.getBoundingClientRect().bottom > yInFrame &&
              (b.textContent || '').trim().length > 0,
          );
          const text = visibleBlock?.textContent?.replace(/\s+/g, ' ').trim();
          if (text) {
            quoteAnchor = text.slice(0, 48);
          } else {
            const secText = epubPlainTextMapRef.current.get(activeIndex);
            if (secText) quoteAnchor = secText.trim().slice(0, 48);
          }
        }
      }
    }

    return {
      chapterIndex: activeIndex,
      chapterTitle: currentTitle,
      quoteAnchor,
      chapterRatio,
    };
  }, [activeIndex, book.format, currentTitle, epubMode, txtBook]);

  const jumpToChapterByIndex = useCallback(
    async (
      targetIndex: number,
      opts?: { scrollRatio?: number; highlightText?: string; cfi?: string },
    ) => {
      const targetRatio = Math.max(0, Math.min(0.99, opts?.scrollRatio ?? 0));
      if (book.format === 'txt' && txtBook) {
        const clamped = Math.max(0, Math.min(targetIndex, txtBook.chapters.length - 1));
        if (targetRatio > 0.005 || opts?.highlightText) {
          pendingRestoreRef.current = {
            chapterIndex: clamped,
            scrollRatio: targetRatio,
            highlightText: opts?.highlightText,
          };
        } else {
          cancelPendingRestore();
        }
        setShowToc(false);
        setHudVisible(false);
        setTxtRange({
          start: clamped,
          end: Math.min(txtBook.chapters.length - 1, clamped + 1),
        });
        setActiveIndex(clamped);
        const ch = txtBook.chapters[clamped];
        setCurrentTitle(ch?.title ?? '正文');
        const nextFrac =
          txtBook.chapters.length > 0
            ? Math.min(1, (clamped + Math.max(0.05, targetRatio)) / txtBook.chapters.length)
            : 1;
        setFraction(nextFrac);
        if (!pendingRestoreRef.current && receiptScrollRef.current) {
          restoringScrollRef.current = true;
          receiptScrollRef.current.scrollTop = 0;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              restoringScrollRef.current = false;
            });
          });
        }
        cancelPendingProgress();
        void bookStore.updateProgress(book.id, {
          chapterIndex: clamped,
          chapterTitle: ch?.title ?? '正文',
          scrollRatio: targetRatio,
          fraction: nextFrac,
        });
        return;
      }
      const parsedBook = epubBookRef.current;
      if (!parsedBook) return;
      cancelPendingRestore();
      const total = parsedBook.sections?.length ?? 0;
      const clamped = Math.max(0, Math.min(targetIndex, Math.max(0, total - 1)));
      if (epubMode === 'paginated') {
        setShowToc(false);
        setHudVisible(false);
        if (opts?.cfi) {
          try {
            await foliateViewRef.current?.goTo(opts.cfi);
            return;
          } catch {
            // Fall back to chapter index
          }
        }
        await foliateViewRef.current?.goTo(clamped);
        return;
      }
      const loaded: LoadedEpubSection[] = [];
      for (let idx = clamped; idx < Math.min(total, clamped + 2); idx += 1) {
        const rendered = await loadSingleEpubSection(parsedBook, idx);
        if (rendered) loaded.push(rendered);
      }
      const keepIndices = new Set(loaded.map((l) => l.index));
      const toUnload = epubSections.filter((s) => !keepIndices.has(s.index));
      unloadRemovedEpubSections(toUnload);

      if (targetRatio > 0.005 || opts?.highlightText) {
        pendingRestoreRef.current = {
          chapterIndex: clamped,
          scrollRatio: targetRatio,
          highlightText: opts?.highlightText,
        };
      }
      setShowToc(false);
      setHudVisible(false);
      setEpubSections(loaded);
      setActiveIndex(clamped);
      const label = loaded[0]?.title || tocTitleBySectionRef.current.get(clamped) || book.title;
      setCurrentTitle(label);
      const nextFrac = total > 0 ? Math.min(1, (clamped + Math.max(0.05, targetRatio)) / total) : 1;
      setFraction(nextFrac);
      if (!pendingRestoreRef.current && receiptScrollRef.current) {
        restoringScrollRef.current = true;
        receiptScrollRef.current.scrollTop = 0;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            restoringScrollRef.current = false;
          });
        });
      }
      void bookStore.updateProgress(book.id, {
        chapterIndex: clamped,
        chapterTitle: label,
        scrollRatio: targetRatio,
        fraction: nextFrac,
      });
    },
    [
      book.format,
      book.id,
      book.title,
      bookStore,
      cancelPendingRestore,
      epubMode,
      epubSections,
      loadSingleEpubSection,
      txtBook,
      unloadRemovedEpubSections,
    ],
  );

  const handleAddBookmarkHere = useCallback(async () => {
    const pos = captureCurrentPosition();
    const { added } = await bookmarkStore.addBookmark({
      bookId: book.id,
      chapterIndex: pos.chapterIndex,
      chapterTitle: pos.chapterTitle,
      quoteAnchor: pos.quoteAnchor,
      scrollRatio: pos.chapterRatio,
      cfi: pos.cfi,
    });
    await reloadBookmarks();
    setBookmarkNotice(added ? '已添加文字锚点书签（独立于阅读进度）' : '该位置已有书签，未重复添加');
    return added;
  }, [book.id, bookmarkStore, captureCurrentPosition, reloadBookmarks]);

  const handleSwitchTxtEncoding = useCallback(
    async (nextEnc: string) => {
      const bytes = txtRawBytesRef.current;
      if (!bytes || book.format !== 'txt') return;
      const parsed = parseTxtBook(bytes, nextEnc);
      setTxtBook(parsed);
      setTxtEncoding(nextEnc === 'auto' ? parsed.encoding : nextEnc);
      const safeStart = Math.max(0, Math.min(activeIndex, parsed.chapters.length - 1));
      setTxtRange({
        start: safeStart,
        end: Math.min(parsed.chapters.length - 1, safeStart + 1),
      });
      setActiveIndex(safeStart);
      setCurrentTitle(parsed.chapters[safeStart]?.title ?? '正文');
      await bookStore.updateMetadata(book.id, {
        encoding: nextEnc === 'auto' ? parsed.encoding : nextEnc,
        chapterCount: parsed.chapters.length,
      });
      setEncodingNotice(`已切换文本编码为 ${parsed.encoding}（当前阅读章节已保留）`);
    },
    [activeIndex, book.format, book.id, bookStore],
  );

  const runInBookSearch = useCallback(
    async (maxHits: number) => {
      const q = searchQuery.trim();
      if (!q) {
        setSearchResult(null);
        return;
      }
      if (book.format === 'txt' && txtBook) {
        setSearchResult(searchTxtBook(txtBook, q, maxHits));
        return;
      }

      // Full-book EPUB search across ALL spine sections (including unloaded chapters!)
      const parsedBook = epubBookRef.current;
      const total = parsedBook?.sections?.length ?? 0;
      if (!parsedBook || total === 0) {
        setSearchResult(searchBookSections([], q, maxHits));
        return;
      }

      const epoch = ++searchEpochRef.current;
      setSearchingBook(true);
      try {
        const loadedIndices = new Set(epubSections.map((s) => s.index));
        const sections: SearchableBookSection[] = [];
        for (let idx = 0; idx < total; idx += 1) {
          if (searchEpochRef.current !== epoch) return;
          let text = epubPlainTextMapRef.current.get(idx);
          if (text === undefined) {
            const sec = parsedBook.sections?.[idx] as
              | {
                  createDocument?: () => Promise<Document | null>;
                  load?: () => Promise<string>;
                  unload?: () => void;
                }
              | undefined;
            try {
              const extractCleanText = (doc: Document | null | undefined) => {
                if (!doc?.body) return '';
                const clone = doc.body.cloneNode(true) as HTMLElement;
                clone.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
                return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
              };
              if (sec?.createDocument) {
                const doc = await sec.createDocument();
                text = extractCleanText(doc);
              } else if (sec?.load) {
                const url = await sec.load();
                const resp = await fetch(url);
                const html = await resp.text();
                const doc = new DOMParser().parseFromString(html, 'text/html');
                text = extractCleanText(doc);
                if (!loadedIndices.has(idx)) {
                  sec.unload?.();
                }
              } else {
                text = '';
              }
            } catch {
              text = '';
            }
            epubPlainTextMapRef.current.set(idx, text);
          }
          if (text) {
            sections.push({
              chapterIndex: idx,
              chapterTitle: tocTitleBySectionRef.current.get(idx) ?? `第 ${idx + 1} 节`,
              text,
            });
          }
        }
        if (searchEpochRef.current === epoch) {
          setSearchResult(searchBookSections(sections, q, maxHits));
        }
      } finally {
        if (searchEpochRef.current === epoch) {
          setSearchingBook(false);
        }
      }
    },
    [book.format, epubSections, searchQuery, txtBook],
  );

  const handleSubmitInBookSearch = useCallback(async () => {
    setSearchLimit(100);
    await runInBookSearch(100);
  }, [runInBookSearch]);

  const handleLoadMoreSearchHits = useCallback(async () => {
    const nextLimit = searchLimit + 100;
    setSearchLimit(nextLimit);
    await runInBookSearch(nextLimit);
  }, [runInBookSearch, searchLimit]);

  const handleSelectSearchHit = useCallback(
    async (hit: BookSearchHit) => {
      // Capture origin strictly before FIRST search jump; subsequent jumps preserve first origin
      if (!returnFromSearchAnchor) {
        const pos = captureCurrentPosition();
        setReturnFromSearchAnchor({
          chapterIndex: pos.chapterIndex,
          chapterTitle: pos.chapterTitle,
          chapterRatio: pos.chapterRatio,
          cfi: pos.cfi,
        });
      }
      let approxRatio = 0;
      if (book.format === 'txt' && txtBook?.chapters[hit.chapterIndex]) {
        const chLen = Math.max(1, txtBook.chapters[hit.chapterIndex].charCount);
        approxRatio = Math.max(0, Math.min(0.95, hit.utf16Offset / chLen));
      } else {
        const plainLen = epubPlainTextMapRef.current.get(hit.chapterIndex)?.length ?? 0;
        if (plainLen > 0) {
          approxRatio = Math.max(0, Math.min(0.95, hit.utf16Offset / plainLen));
        }
      }
      await jumpToChapterByIndex(hit.chapterIndex, {
        scrollRatio: approxRatio,
        highlightText: hit.match,
      });
    },
    [book.format, captureCurrentPosition, jumpToChapterByIndex, returnFromSearchAnchor, txtBook],
  );

  const handleReturnFromSearch = useCallback(async () => {
    if (!returnFromSearchAnchor) return;
    const target = returnFromSearchAnchor;
    await jumpToChapterByIndex(target.chapterIndex, {
      scrollRatio: target.chapterRatio,
      cfi: target.cfi,
    });
    setReturnFromSearchAnchor(null);
  }, [jumpToChapterByIndex, returnFromSearchAnchor]);

  const jumpToEpubToc = useCallback(
    async (href: string, label?: string) => {
      setShowToc(false);
      setHudVisible(false);
      if (epubMode === 'paginated') {
        await foliateViewRef.current?.goTo(href);
        return;
      }

      const parsedBook = epubBookRef.current;
      if (!parsedBook) return;
      const resolved = parsedBook.resolveHref?.(href);
      const targetIdx = resolved?.index ?? 0;
      const hashIdx = href.indexOf('#');
      const fragmentId = hashIdx >= 0 ? decodeURIComponent(href.slice(hashIdx + 1)) : undefined;

      const existingNode = receiptScrollRef.current?.querySelector<HTMLElement>(
        `[data-section-index="${targetIdx}"]`,
      );
      if (existingNode) {
        if (fragmentId) {
          const iframe = existingNode.querySelector('iframe');
          const doc = iframe?.contentDocument;
          const fragEl = doc?.getElementById(fragmentId);
          if (iframe && fragEl && receiptScrollRef.current) {
            const el = receiptScrollRef.current;
            el.scrollTop = Math.max(
              0,
              el.scrollTop +
                (iframe.getBoundingClientRect().top - el.getBoundingClientRect().top) +
                fragEl.getBoundingClientRect().top -
                16,
            );
          } else {
            existingNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        } else {
          existingNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        setActiveIndex(targetIdx);
        if (label) setCurrentTitle(label);
        return;
      }

      const total = parsedBook.sections?.length ?? 0;
      const loaded: LoadedEpubSection[] = [];
      for (let idx = targetIdx; idx < Math.min(total, targetIdx + 2); idx += 1) {
        const rendered = await loadSingleEpubSection(parsedBook, idx);
        if (rendered) loaded.push(rendered);
      }
      const keepIndices = new Set(loaded.map((l) => l.index));
      unloadRemovedEpubSections(epubSections.filter((s) => !keepIndices.has(s.index)));
      if (fragmentId) {
        pendingRestoreRef.current = { chapterIndex: targetIdx, scrollRatio: 0, fragmentId };
      }
      setEpubSections(loaded);
      setActiveIndex(targetIdx);
      setCurrentTitle(label || loaded[0]?.title || book.title);
      if (receiptScrollRef.current) {
        markScrollRestoring(2);
        receiptScrollRef.current.scrollTop = 0;
      }
      cancelPendingProgress();
      void bookStore.updateProgress(book.id, {
        chapterIndex: targetIdx,
        chapterTitle: label || loaded[0]?.title || book.title,
        fraction: total > 0 ? (targetIdx + 1) / total : 1,
      });
    },
    [book.id, book.title, bookStore, epubMode, loadSingleEpubSection],
  );

  const loadPreviousChapter = useCallback(async () => {
    const el = receiptScrollRef.current;
    if (book.format === 'txt' && txtBook && txtRange.start > 0) {
      if (el) prependAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
      setTxtRange((prev) => ({ start: Math.max(0, prev.start - 1), end: prev.end }));
      return;
    }
    if (book.format === 'epub' && epubBookRef.current && epubSections.length > 0) {
      const firstIdx = epubSections[0].index;
      if (firstIdx <= 0) return;
      const rendered = await loadSingleEpubSection(epubBookRef.current, firstIdx - 1);
      if (rendered) {
        if (el) prependAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
        setEpubSections((prev) => [rendered, ...prev]);
      }
    }
  }, [book.format, epubSections, loadSingleEpubSection, txtBook, txtRange.start]);

  const handleToggleEpubMode = useCallback(async () => {
    const nextMode = epubMode === 'scrolled' ? 'paginated' : 'scrolled';
    setEpubMode(nextMode);
    handleUpdateReaderPrefs({ ...readerPrefs, epubFlowMode: nextMode });
    if (nextMode === 'scrolled') {
      const parsedBook = epubBookRef.current;
      if (parsedBook) {
        const total = parsedBook.sections?.length ?? 0;
        const clamped = Math.max(0, Math.min(activeIndex, Math.max(0, total - 1)));
        const loaded: LoadedEpubSection[] = [];
        for (let idx = clamped; idx < Math.min(total, clamped + 2); idx += 1) {
          const rendered = await loadSingleEpubSection(parsedBook, idx);
          if (rendered) loaded.push(rendered);
        }
        const keepIndices = new Set(loaded.map((l) => l.index));
        unloadRemovedEpubSections(epubSections.filter((s) => !keepIndices.has(s.index)));
        setEpubSections(loaded);
        requestAnimationFrame(() => {
          if (receiptScrollRef.current) {
            restoringScrollRef.current = true;
            receiptScrollRef.current.scrollTop = 0;
            requestAnimationFrame(() => {
              restoringScrollRef.current = false;
            });
          }
        });
      }
    }
  }, [
    activeIndex,
    epubMode,
    epubSections,
    handleUpdateReaderPrefs,
    loadSingleEpubSection,
    readerPrefs,
    unloadRemovedEpubSections,
  ]);

  const handleLaunchTheater = useCallback(() => {
    const paginated = book.format === 'epub' && epubMode === 'paginated';
    const readAnchor = paginated
      ? pageAnchorRef.current
      : scrolledReadAnchor(receiptScrollRef.current, book.format, activeIndex);
    const openingAnchor = readAnchor ? null : paginated
      ? pageOpeningRef.current
      : firstScreenAnchor(receiptScrollRef.current, book.format, activeIndex);
    const position = readAnchor ?? openingAnchor;
    let excerpt = '';
    if (book.format === 'txt' && txtBook) {
      excerpt = txtOpening(txtBook, activeIndex, position);
    } else if (book.format === 'epub') {
      const body = paginated
        ? foliateViewRef.current?.renderer?.getContents?.().find((item) => item.index === activeIndex)?.doc?.body
        : receiptScrollRef.current?.querySelector<HTMLIFrameElement>(
            `[data-section-index="${activeIndex}"] iframe`,
          )?.contentDocument?.body;
      excerpt = epubOpening(body, activeIndex, position);
    }

    if (!excerpt) {
      excerpt = `当前正在阅读《${book.title}》的「${currentTitle}」。`;
    }

    void flushPendingProgress();
    onStartTheaterFromBook({
      bookId: book.id,
      bookTitle: book.title,
      author: book.author,
      chapterTitle: currentTitle,
      chapterIndex: activeIndex,
      readAnchor,
      openingAnchor,
      encoding: txtBook?.encoding,
      fraction,
      excerpt,
    });
  }, [
    activeIndex,
    book,
    currentTitle,
    epubMode,
    fraction,
    onStartTheaterFromBook,
    txtBook,
  ]);

  const handleNavigateEpubHref = useCallback(
    (href: string) => {
      void jumpToEpubToc(href);
    },
    [jumpToEpubToc],
  );

  const handleToggleHud = useCallback(() => {
    tactile.tap();
    setHudVisible((v) => !v);
  }, []);

  const handlePlainTextReady = useCallback((idx: number, plain: string, detectedTitle?: string) => {
    epubPlainTextMapRef.current.set(idx, plain);
    if (detectedTitle && !tocTitleBySectionRef.current.has(idx)) {
      tocTitleBySectionRef.current.set(idx, detectedTitle);
    }
  }, []);

  const handleReceiptTap = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a,button,input')) return;
    const sel = window.getSelection?.();
    if (sel && sel.toString().trim().length > 0) return;
    tactile.tap();
    setHudVisible((v) => !v);
  }, []);

  const visibleTxtChapters = useMemo(() => {
    if (!txtBook) return [];
    const list: Array<{ index: number; title: string; paragraphs: string[] }> = [];
    for (let i = txtRange.start; i <= Math.min(txtRange.end, txtBook.chapters.length - 1); i += 1) {
      const ch = txtBook.chapters[i];
      const paragraphs = getChapterText(txtBook.text, ch)
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
      const normalizedTitle = ch.title.replace(/\s+/g, ' ').trim();
      if (
        paragraphs.length > 0 &&
        paragraphs[0].replace(/\s+/g, ' ').trim() === normalizedTitle
      ) {
        paragraphs.shift();
      }
      list.push({ index: ch.index, title: ch.title, paragraphs });
    }
    return list;
  }, [txtBook, txtRange]);

  const hasPrevious =
    (book.format === 'txt' && txtRange.start > 0) ||
    (book.format === 'epub' && epubMode === 'scrolled' && (epubSections[0]?.index ?? 0) > 0);

  const txtEncodingPreviewSample = useMemo(() => {
    if (book.format !== 'txt' || !txtBook) return '';
    const ch = txtBook.chapters[activeIndex] ?? txtBook.chapters[0];
    if (!ch) return '';
    const lines = getChapterText(txtBook.text, ch)
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const normalizedTitle = ch.title.replace(/\s+/g, ' ').trim();
    if (lines.length > 0 && lines[0].replace(/\s+/g, ' ').trim() === normalizedTitle) {
      lines.shift();
    }
    const body = lines.join(' ').slice(0, 120);
    return body ? `${ch.title}\n${body}` : ch.title;
  }, [activeIndex, book.format, txtBook]);

  const triggerQuickToast = useCallback((msg: string) => {
    setQuickToast(msg);
    if (quickToastTimerRef.current !== null) {
      window.clearTimeout(quickToastTimerRef.current);
    }
    quickToastTimerRef.current = window.setTimeout(() => {
      quickToastTimerRef.current = null;
      setQuickToast((cur) => (cur === msg ? null : cur));
    }, 2400);
  }, []);

  const handleQuickBookmarkFromTopHud = useCallback(async () => {
    const added = await handleAddBookmarkHere();
    if (added) tactile.confirm();
    else tactile.select();
    triggerQuickToast(added ? '已记录当前位置书签' : '该位置已有书签，未重复添加');
  }, [handleAddBookmarkHere, triggerQuickToast]);

  return (
    <div
      className="ub-reader-root"
      style={readerThemeStyle}
      data-reader-theme={readerPrefs.themeId}
      data-testid="book-reader-view"
    >
      {/* Solid Opaque Top Overlay HUD (hidden by default so zero pixels overlap book text) */}
      <div
        className={`ub-reader-hud-top ${hudVisible ? '' : 'is-hidden'}`}
        aria-hidden={!hudVisible}
        data-testid="reader-hud-top"
      >
        <div className="ub-rd-hud-lead">
          <button
            type="button"
            className="ub-rd-hud-btn"
            onClick={() => void handleBack()}
          >
            ← 书架
          </button>
          <span className="ub-rd-hud-title">{book.title}</span>
        </div>

        <div className="ub-rd-hud-actions">
          {returnFromSearchAnchor && (
            <button
              type="button"
              className="ub-rd-hud-btn is-accent-soft"
              data-testid="btn-return-from-search"
              onClick={() => void handleReturnFromSearch()}
            >
              回到搜索前
            </button>
          )}
          <button
            type="button"
            className="ub-rd-hud-icon-btn"
            data-testid="btn-quick-bookmark"
            title="在当前位置加书签"
            aria-label="在当前位置加书签"
            onClick={() => void handleQuickBookmarkFromTopHud()}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
            </svg>
          </button>
          <button
            type="button"
            className="ub-rd-hud-cta"
            data-testid="btn-enter-theater-from-reader"
            onClick={handleLaunchTheater}
          >
            从此处入戏
          </button>
        </div>
      </div>

      {/* Main Unobstructed Reading Body */}
      <div className="ub-reader-body">
        {showToc && (
          <div
            className="ub-rd-drawer-backdrop"
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) {
                e.preventDefault();
                setShowToc(false);
              }
            }}
          >
            <aside
              className="ub-toc-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="目录、书签与全书搜索"
              data-testid="reader-toc"
              style={
                tocDragOffsetX !== 0
                  ? {
                      transform: `translate3d(${tocDragOffsetX}px, 0, 0)`,
                      transition: 'none',
                    }
                  : undefined
              }
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement | null)?.closest('input')) return;
                tocSwipeStartRef.current = { x: e.clientX, y: e.clientY };
              }}
              onPointerMove={(e) => {
                const start = tocSwipeStartRef.current;
                if (!start || tactile.isReducedMotion()) return;
                const dx = e.clientX - start.x;
                const dy = e.clientY - start.y;
                if (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.35) {
                  setTocDragOffsetX(Math.max(-220, dx));
                }
              }}
              onPointerUp={() => {
                if (tocDragOffsetX < -72) {
                  tactile.sheetClose();
                  setShowToc(false);
                }
                tocSwipeStartRef.current = null;
                setTocDragOffsetX(0);
              }}
              onPointerCancel={() => {
                tocSwipeStartRef.current = null;
                setTocDragOffsetX(0);
              }}
            >
              <div className="ub-toc-drawer-head">
                <div
                  ref={tocTabsRef}
                  className="ub-toc-tabs"
                  role="tablist"
                  aria-label="目录与检索"
                  data-sliding-ready={tocTabPill.ready ? 'true' : 'false'}
                >
                  {tocTabPill.ready && (
                    <span
                      aria-hidden="true"
                      className="ub-seg-pill ub-toc-tab-pill"
                      style={{
                        width: `${tocTabPill.width}px`,
                        height: `${tocTabPill.height}px`,
                        transform: `translate3d(${tocTabPill.x}px, ${tocTabPill.y}px, 0)`,
                      }}
                    />
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tocPanelTab === 'toc'}
                    className={`ub-toc-tab ${tocPanelTab === 'toc' ? 'is-active' : ''}`}
                    data-testid="reader-tab-toc"
                    onClick={() => {
                      if (tocPanelTab !== 'toc') tactile.select();
                      setTocPanelTab('toc');
                    }}
                  >
                    目录
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tocPanelTab === 'bookmarks'}
                    className={`ub-toc-tab ${tocPanelTab === 'bookmarks' ? 'is-active' : ''}`}
                    data-testid="reader-tab-bookmarks"
                    onClick={() => {
                      if (tocPanelTab !== 'bookmarks') tactile.select();
                      setTocPanelTab('bookmarks');
                    }}
                  >
                    书签 ({bookmarks.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tocPanelTab === 'search'}
                    className={`ub-toc-tab ${tocPanelTab === 'search' ? 'is-active' : ''}`}
                    data-testid="reader-tab-search"
                    onClick={() => {
                      if (tocPanelTab !== 'search') tactile.select();
                      setTocPanelTab('search');
                    }}
                  >
                    搜正文
                  </button>
                </div>
                <button
                  type="button"
                  className="ub-rd-hud-btn"
                  onClick={() => {
                    tactile.sheetClose();
                    setShowToc(false);
                  }}
                >
                  收起
                </button>
              </div>

              {tocPanelTab === 'toc' && (
                <div className="ub-toc-list" ref={tocListRef}>
                  {book.format === 'txt' && txtBook
                    ? txtBook.chapters.map((ch) => (
                        <button
                          key={ch.index}
                          type="button"
                          className={`ub-toc-item ${ch.index === activeIndex ? 'is-active' : ''}`}
                          onClick={() => jumpToTxtChapter(ch.index)}
                        >
                          <span className="ub-toc-item-idx ub-mono">
                            {String(ch.index + 1).padStart(2, '0')}
                          </span>
                          <span className="ub-toc-item-label">{ch.title}</span>
                        </button>
                      ))
                    : epubToc.map((item, i) => (
                        <button
                          key={`${item.href}-${i}`}
                          type="button"
                          className={`ub-toc-item ${
                            item.sectionIndex !== undefined
                              ? item.sectionIndex === activeIndex
                                ? 'is-active'
                                : ''
                              : item.label === currentTitle
                                ? 'is-active'
                                : ''
                          }`}
                          style={{ paddingLeft: 12 + item.depth * 14 }}
                          onClick={() => void jumpToEpubToc(item.href, item.label)}
                        >
                          <span className="ub-toc-item-label">{item.label}</span>
                        </button>
                      ))}
                </div>
              )}

              {tocPanelTab === 'bookmarks' && (
                <div className="ub-toc-list" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="ub-rd-action-btn is-primary"
                    data-testid="btn-add-bookmark"
                    onClick={() => void handleAddBookmarkHere()}
                  >
                    + 在当前位置加书签
                  </button>
                  {bookmarkNotice && (
                    <p className="ub-rd-notice-line" data-testid="bookmark-notice">
                      {bookmarkNotice}
                    </p>
                  )}
                  {bookmarks.length === 0 ? (
                    <p className="ub-rd-empty-hint">
                      暂无书签，点击上方即可收藏当前文字锚点。
                    </p>
                  ) : (
                    bookmarks.map((bm) => (
                      <div key={bm.id} className="ub-rd-list-card" data-testid="bookmark-item">
                        <button
                          type="button"
                          className="ub-rd-list-card-hit"
                          onClick={() =>
                            void jumpToChapterByIndex(bm.chapterIndex, {
                              scrollRatio: bm.scrollRatio,
                              highlightText: bm.quoteAnchor,
                              cfi: bm.cfi,
                            })
                          }
                        >
                          <strong>{bm.chapterTitle}</strong>
                          <span className="ub-rd-list-card-quote">「{bm.quoteAnchor}」</span>
                        </button>
                        <div className="ub-rd-list-card-end">
                          <button
                            type="button"
                            className="ub-rd-mini-danger"
                            data-testid="btn-delete-bookmark"
                            onClick={async () => {
                              await bookmarkStore.deleteBookmark(bm.id);
                              await reloadBookmarks();
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {tocPanelTab === 'search' && (
                <div className="ub-toc-list" style={{ gap: 8 }}>
                  <div className="ub-rd-search-row">
                    <input
                      className="ub-rd-search-input"
                      data-testid="input-book-search"
                      placeholder="输入全书关键词（不改进度）"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSubmitInBookSearch();
                      }}
                    />
                    <button
                      type="button"
                      className="ub-rd-hud-cta"
                      data-testid="btn-submit-book-search"
                      disabled={searchingBook}
                      onClick={() => void handleSubmitInBookSearch()}
                    >
                      {searchingBook ? '扫描…' : '搜索'}
                    </button>
                  </div>
                  {searchResult && (
                    <p className="ub-rd-notice-line" data-testid="book-search-summary">
                      共找到 {searchResult.hits.length} 条命中
                      {searchResult.hasMore ? '（可继续加载更多）' : ''}
                    </p>
                  )}
                  {searchResult?.hits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      className="ub-rd-search-hit"
                      data-testid="book-search-hit"
                      onClick={() => void handleSelectSearchHit(hit)}
                    >
                      <strong>{hit.chapterTitle}</strong>
                      <div className="ub-rd-search-snippet">
                        {hit.before}
                        <mark>{hit.match}</mark>
                        {hit.after}
                      </div>
                    </button>
                  ))}
                  {searchResult?.hasMore && (
                    <button
                      type="button"
                      className="ub-rd-action-btn"
                      data-testid="btn-more-book-hits"
                      disabled={searchingBook}
                      onClick={() => void handleLoadMoreSearchHits()}
                    >
                      {searchingBook ? '加载中…' : '加载更多命中'}
                    </button>
                  )}
                </div>
              )}
            </aside>
          </div>
        )}

        {error ? (
          <div style={{ padding: 24, color: 'var(--ub-rd-seal)' }}>打开失败：{error}</div>
        ) : book.format === 'txt' || epubMode === 'scrolled' ? (
          <div
            ref={receiptScrollRef}
            className="ub-txt-reader-scroll"
            style={{
              paddingLeft: `calc(${readerPrefs.horizontalPaddingPx}px + env(safe-area-inset-left, 0px))`,
              paddingRight: `calc(${readerPrefs.horizontalPaddingPx}px + env(safe-area-inset-right, 0px))`,
            }}
            data-testid={book.format === 'txt' ? 'txt-reader-content' : 'epub-receipt-scroll'}
            onScroll={handleReceiptScroll}
            onClick={handleReceiptTap}
            onPointerDown={() => {
              if (pendingRestoreRef.current) cancelPendingRestore();
            }}
            onTouchStart={() => {
              if (pendingRestoreRef.current) cancelPendingRestore();
              if (autoReadActive && !autoReadPaused) setAutoReadPaused(true);
            }}
            onWheel={() => {
              if (pendingRestoreRef.current) cancelPendingRestore();
              if (autoReadActive && !autoReadPaused) setAutoReadPaused(true);
            }}
          >
            {loading ? (
              <p className="ub-rd-empty-hint" style={{ textAlign: 'center', paddingTop: 42 }}>
                正在展开书卷…
              </p>
            ) : (
              <article
                className="ub-txt-article ub-rd-prose"
                data-custom-font={activeFontSpec?.family ?? ''}
                style={
                  {
                    fontFamily: activeFontSpec
                      ? `"${activeFontSpec.family}", var(--ub-font-reading)`
                      : 'var(--ub-font-reading)',
                    fontSize: `${readerPrefs.fontSizePx}px`,
                    lineHeight: readerPrefs.lineHeight,
                    '--ub-rd-para-gap': `${readerPrefs.paragraphGapEm}em`,
                    '--ub-rd-indent':
                      book.format === 'txt' ? `${readerPrefs.txtFirstLineIndentEm}em` : '0em',
                  } as React.CSSProperties
                }
              >
                {hasPrevious && (
                  <div style={{ textAlign: 'center', marginBottom: 18 }}>
                    <button
                      type="button"
                      className="ub-rd-hud-btn"
                      onClick={() => void loadPreviousChapter()}
                    >
                      ↑ 载入上一章
                    </button>
                  </div>
                )}

                {book.format === 'txt'
                  ? visibleTxtChapters.map((ch) => (
                      <section
                        key={ch.index}
                        className="ub-receipt-chapter"
                        data-section-index={ch.index}
                      >
                        <h2 className="ub-receipt-chapter-title">{ch.title}</h2>
                        {ch.paragraphs.map((para, pIdx) => (
                          <p key={pIdx}>{para}</p>
                        ))}
                      </section>
                    ))
                  : epubSections.map((sec) => (
                      <EpubReceiptSectionFrame
                        key={sec.index}
                        section={sec}
                        themeCss={authorPreservingCss}
                        customFontSpec={activeFontSpec}
                        onTapContent={handleToggleHud}
                        onNavigateHref={handleNavigateEpubHref}
                        onPlainTextReady={handlePlainTextReady}
                        onLayoutHeight={handleEpubSectionLayoutHeight}
                      />
                    ))}

                <div className="ub-rd-end-mark">
                  {loadingMore
                    ? '正在无缝续接下一章…'
                    : (book.format === 'txt' &&
                        txtBook &&
                        txtRange.end >= txtBook.chapters.length - 1) ||
                      (book.format === 'epub' &&
                        (epubSections[epubSections.length - 1]?.index ?? -1) >=
                          epubSectionCount - 1)
                      ? '— 已至全书末尾 —'
                      : '继续向下滑动自动续接下一章'}
                </div>
              </article>
            )}
          </div>
        ) : (
          <div
            className="ub-epub-reader-wrap"
            style={{
              paddingLeft: `calc(${readerPrefs.horizontalPaddingPx}px + env(safe-area-inset-left, 0px))`,
              paddingRight: `calc(${readerPrefs.horizontalPaddingPx}px + env(safe-area-inset-right, 0px))`,
            }}
          >
            <div
              ref={bindPaginatedHost}
              className="ub-epub-host"
              data-testid="epub-reader-host"
            />
          </div>
        )}

        {/* Quick subtle feedback toast (e.g. bookmark added) */}
        {quickToast && (
          <div className="ub-rd-toast" role="status">
            {quickToast}
          </div>
        )}

        {/* Compact Floating Auto-Read Control Pill */}
        {autoReadActive && (
          <div
            className="ub-reader-floating-pill"
            style={{
              bottom: hudVisible ? '132px' : '16px',
            }}
            data-testid="reader-autoread-pill"
          >
            <span className="ub-rd-pill-label">自动阅读</span>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-autoread-slower"
              onClick={() => setAutoReadSpeedPx((s) => Math.max(12, s - 10))}
            >
              -
            </button>
            <span className="ub-mono" data-testid="autoread-speed-val">
              {autoReadSpeedPx}px/s
            </span>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-autoread-faster"
              onClick={() => setAutoReadSpeedPx((s) => Math.min(200, s + 10))}
            >
              +
            </button>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-autoread-toggle-pause"
              onClick={() => setAutoReadPaused((p) => !p)}
            >
              {autoReadPaused ? '继续' : '暂停'}
            </button>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-autoread-stop"
              onClick={() => {
                setAutoReadActive(false);
                setAutoReadPaused(false);
              }}
            >
              退出
            </button>
          </div>
        )}

        {/* Compact Floating System Narration (TTS) Pill */}
        {ttsActive && (
          <div
            className="ub-reader-floating-pill"
            style={{
              bottom: `${(hudVisible ? 132 : 16) + (autoReadActive ? 52 : 0)}px`,
            }}
            data-testid="reader-tts-pill"
          >
            <span className="ub-rd-pill-label">听书</span>
            <span className="ub-rd-pill-phrase" data-testid="tts-current-phrase">
              {ttsNotice || ttsCurrentText || '准备朗读…'}
            </span>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-tts-rate"
              onClick={() => {
                const nextRate = ttsRate >= 1.75 ? 0.75 : Number((ttsRate + 0.25).toFixed(2));
                setTtsRate(nextRate);
                ttsRateRef.current = nextRate;
              }}
            >
              {ttsRate}x
            </button>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-tts-pause"
              onClick={toggleTtsPause}
            >
              {ttsPaused ? '继续' : '暂停'}
            </button>
            <button
              type="button"
              className="ub-rd-pill-btn"
              data-testid="btn-tts-stop"
              onClick={stopTts}
            >
              停止
            </button>
          </div>
        )}
      </div>

      {/* Slim Non-Overlapping Dedicated Status Footer (zero text overlap!) */}
      <footer
        className={`ub-reader-footer-bar ${hudVisible ? 'is-hud-open' : ''}`}
        data-testid="reader-footer-bar"
      >
        <div className="ub-rd-footer-lead">
          <button
            type="button"
            className="ub-reader-footer-btn"
            onClick={() => void handleBack()}
            aria-label="返回书架"
          >
            ←
          </button>
          <span className="ub-rd-footer-chapter">{currentTitle}</span>
        </div>

        <div className="ub-rd-footer-end">
          <span className="ub-mono ub-epub-pager">{Math.round(fraction * 100)}%</span>
          <button
            type="button"
            className="ub-reader-footer-btn is-menu"
            data-testid="btn-toggle-reader-hud"
            onClick={() => setHudVisible((v) => !v)}
          >
            {hudVisible ? '收起' : '菜单'}
          </button>
        </div>
      </footer>

      {/* Solid Opaque Bottom Control Dock (independent, clearly separated reading tools) */}
      <div
        className={`ub-reader-hud-bottom ${hudVisible ? '' : 'is-hidden'}`}
        aria-hidden={!hudVisible}
        data-testid="reader-hud-bottom"
      >
        <div className="ub-rd-dock-inner">
          <div className="ub-rd-dock-context">
            <div className="ub-rd-dock-chapter-lead">
              <span className="ub-rd-dock-marker" aria-hidden="true">
                <i className="ub-rd-dock-dot" />
                <i className="ub-rd-dock-bar" />
              </span>
              <span className="ub-rd-dock-chapter">{currentTitle}</span>
            </div>
            <div className="ub-rd-dock-context-right">
              <span className="ub-mono ub-rd-dock-pct">{Math.round(fraction * 100)}%</span>
              {book.format === 'epub' && epubMode === 'paginated' ? (
                <div className="ub-rd-pager-btns">
                  <button
                    type="button"
                    className="ub-rd-pill-btn"
                    onClick={() => void foliateViewRef.current?.prev()}
                  >
                    上页
                  </button>
                  <button
                    type="button"
                    className="ub-rd-pill-btn"
                    onClick={() => void foliateViewRef.current?.next()}
                  >
                    下页
                  </button>
                </div>
              ) : (
                <div className="ub-rd-pager-btns">
                  <button
                    type="button"
                    className="ub-rd-pill-btn"
                    data-testid="btn-reader-prev-chapter"
                    disabled={activeIndex <= 0}
                    onClick={() => void jumpToChapterByIndex(activeIndex - 1)}
                  >
                    上章
                  </button>
                  <button
                    type="button"
                    className="ub-rd-pill-btn"
                    data-testid="btn-reader-next-chapter"
                    disabled={
                      book.format === 'txt'
                        ? !txtBook || activeIndex >= txtBook.chapters.length - 1
                        : activeIndex >= epubSectionCount - 1
                    }
                    onClick={() => void jumpToChapterByIndex(activeIndex + 1)}
                  >
                    下章
                  </button>
                </div>
              )}
              <button
                type="button"
                className="ub-rd-hud-btn"
                data-testid="btn-close-reader-hud"
                onClick={() => setHudVisible(false)}
              >
                收起
              </button>
            </div>
          </div>

          <div className="ub-rd-tool-grid">
            <button
              type="button"
              className="ub-rd-tool-btn"
              data-testid="btn-toggle-toc"
              onClick={() => {
                tactile.sheetOpen();
                setTocPanelTab('toc');
                setShowToc(true);
                setHudVisible(false);
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <circle cx="4" cy="6" r="1" fill="currentColor" />
                <circle cx="4" cy="12" r="1" fill="currentColor" />
                <circle cx="4" cy="18" r="1" fill="currentColor" />
              </svg>
              <span>目录</span>
            </button>

            <button
              type="button"
              className="ub-rd-tool-btn"
              data-testid="btn-open-typography"
              onClick={() => {
                tactile.sheetOpen();
                setShowTypographySheet(true);
                setHudVisible(false);
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 7V4h16v3" />
                <path d="M9 20h6" />
                <path d="M12 4v16" />
              </svg>
              <span>排版</span>
            </button>

            {book.format === 'txt' && (
              <button
                type="button"
                className="ub-rd-tool-btn"
                data-testid="btn-open-encoding"
                onClick={() => {
                  tactile.sheetOpen();
                  setShowEncodingSheet(true);
                  setHudVisible(false);
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
                <span>编码</span>
              </button>
            )}

            {book.format === 'epub' && (
              <button
                type="button"
                className="ub-rd-tool-btn"
                data-testid="btn-toggle-epub-flow"
                onClick={() => void handleToggleEpubMode()}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                </svg>
                <span>{epubMode === 'scrolled' ? '翻页' : '长卷'}</span>
              </button>
            )}

            {(book.format === 'txt' || epubMode === 'scrolled') && (
              <button
                type="button"
                className={`ub-rd-tool-btn ${autoReadActive ? 'is-active' : ''}`}
                data-testid="btn-reader-autoread"
                onClick={() => {
                  if (autoReadActive) {
                    setAutoReadActive(false);
                    setAutoReadPaused(false);
                  } else {
                    setAutoReadActive(true);
                    setAutoReadPaused(false);
                    setHudVisible(false);
                  }
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span>{autoReadActive ? '停自动' : '自动'}</span>
              </button>
            )}

            <button
              type="button"
              className={`ub-rd-tool-btn ${ttsActive ? 'is-active' : ''}`}
              data-testid="btn-reader-tts"
              onClick={() => {
                if (ttsActive) stopTts();
                else startTtsFromCurrent();
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
              </svg>
              <span>{ttsActive ? '停听书' : '听书'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated Typography & Paper-Theme Bottom Sheet (Live Preview + Local Fonts) */}
      {showTypographySheet && (
        <ReaderTypographySheet
          format={book.format}
          prefs={readerPrefs}
          userFonts={userFonts}
          selectedFontId={selectedFontId}
          activeFontFamily={activeFontSpec?.family ?? null}
          fontNotice={fontNotice}
          onChangePrefs={handleUpdateReaderPrefs}
          onImportFont={(files) => void handleImportFont(files)}
          onSelectFont={(id) => void handleSelectBookFont(id)}
          onDeleteFont={(font) => void handleDeleteUserFont(font)}
          onClose={() => {
            tactile.sheetClose();
            setShowTypographySheet(false);
          }}
        />
      )}

      {/* Dedicated TXT Encoding Sheet (Cleanly separated from Fonts!) */}
      {showEncodingSheet && book.format === 'txt' && (
        <TxtEncodingSheet
          currentEncoding={txtEncoding}
          sampleExcerpt={txtEncodingPreviewSample}
          notice={encodingNotice}
          onSelectEncoding={(enc) => void handleSwitchTxtEncoding(enc)}
          onClose={() => {
            tactile.sheetClose();
            setShowEncodingSheet(false);
          }}
        />
      )}
    </div>
  );
};
