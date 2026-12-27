import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { positions } from './Rehearsal.js';
import { placements } from './RegexTrace.js';
import {
  parseCharacterCardBytes,
  parseCharacterCardJson,
  serializeCharacterCardV2,
  updateCardSource,
  type TavernCharacterCard,
} from '@core/tavern/characterCard.js';
import { cardPicture } from '@core/tavern/cardImage.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import {
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  Segments,
  Sheet,
  matches,
  useWorkshop,
} from './Workshop.js';

// Fine-press ex-libris bookplates for cards imported without raster art.
// Only embedded raster images may supply a portrait — never fetch remote avatar URLs.
function Portrait({ card }: { card: TavernCharacterCard }) {
  const [broken, setBroken] = useState('');
  const url = card.avatarDataUrl;
  if (url && url !== broken && /^data:image\/(?:png|jpeg|webp);base64,/i.test(url))
    return (
      <img alt={card.name + '的头像'} src={url} loading="lazy" onError={() => setBroken(url)} />
    );
  const trimmed = card.name.trim();
  const glyph = Array.from(trimmed)[0] || '序';
  const seed = Array.from(trimmed).reduce((sum, c, idx) => sum + (c.codePointAt(0) ?? 0) * (idx + 1), 0);
  const toneIndex = seed % 6;
  const sealGlyph = card.specVersion === 'v3' ? '叁' : card.specVersion === 'v2' ? '贰' : '卷';
  return (
    <svg
      aria-hidden="true"
      data-testid="card-bookplate"
      className={`wk-bookplate wk-bookplate-tone-${toneIndex}`}
      viewBox="0 0 220 240"
      preserveAspectRatio="xMidYMid slice"
    >
      {/* Fine-press paper base */}
      <rect x="0" y="0" width="220" height="240" fill="var(--bp-bg)" />
      {/* Subtle vertical ink-wash margin band on left */}
      <rect x="0" y="0" width="14" height="240" fill="var(--bp-spine)" />
      <line x1="14.5" y1="0" x2="14.5" y2="240" stroke="var(--bp-rule)" strokeWidth="0.75" />
      {/* Architectural double hairline ex-libris frame */}
      <rect
        x="24"
        y="16"
        width="180"
        height="208"
        rx="2"
        fill="none"
        stroke="var(--bp-rule)"
        strokeWidth="0.9"
      />
      <rect
        x="29"
        y="21"
        width="170"
        height="198"
        rx="1"
        fill="none"
        stroke="var(--bp-rule-soft)"
        strokeWidth="0.65"
      />
      {/* Delicate corner registration hairlines */}
      <path
        d="M36 28h10M36 28v10M192 28h-10M192 28v10M36 212h10M36 212v-10M192 212h-10M192 212v-10"
        fill="none"
        stroke="var(--bp-accent)"
        strokeWidth="0.85"
        strokeOpacity="0.45"
      />
      {/* Top editorial colophon hairline */}
      <line
        x1="56"
        y1="44"
        x2="172"
        y2="44"
        stroke="var(--bp-rule-soft)"
        strokeWidth="0.7"
      />
      <text
        x="114"
        y="39"
        textAnchor="middle"
        fontSize="7.5"
        letterSpacing="3.2"
        fill="var(--bp-muted)"
        fontFamily="var(--ub-font-ui)"
      >
        EX LIBRIS
      </text>
      {/* Dignified serif initial centered in quiet paper whitespace */}
      <text
        x="114"
        y="134"
        textAnchor="middle"
        fontSize="66"
        fontWeight="600"
        fill="var(--bp-ink)"
        fontFamily="var(--ub-font-serif)"
      >
        {glyph}
      </text>
      {/* Subtle vermilion publisher chop seal */}
      <g transform="translate(160, 152)">
        <rect
          x="0"
          y="0"
          width="19"
          height="19"
          rx="2.5"
          fill="var(--ub-seal-accent)"
          fillOpacity="0.9"
        />
        <text
          x="9.5"
          y="13.5"
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="600"
          fill="#FCF9F2"
          fontFamily="var(--ub-font-serif)"
        >
          {sealGlyph}
        </text>
      </g>
      {/* Quiet bottom folio rule */}
      <line
        x1="56"
        y1="194"
        x2="172"
        y2="194"
        stroke="var(--bp-rule-soft)"
        strokeWidth="0.7"
      />
      <text
        x="114"
        y="206"
        textAnchor="middle"
        fontSize="8.5"
        letterSpacing="2.4"
        fill="var(--bp-muted)"
        fontFamily="var(--ub-font-serif)"
      >
        未封人物卷
      </text>
    </svg>
  );
}

const fields = {
  description: '描述',
  personality: '性格',
  scenario: '场景',
  mesExample: '对话示例',
  systemPrompt: '系统提示',
  postHistoryInstructions: '历史后指令',
  creatorNotes: '作者备注',
};
type Field = keyof typeof fields;
function EditCard({
  original,
  create,
  close,
  done,
  initialIndex = 0,
}: {
  original: TavernCharacterCard;
  create: boolean;
  close: () => void;
  done: (card: TavernCharacterCard, index: number) => void;
  initialIndex?: number;
}) {
  const { workspace, write, busy, report } = useWorkshop();
  const [draft, set] = useState(original);
  const [page, show] = useState<'bio' | 'opening' | 'portrait'>(create ? 'portrait' : 'bio');
  const [field, pick] = useState<Field>('description');
  const [index, go] = useState(initialIndex);
  const [loading, setLoading] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const list = [draft.firstMes, ...draft.alternateGreetings];
  function patch(values: Partial<TavernCharacterCard>) {
    set((before) => ({ ...before, ...values }));
  }
  function updateGreetings(items: string[]) {
    patch({ firstMes: items[0], alternateGreetings: items.slice(1) });
  }
  const save = async () => {
    const card = updateCardSource({ ...draft, name: draft.name.trim() });
    if (await write('card', () => workspace.saveCharacterCard(card), '已保存「' + card.name + '」'))
      done(card, index);
  };
  return (
    <Sheet
      stable="studio"
      title={create ? '新建角色卡' : '编辑角色卡'}
      size="normal"
      close={close}
      resetKey={page + field + index}
      dirty={draft !== original}
      locked={loading}
      footer={
        <>
          <span className="wk-note wk-fit">
            {!draft.name.trim() ? '请先在名片中填写名字' : '本机卡库 · ' + draft.name}
          </span>
          <button
            className="ub-btn ub-btn-primary"
            data-testid="save-card"
            disabled={busy || loading || !draft.name.trim()}
            onClick={save}
          >
            保存角色卡
          </button>
        </>
      }
    >
      <Segments
        label="编辑内容"
        options={{ portrait: '名片', bio: '人物设定', opening: '开场白' }}
        selected={page}
        select={show}
        id="card-edit"
      />
      <fieldset className="wk-fields" disabled={busy}>
        {page === 'portrait' && (
          <>
            <div className="wk-media">
              <div className="wk-stamp">
                <Portrait card={draft} />
              </div>
              <div className="wk-stack">
                <input
                  hidden
                  type="file"
                  ref={upload}
                  accept="image/png,image/jpeg,image/webp"
                  data-testid="card-avatar-file"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setLoading(true);
                    try {
                      patch({
                        avatarDataUrl: cardPicture(new Uint8Array(await file.arrayBuffer())),
                      });
                      report('');
                    } catch {
                      report('头像读取失败。请选择本机 PNG、JPEG 或 WebP，原头像不会改变。');
                    } finally {
                      setLoading(false);
                    }
                  }}
                />
                <div className="wk-row">
                  <button
                    className="ub-btn"
                    disabled={loading}
                    onClick={() => upload.current?.click()}
                  >
                    <Glyph name="image" />
                    选择头像
                  </button>
                  {draft.avatarDataUrl && (
                    <button
                      className="wk-link"
                      disabled={loading}
                      onClick={() => patch({ avatarDataUrl: undefined })}
                    >
                      改用字牌
                    </button>
                  )}
                </div>
                <p className="wk-note">头像留在本机卡库。V2 JSON 仅导出角色资料。</p>
              </div>
            </div>
            <label>
              角色名
              <input
                data-testid="card-name"
                className="ub-input"
                value={draft.name}
                placeholder="姓名或称呼"
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              标签
              <input
                className="ub-input"
                defaultValue={draft.tags.join('，')}
                placeholder="用逗号分隔"
                onChange={(e) =>
                  patch({
                    tags: e.target.value
                      .split(/[,，、]/)
                      .map((t) => t.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
          </>
        )}
        {page === 'bio' && (
          <>
            <div className="wk-pills" aria-label="设定字段">
              {(Object.keys(fields) as Field[]).map((key) => (
                <button
                  key={key}
                  aria-pressed={field === key}
                  data-testid={'field-' + key}
                  onClick={() => pick(key)}
                >
                  {fields[key]}
                  {draft[key] && <i />}
                </button>
              ))}
            </div>
            <label>
              {fields[field]}
              <textarea
                className="ub-textarea"
                data-testid="card-field"
                rows={9}
                value={draft[field]}
                onChange={(e) => patch({ [field]: e.target.value })}
              />
            </label>
          </>
        )}
        {page === 'opening' && (
          <>
            <div className="wk-row">
              <select
                className="ub-select wk-fit"
                aria-label="编辑哪条开场白"
                value={index}
                onChange={(e) => go(Number(e.target.value))}
              >
                {list.map((_, i) => (
                  <option key={i} value={i}>
                    {i ? '备选 ' + i : '默认开场'}
                  </option>
                ))}
              </select>
              <button
                className="wk-link"
                data-testid="add-greeting"
                onClick={() => {
                  go(list.length);
                  updateGreetings([...list, '']);
                }}
              >
                <Glyph name="plus" />
                新增
              </button>
              {index > 0 && (
                <DeleteAction
                  name={'备选开场 ' + index}
                  remove={() => {
                    updateGreetings(list.filter((_, i) => i !== index));
                    go(index - 1);
                  }}
                />
              )}
            </div>
            <label>
              开场原文
              <textarea
                className="ub-textarea"
                rows={9}
                data-testid="card-greeting-text"
                value={list[index]}
                onChange={(e) =>
                  updateGreetings(list.map((text, i) => (i === index ? e.target.value : text)))
                }
              />
            </label>
            <p className="wk-note">开局可选任意一条，空白项会跳过。已开始的故事保留原开场。</p>
          </>
        )}
      </fieldset>
    </Sheet>
  );
}

function CardDetail({
  card,
  close,
  saved,
  start,
  initialIndex,
}: {
  card: TavernCharacterCard;
  close: () => void;
  saved: (card: TavernCharacterCard) => void;
  start: (i: number, p: string) => void;
  initialIndex: number;
}) {
  const { presets, busy, workspace, write, sessions, globalVars, tavernCompat } = useWorkshop();
  const [tab, select] = useState<'bio' | 'greeting' | 'inside'>('bio');
  const [editing, edit] = useState(false);
  const [index, setIndex] = useState(initialIndex);
  const globalPresetId = resolveGlobalPresetId(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    presets,
  );
  const [preset, choose] = useState(globalPresetId);
  useEffect(() => {
    choose(globalPresetId);
  }, [globalPresetId]);
  // The editor includes blank rows from the source. Only nonblank greetings
  // become Swipes, so keep the source index until the moment of opening.
  const all = useMemo(
    () =>
      [card.firstMes, ...card.alternateGreetings]
        .map((text, raw) => ({ text, raw }))
        .filter((item) => item.text.trim()),
    [card],
  );
  const pos = Math.max(
    0,
    all.findIndex((item) => item.raw === index),
  );
  const item = all[pos];
  const preview = useMemo(
    () =>
      tab === 'greeting' && item
        ? expandTavernMacros(item.text, {
            charName: card.name,
            userName: '你',
            scenario: card.scenario,
            localVars: {},
            globalVars: { ...globalVars },
          })
        : '',
    [tab, item, card, globalVars],
  );
  const linked = sessions.filter((s) => s.characterCardId === card.id).length;
  const book = card.embeddedWorldBook;
  const rules = card.embeddedRegexScripts;
  const title = card.name;
  if (editing)
    return (
      <EditCard
        original={card}
        create={false}
        initialIndex={item?.raw ?? 0}
        close={() => edit(false)}
        done={(next, raw) => {
          setIndex(raw);
          saved(next);
          edit(false);
        }}
      />
    );
  return (
    <Sheet
      stable="studio"
      title={title}
      close={close}
      resetKey={tab}
      footer={
        <>
          <DeleteAction
            name={title}
            detail={
              linked
                ? '有 ' +
                  linked +
                  ' 个存档绑定此卡。后续续写将不再带入它的设定、内嵌世界书和正则。已有正文不会被删除。'
                : undefined
            }
            remove={async () => {
              if (
                await write(
                  'card',
                  () => workspace.deleteCharacterCard(card.id),
                  '已从本机移除角色卡',
                )
              )
                close();
            }}
          />
          <ExportAction
            id="card"
            value={() => serializeCharacterCardV2(card)}
            name={card.name}
            format="V2 JSON"
          />
          <button
            className="wk-link"
            data-testid="edit-card"
            disabled={busy}
            onClick={() => edit(true)}
          >
            <Glyph name="edit" />
            编辑
          </button>
          <button
            className="ub-btn ub-btn-primary wk-end"
            disabled={busy}
            data-testid="open-card-greeting"
            onClick={() => start(pos, preset)}
          >
            {all.length > 1 ? '以第 ' + (pos + 1) + ' 条开局' : '以此开局'}
          </button>
        </>
      }
    >
      <div className="wk-split wk-card-detail">
        <aside className="wk-profile">
          <div className="wk-portrait">
            <Portrait card={card} />
            <b>{card.specVersion.toUpperCase()}</b>
          </div>
          <div className="wk-stack">
            {card.tags.length > 0 && (
              <div className="wk-tags">
                {card.tags.map((tag, i) => (
                  <span key={i}>{tag}</span>
                ))}
              </div>
            )}
            <label>
              开局预设
              <select
                className="ub-select"
                value={preset}
                data-testid="card-preset"
                onChange={(e) => choose(e.target.value)}
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="wk-note">
              {linked ? linked + ' 个存档使用此卡' : '开局会建立独立存档'}
            </span>
          </div>
        </aside>
        <article className="wk-stack">
          <Segments
            label="查看角色卡"
            id="card-view"
            selected={tab}
            select={select}
            options={{ bio: '设定', greeting: '开场白 ' + all.length, inside: '内嵌资料' }}
          />
          {tab === 'bio' && (
            <div className="wk-prose">
              {(Object.keys(fields) as Field[]).map(
                (key) =>
                  card[key] && (
                    <div key={key}>
                      <h3>{fields[key]}</h3>
                      <p>{card[key]}</p>
                    </div>
                  ),
              )}
              {!Object.keys(fields).some((k) => card[k as Field]) && (
                <p>还没有人物设定。点「编辑」补上经历、性格或场景。</p>
              )}
            </div>
          )}
          {tab === 'greeting' &&
            (all.length > 0 ? (
              <>
                <div className="wk-pills">
                  {all.map(({ raw }, i) => (
                    <button
                      key={raw}
                      aria-pressed={pos === i}
                      data-testid={'greeting-' + i}
                      onClick={() => setIndex(raw)}
                    >
                      第 {i + 1} 条
                    </button>
                  ))}
                </div>
                <p className="wk-quote" data-testid="greeting-preview">
                  {preview || <i>此开场只设置变量，没有可见正文。</i>}
                </p>
                {item.text !== preview && (
                  <details className="wk-details">
                    <summary>查看开场原文</summary>
                    <pre>{item.text}</pre>
                  </details>
                )}
                <p className="wk-note">随机宏在开局时重新计算。进入剧场后仍可切换开场。</p>
              </>
            ) : (
              <p className="wk-note">没有预写的开场白，可以从空白剧场开局。</p>
            ))}
          {tab === 'inside' && (
            <>
              <h3 className="wk-title">
                {book?.name || '内嵌世界书'} · {book?.entries.length ?? 0}
              </h3>
              {book?.entries.map((entry, i) => (
                <details key={i} className="wk-details">
                  <summary>
                    {entry.comment || entry.keys.join('、') || '设定'} ·{' '}
                    {entry.enabled ? (entry.constant ? '常驻' : '关键词') : '已停用'}
                  </summary>
                  <p className="wk-note">
                    {entry.unsupportedPosition !== undefined
                      ? '未识别位置'
                      : positions[entry.position]}
                    {entry.position === 'at_depth' ? ' ' + entry.depth + ' · ' + entry.role : ''} ·
                    顺序 {entry.order}
                  </p>
                  {!entry.constant && (
                    <p className="wk-note">
                      主词 {entry.keys.join('、') || '未填写'}
                      {entry.selective &&
                        !!entry.secondaryKeys.length &&
                        ' · ' + entry.selectiveLogic + ' ' + entry.secondaryKeys.join('、')}
                    </p>
                  )}
                  <p className="wk-copy">{entry.content}</p>
                </details>
              ))}
              <h3 className="wk-title">内嵌正则 · {rules.length}</h3>
              {rules.map((rule, i) => (
                <details key={i} className="wk-details">
                  <summary>
                    {rule.scriptName} · {rule.disabled ? '已停用' : '已启用'}
                  </summary>
                  <p className="wk-note">
                    {rule.placement.map((n) => placements[n] || '#' + n).join('、') || '无作用域'} ·{' '}
                    {rule.markdownOnly === rule.promptOnly
                      ? '显示与提示词'
                      : rule.markdownOnly
                        ? '仅显示'
                        : '仅提示词'}
                  </p>
                  <pre>{rule.findRegex + '\n→ ' + (rule.replaceString || '∅')}</pre>
                </details>
              ))}
              <p className="wk-note">
                这些资料跟随角色卡使用，不会重复加入全局。此处不执行卡片脚本。
              </p>
            </>
          )}
        </article>
      </div>
    </Sheet>
  );
}

export function CharacterGallery() {
  const { cards, workspace, write, query, setQuery, busy, onStartSessionWithCard } = useWorkshop();
  const [detail, view] = useState<TavernCharacterCard>();
  const [initialIndex, initial] = useState(0);
  const [editor, edit] = useState<TavernCharacterCard>();
  const visible = cards.filter((card) =>
    matches(query, card.name, card.description, card.scenario, card.personality, card.tags),
  );
  const start = (card: TavernCharacterCard, i = 0, preset?: string) =>
    void write('start', () => onStartSessionWithCard(card, i, preset));
  return (
    <Frame
      search="角色、标签、设定"
      accept=".png,.json,image/png,application/json"
      onNew={() =>
        edit({ ...parseCharacterCardJson('{"spec":"chara_card_v2","data":{}}'), name: '' })
      }
      onFile={async (file) => {
        const card = parseCharacterCardBytes(file.name, new Uint8Array(await file.arrayBuffer()));
        if (
          await write(
            'card',
            () => workspace.saveCharacterCard(card),
            '已收入「' + card.name + '」',
          )
        )
          setQuery('');
      }}
    >
      {visible.length ? (
        <div className="wk-gallery">
          {visible.map((card) => (
            <article key={card.id} className="wk-card" data-testid="tavern-card-item">
              <button
                className="wk-cover"
                data-testid="show-card"
                onClick={() => {
                  tactile.tap();
                  initial(0);
                  view(card);
                }}
                aria-label={'查看' + card.name}
              >
                <div className="wk-portrait">
                  <Portrait card={card} />
                </div>
                <div className="wk-cover-head">
                  <h3>{card.name}</h3>
                  <span className="wk-spec-tag">{card.specVersion.toUpperCase()}</span>
                </div>
                <span className="wk-meta">
                  世界书 {card.embeddedWorldBook?.entries.length ?? 0} · 正则{' '}
                  {card.embeddedRegexScripts.length}
                </span>
              </button>
              <div className="wk-card-foot">
                <button
                  className="wk-start"
                  data-testid="btn-start-card-session"
                  disabled={busy}
                  onClick={() => {
                    tactile.confirm();
                    start(card);
                  }}
                >
                  以此开局
                  <Glyph name="play" size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty hint="导入 V1、V2 或 V3 的 PNG 或 JSON，也可以从一句开场白写起。" />
      )}
      {detail && (
        <CardDetail
          card={detail}
          close={() => view(undefined)}
          saved={(card) => {
            setQuery('');
            view(card);
          }}
          initialIndex={initialIndex}
          start={(i, p) => start(detail, i, p)}
        />
      )}
      {editor && (
        <EditCard
          original={editor}
          create
          close={() => edit(undefined)}
          done={(card, index) => {
            setQuery('');
            edit(undefined);
            initial(index);
            view(card);
          }}
        />
      )}
    </Frame>
  );
}
