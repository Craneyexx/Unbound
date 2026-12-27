import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import { getPresetEmbeddedRegexScripts } from '@core/tavern/preset.js';
import {
  traceRegexPipeline,
  type RegexTraceStep,
  type RegexPlacement,
} from '@core/tavern/regexPipeline.js';
import { NumberField, Segments, Switch, isNumber, useWorkshop } from './Workshop.js';

export const placements: Record<number, string> = {
  1: '用户输入',
  2: 'AI 输出',
  5: '世界书',
  6: '思考过程',
};
const names: Record<RegexTraceStep['status'], string> = {
  matched: '命中',
  'no-match': '未命中',
  skipped: '跳过',
  'invalid-regex': '无效',
};

function Differences({ step, side }: { step: RegexTraceStep; side: 'before' | 'after' }) {
  const value = step[side];
  const Span = side === 'before' ? 'del' : 'ins';
  const parts: ReactNode[] = [];
  let offset = 0;
  step.changes.forEach((c, i) => {
    const start = side === 'before' ? c.beforeStart : c.afterStart;
    const end = side === 'before' ? c.beforeEnd : c.afterEnd;
    parts.push(value.substring(offset, start));
    parts.push(<Span key={i}>{value.substring(start, end) || <i aria-label="空文本">∅</i>}</Span>);
    offset = end;
  });
  parts.push(value.substring(offset));
  return <pre data-testid={'regex-' + side}>{parts}</pre>;
}

function Step({
  step,
  origin,
}: {
  step: RegexTraceStep;
  origin: 'global' | 'preset' | 'card';
}) {
  return (
    <details className="wk-rx-step" open={step.status === 'matched'} data-testid="trace-step">
      <summary>
        <span className={'wk-rx-' + step.status}>
          [{names[step.status]}] {step.scriptName}
        </span>
        {origin === 'preset' && <small> · 预设内嵌</small>}
        {origin === 'card' && <small> · 卡内</small>}
        {step.changes.length > 0 && <small> · {step.changes.length} 处</small>}
        {step.reason && <span className="wk-note"> · {step.reason}</span>}
      </summary>
      <div className="wk-rx-diff">
        <span>原文</span>
        <Differences step={step} side="before" />
        <span>结果</span>
        <Differences step={step} side="after" />
      </div>
    </details>
  );
}

export function RegexTrace() {
  const { busy, regexScripts, presets, tavernCompat, globalVars, cards, sessions, activeSessionId } =
    useWorkshop();
  const [sample, setSample] = useState('');
  const text = useDeferredValue(sample);
  const [placement, setPlacement] = useState<RegexPlacement>(2);
  const [mode, setMode] = useState<'display' | 'prompt'>('display');
  const [depth, setDepth] = useState('0');
  const [attempt, again] = useState(0);
  const [includeCard, setIncludeCard] = useState(true);
  const [includePreset, setIncludePreset] = useState(true);
  const session = sessions.find((s) => s.id === activeSessionId);
  const card = cards.find((c) => c.id === session?.characterCardId);
  const globalPresetId = resolveGlobalPresetId(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    presets,
  );
  const activePreset = presets.find((p) => p.id === globalPresetId);
  const presetRules = useMemo(
    () => getPresetEmbeddedRegexScripts(activePreset),
    [activePreset],
  );
  const result = useMemo(() => {
    if (!text || busy || !isNumber(depth, true, 0)) return null;
    const context = {
      charName: card?.name || session?.characterName || '角色',
      userName: session?.userName || '用户',
      persona: session?.persona,
      scenario: card?.scenario,
      lastMessage: text,
      localVars: { ...session?.localVars },
      globalVars: { ...globalVars },
    };
    const rules = [
      ...regexScripts,
      ...(includePreset ? presetRules : []),
      ...(includeCard && card ? card.embeddedRegexScripts : []),
    ];
    return traceRegexPipeline(text, rules, {
      placement,
      mode,
      depth: Number(depth),
      expandMacros: (t) => expandTavernMacros(t, context),
    });
  }, [
    text,
    regexScripts,
    presetRules,
    includePreset,
    busy,
    placement,
    mode,
    depth,
    attempt,
    session,
    card,
    includeCard,
    globalVars,
  ]);
  return (
    <section className="wk-paper wk-trace">
      <div className="wk-row">
        <h3 className="wk-title">逐条追踪</h3>
        <button
          className="wk-link wk-end"
          data-testid="btn-run-regex-trace"
          disabled={!result}
          onClick={() => again((value) => value + 1)}
        >
          重新追踪
        </button>
      </div>
      <div className="wk-trace-layout">
        <div className="wk-stack">
          <div className="wk-trace-controls">
            <Segments
              options={{ display: '显示', prompt: '提示词' }}
              label="追踪管线"
              id="trace-mode"
              selected={mode}
              select={setMode}
            />
            <label>
              来源
              <select
                className="ub-select"
                data-testid="trace-placement"
                value={placement}
                onChange={(e) => setPlacement(Number(e.target.value) as RegexPlacement)}
              >
                {Object.entries(placements).map(([idx, label]) => (
                  <option value={idx} key={idx}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <NumberField
              label="消息深度"
              value={depth}
              change={setDepth}
              id="trace-depth"
              min={0}
            />
          </div>
          <textarea
            aria-label="正则测试样例"
            className="ub-textarea"
            rows={3}
            value={sample}
            placeholder="粘贴原文，逐步查看替换前后的差异…"
            data-testid="input-regex-test-sample"
            onChange={(e) => setSample(e.target.value)}
          />
          {presetRules.length > 0 && activePreset && (
            <Switch
              label={
                '带入全局预设「' + activePreset.name + '」的 ' + presetRules.length + ' 条内嵌正则'
              }
              id="trace-preset-embedded"
              checked={includePreset}
              onChange={setIncludePreset}
            />
          )}
          {!!card?.embeddedRegexScripts.length && (
            <Switch
              label={
                '带入「' + card.name + '」的 ' + card.embeddedRegexScripts.length + ' 条内嵌正则'
              }
              id="trace-embedded"
              checked={includeCard}
              onChange={setIncludeCard}
            />
          )}
          {!isNumber(depth, true, 0) ? (
            <p className="wk-alert">深度从最新一条消息的 0 开始，须为非负整数。</p>
          ) : (
            <p className="wk-note">
              按保存顺序试算。宏使用{session ? '「' + session.title + '」' : '示例角色'}的变量副本。
            </p>
          )}
          {busy && <p role="status">正在更新规则…</p>}
        </div>
        {!sample && (
          <p className="wk-quote wk-note">输入样例，查看每条规则的命中、跳过原因和文字变化。</p>
        )}
        {result && text === sample && (
          <div data-testid="regex-trace-result" className="wk-stack">
            <p className="wk-quote">
              <strong>最终结果：</strong>
              {result.finalOutput || <i>空文本</i>}
            </p>
            <div className="wk-rx-steps">
              {result.steps.map((step, i) => {
                const presetCount = includePreset ? presetRules.length : 0;
                const origin: 'global' | 'preset' | 'card' =
                  i < regexScripts.length
                    ? 'global'
                    : i < regexScripts.length + presetCount
                      ? 'preset'
                      : 'card';
                return <Step key={i + '-' + step.scriptId} step={step} origin={origin} />;
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
