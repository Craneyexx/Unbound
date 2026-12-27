import { useRef, useState } from 'react';
import {
  normalizeWorldBookEntry,
  parseWorldBookJson,
  parseWorldBookObject,
  serializeWorldBookJson,
  type TavernWorldBook,
  type WorldBookEntry,
} from '@core/tavern/worldBook.js';
import { getWorldBookScopeMeta, usesWorldBook } from '@core/theater/sessionStore.js';
import {
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  NameSheet,
  NumberField,
  Search,
  Segments,
  Sheet,
  Switch,
  isNumber,
  matches,
  useWorkshop,
} from './Workshop.js';
import { Rehearsal, positions } from './Rehearsal.js';
import { WorldEntryEditor } from './WorldEntryEditor.js';
import { canonScopeLabel, readCanon } from './readCanon.js';
import './worldLibrary.css';

function entryTitle(entry: WorldBookEntry) {
  return entry.comment || entry.keys.join('、') || (entry.constant ? '常驻设定' : '未命名条目');
}
function includesEntry(query: string, e: WorldBookEntry) {
  return matches(query, e.comment, e.keys, e.secondaryKeys, e.content);
}

function WorldEntryList({
  entries,
  edit,
  toggle,
}: {
  entries: { entry: WorldBookEntry; index: number }[];
  edit: (i: number) => void;
  toggle: (i: number) => void;
}) {
  const { busy } = useWorkshop();
  return (
    <div className="wk-entries">
      {entries.map(({ entry, index }) => (
        <article className="wk-entry" key={entry.uid + '-' + index} data-testid="wb-entry-row">
          <button
            className="wk-item-text"
            data-testid="edit-entry"
            disabled={busy}
            onClick={() => edit(index)}
          >
            <div className="wk-row">
              <span className={'wk-lamp' + (entry.constant ? ' blue' : '')} />
              <h3>{entryTitle(entry)}</h3>
            </div>
            <span className="wk-note">
              {entry.constant ? '常驻' : entry.keys.join('、') || '缺少关键词'} ·{' '}
              {entry.unsupportedPosition !== undefined ? '未知位置' : positions[entry.position]}
              {entry.position === 'at_depth' ? ' ' + entry.depth : ''} · 顺序 {entry.order}
            </span>
            <p className="wk-lines">{entry.content}</p>
          </button>
          <Switch
            compact
            label={'启用' + entryTitle(entry)}
            id="toggle-entry"
            checked={entry.enabled}
            onChange={() => toggle(index)}
            disabled={busy}
          />
        </article>
      ))}
    </div>
  );
}

function Distillation({ close, open }: { close: () => void; open: (id: string) => void }) {
  const { books, bookStore, workspace, write, busy, setQuery } = useWorkshop();
  const [id, choose] = useState(books[0]?.id);
  const [result, set] = useState<TavernWorldBook>();
  const [editing, edit] = useState<number>();
  const [loading, reading] = useState(false);
  const [failure, fail] = useState('');
  const book = books.find((b) => b.id === id);
  const sequence = useRef(0);
  function cancel() {
    sequence.current++;
    close();
  }
  async function preview() {
    if (!book || loading) return;
    const current = ++sequence.current;
    reading(true);
    fail('');
    try {
      const next = await readCanon(book, bookStore);
      if (sequence.current === current) set(next);
    } catch (err) {
      if (sequence.current === current)
        fail(
          err instanceof Error && /^[\u4e00-\u9fff]/.test(err.message)
            ? err.message
            : '读取已读原文失败。请在书架核对本机文件。',
        );
    } finally {
      if (sequence.current === current) reading(false);
    }
  }
  async function save() {
    if (!result) return;
    const next = { ...result, name: result.name.trim() };
    if (
      await write('worldbook', () => workspace.saveWorldBook(next), '已收入「' + next.name + '」')
    ) {
      setQuery('');
      open(next.id);
    }
  }
  return (
    <Sheet
      title="原著蒸馏世界书"
      close={cancel}
      dirty={!!result}
      size="normal"
      resetKey={result?.id}
      footer={
        result ? (
          <>
            <button
              className="wk-link"
              disabled={busy}
              onClick={() => {
                set(undefined);
                fail('');
              }}
            >
              重新选书
            </button>
            <button
              className="ub-btn ub-btn-primary wk-end"
              data-testid="distill-save"
              disabled={!result.name.trim() || busy}
              onClick={save}
            >
              保存世界书
            </button>
          </>
        ) : (
          <button
            className="ub-btn ub-btn-primary"
            disabled={!book || loading}
            data-testid="distill-preview"
            onClick={preview}
          >
            {loading ? '正在提炼…' : '提炼已读内容'}
          </button>
        )
      }
    >
      {result ? (
        <div className="wk-stack" data-testid="distill-result">
          <label>
            世界书名称
            <input
              className="ub-input"
              value={result.name}
              disabled={busy}
              onChange={(e) => set({ ...result, name: e.target.value })}
            />
          </label>
          <p className="wk-note">
            {String(result.raw.distillScope)}。已生成 {result.entries.length}{' '}
            条，点开可调整。仅自动跟随同一原著、已读到这里的存档。
          </p>
          <Switch
            label="保存后启用本书"
            checked={result.enabled}
            disabled={busy}
            onChange={(enabled) => set({ ...result, enabled })}
          />
          <WorldEntryList
            entries={result.entries.map((entry, index) => ({ entry, index }))}
            edit={edit}
            toggle={(index) =>
              set({
                ...result,
                entries: result.entries.map((e, i) =>
                  i === index ? { ...e, enabled: !e.enabled } : e,
                ),
              })
            }
          />
          {editing !== undefined && (
            <WorldEntryEditor
              entry={result.entries[editing]}
              existing
              defaultDepth={result.scanDepth}
              close={() => edit(undefined)}
              save={async (next) => {
                set({
                  ...result,
                  entries: next
                    ? result.entries.map((e, i) => (i === editing ? next : e))
                    : result.entries.filter((_, i) => i !== editing),
                });
                return true;
              }}
            />
          )}
        </div>
      ) : book ? (
        <>
          <label>
            选择书架原著
            <select
              data-testid="distill-select"
              className="ub-select"
              value={id}
              disabled={loading}
              onChange={(e) => {
                choose(e.target.value);
                fail('');
              }}
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title} · {b.format.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <div className="wk-waterline">
            <Glyph name="pin" size={25} />
            <div>
              <strong>已读范围</strong>
              <p className="wk-note">{canonScopeLabel(book)}</p>
            </div>
          </div>
          <p className="wk-note">
            在本机提取已读段落与反复出现的词，生成待核对的设定。不会请求模型或改动原书、阅读进度。
          </p>
        </>
      ) : (
        <p className="wk-copy">请先到书架导入 TXT 或 EPUB，读过一段再来提炼。</p>
      )}
      {failure && (
        <p className="wk-alert" role="alert">
          {failure}
        </p>
      )}
    </Sheet>
  );
}

function WorldDesk({
  book,
  close,
  scanFirst,
}: {
  book: TavernWorldBook;
  close: () => void;
  scanFirst: boolean;
}) {
  const { workspace, write, busy } = useWorkshop();
  const [tab, show] = useState<'entries' | 'scan'>(scanFirst ? 'scan' : 'entries');
  const [target, edit] = useState<{ entry: WorldBookEntry; index: number }>();
  const [query, search] = useState('');
  const [sample, setSample] = useState('');
  const [options, settings] = useState(false);
  const [name, rename] = useState(book.name);
  const [depth, setDepth] = useState(String(book.scanDepth));
  const list = book.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => includesEntry(query, entry));
  const persist = (changes: Partial<TavernWorldBook>) =>
    write('worldbook', () =>
      workspace.saveWorldBook({ ...book, ...changes, updatedAt: Date.now() }),
    );
  async function save(next: WorldBookEntry | null) {
    if (!target) return false;
    const entries = [...book.entries];
    if (!next) entries.splice(target.index, 1);
    else if (target.index === -1) entries.push(next);
    else entries[target.index] = next;
    if (await persist({ entries })) {
      search('');
      show('entries');
      return true;
    }
    return false;
  }
  return (
    <Sheet
      stable="studio"
      title={book.name}
      close={close}
      resetKey={tab}
      footer={
        <>
          <DeleteAction
            name={book.name}
            detail={'含 ' + book.entries.length + ' 条设定。原文件与已发送的对话不会改变。'}
            remove={async () => {
              if (
                await write('worldbook', () => workspace.deleteWorldBook(book.id), '已移除世界书')
              )
                close();
            }}
          />
          <ExportAction name={book.name} value={() => serializeWorldBookJson(book)} id="wb" />
          <button
            className="wk-link"
            disabled={busy}
            onClick={() => {
              rename(book.name);
              setDepth(String(book.scanDepth));
              settings(true);
            }}
          >
            <Glyph name="preset" />
            整本设置
          </button>
          <button
            className="ub-btn ub-btn-primary wk-end"
            data-testid="new-entry"
            disabled={busy}
            onClick={() =>
              edit({
                entry: normalizeWorldBookEntry(
                  {},
                  'entry_' + Date.now() + '_' + Math.random().toString(36).slice(2),
                ),
                index: -1,
              })
            }
          >
            <Glyph name="plus" size={16} />
            新建条目
          </button>
        </>
      }
    >
      <Segments
        label="世界书工具"
        options={{ entries: '设定条目 ' + book.entries.length, scan: '实时试扫' }}
        selected={tab}
        select={show}
        id="world-view"
      />
      {!book.enabled && <p className="wk-alert">整本已停用，可在「整本设置」中启用。</p>}
      {tab === 'scan' ? (
        <Rehearsal book={book} sample={sample} setSample={setSample} />
      ) : (
        <section className="wk-stack" data-testid="wb-entries-editor">
          {book.entries.length > 0 && (
            <Search label="筛选标题、关键词或设定" value={query} setValue={search} />
          )}
          {list.length ? (
            <WorldEntryList
              entries={list}
              edit={(index) => edit({ entry: book.entries[index], index })}
              toggle={(index) =>
                void persist({
                  entries: book.entries.map((e, i) =>
                    i === index ? { ...e, enabled: !e.enabled } : e,
                  ),
                })
              }
            />
          ) : (
            <p className="wk-copy">
              {query
                ? '没有匹配的条目。'
                : '点「新建条目」写下常驻设定，或指定对话中会触发它的关键词。'}
            </p>
          )}
        </section>
      )}
      {target && (
        <WorldEntryEditor
          entry={target.entry}
          existing={target.index >= 0}
          defaultDepth={book.scanDepth}
          close={() => edit(undefined)}
          save={save}
        />
      )}
      {options && (
        <Sheet
          title="整本设置"
          size="small"
          close={() => settings(false)}
          dirty={name !== book.name || depth !== String(book.scanDepth)}
          footer={
            <button
              className="ub-btn ub-btn-primary"
              disabled={busy || !name.trim() || !isNumber(depth, true, 0)}
              onClick={async () => {
                if (await persist({ name: name.trim(), scanDepth: Number(depth) })) settings(false);
              }}
            >
              保存设置
            </button>
          }
        >
          <fieldset className="wk-fields" disabled={busy}>
            <label>
              书名
              <input className="ub-input" value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            <NumberField label="默认扫描深度（消息数）" value={depth} change={setDepth} min={0} />
            <Switch
              label="整本启用（立即生效）"
              checked={book.enabled}
              onChange={(enabled) => void persist({ enabled })}
            />
          </fieldset>
        </Sheet>
      )}
    </Sheet>
  );
}

export function WorldLibrary() {
  const { worldBooks, workspace, query, setQuery, write, busy, sessions, activeSessionId } =
    useWorkshop();
  const [panel, show] = useState<'new' | 'distill' | 'scan'>();
  const [selection, open] = useState<{ id: string; scan: boolean }>();
  const [sample, setSample] = useState('');
  const selected = worldBooks.find((w) => w.id === selection?.id);
  const session = sessions.find((s) => s.id === activeSessionId);
  const books = worldBooks.filter(
    (w) => matches(query, w.name) || w.entries.some((e) => includesEntry(query, e)),
  );
  function display(id: string, scan = false) {
    show(undefined);
    open({ id, scan });
  }
  async function create(book: TavernWorldBook, fromFile = false) {
    if (
      await write(
        'worldbook',
        () => workspace.saveWorldBook(book),
        fromFile ? '已导入「' + book.name + '」 · ' + book.entries.length + ' 条' : undefined,
      )
    ) {
      setQuery('');
      if (!fromFile) display(book.id);
    }
  }
  return (
    <Frame
      search="书名、关键词、设定"
      onNew={() => show('new')}
      onFile={async (file) =>
        create(parseWorldBookJson(await file.text(), file.name.replace(/\.json$/i, '')), true)
      }
      tools={
        <>
          <button className="wk-link" data-testid="scan-all" onClick={() => show('scan')}>
            <Glyph name="scan" />
            合并试扫
          </button>
          <button className="wk-link" data-testid="distill-canon" onClick={() => show('distill')}>
            <Glyph name="distill" />
            原著蒸馏
          </button>
        </>
      }
    >
      {!books.length ? (
        <Empty hint="新建设定、导入世界书 JSON，或按书架上已读的原文提炼。" />
      ) : (
        <div className="wk-papers">
          {books.map((book) => {
            const enabled = book.entries.filter((e) => e.enabled);
            const n = enabled.filter((e) => e.constant).length;
            const selected = !session || usesWorldBook(session, book);
            const scope = getWorldBookScopeMeta(book);
            return (
              <article className="wk-paper" key={book.id} data-testid="tavern-wb-item">
                <div className="wk-row">
                  <button
                    className="wk-item-text wk-fit"
                    data-testid="btn-expand-wb"
                    aria-label={'编排' + book.name + '的条目'}
                    onClick={() => display(book.id)}
                  >
                    <h3>
                      {book.name} <Glyph name="next" size={15} />
                    </h3>
                    <span className="wk-note">
                      {enabled.length} / {book.entries.length} 条启用　扫描 {book.scanDepth} 条消息
                    </span>
                  </button>
                  <Switch
                    compact
                    label={'启用' + book.name}
                    checked={book.enabled}
                    disabled={busy}
                    onChange={(on) =>
                      void write('worldbook', () =>
                        workspace.saveWorldBook({ ...book, enabled: on, updatedAt: Date.now() }),
                      )
                    }
                  />
                </div>
                <div className="wk-row wk-note">
                  <span className="wk-lamp blue" />
                  常驻 {n}
                  <span className="wk-lamp" />
                  关键词 {enabled.length - n}
                </div>
                {book.entries.length > 0 && (
                  <p className="wk-lines">{book.entries.map(entryTitle).join(' · ')}</p>
                )}
                {scope.kind === 'canon-deconstruction' && (
                  <p className="wk-note">
                    原著专属 · 仅在对应原著穿书局自动生效，不串入其他书或纯酒馆
                  </p>
                )}
                {scope.kind === 'canon-distill' && (
                  <p className="wk-note">
                    原著蒸馏 ·{' '}
                    {book.raw.unbound_origin ? '仅自动跟随同书已读范围' : '请在存档中手动选用'}
                  </p>
                )}
                {!selected && book.enabled && (
                  <p className="wk-note">
                    {scope.kind === 'canon-deconstruction'
                      ? '已开启 · 当前打开的并非本书，已自动隔离'
                      : scope.kind === 'canon-distill' && book.raw.unbound_origin
                        ? '已开启 · 当前局不在本书已读范围，已自动隔离'
                        : '当前存档未选用，可在剧场「互动与预设」中开启。'}
                  </p>
                )}
                <div className="wk-row wk-endbar">
                  <button
                    className="wk-link"
                    data-testid="scan-book"
                    onClick={() => display(book.id, true)}
                  >
                    <Glyph name="scan" />
                    试扫本书
                  </button>
                  <span className="wk-end" />
                  <ExportAction
                    name={book.name}
                    id="wb"
                    value={() => serializeWorldBookJson(book)}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
      {panel === 'new' && (
        <NameSheet
          kind="worldbook"
          close={() => show(undefined)}
          save={(name) => void create(parseWorldBookObject({ name, entries: [] }))}
        />
      )}
      {panel === 'distill' && <Distillation close={() => show(undefined)} open={display} />}
      {panel === 'scan' && (
        <Sheet stable="studio" title="合并试扫世界书" close={() => show(undefined)}>
          <Rehearsal sample={sample} setSample={setSample} />
        </Sheet>
      )}
      {selected && (
        <WorldDesk book={selected} close={() => open(undefined)} scanFirst={!!selection?.scan} />
      )}
    </Frame>
  );
}
