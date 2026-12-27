import { useEffect, useMemo, useRef, useState } from 'react';
import type { TavernPreset } from '@core/tavern/preset.js';
import { DEFAULT_TAVERN_COMPAT_PREFERENCES } from '@core/theater/appPreferences.js';
import {
  createSamplingPrismScene,
  type SamplingPrismParams,
} from '@ui/sanctuary3d/SamplingPrismScene.js';
import { SanctuaryViewport } from '@ui/sanctuary3d/SanctuaryViewport.js';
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

const PRIMARY_SPECS: ParamMeta[] = [
  {
    key: 'temperature',
    label: '温度 · Temperature',
    hint: '越高越富有变化，越低越贴合稳健续写',
    slider: { min: 0, max: 2, step: 0.05, fallback: 0.85 },
  },
  {
    key: 'top_p',
    label: '核采样 · Top-P',
    hint: '控制候选词累计概率范围',
    slider: { min: 0, max: 1, step: 0.01, fallback: 0.95 },
  },
];

const EXPERT_SPECS: ParamMeta[] = [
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

const ALL_SPECS = [...PRIMARY_SPECS, ...EXPERT_SPECS];

const MOOD_PRESETS = [
  { id: 'steady', label: '沉稳贴原著', temp: '0.55', topP: '0.85', note: '克制细腻' },
  { id: 'balanced', label: '均衡叙事', temp: '0.85', topP: '0.95', note: '默认推荐' },
  { id: 'vivid', label: '灵动发散', temp: '1.1', topP: '0.96', note: '文采丰富' },
  { id: 'wild', label: '脑洞全开', temp: '1.35', topP: '0.98', note: '奇想迭出' },
] as const;

function validNumber(text: string, integer = false, min?: number): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return false;
  if (integer && !Number.isInteger(n)) return false;
  if (min !== undefined && n < min) return false;
  return true;
}

function parseOrDefault(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function TextParameters({
  presets,
  workspace,
  onWorkspaceReload,
  tavernCompat,
  onUpdateTavernCompat,
}: SettingsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(presets[0]?.id ?? '');
  const preset = presets.find((p) => p.id === selectedId) ?? presets[0];
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [pulseKey, setPulseKey] = useState(0);
  const currentBudget =
    tavernCompat?.contextTokenBudget ?? DEFAULT_TAVERN_COMPAT_PREFERENCES.contextTokenBudget ?? null;
  const [budgetInput, setBudgetInput] = useState<string>(
    currentBudget ? String(currentBudget) : '',
  );
  const [budgetNotice, setBudgetNotice] = useState('');

  useEffect(() => {
    setBudgetInput(currentBudget ? String(currentBudget) : '');
  }, [currentBudget]);

  const liveTemp = parseOrDefault(draft.temperature, 0.85);
  const liveTopP = parseOrDefault(draft.top_p, 0.95);
  const livePresence = parseOrDefault(draft.presence_penalty, 0);
  const liveFrequency = parseOrDefault(draft.frequency_penalty, 0);

  const prismParamsRef = useRef<SamplingPrismParams>({
    temperature: liveTemp,
    topP: liveTopP,
    presencePenalty: livePresence,
    frequencyPenalty: liveFrequency,
    pulseKey,
  });
  prismParamsRef.current = {
    temperature: liveTemp,
    topP: liveTopP,
    presencePenalty: livePresence,
    frequencyPenalty: liveFrequency,
    pulseKey,
  };
  const prismFactory = useMemo(() => createSamplingPrismScene(prismParamsRef), []);

  useEffect(() => {
    if (!preset) return;
    setSelectedId(preset.id);
    const next: Record<string, string> = {};
    for (const spec of ALL_SPECS) {
      const val = preset.sampling[spec.key];
      next[spec.key] = val === undefined ? '' : String(val);
    }
    setDraft(next);
    setPulseKey((k) => k + 1);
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

  const dirty = ALL_SPECS.some(
    (s) =>
      (draft[s.key] ?? '') !==
      (preset.sampling[s.key] === undefined ? '' : String(preset.sampling[s.key])),
  );
  const invalid = ALL_SPECS.find((s) => !validNumber(draft[s.key] ?? '', s.integer, s.min));

  const updateParam = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setPulseKey((k) => k + 1);
  };

  async function save() {
    if (!preset || invalid || saving) return;
    setSaving(true);
    setNotice('');
    try {
      const sampling = { ...preset.sampling };
      for (const spec of ALL_SPECS) {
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

  const renderParamRow = (spec: ParamMeta) => {
    const valStr = draft[spec.key] ?? '';
    const num = Number(valStr);
    const sliderVal =
      spec.slider && valStr.trim() !== '' && Number.isFinite(num)
        ? Math.max(spec.slider.min, Math.min(spec.slider.max, num))
        : (spec.slider?.fallback ?? 0);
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
            onChange={(e) => updateParam(String(spec.key), e.target.value)}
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
            onChange={(e) => updateParam(String(spec.key), e.target.value)}
          />
        )}
      </div>
    );
  };

  return (
    <div className="pref-groups" data-testid="text-params-section">
      <section className="pref-card pref-stack">
        <div className="pref-split">
          <h3>思维星轨仪</h3>
          <span className="pref-badge" data-active={true}>
            T {liveTemp.toFixed(2)} · P {liveTopP.toFixed(2)}
          </span>
        </div>

        {/* Optical GLSL Shader + Precision Astrolabe Orrery */}
        <div className="pref-prism-shell" data-testid="sampling-prism-card">
          <SanctuaryViewport
            sceneId="sampling-prism-orrery"
            createScene={prismFactory}
            captureDrag
            invalidateKey={pulseKey}
            ariaLabel="思维星轨仪，随温度与核采样实时变化"
            testId="sampling-prism-viewport"
            className="pref-prism-viewport"
            fallback={
              <div className="pref-prism-fallback" aria-hidden="true">
                <div className="pref-prism-ring is-outer" />
                <div className="pref-prism-ring is-inner" />
                <div className="pref-prism-core" />
              </div>
            }
          />
          <small className="pref-prism-caption">
            可拖动轻旋观察 · 光丝跃动对应温度，双环开合对应核采样
          </small>
        </div>

        <div className="pref-mood-grid" role="group" aria-label="快捷文风预设">
          {MOOD_PRESETS.map((m) => {
            const active =
              Math.abs(liveTemp - Number(m.temp)) < 0.04 &&
              Math.abs(liveTopP - Number(m.topP)) < 0.02;
            return (
              <button
                key={m.id}
                type="button"
                className={`pref-mood-pill ${active ? 'is-active' : ''}`}
                data-testid={`btn-mood-preset-${m.id}`}
                aria-pressed={active}
                onClick={() => {
                  tactile.select();
                  setDraft((prev) => ({
                    ...prev,
                    temperature: m.temp,
                    top_p: m.topP,
                  }));
                  setPulseKey((k) => k + 1);
                }}
              >
                <strong>{m.label}</strong>
                <small>{m.note}</small>
              </button>
            );
          })}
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
              目标预设：{p.name}（{p.order.filter((o) => o.enabled).length}/{p.order.length} 启用）
            </option>
          ))}
        </select>
      </section>

      <section className="pref-card pref-stack">
        <div className="pref-split">
          <h3>核心采样</h3>
          <button
            type="button"
            className="pref-quiet"
            disabled={saving}
            onClick={() => {
              tactile.tap();
              const cleared: Record<string, string> = {};
              for (const spec of ALL_SPECS) cleared[spec.key] = '';
              setDraft(cleared);
              setPulseKey((k) => k + 1);
            }}
          >
            全部留空
          </button>
        </div>

        <div className="pref-param-grid">{PRIMARY_SPECS.map(renderParamRow)}</div>

        <details className="pref-fold" data-testid="expert-sampling-fold">
          <summary>进阶采样参数（惩罚项 / Top-K / 上限）</summary>
          <div className="pref-fold-body">
            <div className="pref-param-grid">{EXPERT_SPECS.map(renderParamRow)}</div>
          </div>
        </details>

        {invalid && (
          <p role="alert" className="pref-error">
            请检查「{invalid.label}」，
            {invalid.min === 1
              ? '需填写正整数。'
              : invalid.integer
                ? '需填写整数。'
                : '需填写有效数字。'}
          </p>
        )}

        <div className="pref-split">
          <span className="ub-muted">留空项由服务端默认；输入不受滑块限制。</span>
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

      {onUpdateTavernCompat && (
        <section className="pref-card pref-stack" data-testid="context-budget-section">
          <div className="pref-split">
            <h3>上下文 Token 预算</h3>
            <span className="pref-badge" data-active={currentBudget !== null}>
              {currentBudget === null ? '不限' : `${currentBudget.toLocaleString()} Tokens`}
            </span>
          </div>
          <p className="ub-muted">
            留空或选「不限」时不裁剪任何历史；设定预算后优先裁剪最早对话，始终保留预设、世界书与最新一轮。
          </p>
          <div className="pref-mood-grid" role="group" aria-label="上下文 Token 预算快捷档">
            {[
              { label: '不限', val: null },
              { label: '16K', val: 16384 },
              { label: '32K', val: 32768 },
              { label: '64K', val: 65536 },
              { label: '128K', val: 131072 },
            ].map((item) => {
              const active = currentBudget === item.val;
              return (
                <button
                  key={item.label}
                  type="button"
                  className={`pref-mood-pill ${active ? 'is-active' : ''}`}
                  data-testid={`btn-context-budget-${item.val ?? 'unlimited'}`}
                  aria-pressed={active}
                  onClick={() => {
                    tactile.select();
                    setBudgetInput(item.val ? String(item.val) : '');
                    void onUpdateTavernCompat({ contextTokenBudget: item.val }).then(() => {
                      setBudgetNotice(
                        item.val ? `已设为 ${item.val.toLocaleString()} Tokens` : '已设为不限上下文',
                      );
                    });
                  }}
                >
                  <strong>{item.label}</strong>
                </button>
              );
            })}
          </div>
          <div className="pref-split">
            <input
              type="text"
              inputMode="numeric"
              className="ub-input"
              aria-label="自定义上下文 Token 预算"
              data-testid="input-context-token-budget"
              placeholder="留空表示不限（无上限，最低 512）"
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
            />
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              data-testid="btn-save-context-budget"
              onClick={() => {
                const raw = budgetInput.trim();
                if (!raw) {
                  void onUpdateTavernCompat({ contextTokenBudget: null }).then(() => {
                    tactile.confirm();
                    setBudgetNotice('已设为不限上下文。');
                  });
                  return;
                }
                const n = Number(raw);
                if (!Number.isFinite(n) || Math.floor(n) < 512) {
                  setBudgetNotice('请输入不小于 512 的整数，或留空表示不限。');
                  return;
                }
                void onUpdateTavernCompat({ contextTokenBudget: Math.floor(n) }).then(() => {
                  tactile.confirm();
                  setBudgetNotice(`已保存预算：${Math.floor(n).toLocaleString()} Tokens`);
                });
              }}
            >
              应用
            </button>
          </div>
          {budgetNotice && (
            <p role="status" className="pref-note" data-testid="context-budget-notice">
              {budgetNotice}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
