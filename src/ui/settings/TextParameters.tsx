import { useEffect, useState } from 'react';
import type { TavernPreset } from '@core/tavern/preset.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { SettingsViewProps } from './SettingsView.js';

interface ParamMeta {
  key: keyof TavernPreset['sampling'];
  label: string;
  hint: string;
  integer?: boolean;
  min?: number;
  slider?: { min: number; max: number; step: number; fallback: number };
}

const PARAM_SPECS: ParamMeta[] = [
  {
    key: 'temperature',
    label: '温度 · Temperature',
    hint: '越高越富有变化，越低越贴合稳健续写',
    slider: { min: 0, max: 2, step: 0.05, fallback: 0.85 },
  },
  {
    key: 'top_p',
    label: '核采样 · Top-P',
    hint: '控制候选词累计概率阈值',
    slider: { min: 0, max: 1, step: 0.01, fallback: 0.95 },
  },
  {
    key: 'presence_penalty',
    label: '存在惩罚 · Presence',
    hint: '鼓励引入新意象与新话题',
    slider: { min: -2, max: 2, step: 0.05, fallback: 0 },
  },
  {
    key: 'frequency_penalty',
    label: '频率惩罚 · Frequency',
    hint: '抑制句式与词语机械重复',
    slider: { min: -2, max: 2, step: 0.05, fallback: 0 },
  },
  {
    key: 'top_k',
    label: '候选数 · Top-K',
    hint: '仅限制前 K 个候选词（需渠道支持）',
    integer: true,
  },
  {
    key: 'max_tokens',
    label: '单次回复上限 · Max Tokens',
    hint: '留空则遵循服务端默认，可输入任意正整数',
    integer: true,
    min: 1,
  },
];

function validNumber(text: string, integer = false, min?: number): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return false;
  if (integer && !Number.isInteger(n)) return false;
  if (min !== undefined && n < min) return false;
  return true;
}

export function TextParameters({ presets, workspace, onWorkspaceReload }: SettingsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(presets[0]?.id ?? '');
  const preset = presets.find((p) => p.id === selectedId) ?? presets[0];
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!preset) return;
    setSelectedId(preset.id);
    const next: Record<string, string> = {};
    for (const spec of PARAM_SPECS) {
      const val = preset.sampling[spec.key];
      next[spec.key] = val === undefined ? '' : String(val);
    }
    setDraft(next);
  }, [preset?.id, preset?.updatedAt]);

  useEffect(() => {
    setNotice('');
  }, [selectedId]);

  if (!preset) {
    return (
      <div className="pref-card">
        <p className="ub-muted">尚未加载酒馆预设，请先在工坊中新建或导入预设。</p>
      </div>
    );
  }

  const dirty = PARAM_SPECS.some(
    (s) => (draft[s.key] ?? '') !== (preset.sampling[s.key] === undefined ? '' : String(preset.sampling[s.key])),
  );
  const invalid = PARAM_SPECS.find((s) => !validNumber(draft[s.key] ?? '', s.integer, s.min));

  async function save() {
    if (!preset || invalid || saving) return;
    setSaving(true);
    setNotice('');
    try {
      const sampling = { ...preset.sampling };
      for (const spec of PARAM_SPECS) {
        const text = (draft[spec.key] ?? '').trim();
        if (text) sampling[spec.key] = Number(text);
        else delete sampling[spec.key];
      }
      await workspace.savePreset({ ...preset, sampling, updatedAt: Date.now() });
      await onWorkspaceReload();
      tactile.confirm();
      setNotice('已保存「' + preset.name + '」的文本采样参数。');
    } catch {
      tactile.warning();
      setNotice('保存失败，请检查本机存储后重试。未发出网络请求。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pref-groups" data-testid="text-params-section">
      <section className="pref-card pref-stack">
        <div className="pref-split">
          <h3>目标预设</h3>
          <span className="pref-badge" data-active={true}>
            {preset.order.filter((o) => o.enabled).length} / {preset.order.length} 项启用
          </span>
        </div>
        <select
          className="ub-select"
          aria-label="选择要调节的预设"
          data-testid="text-params-preset-select"
          value={preset.id}
          onChange={(e) => {
            tactile.select();
            setSelectedId(e.target.value);
          }}
        >
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <p className="ub-muted">
          采样参数直接写入所选预设并与酒馆工坊完全同步；留空项不随请求发送，由模型服务端自行决定。
        </p>
      </section>

      <section className="pref-card pref-stack">
        <div className="pref-split">
          <h3>采样调节</h3>
          <button
            type="button"
            className="pref-quiet"
            disabled={saving}
            onClick={() => {
              tactile.tap();
              const cleared: Record<string, string> = {};
              for (const spec of PARAM_SPECS) cleared[spec.key] = '';
              setDraft(cleared);
            }}
          >
            全部留空
          </button>
        </div>

        <div className="pref-param-grid">
          {PARAM_SPECS.map((spec) => {
            const valStr = draft[spec.key] ?? '';
            const num = Number(valStr);
            const sliderVal =
              spec.slider && valStr.trim() !== '' && Number.isFinite(num)
                ? Math.max(spec.slider.min, Math.min(spec.slider.max, num))
                : spec.slider?.fallback ?? 0;
            return (
              <div className="pref-param-item" key={spec.key}>
                <div className="pref-param-head">
                  <label className="pref-param-label" htmlFor={'tp-' + spec.key}>
                    <strong>{spec.label}</strong>
                    <small>{spec.hint}</small>
                  </label>
                  <input
                    id={'tp-' + spec.key}
                    type="text"
                    inputMode={spec.integer ? 'numeric' : 'decimal'}
                    className="ub-input pref-param-input"
                    data-testid={'text-param-' + spec.key}
                    placeholder="默认"
                    value={valStr}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [spec.key]: e.target.value }))}
                  />
                </div>
                {spec.slider && (
                  <input
                    type="range"
                    className="ub-app-range"
                    aria-label={spec.label + '滑块'}
                    min={spec.slider.min}
                    max={spec.slider.max}
                    step={spec.slider.step}
                    value={sliderVal}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [spec.key]: e.target.value }))}
                  />
                )}
              </div>
            );
          })}
        </div>

        {invalid && (
          <p role="alert" className="pref-error">
            请检查「{invalid.label}」，{invalid.min === 1 ? '需填写正整数。' : invalid.integer ? '需填写整数。' : '需填写有效数字。'}
          </p>
        )}

        <div className="pref-split">
          <span className="ub-muted">文本框支持任意合法数值，不被滑块范围限制。</span>
          <button
            type="button"
            className="ub-btn ub-btn-primary"
            data-testid="btn-save-text-params"
            disabled={saving || !dirty || !!invalid}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存参数'}
          </button>
        </div>

        {notice && (
          <p role="status" className="pref-note" data-testid="text-params-notice">
            {notice}
          </p>
        )}
      </section>
    </div>
  );
}
