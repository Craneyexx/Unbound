/**
 * Bookshelf3DStage — Photorealistic Real-Wood Architectural Bookshelf & Cinematic 3D Book Pull-Out Inspect.
 *
 * Route A Craft Architecture:
 * 1. Main Shelf Wall: Edge-to-edge photographic hardwood shelves (Honey Walnut / White Oak / Smoked
 *    Black Walnut) with recessed architectural wood paneling, authentic corner AO shading, warm
 *    concealed under-shelf downlights, beveled wood planks, and physical hardcover books grounded
 *    with multi-layer cast shadows, spine binding grooves, stacked cream fore-edges & silk ribbons.
 *    Zero toy dollhouse boxes, zero fake acrylic signs, zero plastic bookends.
 * 2. Cinematic Single-Book 3D Pull-Out & Cover-Unfold: Tapping any book smoothly dims & depth-blurs
 *    the wooden shelf behind a focused gallery inspect overlay powered by `SanctuaryEngine`
 *    (`BookInspect3DScene`), allowing silky drag-rotation to admire cover sheen, curved spine &
 *    page thickness, followed by a 3-stage hinged cover-unfold (`0 -> -148deg`) directly into the
 *    reader (~340ms non-blocking, with matching CSS 3D fallback in `lite` / `reducedMotion` mode).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BookRecord } from '@core/books/bookStore.js';
import { getShelfThemeWoodSpec } from '@core/books/bookshelf3dLayout.js';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import { useTheme } from '@app/ThemeProvider.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import woodHoneyWalnut from '../../assets/textures/wood-honey-walnut.jpg';
import woodWhiteOak from '../../assets/textures/wood-white-oak.jpg';
import woodDarkWalnut from '../../assets/textures/wood-dark-walnut.jpg';
import {
  createBookInspect3DScene,
  type BookInspect3DController,
  type BookInspect3DInput,
} from './BookInspect3DScene.js';
import {
  SanctuaryViewport,
  type SanctuarySceneFactory,
} from './SanctuaryViewport.js';

export interface Bookshelf3DStageProps {
  books: BookRecord[];
  coverUrlMap: Record<string, string>;
  leadBookId?: string | null;
  isDesktop?: boolean;
  inspectBookId: string | null;
  onInspectBookChange: (bookId: string | null) => void;
  onOpenBook: (book: BookRecord) => void;
  onOpenBookDetail: (book: BookRecord) => void;
  onStartTheaterFromBook?: (book: BookRecord) => void;
  onRequestImport: () => void;
}

const WOOD_TEXTURE_BY_THEME: Record<BuiltinThemeId, string> = {
  paper: woodHoneyWalnut,
  clear: woodWhiteOak,
  'ink-night': woodDarkWalnut,
};

function formatChapterCaption(book: BookRecord): string {
  const title = book.progress.chapterTitle?.trim();
  if (title && title !== '开始阅读') return title;
  return `${book.chapterCount} 章`;
}

function estimateThicknessFactor(book: BookRecord): number {
  const bytes = Math.max(0, book.fileSize || 0);
  if (bytes <= 0) return 0.35;
  // Logarithmic natural book thickness between 0.18 and 0.95
  const norm = Math.log10(Math.max(10_000, bytes)) - 4;
  return Math.max(0.15, Math.min(0.95, norm / 3.2));
}

export const Bookshelf3DStage: React.FC<Bookshelf3DStageProps> = ({
  books,
  coverUrlMap,
  leadBookId,
  isDesktop = false,
  inspectBookId,
  onInspectBookChange,
  onOpenBook,
  onOpenBookDetail,
  onStartTheaterFromBook,
  onRequestImport,
}) => {
  const { presetId } = useTheme();
  const { prefs, isReducedMotion } = useFeedback();
  const [pageIndex, setPageIndex] = useState(0);
  const [unfoldingBookId, setUnfoldingBookId] = useState<string | null>(null);
  const [fallbackYaw, setFallbackYaw] = useState(-18);
  const fallbackDragStartX = useRef<number | null>(null);
  const fallbackDragBaseYaw = useRef(-18);

  const inspectSceneRef = useRef<BookInspect3DController | null>(null);
  const unfoldFallbackTimerRef = useRef<number | null>(null);

  const woodSpec = useMemo(() => getShelfThemeWoodSpec(presetId), [presetId]);
  const woodTextureUrl = WOOD_TEXTURE_BY_THEME[presetId] ?? woodHoneyWalnut;

  const columnsPerTier = isDesktop ? 5 : 3;
  const tiersPerPage = 2;
  const pageSize = columnsPerTier * tiersPerPage;
  const totalPages = Math.max(1, Math.ceil(Math.max(1, books.length) / pageSize));

  useEffect(() => {
    if (pageIndex >= totalPages) {
      setPageIndex(Math.max(0, totalPages - 1));
    }
  }, [pageIndex, totalPages]);

  // Keep inspected book on the visible cabinet page when selected externally
  useEffect(() => {
    if (!inspectBookId) return;
    const idx = books.findIndex((b) => b.id === inspectBookId);
    if (idx < 0) {
      onInspectBookChange(null);
      return;
    }
    const targetPage = Math.floor(idx / pageSize);
    if (targetPage !== pageIndex) {
      setPageIndex(targetPage);
    }
  }, [books, inspectBookId, onInspectBookChange, pageIndex, pageSize]);

  const inspectingBook = useMemo(
    () => (inspectBookId ? books.find((b) => b.id === inspectBookId) ?? null : null),
    [books, inspectBookId],
  );

  const inspectInput: BookInspect3DInput | null = useMemo(() => {
    if (!inspectingBook) return null;
    const pct = inspectingBook.progress.fraction || 0;
    return {
      id: inspectingBook.id,
      title: inspectingBook.title,
      author: inspectingBook.author,
      format: inspectingBook.format,
      coverUrl: coverUrlMap[inspectingBook.id],
      hasRibbon: pct > 0 || inspectingBook.id === leadBookId,
      thicknessFactor: estimateThicknessFactor(inspectingBook),
    };
  }, [coverUrlMap, inspectingBook, leadBookId]);

  const inspectInputRef = useRef<BookInspect3DInput | null>(inspectInput);
  inspectInputRef.current = inspectInput;

  useEffect(() => {
    if (inspectInput) {
      inspectSceneRef.current?.syncBook(inspectInput);
      setFallbackYaw(-18);
    } else {
      setUnfoldingBookId(null);
    }
  }, [inspectInput]);

  useEffect(() => {
    return () => {
      if (unfoldFallbackTimerRef.current !== null) {
        window.clearTimeout(unfoldFallbackTimerRef.current);
      }
    };
  }, []);

  const createInspectScene = useCallback<SanctuarySceneFactory>(({ materials, themeId, invalidate }) => {
    const initial = inspectInputRef.current ?? {
      id: 'placeholder',
      title: '藏书',
      author: '本地私藏',
      format: 'epub',
    };
    const controller = createBookInspect3DScene({
      materials,
      initialTheme: themeId,
      initialBook: initial,
      invalidate,
    });
    inspectSceneRef.current = controller;
    return {
      ...controller,
      dispose: () => {
        if (inspectSceneRef.current === controller) {
          inspectSceneRef.current = null;
        }
        controller.dispose?.();
      },
    };
  }, []);

  const handleTriggerUnfoldOpen = useCallback(
    (book: BookRecord) => {
      if (unfoldingBookId) {
        if (unfoldFallbackTimerRef.current !== null) {
          window.clearTimeout(unfoldFallbackTimerRef.current);
          unfoldFallbackTimerRef.current = null;
        }
        setUnfoldingBookId(null);
        onInspectBookChange(null);
        onOpenBook(book);
        return;
      }

      tactile.page();

      const inLiteOrReduced = isReducedMotion || prefs.sanctuary3dMode === 'lite';
      if (inLiteOrReduced) {
        // Still give a crisp 220ms CSS cover unfold unless reduced-motion is enabled
        if (isReducedMotion) {
          onInspectBookChange(null);
          onOpenBook(book);
          return;
        }
        setUnfoldingBookId(book.id);
        unfoldFallbackTimerRef.current = window.setTimeout(() => {
          unfoldFallbackTimerRef.current = null;
          setUnfoldingBookId(null);
          onInspectBookChange(null);
          onOpenBook(book);
        }, 260);
        return;
      }

      if (!inspectSceneRef.current) {
        onInspectBookChange(null);
        onOpenBook(book);
        return;
      }

      setUnfoldingBookId(book.id);
      let committed = false;
      const commitOpen = () => {
        if (committed) return;
        committed = true;
        if (unfoldFallbackTimerRef.current !== null) {
          window.clearTimeout(unfoldFallbackTimerRef.current);
          unfoldFallbackTimerRef.current = null;
        }
        setUnfoldingBookId(null);
        onInspectBookChange(null);
        onOpenBook(book);
      };

      // Hard upper bound guarantees reader mounting is never blocked
      unfoldFallbackTimerRef.current = window.setTimeout(commitOpen, 380);
      inspectSceneRef.current.triggerUnfold(commitOpen);
    },
    [isReducedMotion, onInspectBookChange, onOpenBook, prefs.sanctuary3dMode, unfoldingBookId],
  );

  const pageBooks = useMemo(() => {
    const start = pageIndex * pageSize;
    return books.slice(start, start + pageSize);
  }, [books, pageIndex, pageSize]);

  const shelfDensity: 'empty' | 'solo' | 'pair' | 'trio' | 'full' = useMemo(() => {
    if (books.length === 0) return 'empty';
    if (totalPages === 1 && pageBooks.length === 1) return 'solo';
    if (totalPages === 1 && pageBooks.length === 2) return 'pair';
    if (totalPages === 1 && pageBooks.length === 3) return 'trio';
    return 'full';
  }, [books.length, pageBooks.length, totalPages]);

  const visibleTiers = useMemo(() => {
    if (pageBooks.length <= columnsPerTier) {
      return [pageBooks];
    }
    const rows: BookRecord[][] = [];
    for (let r = 0; r < tiersPerPage; r += 1) {
      const slice = pageBooks.slice(r * columnsPerTier, (r + 1) * columnsPerTier);
      if (slice.length > 0 || r === 0) rows.push(slice);
    }
    return rows;
  }, [columnsPerTier, pageBooks, tiersPerPage]);

  const inspectPct = inspectingBook
    ? Math.round((inspectingBook.progress.fraction || 0) * 100)
    : 0;

  const woodStyleVars = {
    '--ub-wood-tex': `url(${woodTextureUrl})`,
  } as React.CSSProperties;

  const renderInspectFallback25D = () => {
    if (!inspectingBook) return null;
    const isUnfoldingNow = unfoldingBookId === inspectingBook.id;
    return (
      <div
        className={`ub-inspect-25d-stage ${isUnfoldingNow ? 'is-unfolding' : ''}`}
        data-testid="bookshelf-25d-fallback"
        onPointerDown={(e) => {
          if (isUnfoldingNow) return;
          fallbackDragStartX.current = e.clientX;
          fallbackDragBaseYaw.current = fallbackYaw;
        }}
        onPointerMove={(e) => {
          if (fallbackDragStartX.current === null || isUnfoldingNow) return;
          const dx = e.clientX - fallbackDragStartX.current;
          setFallbackYaw(Math.max(-44, Math.min(36, fallbackDragBaseYaw.current + dx * 0.25)));
        }}
        onPointerUp={() => {
          fallbackDragStartX.current = null;
        }}
        onPointerCancel={() => {
          fallbackDragStartX.current = null;
        }}
      >
        <div
          className="ub-inspect-25d-rig"
          style={{
            transform: isUnfoldingNow
              ? 'rotateY(0deg) scale(1.12)'
              : `rotateY(${fallbackYaw}deg)`,
          }}
        >
          <div className="ub-inspect-25d-pages" aria-hidden="true">
            <span className="ub-inspect-25d-page-title">{inspectingBook.title}</span>
          </div>
          <div className="ub-inspect-25d-cover">
            <BookCoverArtwork
              title={inspectingBook.title}
              author={inspectingBook.author}
              format={inspectingBook.format}
              coverUrl={coverUrlMap[inspectingBook.id]}
              size="lg"
              isReading={inspectPct > 0 || inspectingBook.id === leadBookId}
              disableTestId
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      className={`ub-real-shelf-sanctuary ub-yue-paper is-theme-${presetId} ${inspectingBook ? 'is-inspecting' : ''} ${unfoldingBookId ? 'is-unfolding' : ''}`}
      style={woodStyleVars}
      data-testid="bookshelf-3d-section"
      data-inspecting-book={inspectingBook?.id ?? ''}
      data-unfolding={unfoldingBookId ? 'true' : 'false'}
      aria-label="实木藏书阁"
    >
      <div className="ub-shelf3d-head">
        <div className="ub-shelf3d-title-meta">
          <span className="ub-shelf3d-lamp-dot" aria-hidden="true" />
          <strong className="ub-shelf3d-wood-label">{woodSpec.woodLabel}</strong>
          <span className="ub-shelf3d-hint">
            {inspectingBook
              ? '左右轻滑旋转审视封皮、书脊与纸页'
              : books.length > 0
                ? '轻触封面抽书检视与展卷'
                : '收入你的第一卷本地私藏'}
          </span>
        </div>

        <div className="ub-shelf3d-head-tools">
          {totalPages > 1 && (
            <div className="ub-shelf3d-pager" role="group" aria-label="切换书阁层架">
              <button
                type="button"
                className="ub-shelf3d-pager-btn"
                disabled={pageIndex <= 0}
                aria-label="上一阁"
                data-testid="btn-shelf3d-prev"
                onClick={() => {
                  tactile.tap();
                  onInspectBookChange(null);
                  setPageIndex((p) => Math.max(0, p - 1));
                }}
              >
                ‹
              </button>
              <span className="ub-shelf3d-pager-num ub-mono">
                {pageIndex + 1}/{totalPages}
              </span>
              <button
                type="button"
                className="ub-shelf3d-pager-btn"
                disabled={pageIndex >= totalPages - 1}
                aria-label="下一阁"
                data-testid="btn-shelf3d-next"
                onClick={() => {
                  tactile.tap();
                  onInspectBookChange(null);
                  setPageIndex((p) => Math.min(totalPages - 1, p + 1));
                }}
              >
                ›
              </button>
            </div>
          )}

          {inspectingBook && (
            <button
              type="button"
              className="ub-shelf3d-return-btn"
              data-testid="btn-inspect-close"
              onClick={() => {
                tactile.tap();
                onInspectBookChange(null);
              }}
            >
              放回书架
            </button>
          )}
        </div>
      </div>

      {/* Photorealistic Full-Width Real-Wood Architectural Shelf Case */}
      <div className="ub-real-shelf-frame" data-testid="bookshelf-wood-wall">
        <div
          className={`ub-real-shelf-case ${inspectingBook ? 'is-blurred-behind' : ''}`}
          aria-hidden={Boolean(inspectingBook)}
        >
          {/* Solid Top Wood Cornice Rail */}
          <div className="ub-real-shelf-cornice" aria-hidden="true" />

          {visibleTiers.map((rowBooks, tierIdx) => (
            <div
              key={tierIdx}
              className={`ub-real-shelf-bay is-density-${shelfDensity} ${visibleTiers.length === 1 ? 'is-single-tier' : ''}`}
            >
              {/* Recessed Real-Wood Back Wall + Authentic Corner AO + Concealed Overhead Downlight */}
              <div className="ub-real-shelf-back" aria-hidden="true" />
              <div className="ub-real-shelf-ao" aria-hidden="true" />
              <div className="ub-real-shelf-downlight" aria-hidden="true" />
              <div className="ub-real-shelf-jamb is-left" aria-hidden="true" />
              <div className="ub-real-shelf-jamb is-right" aria-hidden="true" />

              {/* Books Standing Directly on the Real Wood Ledge */}
              <div
                className="ub-real-shelf-books"
                style={{ '--ub-shelf-cols': columnsPerTier } as React.CSSProperties}
              >
                {rowBooks.map((book) => {
                  const pct = Math.round((book.progress.fraction || 0) * 100);
                  const isReading = pct > 0 || book.id === leadBookId;
                  const isSelected = inspectBookId === book.id;
                  const thicknessPx = Math.round(5 + estimateThicknessFactor(book) * 5);

                  return (
                    <button
                      key={book.id}
                      type="button"
                      className={`ub-real-book-slot ${isSelected ? 'is-drawn' : ''}`}
                      data-testid={`shelf-book-${book.id}`}
                      aria-label={`抽书检视：${book.title}`}
                      onClick={() => {
                        tactile.select();
                        onInspectBookChange(book.id);
                      }}
                    >
                      <div
                        className="ub-real-book-object"
                        style={{ '--ub-book-edge-w': `${thicknessPx}px` } as React.CSSProperties}
                      >
                        {/* Grounded multi-layer cast shadow onto the wood ledge & back wall */}
                        <span className="ub-real-book-shadow-rear" aria-hidden="true" />
                        <span className="ub-real-book-shadow-contact" aria-hidden="true" />

                        {/* Physical Hardcover Body: Front Cover + Left Spine Groove + Right Stacked Paper Pages */}
                        <div className="ub-real-book-body">
                          <div className="ub-real-book-cover-face">
                            <BookCoverArtwork
                              title={book.title}
                              author={book.author}
                              format={book.format}
                              coverUrl={coverUrlMap[book.id]}
                              size="wall"
                              isReading={isReading}
                              disableTestId
                            />
                            {/* Left hinge binding groove + soft studio catchlight */}
                            <span className="ub-real-book-groove" aria-hidden="true" />
                            <span className="ub-real-book-sheen" aria-hidden="true" />
                          </div>
                          {/* Visible stacked cream paper fore-edge on the right */}
                          <span className="ub-real-book-pages" aria-hidden="true" />
                        </div>
                      </div>
                    </button>
                  );
                })}

                {/* Restrained empty invitation ONLY when the entire shelf has 0 books */}
                {books.length === 0 && tierIdx === 0 && (
                  <button
                    type="button"
                    className="ub-real-shelf-empty-folio"
                    data-testid="shelf-add-book-slot"
                    onClick={() => {
                      tactile.tap();
                      onRequestImport();
                    }}
                  >
                    <span className="ub-real-shelf-empty-plus" aria-hidden="true">+</span>
                    <strong>收入第一卷私藏</strong>
                    <small className="ub-mono">TXT · EPUB</small>
                  </button>
                )}
              </div>

              {/* Solid Photographic Hardwood Plank (Top Perspective Ledge + Thick Beveled Front Face + Underside Shadow) */}
              <div className="ub-real-shelf-plank" aria-hidden="true">
                <div className="ub-real-shelf-plank-top" />
                <div className="ub-real-shelf-plank-front">
                  <span className="ub-real-shelf-plank-catchlight" />
                </div>
                <div className="ub-real-shelf-plank-drop" />
              </div>
            </div>
          ))}
        </div>

        {/* Cinematic Single-Book 3D Pull-Out Inspection & Hinged Cover-Unfold Overlay */}
        {inspectingBook && (
          <div
            className="ub-real-inspect-overlay"
            data-testid="bookshelf-inspect-overlay"
            role="dialog"
            aria-label={`3D 抽书检视：${inspectingBook.title}`}
          >
            <div
              className="ub-real-inspect-backdrop"
              onClick={() => {
                if (!unfoldingBookId) {
                  tactile.tap();
                  onInspectBookChange(null);
                }
              }}
              aria-hidden="true"
            />
            <div className="ub-real-inspect-stage">
              <SanctuaryViewport
                sceneId="bookshelf-inspect-3d"
                testId="bookshelf-3d-viewport"
                ariaLabel={`3D 精装书检视：${inspectingBook.title}`}
                className="ub-real-inspect-viewport"
                createScene={createInspectScene}
                fallback={renderInspectFallback25D()}
                captureDrag={!unfoldingBookId}
                invalidateKey={`${presetId}:${inspectingBook.id}:${coverUrlMap[inspectingBook.id] ?? ''}:${unfoldingBookId ?? ''}`}
              >
                {!unfoldingBookId && (
                  <div className="ub-shelf3d-drag-badge" aria-hidden="true">
                    <span>⇄ 左右轻划旋转检视</span>
                  </div>
                )}
              </SanctuaryViewport>
            </div>
          </div>
        )}
      </div>

      {/* Crisp DOM Floating Inspection Card below the pulled-out book */}
      {inspectingBook && (
        <div
          className="ub-shelf3d-inspect-card"
          data-testid="book-inspect-card"
          role="region"
          aria-label={`抽书检视：${inspectingBook.title}`}
        >
          <div className="ub-shelf3d-inspect-main">
            <div className="ub-shelf3d-inspect-copy">
              <div className="ub-shelf3d-inspect-title-row">
                <h3 className="ub-shelf3d-inspect-title">{inspectingBook.title}</h3>
                <span className="ub-shelf3d-inspect-format ub-mono">
                  {inspectingBook.format.toUpperCase()}
                </span>
              </div>
              <p className="ub-shelf3d-inspect-meta">
                <span>
                  {inspectingBook.author !== '未知作者' ? inspectingBook.author : '本地私藏'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatChapterCaption(inspectingBook)}</span>
                {inspectPct > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="ub-mono">{inspectPct}%</span>
                  </>
                )}
              </p>
              {inspectPct > 0 && (
                <div className="ub-silk-track ub-shelf3d-inspect-track" aria-hidden="true">
                  <div
                    className="ub-silk-fill"
                    style={{ width: `${Math.max(4, Math.min(100, inspectPct))}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="ub-shelf3d-inspect-actions">
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-shelf3d-open-btn"
              data-testid="btn-inspect-open-book"
              onClick={() => handleTriggerUnfoldOpen(inspectingBook)}
            >
              {unfoldingBookId === inspectingBook.id
                ? '正在展卷…'
                : inspectPct > 0
                  ? '继续阅读'
                  : '开始阅读'}
            </button>

            {onStartTheaterFromBook && (
              <button
                type="button"
                className="ub-btn ub-btn-subtle ub-shelf3d-sec-btn"
                data-testid="btn-inspect-theater"
                onClick={() => {
                  tactile.select();
                  onInspectBookChange(null);
                  onStartTheaterFromBook(inspectingBook);
                }}
              >
                从此处入戏
              </button>
            )}

            <button
              type="button"
              className="ub-btn ub-btn-ghost ub-shelf3d-sec-btn"
              data-testid="btn-inspect-detail"
              onClick={() => {
                tactile.sheetOpen();
                onOpenBookDetail(inspectingBook);
              }}
            >
              换封与详情
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
