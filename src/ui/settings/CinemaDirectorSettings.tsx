import { useEffect, useState } from 'react';
import {
  CINEMA_FRAMING,
  type CinemaDirectorConfig,
  type CinemaFraming,
  type CinemaScope,
} from '@core/theater/cinemaDirector.js';
import {
  DEFAULT_CINEMA_PREFERENCES,
  type CinemaDefaultPreferences,
} from '@core/theater/appPreferences.js';
import { FolioSwitch, SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { SettingsViewProps } from './SettingsView.js';

const SCOPE_OPTIONS: Array<{ value: CinemaScope; label: string }> = [
  { value: 'fragment', label: '片段' },
  { value: 'scene', label: '当前场景' },
  { value: 'throughMoment', label: '截至此刻' },
  { value: 'highlight', label: '高光瞬间' },
];

const SIZE_OPTIONS: Array<{
  value: CinemaDirectorConfig['imageSize'];
  label: string;
  ratio: string;
  aspectClass: string;
}> = [
  { value: '1024x1024', label: '1:1 方画幅', ratio: '1024 × 1024', aspectClass: 'is-square' },
  { value: '1024x1792', label: '9:16 竖屏', ratio: '1024 × 1792', aspectClass: 'is-portrait' },
  { value: '1792x1024', label: '16:9 银幕', ratio: '1792 × 1024', aspectClass: 'is-wide' },
];

export function CinemaDirectorSettings({
  profiles,
  appPreferencesStore,
  onAppPreferencesChanged,
}: SettingsViewProps) {
  const [prefs, setPrefs] = useState<CinemaDefaultPreferences>(DEFAULT_CINEMA_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState('');

  const imageRoutes = profiles.filter((p) => p.purpose === 'image');

  useEffect(() => {
    let alive = true;
    void appPreferencesStore.loadCinemaDefaults().then((next) => {
      if (!alive) return;
      setPrefs(next);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [appPreferencesStore]);

  async function commit(next: CinemaDefaultPreferences, feedback?: string) {
    setPrefs(next);
    try {
      const saved = await appPreferencesStore.saveCinemaDefaults(next);
      setPrefs(saved);
      onAppPreferencesChanged?.();
      if (feedback) setNotice(feedback);
    } catch {
      setNotice('生图导演默认设置未能写入本机存储。');
    }
  }

  const activeSize = SIZE_OPTIONS.find((s) => s.value === prefs.imageSize) ?? SIZE_OPTIONS[0];

  return (
    <div className="pref-groups" data-testid="cinema-settings-section">
      <section className="pref-card pref-stack">
        <div className="pref-cinema-preview">
          <div className={`pref-cinema-frame ${activeSize.aspectClass}`} aria-hidden="true">
            <span className="pref-cinema-frame-label">{CINEMA_FRAMING[prefs.framing].label}</span>
            <span className="pref-cinema-frame-dim">{activeSize.ratio}</span>
          </div>
          <div className="pref-cinema-meta">
            <h3>无框银幕默认取景</h3>
            <p className="ub-muted">{CINEMA_FRAMING[prefs.framing].direction}</p>
            <span className="pref-badge" data-active={imageRoutes.some((r) => r.enabled)}>
              {imageRoutes.some((r) => r.enabled)
                ? `已就绪 ${imageRoutes.filter((r) => r.enabled).length} 条生图路线`
                : '尚未启用生图路线（可在模型路由配置）'}
            </span>
          </div>
        </div>
      </section>

      <section className="pref-card pref-stack">
        <div className="pref-card-head">
          <div>
            <h3>默认取景与画幅</h3>
            <p className="ub-muted">开启纯酒馆模式时自动旁路；仅在手动点选拍分镜或定妆时才发起生图请求。</p>
          </div>
        </div>
        <FolioSwitch
          checked={prefs.enabled}
          disabled={!loaded}
          testId="switch-cinema-default-enabled"
          label="新剧场默认开启导演取景"
          description="为剧场提供镜头景别、画幅与无框影调默认配置。"
          onChange={(enabled) => void commit({ ...prefs, enabled })}
        />

        <div className="pref-rule pref-option-grid-2">
          <label className="pref-field-label">
            默认生图路线
            <select
              className="ub-select"
              data-testid="select-cinema-default-route"
              disabled={!loaded}
              value={prefs.imageProfileId ?? ''}
              onChange={(e) => {
                tactile.select();
                void commit({ ...prefs, imageProfileId: e.target.value || null });
              }}
            >
              <option value="">自动使用第一条已启用的生图路线</option>
              {imageRoutes.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.label} · {route.model}
                  {route.enabled ? '' : '（已停用）'}
                </option>
              ))}
            </select>
          </label>

          <div className="pref-stack" style={{ gap: 6 }}>
            <span className="pref-sub-heading">默认画幅比例</span>
            <SlidingSegmented<CinemaDirectorConfig['imageSize']>
              label="默认画幅比例"
              value={prefs.imageSize}
              options={SIZE_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
                testId: 'cinema-size-' + o.value,
              }))}
              onChange={(imageSize) => void commit({ ...prefs, imageSize })}
            />
          </div>
        </div>

        <div className="pref-rule pref-option-grid-2">
          <div className="pref-stack" style={{ gap: 6 }}>
            <span className="pref-sub-heading">默认镜头景别</span>
            <SlidingSegmented<CinemaFraming>
              label="默认镜头景别"
              value={prefs.framing}
              options={(Object.keys(CINEMA_FRAMING) as CinemaFraming[]).map((f) => ({
                value: f,
                label: CINEMA_FRAMING[f].label,
                testId: 'cinema-framing-' + f,
              }))}
              onChange={(framing) => void commit({ ...prefs, framing })}
            />
          </div>

          <div className="pref-stack" style={{ gap: 6 }}>
            <span className="pref-sub-heading">默认采风原文范围</span>
            <SlidingSegmented<CinemaScope>
              label="默认采风原文范围"
              value={prefs.scope}
              options={SCOPE_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
                testId: 'cinema-scope-' + o.value,
              }))}
              onChange={(scope) => void commit({ ...prefs, scope })}
            />
          </div>
        </div>
      </section>

      <section className="pref-card pref-stack">
        <div className="pref-split">
          <h3>默认影调与美术倾向</h3>
          <button
            type="button"
            className="pref-quiet"
            onClick={() => {
              tactile.tap();
              void commit(
                { ...prefs, stylePreference: DEFAULT_CINEMA_PREFERENCES.stylePreference },
                '已还原通用电影影调描述。',
              );
            }}
          >
            还原默认
          </button>
        </div>
        <textarea
          className="ub-textarea"
          rows={3}
          data-testid="input-cinema-style-pref"
          value={prefs.stylePreference}
          placeholder="描述光影、胶片质感或画面克制度（遵循原著世界观，不强行覆盖人物外貌穿搭）"
          onChange={(e) => setPrefs((prev) => ({ ...prev, stylePreference: e.target.value }))}
          onBlur={() => void commit(prefs, '已保存默认导演影调。')}
        />
        <p className="ub-muted">
          导演生图始终遵循零 OOC 锁定原则：仅从本幕正文在场角色提取外貌穿搭，画错的图像细节永不回写剧情事实。
        </p>
        {notice && (
          <p role="status" className="pref-note" data-testid="cinema-settings-notice">
            {notice}
          </p>
        )}
      </section>
    </div>
  );
}
