import { useEffect, useMemo, useState } from 'react';
import {
  applyTypographyPreset,
  DEFAULT_READER_PREFERENCES,
  getReaderPaperTheme,
  matchTypographyPreset,
  READER_PAPER_THEME_ORDER,
  READER_PAPER_THEMES,
  READER_TYPOGRAPHY_PRESETS,
  ReaderPreferencesStore,
  restoreDefaultTypography,
  type ReaderPreferences,
} from '@core/books/readerPreferences.js';
import { FolioSwitch, SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { SettingsViewProps } from './SettingsView.js';

export function ReaderDefaultsSettings({ runtime, onAppPreferencesChanged }: SettingsViewProps) {
  const store = useMemo(() => new ReaderPreferencesStore(runtime.storage), [runtime.storage]);
  const [prefs, setPrefs] = useState<ReaderPreferences>(DEFAULT_READER_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void store.load().then((next) => {
      if (!alive) return;
      setPrefs(next);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [store]);

  async function commit(next: ReaderPreferences) {
    setPrefs(next);
    const saved = await store.save(next);
    setPrefs(saved);
    onAppPreferencesChanged?.();
  }

  const paper = getReaderPaperTheme(prefs.themeId);
  const activePreset = matchTypographyPreset(prefs);

  return (
    <div className="pref-groups" data-testid="reader-defaults-section">
      {/* Live Reader Page Specimen rendered in independent paper colors */}
      <section
        className="pref-reader-specimen"
        data-testid="reader-defaults-preview"
        style={{
          background: paper.canvas,
          color: paper.ink,
          borderColor: paper.edge,
        }}
      >
        <div
          className="pref-reader-specimen-head"
          style={{ borderBottomColor: paper.edge, color: paper.secondary }}
        >
          <span>
            {paper.name} · {paper.subtitle}
          </span>
          <span className="ub-mono">
            {prefs.fontSizePx}px / {prefs.lineHeight} / ±{prefs.horizontalPaddingPx}px
          </span>
        </div>
        <div
          className="pref-reader-specimen-page"
          style={{
            paddingLeft: Math.min(prefs.horizontalPaddingPx, 36),
            paddingRight: Math.min(prefs.horizontalPaddingPx, 36),
            fontSize: `${prefs.fontSizePx}px`,
            lineHeight: prefs.lineHeight,
          }}
        >
          <p
            style={{
              textIndent: prefs.txtFirstLineIndentEm > 0 ? `${prefs.txtFirstLineIndentEm}em` : '0',
              marginBottom: `${prefs.paragraphGapEm}em`,
            }}
          >
            夜雨打在檐前青瓦上，案头纸页微润，字迹沉静而分明。
          </p>
          <p
            style={{
              textIndent: prefs.txtFirstLineIndentEm > 0 ? `${prefs.txtFirstLineIndentEm}em` : '0',
              margin: 0,
            }}
          >
            阅读器纸色与 App 全局外观完全独立，切页与续读均保持原书进度。
          </p>
        </div>
      </section>

      <section className="pref-card pref-stack">
        <h3>默认护眼纸色</h3>
        <div className="pref-reader-swatches" role="radiogroup" aria-label="默认阅读纸色">
          {READER_PAPER_THEME_ORDER.map((id) => {
            const theme = READER_PAPER_THEMES[id];
            const selected = prefs.themeId === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={'default-reader-theme-' + id}
                className={`pref-reader-swatch ${selected ? 'is-selected' : ''}`}
                disabled={!loaded}
                style={{
                  background: theme.canvas,
                  color: theme.ink,
                  borderColor: selected ? theme.accent : theme.edge,
                }}
                onClick={() => {
                  tactile.select();
                  void commit({ ...prefs, themeId: id });
                }}
              >
                <strong>{theme.name}</strong>
                <small style={{ color: theme.secondary }}>{theme.subtitle}</small>
              </button>
            );
          })}
        </div>

        <div className="pref-rule pref-stack">
          <div className="pref-split">
            <span className="pref-sub-heading">快捷版式</span>
            <button
              type="button"
              className="pref-quiet"
              disabled={!loaded}
              onClick={() => {
                tactile.tap();
                void commit(restoreDefaultTypography(prefs));
              }}
            >
              恢复标准排版
            </button>
          </div>
          <div className="pref-preset-row">
            {READER_TYPOGRAPHY_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`ub-btn ${activePreset === p.id ? 'ub-btn-primary' : ''}`}
                data-testid={'reader-preset-' + p.id}
                disabled={!loaded}
                onClick={() => {
                  tactile.select();
                  void commit(applyTypographyPreset(prefs, p.id));
                }}
              >
                {p.title}
              </button>
            ))}
          </div>
        </div>

        <details className="pref-fold" data-testid="reader-fine-typography-fold">
          <summary>精细版式与 TXT / EPUB 习惯</summary>
          <div className="pref-fold-body">
            <label className="pref-slider">
              正文字号
              <input
                type="range"
                className="ub-app-range"
                min={14}
                max={32}
                step={1}
                disabled={!loaded}
                data-testid="reader-default-fontsize"
                value={prefs.fontSizePx}
                onChange={(e) => void commit({ ...prefs, fontSizePx: Number(e.target.value) })}
              />
              <span>{prefs.fontSizePx} px</span>
            </label>
            <label className="pref-slider">
              行距比例
              <input
                type="range"
                className="ub-app-range"
                min={1.35}
                max={2.4}
                step={0.05}
                disabled={!loaded}
                value={prefs.lineHeight}
                onChange={(e) => void commit({ ...prefs, lineHeight: Number(e.target.value) })}
              />
              <span>{prefs.lineHeight.toFixed(2)}</span>
            </label>
            <label className="pref-slider">
              段落间距
              <input
                type="range"
                className="ub-app-range"
                min={0.3}
                max={1.8}
                step={0.05}
                disabled={!loaded}
                value={prefs.paragraphGapEm}
                onChange={(e) => void commit({ ...prefs, paragraphGapEm: Number(e.target.value) })}
              />
              <span>{prefs.paragraphGapEm.toFixed(2)} em</span>
            </label>
            <label className="pref-slider">
              左右页边
              <input
                type="range"
                className="ub-app-range"
                min={12}
                max={56}
                step={2}
                disabled={!loaded}
                value={prefs.horizontalPaddingPx}
                onChange={(e) =>
                  void commit({ ...prefs, horizontalPaddingPx: Number(e.target.value) })
                }
              />
              <span>{prefs.horizontalPaddingPx} px</span>
            </label>
            <FolioSwitch
              checked={prefs.txtFirstLineIndentEm > 0}
              disabled={!loaded}
              testId="switch-reader-txt-indent"
              label="TXT 首行缩进两字符"
              description="符合中文纸书阅读习惯；关闭后顶格排印。"
              onChange={(on) => void commit({ ...prefs, txtFirstLineIndentEm: on ? 2 : 0 })}
            />
            <div className="pref-stack">
              <span className="pref-sub-heading">EPUB 样式策略</span>
              <SlidingSegmented<'author' | 'reader'>
                label="EPUB 样式策略"
                value={prefs.epubLayoutSource}
                options={[
                  { value: 'author', label: '尊重原书作者 CSS' },
                  { value: 'reader', label: '应用自定义排版' },
                ]}
                onChange={(epubLayoutSource) => void commit({ ...prefs, epubLayoutSource })}
              />
            </div>
            <div className="pref-stack">
              <span className="pref-sub-heading">EPUB 翻阅方式</span>
              <SlidingSegmented<'scrolled' | 'paginated'>
                label="EPUB 翻阅方式"
                value={prefs.epubFlowMode ?? 'scrolled'}
                options={[
                  { value: 'scrolled', label: '长卷顺滑滚动' },
                  { value: 'paginated', label: '仿真左右翻页' },
                ]}
                onChange={(epubFlowMode) => void commit({ ...prefs, epubFlowMode })}
              />
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
