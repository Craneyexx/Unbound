import { useRef, useState } from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import {
  normalizeRegexScript,
  parseRegexScriptsJson,
  regexPatternError,
  serializeRegexScriptsJson,
  type TavernRegexScript,
} from '@core/tavern/regexPipeline.js';
import {
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  IconButton,
  NumberField,
  Segments,
  Sheet,
  Switch,
  isNumber,
  matches,
  useWorkshop,
} from './Workshop.js';
import { RegexTrace, placements } from './RegexTrace.js';
import './regexStudio.css';

type Rule = TavernRegexScript;
function unique() {
  return 'rx_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
}
function newRule() {
  return normalizeRegexScript({ findRegex: '', scriptName: '' }, unique());
}
function nextOrder(rules: Rule[]) {
  return rules.reduce((n, r) => Math.max(n, (r.workshopOrder ?? -1) + 1), 0);
}
function pipelineLabel(rule: Rule) {
  if (rule.markdownOnly && rule.promptOnly) return '显示与提示词';
  if (rule.markdownOnly) return '仅显示';
  if (rule.promptOnly) return '仅提示词';
  return '通用';
}
function RuleEditor({ source, close }: { source: Rule | null; close: () => void }) {
  const { busy, write, workspace, regexScripts, setQuery } = useWorkshop();
  const [rule, update] = useState(() => source || newRule());
  const [min, setMin] = useState(String(rule.minDepth ?? ''));
  const [max, setMax] = useState(String(rule.maxDepth ?? ''));
  const [tab, select] = useState<'body' | 'scope'>('body');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState('');
  const revision = useRef(0);
  function change(data: Partial<Rule>) {
    revision.current++;
    setDirty(true);
    setSaved('');
    update((prev) => ({ ...prev, ...data }));
  }
  const error = regexPatternError(rule.findRegex, rule.substituteRegex);
  const low = min.trim() ? Number(min) : null;
  const high = max.trim() ? Number(max) : null;
  const invalid =
    (!!min.trim() && !isNumber(min, true, -1)) ||
    (!!max.trim() && !isNumber(max, true, -1)) ||
    (low != null && high != null && high >= 0 && low > high);
  async function save() {
    const before = revision.current;
    const next = { ...rule, scriptName: rule.scriptName.trim(), minDepth: low, maxDepth: high };
    const currentOrder = regexScripts.map((r) => r.id);
    if (!source) next.workshopOrder = nextOrder(regexScripts);
    if (
      !(await write(
        'regex',
        async () => {
          if (source && source.workshopOrder === undefined)
            await workspace.saveRegexOrder(currentOrder);
          await workspace.saveRegexScript(next);
        },
        '已保存「' + next.scriptName + '」',
      ))
    )
      return;
    setQuery('');
    if (revision.current === before) close();
    else {
      if (!source) update((prev) => ({ ...prev, id: unique() }));
      setSaved('已保存「' + next.scriptName + '」，后续修改仍为草稿。');
    }
  }
  return (
    <Sheet
      stable="studio"
      title={source ? '编辑正则' : '新建正则'}
      close={close}
      dirty={dirty}
      size="normal"
      resetKey={tab}
      footer={
        <>
          <Switch
            checked={!rule.disabled}
            id="regex-enabled"
            label="启用"
            onChange={(on) => change({ disabled: !on })}
          />
          <button
            data-testid="btn-add-regex"
            className="ub-btn ub-btn-primary wk-end"
            disabled={busy || !rule.scriptName.trim() || !!error || invalid}
            onClick={save}
          >
            {busy ? '保存中…' : '保存规则'}
          </button>
        </>
      }
    >
      <Segments
        label="编辑正则"
        selected={tab}
        select={select}
        options={{ body: '查找与替换', scope: '作用域与深度' }}
        id="regex-edit"
      />
      {saved && (
        <p role="status" className="wk-note">
          {saved}
        </p>
      )}
      {tab === 'body' ? (
        <>
          <label>
            规则名
            <input
              className="ub-input"
              data-testid="input-regex-name"
              value={rule.scriptName}
              placeholder="例如，去除旁白标记"
              onChange={(e) => change({ scriptName: e.target.value })}
            />
          </label>
          <label>
            查找正则
            <input
              className="ub-input wk-code"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              data-testid="input-regex-find"
              value={rule.findRegex}
              placeholder="/〈旁白〉(.*?)〈结束〉/g"
              onChange={(e) => change({ findRegex: e.target.value })}
            />
          </label>
          {rule.findRegex && error ? (
            <p className="wk-alert">{error}</p>
          ) : (
            <p className="wk-note">用 /表达式/g 替换全部匹配项。可使用捕获组，替换留空即删除。</p>
          )}
          <div className="wk-pair wk-rx-replacement">
            <label>
              替换内容
              <textarea
                className="ub-textarea wk-code"
                data-testid="input-regex-replace"
                spellCheck={false}
                value={rule.replaceString}
                rows={2}
                placeholder="$1"
                onChange={(e) => change({ replaceString: e.target.value })}
              />
            </label>
            <label>
              剔除词 · 每行一个
              <textarea
                className="ub-textarea wk-code"
                data-testid="input-regex-trim"
                value={rule.trimStrings.join('\n')}
                rows={2}
                placeholder="从 $1、$0 或 {{match}} 中移除"
                onChange={(e) =>
                  change({ trimStrings: e.target.value ? e.target.value.split('\n') : [] })
                }
              />
            </label>
          </div>
          <label>
            查找式里的宏
            <select
              className="ub-select"
              data-testid="regex-macros"
              value={rule.substituteRegex}
              onChange={(e) => change({ substituteRegex: Number(e.target.value) })}
            >
              <option value={0}>不展开</option>
              <option value={1}>原样展开</option>
              <option value={2}>展开并转义</option>
              {![0, 1, 2].includes(rule.substituteRegex) && (
                <option value={rule.substituteRegex}>保留原值 {rule.substituteRegex}</option>
              )}
            </select>
          </label>
          {invalid && (
            <button className="wk-link" onClick={() => select('scope')}>
              请检查深度区间
            </button>
          )}
        </>
      ) : (
        <>
          <h3 className="wk-title">应用到</h3>
          <div className="wk-pills">
            {Object.entries(placements).map(([value, label]) => {
              const id = Number(value);
              const active = rule.placement.includes(id);
              return (
                <button
                  type="button"
                  key={id}
                  data-testid={'regex-placement-' + id}
                  aria-pressed={active}
                  onClick={() =>
                    change({
                      placement: active
                        ? rule.placement.filter((p) => p !== id)
                        : [...rule.placement, id],
                    })
                  }
                >
                  {active && <Glyph name="check" size={15} />} {label}
                </button>
              );
            })}
          </div>
          {!rule.placement.some((p) => placements[p]) && (
            <p className="wk-alert">未选中可执行的作用域。保存后不会处理这四类文本。</p>
          )}
          {rule.placement.some((p) => !placements[p]) && (
            <p className="wk-note">
              原文件中的其他作用域 {rule.placement.filter((p) => !placements[p]).join('、')}{' '}
              将原样保留。
            </p>
          )}
          <div className="wk-list">
            <Switch
              label="仅显示"
              checked={rule.markdownOnly}
              id="regex-markdown"
              onChange={(markdownOnly) => change({ markdownOnly })}
            />
            <Switch
              label="仅提示词"
              checked={rule.promptOnly}
              id="regex-prompt"
              onChange={(promptOnly) => change({ promptOnly })}
            />
          </div>
          <p className="wk-note">
            两项同开或同关时，显示和提示词均会执行。世界书在组装提示词时应用规则。
          </p>
          <div className="wk-pair">
            <NumberField
              label="最小深度"
              id="regex-min"
              hint="不限"
              value={min}
              change={(v) => {
                setMin(v);
                change({});
              }}
            />
            <NumberField
              label="最大深度"
              id="regex-max"
              hint="不限"
              value={max}
              change={(v) => {
                setMax(v);
                change({});
              }}
            />
          </div>
          {invalid ? (
            <p className="wk-alert">请输入有效整数，最大深度不能小于最小深度。</p>
          ) : (
            <p className="wk-note">最新消息为 0，往前依次递增。留空或填入 -1 表示不限。</p>
          )}
          {(!rule.scriptName.trim() || !!error) && (
            <button className="wk-link" onClick={() => select('body')}>
              请补全规则名与查找式
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}

export function RegexStudio() {
  const { regexScripts: rules, query, setQuery, write, workspace, busy, report } = useWorkshop();
  const [draft, edit] = useState<Rule | null>();
  const [trace, setTrace] = useState(false);
  const filtered = rules
    .map((rule, i) => ({ rule, i }))
    .filter(({ rule }) =>
      matches(query, rule.scriptName, rule.findRegex, rule.replaceString, rule.trimStrings),
    );
  function move(i: number, to: number) {
    tactile.select();
    const ids = rules.map((r) => r.id);
    [ids[i], ids[to]] = [ids[to], ids[i]];
    void write('regex', () => workspace.saveRegexOrder(ids));
  }
  async function importRules(file: File) {
    const items = parseRegexScriptsJson(await file.text());
    if (!items.length) {
      report('没有找到含查找表达式的规则。请选择酒馆正则 JSON 或规则数组。');
      return;
    }
    const existing = new Set(rules.map((r) => r.id));
    let order = nextOrder(rules);
    if (
      await write(
        'regex',
        async () => {
          for (const item of items) {
            while (existing.has(item.id)) item.id = unique();
            existing.add(item.id);
            await workspace.saveRegexScript({ ...item, workshopOrder: order++ });
          }
        },
        '已导入 ' + items.length + ' 条正则',
      )
    )
      setQuery('');
  }
  return (
    <Frame
      search="名称、查找、替换"
      onNew={() => edit(null)}
      onFile={importRules}
      tools={
        <>
          <button
            className="wk-link"
            aria-expanded={trace}
            data-testid="open-trace"
            onClick={() => setTrace(!trace)}
          >
            <Glyph name="scan" />
            {trace ? '收起追踪' : '逐条追踪'}
          </button>
          <span className="wk-meta wk-end">
            启用 {rules.filter((r) => !r.disabled).length} / {rules.length}
          </span>
          {!!rules.length && (
            <ExportAction
              id="rules"
              name="全部正则"
              disabled={busy}
              value={() => serializeRegexScriptsJson(rules)}
            />
          )}
        </>
      }
    >
      {trace && <RegexTrace />}
      {!filtered.length ? (
        <Empty hint="导入酒馆正则或写一条替换规则，试着逐步追踪一段对白。" />
      ) : (
        <div className="wk-list">
          {filtered.map(({ rule: r, i }) => (
            <article data-testid="tavern-regex-item" className="wk-rx-rule" key={r.id}>
              <span className="wk-rx-index">{String(i + 1).padStart(2, '0')}</span>
              <button
                className="wk-item-text"
                data-testid="edit-regex"
                onClick={() => edit(r)}
                disabled={busy}
              >
                <h3>
                  {r.scriptName} <Glyph name="edit" size={14} />
                </h3>
                <code className="wk-cut wk-rx-pattern">
                  {r.findRegex || '无查找式'} → {r.replaceString || '∅'}
                </code>
                <span className="wk-note">
                  {pipelineLabel(r)} ·{' '}
                  {r.placement.map((n) => placements[n] ?? '#' + n).join('、') || '无作用域'}
                </span>
              </button>
              <Switch
                compact
                id="toggle-regex"
                label={'启用' + r.scriptName}
                checked={!r.disabled}
                disabled={busy}
                onChange={(enabled) =>
                  void write('regex', async () => {
                    if (r.workshopOrder === undefined)
                      await workspace.saveRegexOrder(rules.map((item) => item.id));
                    return workspace.saveRegexScript({ ...r, disabled: !enabled });
                  })
                }
              />
              <div className="wk-buttons">
                <IconButton
                  label="上移规则"
                  id="regex-up"
                  name="up"
                  disabled={busy || i === 0 || !!query}
                  onClick={() => move(i, i - 1)}
                />
                <IconButton
                  label="下移规则"
                  id="regex-down"
                  name="down"
                  disabled={busy || i === rules.length - 1 || !!query}
                  onClick={() => move(i, i + 1)}
                />
                <ExportAction
                  id="regex"
                  name={r.scriptName}
                  value={() => serializeRegexScriptsJson(r)}
                />
                <DeleteAction
                  name={r.scriptName}
                  remove={() =>
                    void write('regex', () => workspace.deleteRegexScript(r.id), '已删除规则')
                  }
                />
              </div>
            </article>
          ))}
        </div>
      )}
      {draft !== undefined && <RuleEditor source={draft} close={() => edit(undefined)} />}
    </Frame>
  );
}
