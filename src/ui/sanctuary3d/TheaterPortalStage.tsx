/**
 * TheaterPortalStage — 「案头摊书展卷」Open-Book Desk Opening Animation.
 *
 * Replaces the old 3D architectural doorway & cluttered 4-card launch grid with a focused,
 * tactile physical-book-on-desk choreography:
 * 1. Photographic hardwood desk surface (Honey Walnut / White Oak / Smoked Black Walnut) bathed
 *    in a soft genre-tinted warm lamp pool.
 * 2. Physical hardcover book resting on the desk smoothly swings its front cover open, followed
 *    by staggered turning cream paper leaves that settle into an open two-page spread.
 * 3. Left spread page reveals the book title, chapter & atmospheric canon excerpt; right spread
 *    page invites the player to write their opening line below — keeping the stage compact,
 *    serene, and completely uncluttered.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { isOpeningTurn } from '@core/theater/actNumbering.js';
import type { BookRecord } from '@core/books/bookStore.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import {
  extractCanonScrollExcerpt,
  resolveTheaterPortalAtmosphere,
} from '@core/theater/theaterPortal3dLogic.js';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import { useTheme } from '@app/ThemeProvider.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import woodHoneyWalnut from '../../assets/textures/wood-honey-walnut.jpg';
import woodWhiteOak from '../../assets/textures/wood-white-oak.jpg';
import woodDarkWalnut from '../../assets/textures/wood-dark-walnut.jpg';

export interface TheaterPortalStageProps {
  session: TheaterSession | null;
  books: BookRecord[];
  canonBookCoverUrl?: string;
  cardCount: number;
  disabled?: boolean;
  onPickBookStart: () => void;
  onPickCardStart: () => void;
  onOpenCastOrCreate: () => void;
  onOpenImportBranches: () => void;
}

const DESK_WOOD_BY_THEME: Record<BuiltinThemeId, string> = {
  paper: woodHoneyWalnut,
  clear: woodWhiteOak,
  'ink-night': woodDarkWalnut,
};

export const TheaterPortalStage: React.FC<TheaterPortalStageProps> = ({
  session,
  books,
  canonBookCoverUrl,
  disabled = false,
  onPickBookStart,
  onPickCardStart,
}) => {
  const { presetId } = useTheme();
  const { isReducedMotion } = useFeedback();
  const [spreadState, setSpreadState] = useState<'closed' | 'opening' | 'open'>(() =>
    isReducedMotion ? 'open' : 'closed',
  );
  const [replayNonce, setReplayNonce] = useState(0);

  const canonScroll = useMemo(() => extractCanonScrollExcerpt(session), [session]);
  const canonBook = useMemo(
    () => (canonScroll ? books.find((b) => b.id === canonScroll.bookId) ?? null : null),
    [books, canonScroll],
  );

  const portalTitle = canonScroll?.bookTitle || session?.title || '未完之卷';
  const portalExcerpt = canonScroll?.excerpt || '';
  const motifOverride = session?.worldMotif ?? 'auto';

  const atmosphere = useMemo(
    () =>
      resolveTheaterPortalAtmosphere({
        themeId: presetId,
        motifOverride,
        title: portalTitle,
        excerpt: portalExcerpt,
      }),
    [motifOverride, portalExcerpt, portalTitle, presetId],
  );

  // Choreograph clean keyframe book-open sequence (zero mirrored backface / Z-clip glitches)
  useEffect(() => {
    if (isReducedMotion) {
      setSpreadState('open');
      return;
    }
    setSpreadState('opening');
    const timer = window.setTimeout(() => {
      setSpreadState('open');
    }, 840);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isReducedMotion, session?.id, replayNonce]);

  const handleToggleSpread = () => {
    if (isReducedMotion) return;
    tactile.page();
    setReplayNonce((n) => n + 1);
  };

  const pct = canonScroll ? Math.round(canonScroll.fraction * 100) : 0;
  const deskWoodUrl = DESK_WOOD_BY_THEME[presetId] ?? woodHoneyWalnut;
  const deskStyle = {
    '--st-desk-wood': `url(${deskWoodUrl})`,
    '--st-desk-glow': atmosphere.fallbackGlowRgba,
    '--st-desk-beacon': atmosphere.beaconHex,
  } as React.CSSProperties;

  return (
    <section
      className={`st-desk-folio is-spread-${spreadState} ${canonScroll ? 'is-canon-folio' : 'is-fresh-folio'}`}
      style={deskStyle}
      data-testid="theater-opening-folio"
      data-portal-motif={atmosphere.motif}
      data-spread-state={spreadState}
      aria-label="案头展卷 · 书页开场"
    >
      {/* Photographic Hardwood Study Desk Surface */}
      <div className="st-desk-surface" data-testid="theater-desk-stage">
        <div className="st-desk-lamp-pool" aria-hidden="true" />
        <div className="st-desk-vignette" aria-hidden="true" />

        {/* Quiet Top Atmosphere Strip */}
        <div className="st-desk-top-bar">
          <span className="st-portal-motif-pill" data-testid="portal-atmosphere-badge">
            <i
              className="st-portal-motif-dot"
              style={{ background: atmosphere.beaconHex }}
              aria-hidden="true"
            />
            {atmosphere.atmosphereLabel}
          </span>
          <div className="st-desk-top-right">
            {canonScroll && (
              <span className="st-portal-canon-tag">
                原著切入{pct > 0 ? ` · ${pct}%` : ''}
              </span>
            )}
            {!isReducedMotion && (
              <button
                type="button"
                className="st-desk-replay-btn"
                data-testid="btn-desk-replay-unfold"
                onClick={handleToggleSpread}
                aria-label="重温翻书展卷动画"
              >
                展卷
              </button>
            )}
          </div>
        </div>

        {/* Physical Book on Desk — Choreographed Cover Open + Staggered Paper Leaves */}
        <div className="st-desk-book-scene">
          <div className="st-desk-book-shadow" aria-hidden="true" />

          <div
            key={`${session?.id ?? 'fresh'}-${replayNonce}`}
            className={`st-desk-book is-${spreadState}`}
          >
            {/* Left Open Page (Canon Chapter & Excerpt OR Editorial Title Plate) */}
            <div className="st-desk-page is-left" data-testid="theater-canon-scroll">
              <div className="st-desk-page-inner">
                {canonScroll ? (
                  <>
                    <div className="st-desk-canon-head">
                      <BookCoverArtwork
                        title={canonScroll.bookTitle}
                        author={canonScroll.author}
                        format={canonBook?.format ?? 'epub'}
                        coverUrl={canonBookCoverUrl}
                        size="sm"
                        isReading
                        disableTestId
                      />
                      <div className="st-desk-canon-meta">
                        <span className="st-desk-page-kicker">原著展卷</span>
                        <h2 className="st-desk-book-title">《{canonScroll.bookTitle}》</h2>
                        <p className="st-desk-book-chapter">{canonScroll.chapterTitle}</p>
                      </div>
                    </div>
                    <blockquote className="st-desk-excerpt">
                      <span className="st-desk-excerpt-text">{canonScroll.excerpt}</span>
                    </blockquote>
                  </>
                ) : (
                  <div className="st-desk-fresh-left">
                    <span className="st-desk-page-kicker">案头新卷</span>
                    <h2 className="st-desk-book-title">{portalTitle}</h2>
                    <span className="st-desk-ink-rule" aria-hidden="true" />
                    <p className="st-desk-fresh-sub">{atmosphere.doorwaySubtitle}</p>
                  </div>
                )}
              </div>
              <span className="st-desk-gutter-shade is-left" aria-hidden="true" />
            </div>

            {/* Center Spine Seam & Silk Bookmark */}
            <div className="st-desk-spine-seam" aria-hidden="true">
              <span className="st-desk-ribbon" />
            </div>

            {/* Right Open Page (First-Turn Prompt Invitation) */}
            <div className="st-desk-page is-right">
              <div className="st-desk-page-inner st-desk-right-body">
                <span className="st-desk-page-kicker">
                  {session?.messages[0] && isOpeningTurn(session.messages[0], 0)
                    ? '序幕'
                    : '第一幕'}
                </span>
                <p className="st-desk-right-lead">
                  {canonScroll
                    ? '命运书页停驻于此。在下方落笔写下你的第一句行动或插话，故事便顺势展开。'
                    : '摊开未封之卷。在下方写下开场动作或第一句台词，即刻推演这一幕。'}
                </p>
                <div className="st-desk-quiet-links">
                  <button
                    type="button"
                    className="st-desk-quiet-chip"
                    data-testid="btn-portal-pick-book"
                    disabled={disabled}
                    onClick={() => {
                      tactile.tap();
                      onPickBookStart();
                    }}
                  >
                    换一卷原著
                  </button>
                  <button
                    type="button"
                    className="st-desk-quiet-chip"
                    data-testid="btn-portal-pick-card"
                    disabled={disabled}
                    onClick={() => {
                      tactile.tap();
                      onPickCardStart();
                    }}
                  >
                    以角色卡入戏
                  </button>
                </div>
              </div>
              <span className="st-desk-gutter-shade is-right" aria-hidden="true" />
            </div>

            {/* Staggered Turning Paper Leaves (Pure CSS 3D Page-Fan Choreography) */}
            <div className="st-desk-turning-leaf is-leaf-2" aria-hidden="true" />
            <div className="st-desk-turning-leaf is-leaf-1" aria-hidden="true" />

            {/* Hinged Front Hardcover Flap (Starts Closed Over Right Side, Swings Open to Left!) */}
            <div className="st-desk-cover-flap" aria-hidden="true">
              <div className="st-desk-cover-front">
                {canonScroll ? (
                  <BookCoverArtwork
                    title={canonScroll.bookTitle}
                    author={canonScroll.author}
                    format={canonBook?.format ?? 'epub'}
                    coverUrl={canonBookCoverUrl}
                    size="lg"
                    isReading
                    disableTestId
                  />
                ) : (
                  <div className="st-desk-cover-linen">
                    <span className="st-desk-cover-linen-frame" />
                    <strong>{portalTitle}</strong>
                    <small>未完 · 文学剧场</small>
                  </div>
                )}
              </div>
              <div className="st-desk-cover-inside" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
