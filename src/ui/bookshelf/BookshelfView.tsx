import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BookFormat, BookRecord, BookStore } from '@core/books/bookStore.js';
import type { ReadingTimeStore, ReadingTimeSummary } from '@core/books/readingTimeLedger.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { UnboundMark } from '@ui/components/UnboundMark.js';
import {
  CollapsibleHeader,
  EmptyState,
  useSheetDragDismiss,
  useSlidingIndicator,
} from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Bookshelf3DStage } from '@ui/sanctuary3d/Bookshelf3DStage.js';
import { bytesToDataUrl, compressImageBytesForGallery } from '@ui/utils/imageCompress.js';
import { extractEpubCoverAndMeta, extractEpubCoverOnly } from './epubCoverExtract.js';

interface BookshelfViewProps {
  books: BookRecord[];
  bookStore: BookStore;
  readingTimeStore: ReadingTimeStore;
  isDesktop?: boolean;
  themeName?: string;
  themeSubtitle?: string;
  justSettled?: boolean;
  onCycleTheme?: () => void;
  onBooksChanged: () => Promise<void>;
  onOpenBook: (book: BookRecord) => void;
  onStartTheaterFromBook?: (book: BookRecord) => void;
  onOpenTheater: () => void;
  onOpenTavern: () => void;
}

type ShelfSortKey = 'recent' | 'added' | 'title';
type ShelfLayoutMode = 'wall' | 'list';
type ShelfFormatFilter = 'all' | BookFormat;

const SORT_LABELS: Record<ShelfSortKey, string> = {
  recent: '最近阅读',
  added: '最近导入',
  title: '按书名',
};

function formatBytesCompact(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateYMD(ts: number): string {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  } catch {
    return '';
  }
}

function formatChapterCaption(book: BookRecord): string {
  const title = book.progress.chapterTitle?.trim();
  if (title && title !== '开始阅读') return title;
  return `${book.chapterCount} 章`;
}

const SHELF_PREFS_KEY = 'unbound_shelf_prefs_v1';

function readShelfPrefs(): { sortBy: ShelfSortKey; layoutMode: ShelfLayoutMode } {
  try {
    const raw = window.localStorage.getItem(SHELF_PREFS_KEY);
    if (!raw) return { sortBy: 'recent', layoutMode: 'wall' };
    const parsed = JSON.parse(raw) as Partial<{ sortBy: string; layoutMode: string }>;
    const sortBy: ShelfSortKey =
      parsed.sortBy === 'added' || parsed.sortBy === 'title' ? parsed.sortBy : 'recent';
    const layoutMode: ShelfLayoutMode = parsed.layoutMode === 'list' ? 'list' : 'wall';
    return { sortBy, layoutMode };
  } catch {
    return { sortBy: 'recent', layoutMode: 'wall' };
  }
}

interface BookDetailSheetProps {
  book: BookRecord;
  coverUrl?: string;
  readingMinutes: number;
  coverBusy: boolean;
  coverFeedback: string | null;
  onChangeCoverFile: (files: FileList | null) => void;
  onRestoreCover: () => void;
  onOpenBook: () => void;
  onStartTheater?: () => void;
  onClose: () => void;
}

const BookDetailSheet: React.FC<BookDetailSheetProps> = ({
  book,
  coverUrl,
  readingMinutes,
  coverBusy,
  coverFeedback,
  onChangeCoverFile,
  onRestoreCover,
  onOpenBook,
  onStartTheater,
  onClose,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const drag = useSheetDragDismiss({
    onDismiss: onClose,
    scrollContainerRef: scrollRef,
  });

  const pct = Math.round((book.progress.fraction || 0) * 100);
  const hasCover = Boolean(coverUrl || book.coverPath);
  const restoreLabel =
    book.format === 'epub' && book.coverSource === 'custom' ? '恢复原书封面' : '恢复布面精装';

  return (
    <div
      className="ub-sheet-backdrop"
      style={{ opacity: drag.backdropOpacity }}
      role="dialog"
      aria-modal="true"
      aria-label="书籍详情"
      data-testid="book-detail-sheet"
      onClick={onClose}
    >
      <div
        className="ub-book-detail-sheet"
        style={drag.sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-sheet-handle" aria-hidden="true" />
          <header className="ub-detail-sheet-head">
            <h3 className="ub-card-title">书籍详情</h3>
            <button
              type="button"
              className="ub-btn ub-btn-ghost ub-detail-close-btn"
              onClick={onClose}
            >
              关闭
            </button>
          </header>
        </div>

        <div className="ub-detail-sheet-body" ref={scrollRef}>
          <div className="ub-detail-hero">
            <BookCoverArtwork
              title={book.title}
              author={book.author}
              format={book.format}
              coverUrl={coverUrl}
              size="lg"
              isReading={pct > 0}
            />
            <div className="ub-detail-hero-copy">
              <h4 className="ub-detail-book-title">{book.title}</h4>
              <p className="ub-detail-book-author">
                {book.author !== '未知作者' ? book.author : `${book.format.toUpperCase()} 本地藏书`}
              </p>

              <div className="ub-detail-cover-actions">
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  data-testid="input-book-cover"
                  onChange={(e) => {
                    onChangeCoverFile(e.target.files);
                    if (coverInputRef.current) coverInputRef.current.value = '';
                  }}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-subtle ub-detail-cover-btn"
                  disabled={coverBusy}
                  data-testid="btn-change-book-cover"
                  onClick={() => coverInputRef.current?.click()}
                >
                  {coverBusy ? '处理封面中…' : '更换封面'}
                </button>
                {hasCover && (
                  <button
                    type="button"
                    className="ub-btn ub-btn-ghost ub-detail-cover-btn"
                    disabled={coverBusy}
                    data-testid="btn-restore-book-cover"
                    onClick={onRestoreCover}
                  >
                    {restoreLabel}
                  </button>
                )}
              </div>

              {coverFeedback && (
                <p className="ub-detail-cover-notice" data-testid="book-cover-notice">
                  {coverFeedback}
                </p>
              )}
            </div>
          </div>

          <dl className="ub-detail-dl">
            <div>
              <dt>格式</dt>
              <dd>{book.format.toUpperCase()}</dd>
            </div>
            <div>
              <dt>章节数</dt>
              <dd className="ub-mono">{book.chapterCount} 章</dd>
            </div>
            <div>
              <dt>文件体积</dt>
              <dd className="ub-mono">{formatBytesCompact(book.fileSize)}</dd>
            </div>
            {book.format === 'txt' && (
              <div>
                <dt>当前编码</dt>
                <dd className="ub-mono">{book.encoding || 'auto'}</dd>
              </div>
            )}
            <div>
              <dt>阅读进度</dt>
              <dd>
                {pct}% · {book.progress.chapterTitle || '尚未开始'}
              </dd>
            </div>
            <div>
              <dt>已读时长</dt>
              <dd className="ub-mono">{readingMinutes} 分钟</dd>
            </div>
            <div>
              <dt>入阁日期</dt>
              <dd>{formatDateYMD(book.createdAt)}</dd>
            </div>
          </dl>

          <div className="ub-detail-sheet-actions">
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill"
              onClick={onOpenBook}
            >
              打开阅读
            </button>
            {onStartTheater && (
              <button
                type="button"
                className="ub-btn ub-btn-subtle ub-btn-pill"
                onClick={onStartTheater}
              >
                从此处入戏
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const BookshelfView: React.FC<BookshelfViewProps> = ({
  books,
  bookStore,
  readingTimeStore,
  isDesktop = false,
  themeName = '柔雾',
  themeSubtitle = '',
  justSettled = false,
  onCycleTheme,
  onBooksChanged,
  onOpenBook,
  onStartTheaterFromBook,
  onOpenTheater,
  onOpenTavern,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const layoutSegRef = useRef<HTMLDivElement | null>(null);
  const initialShelfPrefs = useMemo(() => readShelfPrefs(), []);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<ShelfFormatFilter>('all');
  const [sortBy, setSortBy] = useState<ShelfSortKey>(initialShelfPrefs.sortBy);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState<ShelfLayoutMode>(initialShelfPrefs.layoutMode);
  const layoutPill = useSlidingIndicator(
    layoutSegRef,
    '[aria-pressed="true"]',
    `${layoutMode}:${books.length}`,
  );
  const [showLedger, setShowLedger] = useState(false);
  const [showAllLedgerBooks, setShowAllLedgerBooks] = useState(false);
  const [openMenuBookId, setOpenMenuBookId] = useState<string | null>(null);
  const [openMenuDropUp, setOpenMenuDropUp] = useState(false);
  const [detailBookId, setDetailBookId] = useState<string | null>(null);
  const [inspectBookId, setInspectBookId] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverFeedback, setCoverFeedback] = useState<string | null>(null);
  const [confirmDeleteBook, setConfirmDeleteBook] = useState<BookRecord | null>(null);
  const [coverUrlMap, setCoverUrlMap] = useState<Record<string, string>>({});
  const loadedCoversRef = useRef<Map<string, { path: string; url: string }>>(new Map());
  const backfillInFlightRef = useRef<Set<string>>(new Set());
  const [readingSummary, setReadingSummary] = useState<ReadingTimeSummary>({
    todayMinutes: 0,
    totalMinutes: 0,
    streakDays: 0,
    byBookMinutes: {},
  });

  const detailBook = useMemo(
    () => (detailBookId ? books.find((b) => b.id === detailBookId) ?? null : null),
    [books, detailBookId],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(SHELF_PREFS_KEY, JSON.stringify({ sortBy, layoutMode }));
    } catch {
      // Ignore storage quota errors
    }
  }, [layoutMode, sortBy]);

  useEffect(() => {
    let active = true;
    void readingTimeStore.getSummary().then((summary) => {
      if (active) setReadingSummary(summary);
    });
    return () => {
      active = false;
    };
  }, [books, readingTimeStore]);

  // Incremental cover data URL loader (invalidates when coverPath updates)
  useEffect(() => {
    let active = true;
    void (async () => {
      const cache = loadedCoversRef.current;
      const currentIds = new Set(books.map((b) => b.id));
      let changed = false;

      for (const cachedId of Array.from(cache.keys())) {
        if (!currentIds.has(cachedId)) {
          cache.delete(cachedId);
          changed = true;
        }
      }

      for (const b of books) {
        if (!b.coverPath) {
          if (cache.delete(b.id)) changed = true;
          continue;
        }
        const existing = cache.get(b.id);
        if (existing && existing.path === b.coverPath) continue;
        const bytes = await bookStore.readBookCoverBytes(b);
        if (!active) return;
        if (bytes) {
          cache.set(b.id, {
            path: b.coverPath,
            url: bytesToDataUrl(bytes, b.coverMimeType || 'image/jpeg'),
          });
          changed = true;
        }
      }

      if (active && changed) {
        const nextMap: Record<string, string> = {};
        for (const [id, entry] of cache.entries()) {
          nextMap[id] = entry.url;
        }
        setCoverUrlMap(nextMap);
      }
    })();
    return () => {
      active = false;
    };
  }, [bookStore, books]);

  // Silent one-time background cover backfill for existing EPUBs without a coverPath.
  // Never modifies original book file or reading progress; stamps `coverBackfillAttempted: true`.
  useEffect(() => {
    const candidates = books.filter(
      (b) =>
        b.format === 'epub' &&
        !b.coverPath &&
        !b.coverBackfillAttempted &&
        !backfillInFlightRef.current.has(b.id),
    );
    if (candidates.length === 0) return;

    let cancelled = false;
    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      for (const c of candidates) {
        backfillInFlightRef.current.add(c.id);
      }

      void (async () => {
        let updatedAny = false;
        for (const b of candidates) {
          if (cancelled) break;
          try {
            const rawBytes = await bookStore.readBookBytes(b);
            if (cancelled) break;
            if (rawBytes && rawBytes.byteLength > 0) {
              const cover = await extractEpubCoverOnly(b.fileName, rawBytes);
              if (cancelled) break;
              if (cover) {
                await bookStore.saveBookCover(b.id, cover.bytes, cover.mimeType, 'epub');
                updatedAny = true;
                continue;
              }
            }
            await bookStore.updateMetadata(b.id, { coverBackfillAttempted: true });
          } catch {
            await bookStore.updateMetadata(b.id, { coverBackfillAttempted: true }).catch(() => {});
          }
        }
        if (!cancelled && updatedAny) {
          await onBooksChanged();
        }
      })();
    }, 600);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [bookStore, books, onBooksChanged]);

  useEffect(() => {
    if (!openMenuBookId && !sortMenuOpen && !detailBookId && !confirmDeleteBook) return;
    const onPointerDown = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (openMenuBookId && !target?.closest('.ub-book-menu-anchor')) {
        setOpenMenuBookId(null);
      }
      if (sortMenuOpen && !target?.closest('.ub-sort-menu-anchor')) {
        setSortMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDeleteBook) setConfirmDeleteBook(null);
        else if (detailBookId) {
          setDetailBookId(null);
          setCoverFeedback(null);
        } else if (openMenuBookId) setOpenMenuBookId(null);
        else if (sortMenuOpen) setSortMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [confirmDeleteBook, detailBookId, openMenuBookId, sortMenuOpen]);

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    setNotice(null);
    let importedCount = 0;
    try {
      for (const file of Array.from(fileList)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const isEpub = file.name.toLowerCase().endsWith('.epub');
        const extracted = isEpub ? await extractEpubCoverAndMeta(file.name, buf) : {};
        const rec = await bookStore.importBookFile(file.name, buf, {
          title: extracted.title,
          author: extracted.author,
          chapterCount: extracted.chapterCount,
        });
        if (extracted.coverBytes) {
          await bookStore.saveBookCover(rec.id, extracted.coverBytes, extracted.coverMimeType, 'epub');
        } else if (isEpub) {
          await bookStore.updateMetadata(rec.id, { coverBackfillAttempted: true });
        }
        importedCount += 1;
      }
      tactile.confirm();
      setNotice(`已收入 ${importedCount} 册本地藏书`);
    } catch (err) {
      tactile.warning();
      setNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (importedCount > 0) {
        await onBooksChanged();
      }
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleChangeBookCover = async (files: FileList | null) => {
    if (!detailBook || !files || files.length === 0) return;
    const file = files[0];
    setCoverBusy(true);
    setCoverFeedback(null);
    try {
      const raw = new Uint8Array(await file.arrayBuffer());
      const compressed = await compressImageBytesForGallery(
        raw,
        file.type || 'image/jpeg',
        560,
        0.86,
      );
      await bookStore.saveBookCover(detailBook.id, compressed.bytes, compressed.mimeType, 'custom');
      await onBooksChanged();
      tactile.confirm();
      setCoverFeedback('已更新自定义封面（本地离线保存）');
    } catch (err) {
      tactile.warning();
      setCoverFeedback(`封面更新失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCoverBusy(false);
    }
  };

  const handleRestoreBookCover = async () => {
    if (!detailBook) return;
    setCoverBusy(true);
    setCoverFeedback(null);
    try {
      if (detailBook.format === 'epub' && detailBook.coverSource === 'custom') {
        const rawBytes = await bookStore.readBookBytes(detailBook);
        const extracted =
          rawBytes && rawBytes.byteLength > 0
            ? await extractEpubCoverOnly(detailBook.fileName, rawBytes)
            : null;
        if (extracted) {
          await bookStore.saveBookCover(detailBook.id, extracted.bytes, extracted.mimeType, 'epub');
          await onBooksChanged();
          tactile.select();
          setCoverFeedback('已恢复原书内置封面');
          return;
        }
      }
      await bookStore.removeBookCover(detailBook.id);
      await onBooksChanged();
      tactile.select();
      setCoverFeedback('已恢复默认精装布面封面');
    } catch (err) {
      tactile.warning();
      setCoverFeedback(`恢复失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCoverBusy(false);
    }
  };

  const txtCount = useMemo(() => books.filter((b) => b.format === 'txt').length, [books]);
  const epubCount = books.length - txtCount;
  const showsFormatFilter = formatFilter !== 'all' || (txtCount > 0 && epubCount > 0);
  const isFiltering = Boolean(searchQuery.trim()) || formatFilter !== 'all';

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = books.filter((b) => {
      if (formatFilter !== 'all' && b.format !== formatFilter) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.format.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title, 'zh-CN');
      if (sortBy === 'added') return b.createdAt - a.createdAt;
      return (b.progress.updatedAt || b.createdAt) - (a.progress.updatedAt || a.createdAt);
    });
    return list;
  }, [books, formatFilter, searchQuery, sortBy]);

  // Strict deduplication: default order puts latest book on the reading desk, rest in collection.
  const showsLeadHero = !isFiltering && sortBy === 'recent' && filteredBooks.length > 0;
  const heroBook = showsLeadHero ? filteredBooks[0] : null;
  const collectionBooks = showsLeadHero ? filteredBooks.slice(1) : filteredBooks;

  const bookLedgerRows = useMemo(() => {
    return books
      .map((b) => ({
        book: b,
        minutes: readingSummary.byBookMinutes[b.id] ?? 0,
      }))
      .sort((a, b) => b.minutes - a.minutes);
  }, [books, readingSummary.byBookMinutes]);

  const handleConfirmDelete = async () => {
    if (!confirmDeleteBook) return;
    const target = confirmDeleteBook;
    setConfirmDeleteBook(null);
    setOpenMenuBookId(null);
    if (detailBookId === target.id) setDetailBookId(null);
    if (inspectBookId === target.id) setInspectBookId(null);
    await bookStore.deleteBook(target.id);
    await onBooksChanged();
    tactile.select();
    setNotice(`已从书架移出《${target.title}》（原文件未被删除）`);
  };

  const handleInspectBookFromCard = (book: BookRecord) => {
    tactile.select();
    if (layoutMode === 'list') {
      setLayoutMode('wall');
    }
    setInspectBookId(book.id);
    const scroller = document.querySelector('main');
    if (scroller && scroller.scrollTop > 40) {
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const renderMoreMenu = (book: BookRecord, subtle = false) => {
    const isOpen = openMenuBookId === book.id;
    return (
      <div className="ub-book-menu-anchor" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`ub-book-more-btn ${subtle ? 'is-subtle' : ''}`}
          aria-label={`更多操作：${book.title}`}
          aria-expanded={isOpen}
          data-testid={`btn-book-more-${book.id}`}
          onClick={(e) => {
            if (openMenuBookId === book.id) {
              setOpenMenuBookId(null);
            } else {
              tactile.tap();
              const rect = e.currentTarget.getBoundingClientRect();
              setOpenMenuDropUp(window.innerHeight - rect.bottom < 220);
              setOpenMenuBookId(book.id);
            }
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>

        {isOpen && (
          <div
            className={`ub-popover-menu ${openMenuDropUp ? 'is-dropup' : ''}`}
            role="menu"
            data-testid="book-more-menu"
          >
            <button
              type="button"
              role="menuitem"
              className="ub-popover-item"
              onClick={() => {
                setOpenMenuBookId(null);
                onOpenBook(book);
              }}
            >
              打开阅读
            </button>
            {onStartTheaterFromBook && (
              <button
                type="button"
                role="menuitem"
                className="ub-popover-item"
                onClick={() => {
                  setOpenMenuBookId(null);
                  onStartTheaterFromBook(book);
                }}
              >
                从此处入戏
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="ub-popover-item"
              data-testid="menu-book-inspect-3d"
              onClick={() => {
                setOpenMenuBookId(null);
                handleInspectBookFromCard(book);
              }}
            >
              3D 抽书检视
            </button>
            <button
              type="button"
              role="menuitem"
              className="ub-popover-item"
              data-testid="menu-book-details"
              onClick={() => {
                tactile.sheetOpen();
                setOpenMenuBookId(null);
                setCoverFeedback(null);
                setDetailBookId(book.id);
              }}
            >
              书籍详情
            </button>
            <div className="ub-popover-divider" />
            <button
              type="button"
              role="menuitem"
              className="ub-popover-item is-danger"
              data-testid="menu-book-remove"
              onClick={() => {
                setOpenMenuBookId(null);
                setConfirmDeleteBook(book);
              }}
            >
              移出藏书阁
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderLayoutSegmented = () => (
    <div
      ref={layoutSegRef}
      className="ub-layout-seg"
      role="group"
      aria-label="切换书架视图"
      data-sliding-ready={layoutPill.ready ? 'true' : 'false'}
    >
      {layoutPill.ready && (
        <span
          aria-hidden="true"
          className="ub-seg-pill ub-layout-seg-pill"
          style={{
            width: `${layoutPill.width}px`,
            height: `${layoutPill.height}px`,
            transform: `translate3d(${layoutPill.x}px, ${layoutPill.y}px, 0)`,
          }}
        />
      )}
      <button
        type="button"
        className={`ub-layout-seg-btn ${layoutMode === 'wall' ? 'is-active' : ''}`}
        aria-pressed={layoutMode === 'wall'}
        aria-label="3D 书阁"
        title="3D 实体书阁"
        data-testid={layoutMode === 'list' ? 'btn-toggle-shelf-layout' : 'btn-shelf-layout-wall'}
        onClick={() => {
          if (layoutMode !== 'wall') tactile.select();
          setLayoutMode('wall');
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      </button>
      <button
        type="button"
        className={`ub-layout-seg-btn ${layoutMode === 'list' ? 'is-active' : ''}`}
        aria-pressed={layoutMode === 'list'}
        aria-label="编目书列"
        title="轻量编目清单"
        data-testid={layoutMode === 'wall' ? 'btn-toggle-shelf-layout' : 'btn-shelf-layout-list'}
        onClick={() => {
          if (layoutMode !== 'list') tactile.select();
          setInspectBookId(null);
          setLayoutMode('list');
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <line x1="8" y1="6" x2="21" y2="6" />
          <line x1="8" y1="12" x2="21" y2="12" />
          <line x1="8" y1="18" x2="21" y2="18" />
          <circle cx="4" cy="6" r="1" fill="currentColor" />
          <circle cx="4" cy="12" r="1" fill="currentColor" />
          <circle cx="4" cy="18" r="1" fill="currentColor" />
        </svg>
      </button>
    </div>
  );

  const heroPct = heroBook ? Math.round((heroBook.progress.fraction || 0) * 100) : 0;

  return (
    <div className={`ub-container ub-shelf-container ${justSettled ? 'is-folio-settled' : ''}`}>
      {/* Stage 6A Native Collapsible Large-Title Header: Generous top breathing + frosted sticky eyebrow */}
      <CollapsibleHeader
        title="藏书阁"
        testId="bookshelf-collapsible-header"
        leading={!isDesktop ? <UnboundMark size={38} /> : undefined}
        subtitle={
          <button
            type="button"
            className="ub-shelf-ledger-link"
            data-testid="reading-time-badge"
            aria-expanded={showLedger}
            onClick={() => {
              tactile.tap();
              setShowLedger((v) => !v);
            }}
            title="查看阅读时长账本"
          >
            <span data-testid="bookshelf-count">
              {books.length === 0 ? '离线书房' : `${books.length} 本藏书`}
            </span>
            {readingSummary.totalMinutes > 0 && (
              <span className="ub-shelf-sub-time">
                · 今日 {readingSummary.todayMinutes} 分
              </span>
            )}
          </button>
        }
        collapsedTrailing={
          <span>{books.length === 0 ? '离线书房' : `${books.length} 本`}</span>
        }
        actions={
          <>
            {!isDesktop && onCycleTheme && (
              <button
                type="button"
                className="ub-shelf-theme-btn"
                data-testid="btn-quick-theme-toggle"
                title={`切换三境光影（当前：${themeName} · ${themeSubtitle}）`}
                aria-label={`切换外观，当前${themeName}`}
                onClick={onCycleTheme}
              >
                <span className="ub-shelf-theme-glyph" aria-hidden="true">
                  {themeName === '墨夜' ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                    </svg>
                  ) : themeName === '清朗' ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3l6 9-6 9-6-9 6-9z" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="4.5" />
                      <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
                    </svg>
                  )}
                </span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.epub,text/plain,application/epub+zip"
              multiple
              style={{ display: 'none' }}
              data-testid="input-import-book"
              onChange={(e) => void handleImportFiles(e.target.files)}
            />
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-shelf-import-btn"
              disabled={importing}
              data-testid="btn-import-book"
              onClick={() => fileInputRef.current?.click()}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>{importing ? '收入中…' : '导入'}</span>
            </button>
          </>
        }
      />

      {/* Expandable Reading Time Ledger Panel */}
      {showLedger && (
        <section className="ub-ledger-panel" data-testid="reading-ledger-panel" aria-label="阅读时长账本">
          <div className="ub-ledger-metrics">
            <div className="ub-ledger-stat">
              <span className="ub-ledger-stat-label">今日阅读</span>
              <strong className="ub-ledger-stat-value ub-mono">{readingSummary.todayMinutes} 分钟</strong>
            </div>
            <div className="ub-ledger-stat">
              <span className="ub-ledger-stat-label">累计时长</span>
              <strong className="ub-ledger-stat-value ub-mono">{readingSummary.totalMinutes} 分钟</strong>
            </div>
            <div className="ub-ledger-stat">
              <span className="ub-ledger-stat-label">连续阅读</span>
              <strong className="ub-ledger-stat-value ub-mono">{readingSummary.streakDays} 天</strong>
            </div>
          </div>
          {bookLedgerRows.length > 0 && (
            <div className="ub-ledger-books">
              {(showAllLedgerBooks ? bookLedgerRows : bookLedgerRows.slice(0, 5)).map(
                ({ book, minutes }) => (
                  <div key={book.id} className="ub-ledger-book-row">
                    <span className="ub-ledger-book-name">{book.title}</span>
                    <span className="ub-mono ub-muted">
                      {minutes > 0 ? `${minutes} 分钟` : '尚未计入时长'}
                    </span>
                  </div>
                ),
              )}
              {bookLedgerRows.length > 5 && (
                <button
                  type="button"
                  className="ub-mini-btn"
                  style={{ alignSelf: 'flex-start', marginTop: 4 }}
                  onClick={() => setShowAllLedgerBooks((v) => !v)}
                >
                  {showAllLedgerBooks ? '收起列表' : `展开全部 ${bookLedgerRows.length} 本`}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {notice && (
        <div className="ub-notice-banner" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="ub-mini-btn"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
          >
            知道了
          </button>
        </div>
      )}

      {/* Compact Utility Strip: Search + Balanced Controls (zero orphan wrap on 390px) */}
      {books.length > 0 && (
        <div className={`ub-shelf-toolbar ${showsFormatFilter ? 'has-format-filter' : ''}`}>
          <div className="ub-search-box">
            <svg
              className="ub-search-icon"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className="ub-search-input"
              data-testid="input-bookshelf-search"
              placeholder="搜索书名或作者"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="ub-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                ×
              </button>
            )}
          </div>

          <div className="ub-shelf-toolbar-controls">
            {showsFormatFilter && (
              <div className="ub-inline-format-group" role="group" aria-label="按格式筛选">
                {(
                  [
                    { id: 'all', label: '全部' },
                    { id: 'epub', label: 'EPUB' },
                    { id: 'txt', label: 'TXT' },
                  ] as Array<{ id: ShelfFormatFilter; label: string }>
                ).map((chip) => {
                  const active = formatFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      className={`ub-inline-format-btn ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      data-testid={`shelf-filter-${chip.id}`}
                      onClick={() => {
                        tactile.select();
                        setFormatFilter(chip.id);
                      }}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="ub-shelf-toolbar-end">
              {books.length > 1 && (
                <div className="ub-sort-menu-anchor">
                  <button
                    type="button"
                    className={`ub-sort-icon-btn ${sortBy !== 'recent' ? 'is-active' : ''}`}
                    aria-label={`书架排序：${SORT_LABELS[sortBy]}`}
                    aria-expanded={sortMenuOpen}
                    data-testid="btn-bookshelf-sort"
                    title={`排序：${SORT_LABELS[sortBy]}`}
                    onClick={() => {
                      tactile.tap();
                      setSortMenuOpen((v) => !v);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M7 4v16" />
                      <path d="M3 8l4-4 4 4" />
                      <path d="M17 20V4" />
                      <path d="M13 16l4 4 4-4" />
                    </svg>
                  </button>

                  {sortMenuOpen && (
                    <div className="ub-popover-menu" role="menu" aria-label="书架排序">
                      {(['recent', 'added', 'title'] as ShelfSortKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          role="menuitemradio"
                          aria-checked={sortBy === key}
                          className={`ub-popover-item ${sortBy === key ? 'is-selected' : ''}`}
                          onClick={() => {
                            tactile.select();
                            setSortBy(key);
                            setSortMenuOpen(false);
                          }}
                        >
                          <span>{SORT_LABELS[key]}</span>
                          {sortBy === key && <span aria-hidden="true">✓</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {renderLayoutSegmented()}
            </div>
          </div>
        </div>
      )}

      {/* Stage 6B Full-3D Warm-Lit Wooden Bookshelf Sanctuary (with 2.5D Lite/Reduced-Motion Fallback) */}
      {layoutMode === 'wall' && (books.length === 0 || filteredBooks.length > 0) && (
        <Bookshelf3DStage
          books={filteredBooks}
          coverUrlMap={coverUrlMap}
          leadBookId={heroBook?.id ?? null}
          isDesktop={isDesktop}
          inspectBookId={inspectBookId}
          onInspectBookChange={setInspectBookId}
          onOpenBook={onOpenBook}
          onOpenBookDetail={(book) => {
            setCoverFeedback(null);
            setDetailBookId(book.id);
          }}
          onStartTheaterFromBook={onStartTheaterFromBook}
          onRequestImport={() => fileInputRef.current?.click()}
        />
      )}

      {/* Stage 6B Reading Desk Card (Tactile YuePaper showcase synchronized with 3D Walnut Shelf) */}
      {heroBook && (
        <article className="ub-desk-reading ub-yue-paper" data-testid="book-card">
          <div className="ub-desk-reading-inner" data-testid="hero-book-card">
            <div className="ub-desk-more-corner">
              {layoutMode === 'wall' && (
                <button
                  type="button"
                  className={`ub-desk-inspect-chip ${inspectBookId === heroBook.id ? 'is-active' : ''}`}
                  data-testid="btn-hero-inspect-3d"
                  aria-label={`在 3D 书架抽书检视：${heroBook.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (inspectBookId === heroBook.id) {
                      tactile.tap();
                      setInspectBookId(null);
                    } else {
                      handleInspectBookFromCard(heroBook);
                    }
                  }}
                >
                  {inspectBookId === heroBook.id ? '放回' : '抽书'}
                </button>
              )}
              {renderMoreMenu(heroBook, true)}
            </div>

            <button
              type="button"
              className="ub-desk-hit-area"
              data-testid="btn-open-book"
              onClick={() => onOpenBook(heroBook)}
            >
              <div className="ub-desk-cover-stage">
                <BookCoverArtwork
                  title={heroBook.title}
                  author={heroBook.author}
                  format={heroBook.format}
                  coverUrl={coverUrlMap[heroBook.id]}
                  size={isDesktop ? 'xl' : 'lg'}
                  isReading
                />
              </div>

              <div className="ub-desk-info">
                <span className="ub-desk-eyebrow">
                  <i className="ub-desk-eyebrow-dot" aria-hidden="true" />
                  <span>{heroPct > 0 ? '正在阅读' : '新卷待启'}</span>
                </span>

                <h2 className="ub-desk-title">{heroBook.title}</h2>

                <p className="ub-desk-chapter" data-testid="hero-book-chapter">
                  {formatChapterCaption(heroBook)}
                </p>

                {heroPct > 0 ? (
                  <div className="ub-desk-progress-row" aria-label={`阅读进度 ${heroPct}%`}>
                    <div className="ub-silk-track">
                      <div
                        className="ub-silk-fill"
                        style={{ width: `${Math.max(3, Math.min(100, heroPct))}%` }}
                      />
                    </div>
                    <span className="ub-mono ub-desk-pct">{heroPct}%</span>
                  </div>
                ) : (
                  <p className="ub-desk-meta-quiet">
                    {heroBook.format.toUpperCase()} · {heroBook.chapterCount} 章
                  </p>
                )}

                <div className="ub-desk-cta-row">
                  <span className="ub-desk-read-cta" data-testid="btn-hero-open-book">
                    {heroPct > 0 ? '继续阅读' : '开始阅读'}
                  </span>
                  {heroBook.author !== '未知作者' && (
                    <span className="ub-desk-author-meta">{heroBook.author}</span>
                  )}
                </div>
              </div>
            </button>
          </div>
        </article>
      )}

      {/* Empty State / No Matches / Collection */}
      {books.length === 0 ? (
        <EmptyState
          glyph="folio"
          testId="bookshelf-empty-state"
          className="ub-empty-study"
          title="把第一卷书放入藏书阁"
          description="支持导入本地 TXT 与非 DRM 可重排 EPUB。普通阅读纯离线可用，无需配置 AI 模型；也可直接前往剧场或酒馆工坊开局。"
          actions={
            <>
              <button
                type="button"
                className="ub-btn ub-btn-primary ub-btn-pill"
                onClick={() => fileInputRef.current?.click()}
              >
                从文件导入书籍
              </button>
              <button
                type="button"
                className="ub-btn ub-btn-subtle ub-btn-pill"
                onClick={onOpenTavern}
              >
                前往酒馆工坊
              </button>
              <button
                type="button"
                className="ub-btn ub-btn-ghost ub-btn-pill"
                onClick={onOpenTheater}
              >
                直接进入剧场
              </button>
            </>
          }
        />
      ) : filteredBooks.length === 0 ? (
        <section className="ub-card ub-empty-filter-card">
          <p className="ub-muted">
            没有找到匹配的藏书{searchQuery ? `（「${searchQuery}」）` : ''}。
          </p>
          <button
            type="button"
            className="ub-btn ub-btn-subtle ub-btn-pill"
            onClick={() => {
              setSearchQuery('');
              setFormatFilter('all');
            }}
          >
            查看全部藏书
          </button>
        </section>
      ) : collectionBooks.length > 0 ? (
        <section className="ub-shelf-collection" aria-label="藏书列表区">
          <div className="ub-collection-header-row">
            <div className="ub-collection-head">
              <span className="ub-collection-bar" aria-hidden="true" />
              <h3 className="ub-collection-title">
                {isFiltering
                  ? '匹配结果'
                  : showsLeadHero
                    ? '藏书目录'
                    : SORT_LABELS[sortBy]}
              </h3>
              <span className="ub-collection-count-num ub-mono">{collectionBooks.length}</span>
            </div>
          </div>

          {layoutMode === 'wall' ? (
            <div className="ub-book-wall" aria-label="藏书封面墙">
              {collectionBooks.map((book) => {
                const pct = Math.round((book.progress.fraction || 0) * 100);
                return (
                  <article key={book.id} className="ub-book-wall-item" data-testid="book-card">
                    <button
                      type="button"
                      className="ub-wall-hit-area"
                      data-testid="btn-open-book"
                      onClick={() => onOpenBook(book)}
                    >
                      <div className="ub-wall-cover-stand">
                        <BookCoverArtwork
                          title={book.title}
                          author={book.author}
                          format={book.format}
                          coverUrl={coverUrlMap[book.id]}
                          size="wall"
                          isReading={pct > 0}
                        />
                      </div>
                    </button>
                    <div className="ub-wall-card-foot">
                      <button
                        type="button"
                        className="ub-wall-card-meta-btn"
                        onClick={() => onOpenBook(book)}
                      >
                        <h4 className="ub-wall-title">{book.title}</h4>
                        <div className="ub-wall-foot-row">
                          <span className="ub-wall-sub">
                            {pct > 0 ? `已读 ${pct}%` : book.format.toUpperCase()}
                          </span>
                          {pct > 0 && (
                            <span className="ub-wall-silk-mini" aria-hidden="true">
                              <i style={{ width: `${Math.max(8, Math.min(100, pct))}%` }} />
                            </span>
                          )}
                        </div>
                      </button>
                      <div className="ub-wall-more-inline">{renderMoreMenu(book, true)}</div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="ub-book-list" aria-label="藏书编目列表">
              {collectionBooks.map((book) => {
                const pct = Math.round((book.progress.fraction || 0) * 100);
                return (
                  <article key={book.id} className="ub-book-row" data-testid="book-card">
                    <button
                      type="button"
                      className="ub-book-row-hit"
                      data-testid="btn-open-book"
                      onClick={() => onOpenBook(book)}
                    >
                      <BookCoverArtwork
                        title={book.title}
                        author={book.author}
                        format={book.format}
                        coverUrl={coverUrlMap[book.id]}
                        size="md"
                        isReading={pct > 0}
                      />

                      <div className="ub-book-info">
                        <h4 className="ub-book-title">{book.title}</h4>
                        <p className="ub-book-chapter-hint">
                          {formatChapterCaption(book)}
                        </p>
                        <div className="ub-book-list-foot">
                          <span className="ub-book-meta">
                            {book.format.toUpperCase()} · {formatBytesCompact(book.fileSize)}
                          </span>
                          {pct > 0 && (
                            <span className="ub-book-meta ub-mono ub-book-pct-inline">{pct}%</span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="ub-book-row-end">{renderMoreMenu(book, true)}</div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Native Gesture-Dismissible Book Detail Sheet with Custom Cover Management (Portaled over Dock) */}
      {detailBook &&
        createPortal(
          <BookDetailSheet
            book={detailBook}
            coverUrl={coverUrlMap[detailBook.id]}
            readingMinutes={readingSummary.byBookMinutes[detailBook.id] ?? 0}
            coverBusy={coverBusy}
            coverFeedback={coverFeedback}
            onChangeCoverFile={(files) => void handleChangeBookCover(files)}
            onRestoreCover={() => void handleRestoreBookCover()}
            onOpenBook={() => {
              const target = detailBook;
              setDetailBookId(null);
              setCoverFeedback(null);
              onOpenBook(target);
            }}
            onStartTheater={
              onStartTheaterFromBook
                ? () => {
                    const target = detailBook;
                    setDetailBookId(null);
                    setCoverFeedback(null);
                    onStartTheaterFromBook(target);
                  }
                : undefined
            }
            onClose={() => {
              tactile.sheetClose();
              setDetailBookId(null);
              setCoverFeedback(null);
            }}
          />,
          document.body,
        )}

      {/* Confirm Delete Modal (Portaled over Dock) */}
      {confirmDeleteBook &&
        createPortal(
          <div
            className="ub-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="移出藏书阁确认"
            onClick={() => setConfirmDeleteBook(null)}
          >
            <div className="ub-modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 className="ub-card-title">移出《{confirmDeleteBook.title}》？</h3>
              <p className="ub-muted" style={{ marginTop: 8 }}>
                将移除未完中的私有副本与本书阅读进度，不会影响你手机或电脑里的原始文件。
              </p>
              <div className="ub-modal-actions" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost ub-btn-pill"
                  onClick={() => setConfirmDeleteBook(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ub-btn ub-btn-seal ub-btn-pill"
                  data-testid="btn-confirm-remove-book"
                  onClick={() => void handleConfirmDelete()}
                >
                  确认移出
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
