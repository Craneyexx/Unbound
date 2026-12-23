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
import { FolioSwitch } from '@ui/components/primitives/index.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import { Ink, PaperSample, SettingsSheet } from './SettingsTools.js';

const accents = [
  ['松烟墨', '#24352E', '#7BA89C'],
  ['靛青墨', '#1A2736', '#8DB4DC'],
  ['鎏金', '#8A6420', '#D4B06A'],
  ['朱印', '#B53E2F', '#D96452'],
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
  const { prefs: feedbackPrefs, updatePrefs: updateFeedbackPrefs } = useFeedback();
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
      <fieldset disabled={busy} className="pref-groups">
        <div className="pref-plates" data-dark={dark} role="group" aria-label="三套纸墨外观">
          {BUILTIN_THEME_ORDER.map((id) => {
            const swatch = BUILTIN_THEMES[id];
            return (
              <button
                key={id}
                data-testid={id === 'ink-night' ? 'btn-theme-ink' : 'btn-theme-' + id}
                aria-pressed={presetId === id}
                onClick={() => {
                  tactile.select();
                  setPresetId(id);
                  report('');
                }}
                style={{ background: swatch.bgCanvas, color: swatch.textPrimary }}
              >
                <span style={{ background: swatch.accentPrimary, color: swatch.onAccentPrimary }}>
                  {presetId === id && <Ink name="check" size={15} />}
                </span>
                <strong>{swatch.name}</strong>
                <small>{swatch.subtitle.split(' · ')[0]}</small>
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
          <label className="pref-slider">
            剧场字号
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
          <p className="ub-muted">阅读器的纸色与排版在「阅读默认」中独立设置。</p>
        </div>

        <div className="pref-card pref-stack" data-testid="feedback-settings-section">
          <div className="pref-split">
            <h3>触感与拟物微音效</h3>
            <button
              type="button"
              className="pref-quiet"
              data-testid="btn-preview-foley"
              onClick={() => tactile.impact(0.68)}
            >
              <Ink name="volume" size={16} />
              试听轻音
            </button>
          </div>
          <div className="pref-switch-list">
            <FolioSwitch
              checked={feedbackPrefs.hapticsEnabled}
              onChange={(next) => updateFeedbackPrefs({ hapticsEnabled: next })}
              label="触感反馈"
              description="切换页签、开关与器物交互时调用本机线性马达轻震。"
              testId="switch-haptics"
            />
            <FolioSwitch
              checked={feedbackPrefs.soundEnabled}
              onChange={(next) => updateFeedbackPrefs({ soundEnabled: next })}
              label="拟物微音效"
              description="程序化合成纸页轻触与木石微响，离线零体积，尊重系统静音。"
              testId="switch-sound"
            />
            <FolioSwitch
              checked={feedbackPrefs.reducedMotion}
              onChange={(next) => updateFeedbackPrefs({ reducedMotion: next })}
              label="减少动态效果"
              description="简化弹簧滑移与器物过渡，始终保持即点即达。"
              testId="switch-reduced-motion"
            />
          </div>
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
              : '修改会立即生效。仅导入可信的本地样式。'}
          </p>
        </div>

        <div className="pref-card pref-stack">
          <div className="pref-split">
            <h3>主题包</h3>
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
          <div className="ub-row">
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
              <option value="native">未完</option>
              <option value="st">酒馆</option>
            </select>
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-export-theme"
              onClick={save}
            >
              导出主题
            </button>
            <CopyButton testId="btn-copy-theme" label="复制主题 JSON" value={json} />
          </div>
          {notice && (
            <p role="status" className="pref-note" data-testid="theme-import-result">
              {notice}
            </p>
          )}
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
