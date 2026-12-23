import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import {
  createDataBankDocument,
  parseDataBankFile,
  parseDataBankTags,
  searchDataBankSnippets,
  serializeDataBankDocument,
  dataBankHighlightRanges,
  type DataBankDocument,
} from '@core/theater/dataBank.js';
import {
  Confirm,
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  Search,
  Segments,
  Sheet,
  Switch,
  matches,
  useWorkshop,
} from './Workshop.js';

type Draft = { source: DataBankDocument; mode: 'new' | 'import' | 'edit' };

function NoteEditor({ source, mode, close }: { close: () => void } & Draft) {
  const { dataBankStore, activeSessionId, sessions, write, busy, setQuery } = useWorkshop();
  const [draft, setDraft] = useState(source);
  const [tagText, setTagText] = useState(source.tags.join('，'));
  const [ask, setAsk] = useState(false);
  const tags = tagText === source.tags.join('，') ? source.tags : parseDataBankTags(tagText);
  const selected = sessions.find((s) => s.id === draft.sessionId);
  const bound = draft.scope === 'session';
  const valid = draft.title.trim() && draft.content.trim() && (!bound || !!selected);
  const dirty = draft !== source || tagText !== source.tags.join('，');
  function patch(value: Partial<DataBankDocument>) {
    setDraft({ ...draft, ...value });
  }
  async function save() {
    setAsk(false);
    if (!valid) return;
    const saved = { ...draft, tags, sessionId: bound ? draft.sessionId : null };
    if (
      await write(
        'bank',
        () => dataBankStore.saveDocument(saved),
        '已保存「' + draft.title.trim() + '」',
      )
    ) {
      setQuery('');
      close();
    }
  }
  return (
    <Sheet
      title={mode === 'edit' ? '编辑资料' : mode === 'new' ? '新建笔记' : '导入资料'}
      close={close}
      dirty={dirty}
      footer={
        <>
          <Switch
            label="启用召回"
            checked={draft.enabled}
            id="bank-enabled"
            disabled={busy}
            onChange={(enabled) => patch({ enabled })}
          />
          <button
            className="ub-btn ub-btn-primary wk-end"
            data-testid="save-bank"
            disabled={busy || !valid}
            onClick={() => {
              if (source.scope === 'session' && draft.scope === 'global') setAsk(true);
              else void save();
            }}
          >
            保存资料
          </button>
        </>
      }
    >
      <fieldset className="wk-split wk-note-editor" disabled={busy}>
        <div className="wk-stack">
          <label>
            标题
            <input
              className="ub-input"
              value={draft.title}
              placeholder="资料名称"
              data-testid="bank-title"
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <label>
            标签
            <input
              className="ub-input"
              value={tagText}
              data-testid="bank-tags"
              placeholder="用逗号分隔"
              onChange={(e) => setTagText(e.target.value)}
            />
          </label>
          {!!tags.length && (
            <div className="wk-tags">
              {tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
          <Segments
            label="适用范围"
            options={{ global: '全局', session: '指定会话' }}
            id="bank-scope"
            selected={draft.scope}
            select={(scope) => patch({ scope, sessionId: draft.sessionId || activeSessionId })}
          />
          {bound && (
            <label>
              关联会话
              <select
                className="ub-select"
                data-testid="bank-session"
                value={selected?.id ?? ''}
                onChange={(e) => patch({ sessionId: e.target.value })}
              >
                <option value="">{sessions.length ? '请选择会话' : '还没有会话'}</option>
                {sessions.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="wk-note">
            {bound && !selected && draft.sessionId
              ? '原会话已不可用，请重新指定。'
              : draft.enabled
                ? (bound ? '只供所选会话使用。' : '所有会话均可召回。') +
                  '命中段落会随对话发给所选模型，纯酒馆模式除外。'
                : '仅保存在本机，停用时不参与召回。'}
          </p>
        </div>
        <label>
          资料正文
          <textarea
            className="ub-textarea"
            data-testid="bank-content"
            rows={11}
            placeholder="写下背景、人物或物件，用空行分段…"
            value={draft.content}
            onChange={(e) => patch({ content: e.target.value })}
          />
        </label>
      </fieldset>
      {ask && (
        <Confirm
          title="改为全局资料？"
          detail="这份资料原本仅限指定会话。启用后，其他会话也能把命中片段发给所选模型。"
          action="改为全局"
          cancel={() => setAsk(false)}
          accept={save}
        />
      )}
    </Sheet>
  );
}

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of dataBankHighlightRanges(text, terms)) {
    nodes.push(text.slice(cursor, start), <mark key={start}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  return (
    <p className="wk-copy wk-snippet">
      {nodes}
      {text.slice(cursor)}
    </p>
  );
}

function Recall({ close }: { close: () => void }) {
  const { activeSessionId, sessions, docs } = useWorkshop();
  const [session, setSession] = useState(activeSessionId ?? '');
  const current = sessions.find((s) => s.id === session);
  const [input, setInput] = useState('');
  const text = useDeferredValue(input);
  const result = useMemo(
    () => searchDataBankSnippets(docs, text, current?.id),
    [docs, text, current],
  );
  return (
    <Sheet stable="studio" title="召回预览" size="normal" close={close}>
      <label>
        模拟会话
        <select
          className="ub-select"
          data-testid="recall-session"
          value={current?.id ?? ''}
          onChange={(e) => setSession(e.target.value)}
        >
          <option value="">仅全局资料</option>
          {sessions.map((s) => (
            <option value={s.id} key={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </label>
      <Search label="输入关键词或一句对白" id="recall-query" value={input} setValue={setInput} />
      {current?.pureTavernMode && (
        <p className="wk-alert">此会话使用纯酒馆模式。下方只供试查，实际发送不会加入资料。</p>
      )}
      <p className="wk-note">
        {input.trim()
          ? '命中 ' + result.length + ' 段 · 按相关性排列'
          : '仅从已启用的资料中试查，内容不会发送给模型。'}
        {input.trim() && ' · 仅在本机'}
      </p>
      <div className="wk-stack" data-testid="recall-result" aria-busy={text !== input}>
        {result.map((r) => (
          <article
            className="wk-paper"
            key={r.docId + '-' + r.paragraphIndex}
            data-testid="bank-hit"
          >
            <div className="wk-row">
              <h3 className="wk-title wk-fit">{r.title}</h3>
              <span className="wk-meta">第 {r.paragraphIndex + 1} 段</span>
            </div>
            <div className="wk-tags">
              {r.matchedTerms.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
            <Highlight text={r.excerpt} terms={r.matchedTerms} />
          </article>
        ))}
        {text.trim() && !result.length && (
          <p className="wk-quote">
            没有匹配的段落。可以换个关键词，或检查资料的启用状态与适用范围。
          </p>
        )}
      </div>
    </Sheet>
  );
}

export function DataLibrary() {
  const { docs, sessions, query, setQuery, busy, write, dataBankStore, report, reloadBank } =
    useWorkshop();
  const [draft, edit] = useState<Draft>();
  const [trial, openTrial] = useState(false);
  const scope = (doc: DataBankDocument) =>
    doc.scope === 'global'
      ? '全局'
      : sessions.find((s) => s.id === doc.sessionId)?.title || '原会话不可用';
  const visible = docs.filter((doc) =>
    matches(query, doc.title, doc.content, scope(doc), doc.tags),
  );
  return (
    <Frame
      search="标题、标签或正文"
      accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json"
      onNew={() => edit({ source: createDataBankDocument(), mode: 'new' })}
      newLabel="写笔记"
      onFile={async (file) => {
        try {
          const source = parseDataBankFile(file.name, new Uint8Array(await file.arrayBuffer()));
          report('');
          edit({ source, mode: 'import' });
        } catch {
          report('无法读取资料。请检查文件是否包含文字，或使用 TXT、Markdown、资料 JSON。');
        }
      }}
      tools={
        <>
          <button
            className="wk-link"
            data-testid="open-recall"
            disabled={busy}
            onClick={() => openTrial(true)}
          >
            <Glyph name="scan" />
            召回预览
          </button>
          <span className="wk-meta wk-end">
            已启用 {docs.filter((doc) => doc.enabled).length} / {docs.length}
          </span>
        </>
      }
    >
      {!visible.length ? (
        <Empty hint="导入 TXT、Markdown 或写一则笔记，按话题为故事补充参考。" />
      ) : (
        <div className="wk-papers">
          {visible.map((doc) => (
            <article className="wk-paper" key={doc.id} data-testid="tavern-bank-item">
              <div className="wk-media">
                <button
                  className="wk-item-text wk-fit"
                  data-testid="edit-bank"
                  disabled={busy || doc.unavailable}
                  onClick={() => edit({ source: doc, mode: 'edit' })}
                >
                  <span className="wk-meta">
                    <Glyph name="pin" size={15} /> {scope(doc)}
                  </span>
                  <h3>{doc.title}</h3>
                </button>
                <Switch
                  label={'启用' + doc.title}
                  id="toggle-bank"
                  compact
                  checked={doc.enabled}
                  disabled={busy || doc.unavailable}
                  onChange={(enabled) =>
                    void write('bank', () => dataBankStore.saveDocument({ ...doc, enabled }))
                  }
                />
              </div>
              {doc.unavailable ? (
                <p className="wk-alert">
                  本机正文暂不可读，已暂停召回。
                  <button className="ub-btn" disabled={busy} onClick={reloadBank}>
                    重新读取
                  </button>
                </p>
              ) : (
                <p className="wk-lines">
                  {doc.content
                    .replace(/^ {0,3}#{1,6}[ \t]+/gm, '')
                    .replace(/\s+/g, ' ')
                    .trim()}
                </p>
              )}
              <div className="wk-row">
                <div className="wk-pills wk-fit">
                  {doc.tags.map((t) => (
                    <button key={t} aria-label={'查找标签' + t} onClick={() => setQuery(t)}>
                      {t}
                    </button>
                  ))}
                </div>
                <div className="wk-buttons">
                  <ExportAction
                    id="bank"
                    name={doc.title}
                    disabled={doc.unavailable}
                    markdown={doc.content}
                    value={() => serializeDataBankDocument(doc)}
                  />
                  <DeleteAction
                    name={doc.title}
                    detail="已保存在会话中的正文保留，后续不再召回此资料。"
                    remove={() =>
                      void write('bank', () => dataBankStore.deleteDocument(doc.id), '资料已删除')
                    }
                  />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {draft && <NoteEditor {...draft} close={() => edit(undefined)} />}
      {trial && <Recall close={() => openTrial(false)} />}
    </Frame>
  );
}
