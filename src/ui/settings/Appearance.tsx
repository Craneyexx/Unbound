import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import { BUILTIN_THEME_ORDER, BUILTIN_THEMES } from '@core/theme/tokens.js';
import {
  exportTavernThemeJson,
  exportUnboundThemeJson,
  parseThemeImportJson,
  themeLoadsResources,
} from '@core/theme/stThemeImport.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { exportFile } from '@ui/components/exportFile.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Ink, PaperSample, SettingsSheet } from './SettingsTools.js';

const accents = [
  ['冷玉', '#1F6B57', '#7ED1B2'],
  ['天青', '#185B94', '#72C2FF'],
  ['鎏金', '#9A681E', '#D9A95B'],
  ['朱砂', '#BD4738', '#E06B58'],
] as const;

export function Appearance() {
  const {
    presetId,
    tokens,
    setPresetId,
    updateOverrides,
    resetOverrides,
    importTheme,
    source,
    persistenceProblem,
  } = useTheme();
  const [notice, report] = useState('');
  const [reset, setReset] = useState(false);
  const [format, setFormat] = useState<'native' | 'st'>('native');
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const dark = tokens.colorScheme === 'dark';
  const json =
    format === 'native'
      ? exportUnboundThemeJson('未完主题-' + tokens.name, presetId, tokens, source)
      : exportTavernThemeJson(tokens, source);

  async function load(file: File) {
    setBusy(true);
    const themeAtStart = document.documentElement.dataset.theme;
    try {
      const theme = parseThemeImportJson(await file.text(), file.name.replace(/\.json$/i, ''));
      if (!alive.current) return;
      if (themeAtStart !== document.documentElement.dataset.theme) {
        report('已切换底色，未应用这份主题。需要时请重新选择文件。');
        return;
      }
      importTheme(theme);
      tactile.confirm();
      report(
        theme.appliedKeys.length
          ? '已应用主题「' + theme.name + '」，生效 ' + theme.appliedKeys.length + ' 项。'
          : '已保留扩展字段。没有可识别的外观设置。',
      );
    } catch {
      tactile.warning();
      report('未能读取主题，请选择酒馆或未完的 JSON 主题包。现有外观未变。');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      report(
        await exportFile(
          new Blob([json], { type: 'application/json; charset=utf-8' }),
          (format === 'native' ? 'unbound' : 'tavern') + '-theme-' + presetId + '.json',
        ),
      );
    } catch {
      report('未能导出文件，请检查可用空间或复制主题 JSON。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PaperSample />
      <fieldset disabled={busy} className="pref-groups" data-testid="appearance-settings-section">
        <div className="pref-plates" data-dark={dark} role="group" aria-label="三套纸墨外观">
          {BUILTIN_THEME_ORDER.map((id) => {
            const swatch = BUILTIN_THEMES[id];
            const selected = presetId === id;
            const glyph = id === 'paper' ? '温纸' : id === 'clear' ? '雪笺' : '玄墨';
            return (
              <button
                key={id}
                type="button"
                className={`pref-plate-card ${selected ? 'is-selected' : ''}`}
                data-testid={id === 'ink-night' ? 'btn-theme-ink' : 'btn-theme-' + id}
                aria-pressed={selected}
                onClick={() => {
                  tactile.jadeChime();
                  setPresetId(id);
                  report('');
                }}
              >
                <div
                  className="pref-plate-sheet"
                  style={{
                    background: swatch.bgCanvas,
                    color: swatch.textPrimary,
                    borderColor: selected ? swatch.accentPrimary : swatch.borderStrong,
                  }}
                >
                  <span className="pref-plate-glyph">{glyph}</span>
                  <span
                    className="pref-plate-seal"
                    style={{ background: swatch.accentPrimary, color: swatch.onAccentPrimary }}
                  >
                    {selected && <Ink name="check" size={12} />}
                  </span>
                </div>
                <div className="pref-plate-meta">
                  <strong>{swatch.name}</strong>
                  <small>{swatch.subtitle.split(' · ')[0]}</small>
                </div>
              </button>
            );
          })}
        </div>

        <div className="pref-card pref-stack">
          <div className="pref-split">
            <h3>强调色</h3>
            <div className="pref-pigments" role="group" aria-label="强调色">
              {accents.map(([name, day, night]) => {
                const color = dark ? night : day;
                return (
                  <button
                    key={name}
                    aria-label={name}
                    title={name}
                    aria-pressed={tokens.accentPrimary === color}
                    onClick={() => {
                      tactile.select();
                      updateOverrides({
                        accentPrimary: color,
                        accentPrimarySoft: color + (dark ? '26' : '18'),
                        onAccentPrimary: dark ? '#121519' : '#FCF9F2',
                      });
                    }}
                  >
                    <span style={{ background: color }} />
                  </button>
                );
              })}
            </div>
          </div>
          <details className="pref-fold">
            <summary>界面圆角与默认字号</summary>
            <div className="pref-fold-body">
              <label className="pref-slider">
                默认字号
                <input
                  type="range"
                  className="ub-app-range"
                  min={14}
                  max={26}
                  value={tokens.readingFontSizePx}
                  data-testid="settings-font"
                  onChange={(e) => updateOverrides({ readingFontSizePx: Number(e.target.value) })}
                />
                <span>{tokens.readingFontSizePx} px</span>
              </label>
              <label className="pref-slider">
                卡片圆角
                <input
                  type="range"
                  className="ub-app-range"
                  min={0}
                  max={24}
                  value={tokens.radiusCardPx}
                  data-testid="settings-radius"
                  onChange={(e) => updateOverrides({ radiusCardPx: Number(e.target.value) })}
                />
                <span>{tokens.radiusCardPx} px</span>
              </label>
              <p className="ub-muted">
                剧场正文排版可在舞台右上角「舞台排版」微调；阅读器纸色可在「阅读与空间手感」独立设置。
              </p>
            </div>
          </details>
        </div>

        <div className="pref-card pref-stack">
          <div className="pref-split">
            <h3>
              <label htmlFor="settings-css">自定义 CSS</label>
            </h3>
            <button className="pref-quiet" onClick={() => setReset(true)}>
              还原默认
            </button>
          </div>
          <textarea
            className="ub-textarea"
            id="settings-css"
            data-testid="input-custom-css"
            spellCheck={false}
            placeholder=".ub-card { letter-spacing: .03em; }"
            value={tokens.customCss}
            onChange={(e) => updateOverrides({ customCss: e.target.value })}
          />
          <p className="ub-muted">
            {themeLoadsResources(tokens.customCss)
              ? '样式含外部资源引用，已保留原文但暂停应用。移除引用后会恢复。'
              : '修改立即生效且优先级高于默认排版；仅导入可信样式。'}
          </p>
          <details className="pref-fold">
            <summary>主题包导入与导出（JSON）</summary>
            <div className="pref-fold-body">
              <div className="pref-split">
                <span className="ub-muted">兼容未完与酒馆主题格式</span>
                <button className="ub-btn" onClick={() => picker.current?.click()}>
                  <Ink name="import" />
                  导入主题
                </button>
                <input
                  hidden
                  type="file"
                  accept=".json"
                  ref={picker}
                  data-testid="input-import-theme"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) void load(file);
                  }}
                />
              </div>
              <div className="pref-theme-pack-row">
                <select
                  className="ub-select"
                  aria-label="导出主题格式"
                  data-testid="theme-export-format"
                  value={format}
                  onChange={(e) => {
                    setFormat(e.target.value === 'st' ? 'st' : 'native');
                    report('');
                  }}
                >
                  <option value="native">未完格式</option>
                  <option value="st">酒馆格式</option>
                </select>
                <button
                  type="button"
                  className="ub-btn"
                  data-testid="btn-export-theme"
                  onClick={save}
                >
                  导出主题
                </button>
                <CopyButton testId="btn-copy-theme" label="复制 JSON" value={json} />
              </div>
              {notice && (
                <p role="status" className="pref-note" data-testid="theme-import-result">
                  {notice}
                </p>
              )}
            </div>
          </details>
        </div>
      </fieldset>
      {persistenceProblem && (
        <p className="pref-error" role="alert">
          {persistenceProblem}
        </p>
      )}
      {reset && (
        <SettingsSheet
          title="还原当前外观？"
          compact
          dismiss={() => setReset(false)}
          actions={
            <>
              <button className="ub-btn" onClick={() => setReset(false)}>
                取消
              </button>
              <button
                className="ub-btn ub-btn-primary"
                onClick={() => {
                  tactile.confirm();
                  resetOverrides();
                  setReset(false);
                  report('');
                }}
              >
                还原默认
              </button>
            </>
          }
        >
          <p>
            保留「{tokens.name}」，清除导入的主题和自定义 CSS，恢复默认字号、圆角与强调色。
          </p>
        </SettingsSheet>
      )}
    </>
  );
}
