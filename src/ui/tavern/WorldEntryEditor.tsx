import { useState } from 'react';
import {
  splitWorldBookKeys,
  type WorldBookEntry,
  type WorldBookPosition,
  type SelectiveLogic,
} from '@core/tavern/worldBook.js';
import {
  DeleteAction,
  NumberField,
  Segments,
  Sheet,
  Switch,
  isNumber,
  useWorkshop,
} from './Workshop.js';
import { positions } from './Rehearsal.js';

const logic: Record<SelectiveLogic, string> = {
  AND_ANY: '至少一个',
  NOT_ALL: '不能全部出现',
  NOT_ANY: '都不能出现',
  AND_ALL: '必须全部出现',
};

function parseKeywords(text: string, original: string[]) {
  return original.join('\n') === text ? original : splitWorldBookKeys(text);
}

export function WorldEntryEditor({
  entry,
  existing,
  defaultDepth,
  close,
  save,
}: {
  entry: WorldBookEntry;
  existing: boolean;
  defaultDepth: number;
  close: () => void;
  save: (next: WorldBookEntry | null) => Promise<boolean>;
}) {
  const { busy } = useWorkshop();
  const [page, show] = useState<'body' | 'trigger' | 'position'>('body');
  const [draft, set] = useState(entry);
  const [primary, keys] = useState(entry.keys.join('\n'));
  const [secondary, sub] = useState(entry.secondaryKeys.join('\n'));
  const [scanDepth, scan] = useState(String(entry.scanDepth ?? ''));
  const [order, sort] = useState(String(entry.order));
  const [depth, locate] = useState(String(entry.depth));
  const dirty =
    draft !== entry ||
    primary !== entry.keys.join('\n') ||
    secondary !== entry.secondaryKeys.join('\n') ||
    scanDepth !== String(entry.scanDepth ?? '') ||
    order !== String(entry.order) ||
    depth !== String(entry.depth);
  function patch(values: Partial<WorldBookEntry>) {
    set({ ...draft, ...values });
  }
  const main = parseKeywords(primary, entry.keys);
  const extra = parseKeywords(secondary, entry.secondaryKeys);
  const invalid = !draft.content.trim()
    ? '请填写设定正文'
    : !isNumber(order, false)
      ? '请在落位中填写顺序'
      : draft.position === 'at_depth' && !isNumber(depth, true, 0)
        ? '插入深度需为非负整数'
        : scanDepth.trim() && !isNumber(scanDepth, true, 0)
          ? '扫描深度需为非负整数'
          : '';
  async function apply() {
    const result: WorldBookEntry = {
      ...draft,
      comment: draft.comment.trim(),
      keys: main,
      secondaryKeys: extra,
      order: Number(order),
      depth: isNumber(depth, true, 0) ? Number(depth) : entry.depth,
      scanDepth: scanDepth.trim() ? Number(scanDepth) : undefined,
    };
    if (await save(result)) close();
  }
  return (
    <Sheet
      stable="studio"
      title={existing ? '编辑世界书条目' : '新建世界书条目'}
      size="normal"
      close={close}
      dirty={dirty}
      resetKey={page}
      footer={
        <>
          {existing && (
            <DeleteAction
              name={draft.comment || '本条设定'}
              remove={async () => {
                if (await save(null)) close();
              }}
            />
          )}
          <span className="wk-note wk-fit">
            {invalid ||
              (draft.constant ? '常驻' : main.length + ' 个主词') +
                ' · ' +
                (draft.unsupportedPosition === undefined
                  ? positions[draft.position]
                  : '保留原位置')}
          </span>
          <button
            data-testid="btn-add-wb-entry"
            className="ub-btn ub-btn-primary"
            disabled={!!invalid || busy}
            onClick={apply}
          >
            保存条目
          </button>
        </>
      }
    >
      <Segments
        label="条目设置"
        id="entry-view"
        selected={page}
        select={show}
        options={{ body: '设定', trigger: '触发条件', position: '落位' }}
      />
      <fieldset className="wk-fields" disabled={busy}>
        {page === 'body' && (
          <>
            <div className="wk-row">
              <label className="wk-fit">
                标题备注
                <input
                  className="ub-input"
                  data-testid="wb-title"
                  value={draft.comment}
                  placeholder="供自己辨认，可留空"
                  onChange={(e) => patch({ comment: e.target.value })}
                />
              </label>
              <Switch
                label="启用"
                id="wb-enabled"
                checked={draft.enabled}
                onChange={(enabled) => patch({ enabled })}
              />
            </div>
            <label>
              设定正文
              <textarea
                className="ub-textarea"
                data-testid="input-wb-entry-content"
                rows={6}
                value={draft.content}
                onChange={(e) => patch({ content: e.target.value })}
                placeholder="在触发时带入的文字"
              />
            </label>
            <Segments
              label="触发方式"
              id="wb-kind"
              options={{
                keyword: (
                  <>
                    <span className="wk-lamp" /> 绿灯 · 关键词
                  </>
                ),
                constant: (
                  <>
                    <span className="wk-lamp blue" /> 蓝灯 · 常驻
                  </>
                ),
              }}
              selected={draft.constant ? 'constant' : 'keyword'}
              select={(kind) => patch({ constant: kind === 'constant' })}
            />
            {draft.constant ? (
              <p className="wk-note">
                每轮都参与注入，保留原先填写的关键词。关闭预设槽位仍会阻止注入。
              </p>
            ) : (
              <label>
                主关键词
                <textarea
                  className="ub-textarea"
                  data-testid="input-wb-entry-keys"
                  value={primary}
                  rows={2}
                  placeholder="用换行或逗号分隔，支持 /表达式/i"
                  onChange={(e) => keys(e.target.value)}
                />
              </label>
            )}
            {!draft.constant && !main.length && (
              <p className="wk-note">尚无主词，保存后不会触发。需要每轮带入时请选择常驻。</p>
            )}
          </>
        )}
        {page === 'trigger' && (
          <>
            {draft.constant && (
              <p className="wk-note">当前常驻，以下条件会保留到改回绿灯时使用。</p>
            )}
            <label>
              次关键词
              <textarea
                className="ub-textarea"
                data-testid="wb-secondary"
                rows={3}
                value={secondary}
                placeholder="可用逗号或换行分隔"
                onChange={(e) => {
                  const text = e.target.value;
                  if (!secondary.trim() && text.trim()) patch({ selective: true });
                  sub(text);
                }}
              />
            </label>
            <Switch
              label="检查次关键词"
              id="wb-selective"
              checked={draft.selective}
              onChange={(selective) => patch({ selective })}
            />
            <label>
              选择逻辑
              <select
                className="ub-select"
                data-testid="wb-logic"
                value={draft.selectiveLogic}
                onChange={(e) => patch({ selectiveLogic: e.target.value as SelectiveLogic })}
              >
                {(Object.keys(logic) as SelectiveLogic[]).map((k) => (
                  <option key={k} value={k}>
                    {logic[k]} · {k}
                  </option>
                ))}
              </select>
            </label>
            <div className="wk-pair">
              <Switch
                label="区分大小写"
                id="wb-case"
                checked={draft.caseSensitive}
                onChange={(caseSensitive) => patch({ caseSensitive })}
              />
              <Switch
                label="整词匹配"
                id="wb-words"
                checked={draft.matchWholeWords}
                onChange={(matchWholeWords) => patch({ matchWholeWords })}
              />
            </div>
            <NumberField
              label="扫描深度（消息数）"
              min={0}
              value={scanDepth}
              change={scan}
              hint={'沿用整本 · ' + defaultDepth}
              id="wb-scan-depth"
            />
            <p className="wk-note">
              当前输入算一条，0 表示不扫描消息。用正则作为关键词时，由表达式自身的标志决定匹配方式。
            </p>
          </>
        )}
        {page === 'position' && (
          <>
            <label>
              插入位置
              <select
                className="ub-select"
                value={draft.unsupportedPosition !== undefined ? '' : draft.position}
                data-testid="wb-position"
                onChange={(e) =>
                  patch(
                    e.target.value
                      ? {
                          position: e.target.value as WorldBookPosition,
                          unsupportedPosition: undefined,
                        }
                      : { unsupportedPosition: entry.unsupportedPosition },
                  )
                }
              >
                {entry.unsupportedPosition !== undefined && (
                  <option value="">保留原位置 {entry.unsupportedPosition}（暂不注入）</option>
                )}
                {(Object.keys(positions) as WorldBookPosition[]).map((k) => (
                  <option key={k} value={k}>
                    {positions[k]} · {k}
                  </option>
                ))}
              </select>
            </label>
            <NumberField
              label="优先级 order"
              id="wb-order"
              integer={false}
              value={order}
              change={sort}
            />
            {draft.position === 'at_depth' && (
              <>
                <NumberField label="插入深度" id="wb-depth" min={0} value={depth} change={locate} />
                <Segments
                  label="插入角色"
                  options={{ system: 'system', user: 'user', assistant: 'assistant' }}
                  selected={draft.role}
                  id="wb-role"
                  select={(role) => patch({ role })}
                />
              </>
            )}
            <p className="wk-note">
              相同位置按 order 从小到大排列。
              {draft.position === 'at_depth'
                ? '深度 0 在最新消息之后，1 在最新消息之前。'
                : draft.position.endsWith('_an')
                  ? '未定义作者注时，使用对话历史前的空位置。'
                  : '落位跟随当前预设中的世界书槽位。'}
            </p>
          </>
        )}
      </fieldset>
    </Sheet>
  );
}
