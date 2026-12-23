import React, { useEffect, useRef, useState } from 'react';
import type { BookFormat } from '@core/books/bookStore.js';
import type { UserFontRecord } from '@core/books/readerExtras.js';
import { useSheetDragDismiss, useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import {
  applyTypographyPreset,
  DEFAULT_READER_PREFERENCES,
  getReaderPaperTheme,
  matchTypographyPreset,
  READER_PAPER_THEMES,
  READER_PAPER_THEME_ORDER,
  READER_TYPOGRAPHY_PRESETS,
  restoreDefaultTypography,
  type ReaderPaperThemeId,
  type ReaderPreferences,
} from '@core/books/readerPreferences.js';

interface ReaderTypographySheetProps {
  format: BookFormat;
  prefs: ReaderPreferences;
  userFonts: UserFontRecord[];
  selectedFontId: string | null;
  activeFontFamily: string | null;
  fontNotice: string | null;
  onChangePrefs: (next: ReaderPreferences) => void;
  onImportFont: (files: FileList | null) => void;
  onSelectFont: (fontId: string | null) => void;
  onDeleteFont: (font: UserFontRecord) => void;
  onClose: () => void;
}

export const ReaderTypographySheet: React.FC<ReaderTypographySheetProps> = ({
  format,
  prefs,
  userFonts,
  selectedFontId,
  activeFontFamily,
  fontNotice,
  onChangePrefs,
  onImportFont,
  onSelectFont,
  onDeleteFont,
  onClose,
}) => {
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const epubSegRef = useRef<HTMLDivElement | null>(null);
  const [activeSliderKey, setActiveSliderKey] = useState<string | null>(null);
  const epubSegPill = useSlidingIndicator(
    epubSegRef,
    '[aria-pressed="true"]',
    `${prefs.epubLayoutSource}:${format}`,
  );
  const drag = useSheetDragDismiss({
    onDismiss: onClose,
    scrollContainerRef: bodyScrollRef,
  });
  const paperTheme = getReaderPaperTheme(prefs.themeId);
  const matchedPreset = matchTypographyPreset(prefs);
  const isAuthorEpub = format === 'epub' && prefs.epubLayoutSource === 'author';
  const activeFontRecord = userFonts.find((f) => f.id === selectedFontId) ?? null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const authorScalePct = Math.round((prefs.fontSizePx / 18) * 100);
  const isTypographyDefault =
    prefs.fontSizePx === DEFAULT_READER_PREFERENCES.fontSizePx &&
    Math.abs(prefs.lineHeight - DEFAULT_READER_PREFERENCES.lineHeight) < 0.01 &&
    Math.abs(prefs.paragraphGapEm - DEFAULT_READER_PREFERENCES.paragraphGapEm) < 0.01 &&
    prefs.horizontalPaddingPx === DEFAULT_READER_PREFERENCES.horizontalPaddingPx &&
    prefs.txtFirstLineIndentEm === DEFAULT_READER_PREFERENCES.txtFirstLineIndentEm;

  const previewPaddingX = Math.max(12, Math.min(34, Math.round(prefs.horizontalPaddingPx * 0.72)));

  return (
    <div
      className="ub-rd-sheet-backdrop"
      style={{ opacity: drag.backdropOpacity }}
      role="dialog"
      aria-modal="true"
      aria-label="阅读排版与外观"
      data-testid="reader-typography-sheet"
      onClick={onClose}
    >
      <div className="ub-rd-sheet" style={drag.sheetStyle} onClick={(e) => e.stopPropagation()}>
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-rd-sheet-handle ub-sheet-handle" aria-hidden="true" />
          <header className="ub-rd-sheet-header">
            <div>
              <h3 className="ub-rd-sheet-title">阅读排版</h3>
              <p className="ub-rd-sheet-sub">阅读纸色与排版仅作用于阅读器，不改变书架外观</p>
            </div>
            <button
              type="button"
              className="ub-rd-done-btn"
              data-testid="btn-close-typography-sheet"
              onClick={onClose}
            >
              完成
            </button>
          </header>
        </div>

        {/* Pinned Live WYSIWYG Typography Preview — stays visible while scrolling sliders & fonts */}
        <div className="ub-rd-preview-dock">
          <section
            className={`ub-rd-preview-card ${activeSliderKey ? 'is-adjusting' : ''}`}
            data-testid="reader-typography-preview"
            data-adjusting={activeSliderKey ?? ''}
            style={{
              background: paperTheme.canvas,
              color: paperTheme.ink,
              borderColor: paperTheme.edge,
            }}
          >
            <div
              className="ub-rd-preview-hairlines"
              style={{ borderColor: paperTheme.edge }}
              aria-hidden="true"
            />
            <div
              className="ub-rd-preview-ribbon"
              style={{ background: paperTheme.seal }}
              aria-hidden="true"
            />

            <div className="ub-rd-preview-head" style={{ borderBottomColor: paperTheme.edge }}>
              <span className="ub-rd-preview-badge">
                <span className="ub-rd-preview-dot" style={{ background: paperTheme.seal }} />
                <span>书页预览</span>
              </span>
              <span className="ub-mono ub-rd-preview-metrics" style={{ color: paperTheme.secondary }}>
                {isAuthorEpub
                  ? `比例 ${authorScalePct}% · 边距 ${prefs.horizontalPaddingPx} · ${paperTheme.name}`
                  : `${prefs.fontSizePx}px · 行距 ${prefs.lineHeight.toFixed(2)} · 段距 ${prefs.paragraphGapEm.toFixed(1)} · ${paperTheme.name}`}
              </span>
            </div>

            <div
              className="ub-rd-preview-sample"
              style={{
                paddingLeft: previewPaddingX,
                paddingRight: previewPaddingX,
                fontSize: `${prefs.fontSizePx}px`,
                lineHeight: isAuthorEpub ? 1.8 : prefs.lineHeight,
                fontFamily: activeFontFamily
                  ? `"${activeFontFamily}", var(--ub-font-reading)`
                  : 'var(--ub-font-reading)',
              }}
            >
              <p
                style={{
                  marginTop: 0,
                  marginBottom: `${isAuthorEpub ? 0.85 : prefs.paragraphGapEm}em`,
                  textIndent: format === 'txt' ? `${prefs.txtFirstLineIndentEm}em` : '2em',
                }}
              >
                雨落青石阶，廊檐下的旧纸灯随夜风轻晃，未完的书页停在最安静的一行。
              </p>
              <p
                style={{
                  margin: 0,
                  textIndent: format === 'txt' ? `${prefs.txtFirstLineIndentEm}em` : '2em',
                }}
              >
                调整字号、行距、段距与纸色时，此处即时所见即所得，阅读位置始终不变。
              </p>
            </div>

            <div className="ub-rd-preview-foot" style={{ color: paperTheme.muted }}>
              <span>
                {activeFontRecord
                  ? `当前字体：${activeFontRecord.displayName}`
                  : format === 'epub'
                    ? '字体：跟随原书（默认宋体示意）'
                    : '字体：系统默认宋体'}
              </span>
            </div>
          </section>
        </div>

        <div className="ub-rd-sheet-body" ref={bodyScrollRef}>

          {/* 4 Independent Reading Paper Themes */}
          <section className="ub-rd-section">
            <div className="ub-rd-section-head">
              <span className="ub-rd-section-title">阅读纸色</span>
              <span className="ub-rd-section-hint">离开阅读器自动恢复书架外观</span>
            </div>
            <div className="ub-rd-theme-grid" role="radiogroup" aria-label="选择阅读纸色">
              {READER_PAPER_THEME_ORDER.map((id: ReaderPaperThemeId) => {
                const t = READER_PAPER_THEMES[id];
                const selected = prefs.themeId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`ub-rd-theme-tile ${selected ? 'is-selected' : ''}`}
                    data-testid={`reader-paper-theme-${id}`}
                    onClick={() => {
                      if (prefs.themeId !== id) tactile.select();
                      onChangePrefs({ ...prefs, themeId: id });
                    }}
                  >
                    <span
                      className="ub-rd-theme-swatch"
                      style={{
                        background: t.canvas,
                        color: t.ink,
                        borderColor: selected ? t.accent : t.edge,
                      }}
                    >
                      <span className="ub-rd-swatch-aa">文</span>
                      <span className="ub-rd-swatch-line" style={{ background: t.accent }} />
                    </span>
                    <span className="ub-rd-theme-name">{t.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* EPUB Layout Source (Author CSS Preserving vs Reader Custom) */}
          {format === 'epub' && (
            <section className="ub-rd-section">
              <div className="ub-rd-section-head">
                <span className="ub-rd-section-title">EPUB 排版来源</span>
                <span className="ub-rd-section-hint">
                  {isAuthorEpub ? '完整保留原书居中、缩进与作者 CSS' : '可自由微调行距与段距'}
                </span>
              </div>
              <div
                ref={epubSegRef}
                className="ub-rd-segmented"
                role="group"
                aria-label="EPUB 排版来源"
                data-sliding-ready={epubSegPill.ready ? 'true' : 'false'}
              >
                {epubSegPill.ready && (
                  <span
                    aria-hidden="true"
                    className="ub-seg-pill ub-rd-seg-pill"
                    style={{
                      width: `${epubSegPill.width}px`,
                      height: `${epubSegPill.height}px`,
                      transform: `translate3d(${epubSegPill.x}px, ${epubSegPill.y}px, 0)`,
                    }}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={prefs.epubLayoutSource === 'author'}
                  className={`ub-rd-seg-btn ${prefs.epubLayoutSource === 'author' ? 'is-active' : ''}`}
                  data-testid="epub-layout-source-author"
                  onClick={() => {
                    tactile.select();
                    onChangePrefs({ ...prefs, epubLayoutSource: 'author' });
                  }}
                >
                  原书作者排版
                </button>
                <button
                  type="button"
                  aria-pressed={prefs.epubLayoutSource === 'reader'}
                  className={`ub-rd-seg-btn ${prefs.epubLayoutSource === 'reader' ? 'is-active' : ''}`}
                  data-testid="epub-layout-source-reader"
                  onClick={() => {
                    tactile.select();
                    onChangePrefs({ ...prefs, epubLayoutSource: 'reader' });
                  }}
                >
                  阅读器自定义
                </button>
              </div>
            </section>
          )}

          {/* Quick Typography Presets */}
          <section className="ub-rd-section">
            <div className="ub-rd-section-head">
              <span className="ub-rd-section-title">快捷排版</span>
              <button
                type="button"
                className="ub-rd-link-btn"
                disabled={isTypographyDefault}
                data-testid="btn-restore-reader-typography"
                onClick={() => onChangePrefs(restoreDefaultTypography(prefs))}
              >
                恢复默认
              </button>
            </div>
            <div className="ub-rd-preset-row">
              {READER_TYPOGRAPHY_PRESETS.map((preset) => {
                const selected = isAuthorEpub
                  ? prefs.fontSizePx === preset.fontSizePx
                  : matchedPreset === preset.id;
                const authorLabel =
                  preset.id === 'compact' ? '较小' : preset.id === 'standard' ? '原字号' : '较大';
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={selected}
                    className={`ub-rd-preset-btn ${selected ? 'is-active' : ''}`}
                    data-testid={`reader-preset-${preset.id}`}
                    onClick={() => {
                      tactile.select();
                      onChangePrefs(applyTypographyPreset(prefs, preset.id));
                    }}
                  >
                    <strong>{isAuthorEpub ? authorLabel : preset.title}</strong>
                    <span className="ub-mono">
                      {isAuthorEpub
                        ? `${Math.round((preset.fontSizePx / 18) * 100)}%`
                        : `${preset.fontSizePx}px / ${preset.lineHeight}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Fine-grained Typography Sliders */}
          <section className="ub-rd-section">
            <div className="ub-rd-controls-card">
              {/* Font Size */}
              <div className="ub-rd-slider-row">
                <div className="ub-rd-slider-meta">
                  <span>{isAuthorEpub ? '字号比例' : '字号'}</span>
                  <div className="ub-rd-stepper">
                    <button
                      type="button"
                      className="ub-rd-step-btn"
                      data-testid="btn-reader-font-dec"
                      aria-label="减小字号"
                      disabled={prefs.fontSizePx <= 14}
                      onClick={() => {
                        tactile.select();
                        onChangePrefs({ ...prefs, fontSizePx: Math.max(14, prefs.fontSizePx - 1) });
                      }}
                    >
                      A-
                    </button>
                    <span className="ub-mono ub-rd-step-val" data-testid="reader-fontsize-val">
                      {isAuthorEpub ? `${authorScalePct}%` : `${prefs.fontSizePx}px`}
                    </span>
                    <button
                      type="button"
                      className="ub-rd-step-btn"
                      data-testid="btn-reader-font-inc"
                      aria-label="增大字号"
                      disabled={prefs.fontSizePx >= 32}
                      onClick={() => {
                        tactile.select();
                        onChangePrefs({ ...prefs, fontSizePx: Math.min(32, prefs.fontSizePx + 1) });
                      }}
                    >
                      A+
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  className="ub-rd-range"
                  min={14}
                  max={32}
                  step={1}
                  aria-label="字号滑块"
                  value={prefs.fontSizePx}
                  onPointerDown={() => setActiveSliderKey('fontSize')}
                  onPointerUp={() => setActiveSliderKey(null)}
                  onPointerCancel={() => setActiveSliderKey(null)}
                  onBlur={() => setActiveSliderKey(null)}
                  onChange={(e) => onChangePrefs({ ...prefs, fontSizePx: Number(e.target.value) })}
                />
              </div>

              {/* Line Height (TXT or EPUB Reader Mode) */}
              {!isAuthorEpub && (
                <>
                  <div className="ub-rd-divider" />
                  <div className="ub-rd-slider-row">
                    <div className="ub-rd-slider-meta">
                      <span>行距</span>
                      <span className="ub-mono ub-rd-step-val" data-testid="reader-lineheight-val">
                        {prefs.lineHeight.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="ub-rd-range"
                      min={1.35}
                      max={2.4}
                      step={0.05}
                      aria-label="行距滑块"
                      value={prefs.lineHeight}
                      onPointerDown={() => setActiveSliderKey('lineHeight')}
                      onPointerUp={() => setActiveSliderKey(null)}
                      onPointerCancel={() => setActiveSliderKey(null)}
                      onBlur={() => setActiveSliderKey(null)}
                      onChange={(e) =>
                        onChangePrefs({ ...prefs, lineHeight: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="ub-rd-divider" />
                  <div className="ub-rd-slider-row">
                    <div className="ub-rd-slider-meta">
                      <span>段距</span>
                      <span className="ub-mono ub-rd-step-val" data-testid="reader-paragap-val">
                        {prefs.paragraphGapEm.toFixed(2)} em
                      </span>
                    </div>
                    <input
                      type="range"
                      className="ub-rd-range"
                      min={0.3}
                      max={1.8}
                      step={0.05}
                      aria-label="段距滑块"
                      value={prefs.paragraphGapEm}
                      onPointerDown={() => setActiveSliderKey('paraGap')}
                      onPointerUp={() => setActiveSliderKey(null)}
                      onPointerCancel={() => setActiveSliderKey(null)}
                      onBlur={() => setActiveSliderKey(null)}
                      onChange={(e) =>
                        onChangePrefs({ ...prefs, paragraphGapEm: Number(e.target.value) })
                      }
                    />
                  </div>
                </>
              )}

              {/* Horizontal Page Margin */}
              <div className="ub-rd-divider" />
              <div className="ub-rd-slider-row">
                <div className="ub-rd-slider-meta">
                  <span>左右页边距</span>
                  <span className="ub-mono ub-rd-step-val" data-testid="reader-margin-val">
                    {prefs.horizontalPaddingPx}px
                  </span>
                </div>
                <input
                  type="range"
                  className="ub-rd-range"
                  min={12}
                  max={56}
                  step={2}
                  aria-label="左右页边距滑块"
                  value={prefs.horizontalPaddingPx}
                  onPointerDown={() => setActiveSliderKey('margin')}
                  onPointerUp={() => setActiveSliderKey(null)}
                  onPointerCancel={() => setActiveSliderKey(null)}
                  onBlur={() => setActiveSliderKey(null)}
                  onChange={(e) =>
                    onChangePrefs({ ...prefs, horizontalPaddingPx: Number(e.target.value) })
                  }
                />
              </div>

              {/* TXT First-line indent toggle */}
              {format === 'txt' && (
                <>
                  <div className="ub-rd-divider" />
                  <div className="ub-rd-toggle-row">
                    <div>
                      <span className="ub-rd-toggle-label">段落首行缩进两字</span>
                      <span className="ub-rd-toggle-sub">中文长篇排版更接近纸质书</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="段落首行缩进两字"
                      aria-checked={prefs.txtFirstLineIndentEm > 0}
                      className={`ub-rd-switch ${prefs.txtFirstLineIndentEm > 0 ? 'is-on' : ''}`}
                      data-testid="btn-toggle-txt-indent"
                      onClick={() => {
                        const nextOn = prefs.txtFirstLineIndentEm <= 0;
                        tactile.toggle(nextOn);
                        onChangePrefs({
                          ...prefs,
                          txtFirstLineIndentEm: nextOn ? 2 : 0,
                        });
                      }}
                    >
                      <span className="ub-rd-switch-thumb" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Per-Book Local Body Fonts */}
          <section className="ub-rd-section" data-testid="reader-fonts-panel">
            <div className="ub-rd-section-head">
              <span className="ub-rd-section-title">正文字体（按书独立）</span>
              <span className="ub-rd-section-hint">支持 TTF / OTF / WOFF / WOFF2</span>
            </div>

            <input
              ref={fontInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2,application/octet-stream"
              style={{ display: 'none' }}
              data-testid="input-import-font"
              onChange={(e) => {
                onImportFont(e.target.files);
                if (fontInputRef.current) fontInputRef.current.value = '';
              }}
            />

            <div className="ub-rd-font-actions">
              <button
                type="button"
                className="ub-rd-action-btn is-primary"
                data-testid="btn-import-font"
                onClick={() => fontInputRef.current?.click()}
              >
                + 导入本地字体
              </button>
              <button
                type="button"
                className={`ub-rd-action-btn ${selectedFontId === null ? 'is-selected' : ''}`}
                data-testid="btn-font-follow-book"
                onClick={() => onSelectFont(null)}
              >
                {selectedFontId === null ? '✓ 跟随原书' : '跟随原书'}
              </button>
            </div>

            {fontNotice && (
              <p className="ub-rd-notice-line" data-testid="font-notice">
                {fontNotice}
              </p>
            )}

            {userFonts.length > 0 && (
              <div className="ub-rd-font-list">
                {userFonts.map((font) => {
                  const active = selectedFontId === font.id;
                  return (
                    <div
                      key={font.id}
                      className={`ub-rd-font-row ${active ? 'is-active' : ''}`}
                      data-testid="user-font-item"
                    >
                      <button
                        type="button"
                        className="ub-rd-font-pick"
                        onClick={() => onSelectFont(font.id)}
                      >
                        <span className="ub-rd-font-name">
                          {active ? '✓ ' : ''}
                          {font.displayName}
                        </span>
                        <span className="ub-mono ub-rd-font-meta">
                          {font.format.toUpperCase()} · {Math.max(1, Math.round(font.byteSize / 1024))} KB
                        </span>
                      </button>
                      <button
                        type="button"
                        className="ub-rd-mini-danger"
                        data-testid="btn-delete-font"
                        onClick={() => onDeleteFont(font)}
                      >
                        删除
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
