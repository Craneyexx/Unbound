import React from 'react';
import type { BookFormat } from '@core/books/bookStore.js';

interface BookCoverArtworkProps {
  title: string;
  author?: string;
  format: BookFormat;
  coverUrl?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'wall';
  isReading?: boolean;
  /** Suppresses testId attributes when rendered inside decorative 2.5D shelf fallback to preserve strict 1:1 book-cover-img counts. */
  disableTestId?: boolean;
}

interface HardcoverCloth {
  name: string;
  top: string;
  bottom: string;
  ink: string;
  rule: string;
  muted: string;
}

/**
 * Six restrained, fine-press clothbound bookbinding palettes (Slice 5B).
 * Deep archival cloth hues that hold physical weight on both cotton-paper and ink-night themes,
 * never looking like pastel stationery or cartoon notebooks.
 */
const HARDCOVER_CLOTHS: HardcoverCloth[] = [
  // 深墨 Deep Ink
  {
    name: 'deep-ink',
    top: '#242A2E',
    bottom: '#171C1F',
    ink: '#ECE7DC',
    rule: 'rgba(212, 186, 134, 0.42)',
    muted: 'rgba(236, 231, 220, 0.56)',
  },
  // 松烟 Pine Soot
  {
    name: 'pine-soot',
    top: '#263832',
    bottom: '#192622',
    ink: '#ECF0EC',
    rule: 'rgba(164, 196, 178, 0.42)',
    muted: 'rgba(236, 240, 236, 0.56)',
  },
  // 赭石 Ochre Clay
  {
    name: 'ochre-clay',
    top: '#55342B',
    bottom: '#3C231D',
    ink: '#F3EAE2',
    rule: 'rgba(220, 174, 142, 0.44)',
    muted: 'rgba(243, 234, 226, 0.58)',
  },
  // 靛青 Indigo Slate
  {
    name: 'indigo-slate',
    top: '#243547',
    bottom: '#182432',
    ink: '#E7EEF5',
    rule: 'rgba(154, 184, 212, 0.42)',
    muted: 'rgba(231, 238, 245, 0.56)',
  },
  // 古缃 Archival Linen
  {
    name: 'archival-linen',
    top: '#574B38',
    bottom: '#3F3627',
    ink: '#F4EDE0',
    rule: 'rgba(216, 194, 146, 0.44)',
    muted: 'rgba(244, 237, 224, 0.58)',
  },
  // 暗褐 Umber Walnut
  {
    name: 'umber-walnut',
    top: '#3E3028',
    bottom: '#291F1A',
    ink: '#F0E8DF',
    rule: 'rgba(198, 164, 138, 0.42)',
    muted: 'rgba(240, 232, 223, 0.56)',
  },
];

function cleanCoverTitle(title: string): string {
  return title.replace(/^[《「『【(\s]+|[》」』】)\s]+$/g, '').trim() || '未命名';
}

function pickHardcoverCloth(title: string): HardcoverCloth {
  let seed = 0;
  for (let i = 0; i < title.length; i += 1) {
    seed = (seed * 31 + title.charCodeAt(i)) >>> 0;
  }
  return HARDCOVER_CLOTHS[seed % HARDCOVER_CLOTHS.length];
}

export const BookCoverArtwork: React.FC<BookCoverArtworkProps> = ({
  title,
  author,
  format,
  coverUrl,
  size = 'md',
  isReading = false,
  disableTestId = false,
}) => {
  const [imgFailed, setImgFailed] = React.useState(false);
  React.useEffect(() => {
    setImgFailed(false);
  }, [coverUrl]);

  const effectiveCoverUrl = coverUrl && !imgFailed ? coverUrl : null;
  const shortTitle = cleanCoverTitle(title);
  const cloth = pickHardcoverCloth(shortTitle);
  const cleanAuthor =
    author && author.trim() && author.trim() !== '未知作者' ? author.trim() : '';

  const fixedDims =
    size === 'xl'
      ? { width: 112, height: 158 }
      : size === 'lg'
        ? { width: 96, height: 136 }
        : size === 'sm'
          ? { width: 48, height: 68 }
          : size === 'md'
            ? { width: 64, height: 90 }
            : null;

  const showDetails = size === 'lg' || size === 'xl' || size === 'wall';

  return (
    <div
      className={`ub-cover-shell ub-cover-${size}`}
      style={fixedDims ? { width: fixedDims.width, height: fixedDims.height } : undefined}
      data-cloth-tone={effectiveCoverUrl ? 'image' : cloth.name}
      aria-hidden="true"
    >
      <div className="ub-cover-shadow" />
      <div className="ub-cover-book">
        <div className="ub-cover-pages-edge" />
        <div className="ub-cover-face">
          {effectiveCoverUrl ? (
            <img
              src={effectiveCoverUrl}
              alt={title}
              className="ub-cover-img"
              data-testid={disableTestId ? undefined : 'book-cover-img'}
              decoding="async"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div
              className="ub-cover-cloth"
              style={{
                background: `linear-gradient(158deg, ${cloth.top} 0%, ${cloth.bottom} 100%)`,
                color: cloth.ink,
              }}
            >
              <div className="ub-cover-linen-grain" />
              <div
                className="ub-cover-deboss-frame"
                style={{ borderColor: cloth.rule }}
              />

              <div className="ub-cover-typography">
                {showDetails && (
                  <span
                    className="ub-cover-top-rule"
                    style={{ background: cloth.rule }}
                  />
                )}
                <span className="ub-cover-title-text" style={{ color: cloth.ink }}>
                  {shortTitle}
                </span>
                {showDetails && cleanAuthor && (
                  <span className="ub-cover-author-text" style={{ color: cloth.muted }}>
                    {cleanAuthor}
                  </span>
                )}
              </div>

              {size !== 'sm' && (
                <div className="ub-cover-foot-mark">
                  <span className="ub-cover-chop" />
                  <span className="ub-cover-format-micro" style={{ color: cloth.muted }}>
                    {format.toUpperCase()}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="ub-cover-spine-groove" />
          <div className="ub-cover-sheen" />
        </div>

        {isReading && (
          <span
            className="ub-cover-bookmark-ribbon"
            data-testid={disableTestId ? undefined : 'book-reading-ribbon'}
          />
        )}
      </div>
    </div>
  );
};
