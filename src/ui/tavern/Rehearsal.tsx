import { useDeferredValue, useMemo, useState } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import type {
  TavernWorldBook,
  WorldBookEvidence,
  WorldBookPosition,
} from '@core/tavern/worldBook.js';
import { previewWorldBookScan } from '@core/theater/promptAssembler.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { Glyph, Segments, useWorkshop } from './Workshop.js';
import './rehearsal.css';

export const positions: Record<WorldBookPosition, string> = {
  before_char: '角色前',
  after_char: '角色后',
  before_an: '作者注前',
  after_an: '作者注后',
  at_depth: '指定深度',
};
function Keys({ row }: { row: WorldBookEvidence }) {
  return (
    <div className="wk-tags">
      {row.matchedBy === 'constant' && <span>常驻</span>}
      {row.matchedKeys.map((key, i) => (
        <mark key={i}>{key}</mark>
      ))}
      {row.matchedSecondaryKeys.map((key, i) => (
        <mark className="wk-secondary" key={'sub' + i}>
          次 · {key}
        </mark>
      ))}
      {row.entry.selective && row.entry.secondaryKeys.length > 0 && (
        <span>{row.entry.selectiveLogic}</span>
      )}
    </div>
  );
}

export function Rehearsal({
  book,
  preset,
  sample,
  setSample,
}: {
  book?: TavernWorldBook;
  preset?: TavernPreset;
  sample: string;
  setSample: (value: string) => void;
}) {
  const { cards, presets, worldBooks, regexScripts, globalVars, tavernCompat } = useWorkshop();
  const globalPresetId = resolveGlobalPresetId(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    presets,
  );
  const [presetId, choosePreset] = useState(globalPresetId);
  const [cardId, chooseCard] = useState('');
  const [view, show] = useState<'lore' | 'messages'>(preset ? 'messages' : 'lore');
  const [kind, setKind] = useState('normal');
  const [expanded, expand] = useState(false);
  const input = useDeferredValue(sample);
  const effective = preset || presets.find((p) => p.id === presetId) || presets[0];
  const card = cards.find((c) => c.id === cardId);
  const result = useMemo(
    () =>
      previewWorldBookScan(
        book ? [book] : worldBooks,
        input.trim() ? input.split(/\r?\n/).filter((line) => line.trim()) : [],
        { preset: effective, characterCard: card, globalVars, regexScripts, generationType: kind },
      ),
    [book, worldBooks, effective, input, card, globalVars, regexScripts, kind],
  );
  const { activatedLore, hits, misses } = useMemo(
    () => ({
      activatedLore: result.activatedLore,
      hits: result.evidence.filter((r) => r.accepted),
      misses: result.evidence.filter((r) => !r.accepted),
    }),
    [result],
  );
  return (
    <div className="wk-trial">
      <div className="wk-stack">
        <label>
          模拟对话
          <textarea
            className="ub-textarea"
            rows={3}
            placeholder="每行一条消息，末行是玩家输入"
            data-testid="scan-dialogue"
            value={sample}
            onChange={(e) => setSample(e.target.value)}
          />
        </label>
        <button
          className="wk-trial-summary"
          aria-expanded={expanded}
          data-testid="scan-options"
          onClick={() => expand(!expanded)}
        >
          <Glyph name="preset" />
          <span className="wk-cut">
            {[
              !preset && effective?.name,
              card?.name || '无角色卡',
              kind === 'normal' ? '正常续写' : '重生成',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <Glyph name={expanded ? 'up' : 'down'} />
        </button>
        <div className="wk-stack wk-trial-options" data-expanded={expanded}>
          {!preset && (
            <label>
              按此预设编排
              <select
                className="ub-select"
                data-testid="scan-preset"
                value={effective?.id}
                onChange={(e) => choosePreset(e.target.value)}
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            扮演角色
            <select
              className="ub-select"
              data-testid="scan-card"
              value={cardId}
              onChange={(e) => chooseCard(e.target.value)}
            >
              <option value="">不带入角色卡</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            生成类型
            <select className="ub-select" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="normal">正常续写</option>
              <option value="regenerate">重生成</option>
            </select>
          </label>
        </div>
        <p className="wk-note">
          本机试算{book ? '本书' : '全局世界书'}、角色和正则。
          <span>使用纯酒馆模式，不读取真实对话，不写变量，也不联网。</span>
        </p>
      </div>
      <section className="wk-stack wk-trial-out" aria-busy={sample !== input}>
        <Segments
          label="试算结果"
          id="scan-view"
          options={{
            lore: '命中 ' + hits.length + ' / ' + result.evidence.length,
            messages: '完整报文',
          }}
          selected={view}
          select={show}
        />
        {view === 'lore' ? (
          <>
            <div data-testid="world-scan-result" className="wk-results">
              {activatedLore.map((row, i) => (
                <article key={i} data-testid="scan-hit">
                  <div className="wk-row">
                    <span className="wk-index">{i + 1}</span>
                    <strong className="wk-fit">{row.entry.comment || row.bookName}</strong>
                    <small>
                      {positions[row.entry.position]}
                      {row.entry.position === 'at_depth' ? ' ' + row.entry.depth : ''}
                    </small>
                  </div>
                  <Keys row={row} />
                  <p className="wk-copy">{row.text}</p>
                  <span className="wk-note">
                    {row.bookName} · 报文第 {row.messageIndex + 1} 条 · 顺序 {row.entry.order}
                  </span>
                </article>
              ))}
              {!hits.length && (
                <p className="wk-note">没有注入条目。检查关键词、触发条件和预设槽位。</p>
              )}
            </div>
            {misses.length > 0 && (
              <details className="wk-details" data-testid="scan-misses">
                <summary>未注入 · {misses.length} 条</summary>
                {misses.map((r, i) => (
                  <div key={i} className="wk-skip">
                    <strong>{r.entry.comment || r.entry.keys.join('、') || r.bookName}</strong>
                    <Keys row={r} />
                    <p className="wk-note">{r.reason}</p>
                  </div>
                ))}
              </details>
            )}
          </>
        ) : (
          <>
            {result.spresetApplied &&
              (result.spresetApplied.present ||
                result.spresetApplied.postProcessing ||
                result.spresetApplied.presetRegexCount > 0) && (
                <div className="wk-tags wk-preset-chips" data-testid="rehearsal-spreset-meta">
                  {result.spresetApplied.macroNest && <span>MacroNest</span>}
                  {result.spresetApplied.chatSquash && <span>ChatSquash</span>}
                  {result.spresetApplied.postProcessing && (
                    <span>后处理 · {result.spresetApplied.postProcessing}</span>
                  )}
                  {result.spresetApplied.presetRegexCount > 0 && (
                    <span>预设正则 · {result.spresetApplied.presetRegexCount}</span>
                  )}
                </div>
              )}
            <div className="wk-results" data-testid="scan-messages">
              {result.messages.map((message, i) => (
                <article key={i} data-testid="scan-message">
                  <span className="wk-role" data-role={message.role}>
                    {i + 1} · {message.role}
                  </span>
                  <p className="wk-copy">{message.content}</p>
                </article>
              ))}
              {!result.messages.length && (
                <p className="wk-note">报文为空，请填写模拟对话或启用提示词。</p>
              )}
            </div>
            {result.messages.length > 0 && (
              <div className="wk-row">
                <CopyButton
                  label="复制报文"
                  testId="copy-trial"
                  value={JSON.stringify(result.messages, null, 2)}
                />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
