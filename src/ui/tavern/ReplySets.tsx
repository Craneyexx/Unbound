import { useState } from 'react';
import {
  parseQuickReplySetJson,
  serializeQuickReplySetJson,
  type QuickReplyItem,
  type QuickReplySet,
} from '@core/tavern/quickReply.js';
import {
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  IconButton,
  Search,
  Sheet,
  Switch,
  matches,
  useWorkshop,
} from './Workshop.js';

function blankReply(): QuickReplyItem {
  return {
    id: 'qr_' + Date.now() + '_' + Math.random().toString(36).slice(2),
    label: '',
    message: '',
    raw: {},
    showLabel: true,
  };
}

function ReplyEditor({
  source,
  creating,
  close,
}: {
  source: QuickReplySet;
  creating: boolean;
  close: () => void;
}) {
  const { write, workspace, busy, setQuery } = useWorkshop();
  const [set, update] = useState(source);
  const [index, pick] = useState(0);
  const selection = set.items[index];
  const invalid = set.items.some((item) => !item.label.trim() && !item.message.trim());
  function patch(values: Partial<QuickReplyItem>) {
    update({
      ...set,
      items: set.items.map((item, i) => (i === index ? { ...item, ...values } : item)),
    });
  }
  function move(delta: number) {
    const items = set.items.slice();
    const [item] = items.splice(index, 1);
    items.splice(index + delta, 0, item);
    pick(index + delta);
    update({ ...set, items });
  }
  async function save() {
    const next = {
      ...set,
      name: set.name.trim(),
      updatedAt: Date.now(),
      items: set.items.map((item, i) => ({
        ...item,
        label: item.label.trim() || '回复 ' + (i + 1),
      })),
    };
    if (await write('qr', () => workspace.saveQuickReplySet(next), '已保存「' + next.name + '」')) {
      setQuery('');
      close();
    }
  }
  return (
    <Sheet
      title={creating ? '新建快捷回复集' : '编辑快捷回复集'}
      close={close}
      dirty={set !== source}
      footer={
        <>
          {!creating && (
            <DeleteAction
              name={source.name}
              label="删除整组"
              detail={'整组 ' + source.items.length + ' 条回复会从工坊移除。已填入的草稿保留。'}
              remove={async () => {
                if (
                  await write('qr', () => workspace.deleteQuickReplySet(source.id), '已移除回复集')
                )
                  close();
              }}
            />
          )}
          <span className="wk-note wk-fit">
            {invalid ? '请填写回复或移除空项' : set.items.length + ' 条回复'}
          </span>
          <button
            className="ub-btn ub-btn-primary"
            disabled={busy || invalid || !set.name.trim()}
            onClick={save}
            data-testid="btn-add-qr"
          >
            保存回复集
          </button>
        </>
      }
    >
      <fieldset className="wk-fields" disabled={busy}>
        <div className="wk-row">
          <label className="wk-fit">
            集合名称
            <input
              className="ub-input"
              data-testid="qr-set-name"
              value={set.name}
              onChange={(e) => update({ ...set, name: e.target.value })}
            />
          </label>
          <Switch
            label="启用"
            checked={set.enabled}
            onChange={(enabled) => update({ ...set, enabled })}
          />
        </div>
        <div className="wk-split">
          <div className="wk-stack">
            <div className="wk-pills">
              {set.items.map((item, i) => (
                <button key={i} aria-pressed={index === i} onClick={() => pick(i)}>
                  {item.label || '新回复'}
                </button>
              ))}
              <button
                className="wk-link"
                data-testid="new-qr-item"
                onClick={() => {
                  pick(set.items.length);
                  update({ ...set, items: [...set.items, blankReply()] });
                }}
              >
                <Glyph name="plus" size={16} />
                添加回复
              </button>
            </div>
            <p className="wk-note">
              在剧场点选只会填入草稿，保留原有输入。导入的指令按原文展示，不会自动执行。
            </p>
          </div>
          {selection ? (
            <div className="wk-stack">
              <label>
                按钮文字
                <input
                  className="ub-input"
                  data-testid="input-qr-label"
                  value={selection.label}
                  placeholder="例如，问路"
                  onChange={(e) => patch({ label: e.target.value })}
                />
              </label>
              <label>
                草稿内容
                <textarea
                  className="ub-textarea"
                  rows={5}
                  data-testid="input-qr-message"
                  value={selection.message}
                  onChange={(e) => patch({ message: e.target.value })}
                />
              </label>
              <div className="wk-row">
                <Switch
                  label="显示在剧场"
                  checked={selection.showLabel !== false}
                  onChange={(showLabel) => patch({ showLabel })}
                />
                <div className="wk-buttons wk-end">
                  <IconButton
                    name="up"
                    label="提前"
                    disabled={index === 0}
                    onClick={() => move(-1)}
                  />
                  <IconButton
                    name="down"
                    label="延后"
                    disabled={index === set.items.length - 1}
                    onClick={() => move(1)}
                  />
                  <DeleteAction
                    name={selection.label || '本条'}
                    label="移除"
                    detail="仅移除当前这一条，保存回复集后生效。"
                    remove={() => {
                      update({ ...set, items: set.items.filter((_, i) => i !== index) });
                      pick(Math.max(index - 1, 0));
                    }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <p className="wk-note">选择一个按钮，查看或编辑它的内容。</p>
          )}
        </div>
      </fieldset>
    </Sheet>
  );
}

function ReplyPreview({ group }: { group: QuickReplySet }) {
  const { query } = useWorkshop();
  const [selected, select] = useState<number>();
  const current =
    (selected === undefined ? undefined : group.items[selected]) ??
    group.items.find((item) => matches(query, item.label, item.message)) ??
    group.items[0];
  if (!current) return <p className="wk-note">还没有回复，点「编排回复」新建一条。</p>;
  return (
    <>
      <div className="wk-pills" role="group" aria-label="预览回复">
        {group.items.map((item, i) => (
          <button
            key={i}
            data-testid="preview-reply"
            aria-pressed={current === item}
            onClick={() => select(i)}
          >
            {item.label}
            {item.showLabel === false ? ' · 隐藏' : ''}
          </button>
        ))}
      </div>
      <p className="wk-lines" data-testid="reply-excerpt">
        {current.message || '这条回复还没有草稿内容。'}
      </p>
    </>
  );
}

export function ReplySets() {
  const { workspace, quickReplySets, query, write, setQuery, busy } = useWorkshop();
  const [draft, edit] = useState<QuickReplySet>();
  const list = quickReplySets.filter(
    (set) =>
      matches(query, set.name) ||
      set.items.some((item) => matches(query, item.label, item.message)),
  );
  return (
    <Frame
      search="集合、按钮、回复"
      onNew={() => edit({ ...parseQuickReplySetJson('{}', '我的快捷回复'), items: [blankReply()] })}
      onFile={async (file) => {
        const next = parseQuickReplySetJson(await file.text(), file.name.replace(/\.json$/i, ''));
        if (
          await write(
            'qr',
            () => workspace.saveQuickReplySet(next),
            '已导入 ' + next.items.length + ' 条快捷回复',
          )
        )
          setQuery('');
      }}
    >
      {!list.length ? (
        <Empty hint="新建一组常用动作，或导入 Quick Replies JSON。点选按钮只会填入草稿。" />
      ) : (
        <div className="wk-papers">
          {list.map((set) => (
            <article key={set.id} className="wk-paper" data-testid="tavern-qr-set">
              <div className="wk-row">
                <div className="wk-item-text wk-fit">
                  <h3>{set.name}</h3>
                  <span className="wk-note">{set.items.length} 条回复</span>
                </div>
                <ExportAction
                  name={set.name}
                  id="qr"
                  value={() => serializeQuickReplySetJson(set)}
                />
                <Switch
                  compact
                  label={'启用' + set.name}
                  disabled={busy}
                  checked={set.enabled}
                  onChange={(enabled) =>
                    void write('qr', () => workspace.saveQuickReplySet({ ...set, enabled }))
                  }
                />
              </div>
              <ReplyPreview group={set} key={JSON.stringify([query, set.updatedAt])} />
              <div className="wk-row wk-endbar">
                <button className="wk-link" data-testid="edit-qr" onClick={() => edit(set)}>
                  <Glyph name="edit" size={16} />
                  编排回复
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {draft && (
        <ReplyEditor
          source={draft}
          creating={!quickReplySets.some((s) => s.id === draft.id)}
          close={() => edit(undefined)}
        />
      )}
    </Frame>
  );
}

export function GlobalVariables({ close }: { close: () => void }) {
  const { workspace, globalVars, write, busy } = useWorkshop();
  const [query, search] = useState('');
  const [editing, pick] = useState<string>();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const original = editing ? globalVars[editing] : '';
  const dirty = editing !== undefined && (key !== editing || value !== original);
  const name = key.trim();
  const collision = name !== editing && Object.prototype.hasOwnProperty.call(globalVars, name);
  const list = Object.entries(globalVars).filter(([k, v]) => matches(query, k, v));
  function edit(k: string) {
    pick(k);
    setKey(k);
    setValue(k ? globalVars[k] : '');
  }
  async function save(remove = false) {
    const next = { ...globalVars };
    if (editing) delete next[editing];
    if (!remove)
      Object.defineProperty(next, name, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    if (
      await write(
        'vars',
        () => workspace.saveGlobalVars(next),
        remove ? '变量已移除' : '全局变量已保存',
      )
    ) {
      pick(undefined);
      search('');
    }
  }
  return (
    <Sheet
      stable="compact"
      title="全局变量"
      close={close}
      size="normal"
      dirty={dirty}
      resetKey={editing}
      footer={
        editing === undefined ? (
          <button
            className="ub-btn ub-btn-primary"
            data-testid="new-variable"
            onClick={() => edit('')}
          >
            <Glyph name="plus" />
            添加变量
          </button>
        ) : (
          <>
            {editing && <DeleteAction name={editing} remove={() => void save(true)} />}
            <button className="ub-btn wk-end" disabled={busy} onClick={() => pick(undefined)}>
              取消
            </button>
            <button
              className="ub-btn ub-btn-primary"
              disabled={busy || !name || collision}
              data-testid="save-variable"
              onClick={() => void save()}
            >
              保存变量
            </button>
          </>
        )
      }
    >
      <p className="wk-note">
        各局共享，可用 <code>{'{{getglobalvar::名称}}'}</code>{' '}
        读取。变量会参与提示词与开放归档，请勿填写密钥。
      </p>
      {editing === undefined ? (
        <>
          <Search label="搜索变量或内容" value={query} setValue={search} />
          {list.length ? (
            <div className="wk-list">
              {list.map(([k, v]) => (
                <button key={k} className="wk-row wk-var" onClick={() => edit(k)}>
                  <strong>{k}</strong>
                  <span className="wk-fit wk-cut">{v}</span>
                  <Glyph name="edit" size={15} />
                </button>
              ))}
            </div>
          ) : (
            <p className="wk-note">{query ? '没有匹配的变量' : '还没有全局变量。'}</p>
          )}
        </>
      ) : (
        <fieldset className="wk-fields" disabled={busy}>
          <label>
            变量名
            <input
              className="ub-input"
              data-testid="var-key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {collision && <p className="wk-alert">名称已存在。请返回列表编辑原变量。</p>}
          <label>
            变量值
            <textarea
              className="ub-textarea"
              data-testid="var-value"
              value={value}
              rows={4}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
        </fieldset>
      )}
    </Sheet>
  );
}
