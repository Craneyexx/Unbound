import { useMemo, useState } from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import { usesChatHistory } from '@core/tavern/promptLayout.js';
import {
  DEFAULT_UNBOUND_PRESET,
  addPresetPrompt,
  createTavernPreset,
  deletePresetPrompt,
  getPresetEmbeddedHelperScripts,
  getPresetEmbeddedRegexScripts,
  getPresetScheduledTasks,
  getPresetSPresetConfig,
  listPresetOrderGroups,
  movePresetPromptOrder,
  parseTavernPresetJson,
  selectPresetOrderGroup,
  serializeTavernPresetJson,
  setPresetPromptAssigned,
  togglePresetPromptOrder,
  type TavernPreset,
  type TavernPresetPrompt,
  type PresetPromptRole,
} from '@core/tavern/preset.js';
import {
  DeleteAction,
  Empty,
  ExportAction,
  Frame,
  Glyph,
  IconButton,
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
import { Rehearsal } from './Rehearsal.js';
import './presetStudio.css';

const slotHints: Record<string, string> = {
  worldInfoBefore: '角色之前的世界书条目',
  worldInfoAfter: '角色之后的世界书条目',
  charDescription: '当前绑定的角色卡描述',
  charPersonality: '角色卡中的性格',
  scenario: '角色卡中的场景',
  personaDescription: '玩家的身份描述',
  dialogueExamples: '角色卡中的对话示例',
  chatHistory: '本局对话与本轮输入。关闭会排除这些消息及按深度注入的内容。',
};
const samplingLabels = {
  temperature: '温度 · Temperature',
  top_p: '核采样 · Top-P',
  top_k: '候选数 · Top-K',
  presence_penalty: '存在惩罚 · Presence',
  frequency_penalty: '频率惩罚 · Frequency',
  max_tokens: '回复长度 · Max Tokens',
};
type Parameter = keyof typeof samplingLabels;
const parameters = Object.keys(samplingLabels) as Parameter[];
type Commit = (next: TavernPreset) => Promise<boolean>;

const sliderRanges: Partial<Record<Parameter, { min: number; max: number; step: number; fallback: number }>> = {
  temperature: { min: 0, max: 2, step: 0.05, fallback: 0.8 },
  top_p: { min: 0, max: 1, step: 0.01, fallback: 0.95 },
  presence_penalty: { min: -2, max: 2, step: 0.05, fallback: 0 },
  frequency_penalty: { min: -2, max: 2, step: 0.05, fallback: 0 },
};

function Sampling({
  preset,
  save,
  close,
}: {
  preset: TavernPreset;
  save: Commit;
  close: () => void;
}) {
  const { busy } = useWorkshop();
  const [draft, set] = useState(() =>
    Object.fromEntries(parameters.map((k) => [k, String(preset.sampling[k] ?? '')])),
  );
  const [name, rename] = useState(preset.name);
  const dirty =
    parameters.some((k) => draft[k] !== String(preset.sampling[k] ?? '')) || name !== preset.name;
  const invalid = parameters.find(
    (k) =>
      draft[k].trim() &&
      !isNumber(draft[k], k === 'max_tokens' || k === 'top_k', k === 'max_tokens' ? 1 : undefined),
  );
  async function apply() {
    const sampling = { ...preset.sampling };
    for (const key of parameters) {
      if (draft[key].trim()) sampling[key] = Number(draft[key]);
      else delete sampling[key];
    }
    if (await save({ ...preset, sampling, name: name.trim() })) {
      tactile.confirm();
      close();
    }
  }
  return (
    <Sheet
      title="名称与采样参数"
      size="normal"
      dirty={dirty}
      close={close}
      footer={
        <button
          className="ub-btn ub-btn-primary"
          disabled={busy || !dirty || !name.trim() || !!invalid}
          data-testid="save-sampling"
          onClick={apply}
        >
          保存参数
        </button>
      }
    >
      <fieldset className="wk-fields" disabled={busy}>
        <div className="wk-group-card">
          <label>
            预设名称
            <input
              className="ub-input"
              value={name}
              onChange={(e) => rename(e.target.value)}
              data-testid="preset-name"
            />
          </label>
        </div>
        <div className="wk-pair wk-parameters">
          {parameters.map((k) => {
            const spec = sliderRanges[k];
            const parsed = Number(draft[k]);
            const sliderVal =
              spec && draft[k].trim() !== '' && Number.isFinite(parsed)
                ? Math.max(spec.min, Math.min(spec.max, parsed))
                : spec?.fallback ?? 0;
            return (
              <div className="wk-param-card" key={k}>
                <NumberField
                  label={samplingLabels[k]}
                  value={draft[k]}
                  id={'sampling-' + k}
                  integer={k === 'max_tokens' || k === 'top_k'}
                  min={k === 'max_tokens' ? 1 : undefined}
                  change={(text) => set({ ...draft, [k]: text })}
                  hint="由服务端决定"
                />
                {spec && (
                  <input
                    type="range"
                    aria-label={samplingLabels[k] + '滑块'}
                    className="ub-app-range wk-param-range"
                    min={spec.min}
                    max={spec.max}
                    step={spec.step}
                    value={sliderVal}
                    onChange={(e) => set({ ...draft, [k]: e.target.value })}
                  />
                )}
              </div>
            );
          })}
        </div>
        <p className="wk-note">
          留空时不指定该参数，文本框可输入任意有效数值不受滑块范围限制。Top-K 需渠道支持。
        </p>
        {invalid && (
          <span role="alert" className="wk-alert">
            请检查{samplingLabels[invalid]}，
            {invalid === 'max_tokens'
              ? '应填写正整数。'
              : invalid === 'top_k'
                ? '应填写整数。'
                : '应填写有效数字。'}
          </span>
        )}
      </fieldset>
    </Sheet>
  );
}

function PromptEditor({
  preset,
  prompt,
  close,
  commit,
}: {
  preset: TavernPreset;
  prompt?: TavernPresetPrompt;
  close: () => void;
  commit: Commit;
}) {
  const { busy } = useWorkshop();
  const [name, setName] = useState(prompt?.name ?? '');
  const [role, setRole] = useState<PresetPromptRole>(prompt?.role ?? 'system');
  const [content, update] = useState(prompt?.content ?? '');
  const [absolute, setAbsolute] = useState(prompt?.injection_position === 1);
  const [depth, setDepth] = useState(String(prompt?.injection_depth ?? 4));
  const [order, setOrder] = useState(String(prompt?.injection_order ?? 100));
  const dirty =
    name !== (prompt?.name ?? '') ||
    role !== (prompt?.role ?? 'system') ||
    content !== (prompt?.content ?? '') ||
    absolute !== (prompt?.injection_position === 1) ||
    depth !== String(prompt?.injection_depth ?? 4) ||
    order !== String(prompt?.injection_order ?? 100);
  const invalid = absolute && (!isNumber(depth, true, 0) || !isNumber(order));
  async function save() {
    const base = prompt ? preset : addPresetPrompt(preset, { name, role, content });
    const id = prompt?.identifier ?? base.prompts[base.prompts.length - 1].identifier;
    const next = {
      ...base,
      prompts: base.prompts.map((p) =>
        p.identifier === id
          ? {
              ...p,
              name: name.trim() || id,
              role,
              content,
              ...(absolute
                ? {
                    injection_position: 1,
                    injection_depth: Number(depth),
                    injection_order: Number(order),
                  }
                : p.injection_position === 1
                  ? { injection_position: 0 }
                  : {}),
            }
          : p,
      ),
    };
    if (await commit(next)) close();
  }
  return (
    <Sheet
      title={prompt ? '编辑提示词' : '自定义提示词'}
      close={close}
      dirty={dirty}
      size="normal"
      footer={
        <>
          <span className="wk-note wk-fit">{prompt?.identifier ?? '保存后追加到当前排序组'}</span>
          <button
            data-testid="btn-save-prompt-edit"
            className="ub-btn ub-btn-primary"
            onClick={save}
            disabled={busy || invalid || (!prompt && (!name.trim() || !content.trim()))}
          >
            保存条目
          </button>
        </>
      }
    >
      <fieldset className="wk-fields" disabled={busy}>
        <label>
          名称
          <input
            className="ub-input"
            data-testid="prompt-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Segments
          label="消息角色"
          options={{ system: 'system', user: 'user', assistant: 'assistant' }}
          selected={role}
          select={setRole}
          id="prompt-role"
        />
        <label>
          正文
          <textarea
            className="ub-textarea"
            rows={7}
            data-testid="textarea-edit-prompt"
            value={content}
            onChange={(e) => update(e.target.value)}
            placeholder="可使用 {{char}} 和 {{user}} 等宏"
          />
        </label>
        <Switch
          label="按消息深度插入"
          id="prompt-absolute"
          checked={absolute}
          onChange={setAbsolute}
        />
        {absolute && (
          <div className="wk-pair">
            <NumberField label="深度" value={depth} min={0} change={setDepth} id="prompt-depth" />
            <NumberField label="同深度顺序" value={order} change={setOrder} id="prompt-order" />
          </div>
        )}
        {invalid && <p className="wk-alert">请填写不小于 0 的整数深度和整数顺序。</p>}
      </fieldset>
    </Sheet>
  );
}

function PresetDesk({ preset, close }: { preset: TavernPreset; close: () => void }) {
  const { busy, write, workspace, presets, tavernCompat, onUpdateTavernCompat, report } =
    useWorkshop();
  const [tab, show] = useState<'order' | 'preview'>('order');
  const [editor, edit] = useState<TavernPresetPrompt | 'new'>();
  const [params, openParams] = useState(false);
  const [confirmDeletePromptId, setConfirmDeletePromptId] = useState<string | null>(null);
  const [filter, search] = useState('');
  const [sample, setSample] = useState('');
  const groups = listPresetOrderGroups(preset);
  const spresetMeta = useMemo(() => getPresetSPresetConfig(preset), [preset]);
  const embeddedRegex = useMemo(() => getPresetEmbeddedRegexScripts(preset), [preset]);
  const embeddedHelpers = useMemo(() => getPresetEmbeddedHelperScripts(preset), [preset]);
  const embeddedTasks = useMemo(() => getPresetScheduledTasks(preset), [preset]);
  const catalog = useMemo(
    () => new Map(preset.prompts.map((p) => [p.identifier, p])),
    [preset.prompts],
  );
  const ordered = new Set(preset.order.map((p) => p.identifier));
  const unused = preset.prompts.filter((p) => !ordered.has(p.identifier));
  const save: Commit = (next) =>
    write('preset', () => workspace.savePreset({ ...next, updatedAt: Date.now() }));
  const globalPresetId = resolveGlobalPresetId(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    presets,
  );
  const isGlobalActive = preset.id === globalPresetId;
  const rows = preset.order
    .map((row, index) => ({ row, index, p: catalog.get(row.identifier) }))
    .filter(({ row, p }) => matches(filter, row.identifier, p?.name, p?.content));
  return (
    <Sheet
      stable="studio"
      title={preset.name}
      close={close}
      resetKey={tab}
      footer={
        <>
          {preset.id !== DEFAULT_UNBOUND_PRESET.id && (
            <DeleteAction
              name={preset.name}
              detail={
                isGlobalActive
                  ? '该预设当前正作为全局预设生效，删除后将自动切回默认预设。已有正文保留。'
                  : undefined
              }
              remove={async () => {
                if (isGlobalActive && onUpdateTavernCompat) {
                  await onUpdateTavernCompat({ activePresetId: null }).catch(() => {});
                }
                if (await write('preset', () => workspace.deletePreset(preset.id), '已移除预设'))
                  close();
              }}
            />
          )}
          {isGlobalActive ? (
            <span className="wk-label is-global" data-testid="desk-global-active-badge">
              全局启用中
            </span>
          ) : (
            onUpdateTavernCompat && (
              <button
                type="button"
                className="ub-btn"
                data-testid="btn-desk-set-global-preset"
                disabled={busy}
                onClick={() => {
                  void onUpdateTavernCompat({ activePresetId: preset.id }).then(() => {
                    tactile.confirm();
                    report(`已将「${preset.name}」设为全局对话预设`);
                  });
                }}
              >
                设为全局预设
              </button>
            )
          )}
          <ExportAction
            id="preset"
            name={preset.name}
            value={() => serializeTavernPresetJson(preset)}
          />
          <button
            className="wk-link"
            data-testid="preset-sampling"
            disabled={busy}
            onClick={() => openParams(true)}
          >
            <Glyph name="preset" />
            采样参数
          </button>
          {tab === 'order' ? (
            <button
              className="ub-btn ub-btn-primary wk-end"
              data-testid="add-prompt"
              onClick={() => edit('new')}
              disabled={busy}
            >
              <Glyph name="plus" size={16} />
              自定义条目
            </button>
          ) : (
            <button className="ub-btn wk-end" onClick={() => show('order')}>
              <Glyph name="back" size={16} />
              返回编排
            </button>
          )}
        </>
      }
    >
      <div className="wk-preset-tools">
        <Segments
          label="编排视图"
          options={{ order: '提示词顺序', preview: '报文预览' }}
          selected={tab}
          select={show}
          id="preset-view"
        />
        {groups.length > 1 && (
          <select
            className="ub-select"
            aria-label="提示词排序组"
            data-testid="order-group"
            value={groups.find((g) => g.selected)?.index}
            disabled={busy}
            onChange={(e) => void save(selectPresetOrderGroup(preset, Number(e.target.value)))}
          >
            {groups.map((group) => (
              <option key={group.index} value={group.index}>
                组 {group.characterId} · {group.count} 项
              </option>
            ))}
          </select>
        )}
      </div>
      {tab === 'preview' ? (
        <Rehearsal preset={preset} sample={sample} setSample={setSample} />
      ) : (
        <>
          <div className="wk-row">
            <Search label="查找条目或正文" value={filter} setValue={search} />
            <span className="wk-note">
              {preset.order.filter((p) => p.enabled).length} / {preset.order.length} 启用
            </span>
          </div>
          {!usesChatHistory(preset) && (
            <p className="wk-alert">
              历史槽位未启用。续写不会自动带入本轮输入、历史对话或按深度插入的条目。
            </p>
          )}
          {(spresetMeta.present ||
            embeddedRegex.length > 0 ||
            embeddedHelpers.length > 0 ||
            embeddedTasks.length > 0) && (
            <div className="wk-tags wk-preset-chips" data-testid="preset-embedded-summary">
              {spresetMeta.present && (
                <span>SPreset · {spresetMeta.enabledFeatureKeys.length} 项</span>
              )}
              {embeddedRegex.length > 0 && <span>内嵌正则 · {embeddedRegex.length}</span>}
              {embeddedHelpers.length > 0 && <span>助手脚本 · {embeddedHelpers.length}</span>}
              {embeddedTasks.length > 0 && <span>定时任务 · {embeddedTasks.length}</span>}
            </div>
          )}
          {groups.length > 1 && (
            <p className="wk-note">每组单独保存开关与顺序，提示词正文在各组共享。</p>
          )}
          <div className="wk-sequence" data-testid="preset-prompt-order-list">
            {rows.map(({ row, p, index }) => {
              const id = row.identifier;
              const slot =
                Object.prototype.hasOwnProperty.call(slotHints, id) &&
                (p?.marker || !p?.content.trim());
              const title = p?.name || id;
              const canEdit = !!p && !slot;
              return (
                <article
                  key={id + '-' + index}
                  className={'wk-prompt' + (!row.enabled ? ' is-off' : '')}
                  data-testid="preset-prompt-row"
                >
                  <span className="wk-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="wk-prompt-text">
                    <div className="wk-row">
                      <strong>{title}</strong>
                      <span
                        className="wk-role"
                        data-role={slot ? 'slot' : (p?.role ?? 'unknown')}
                      >
                        {slot ? '槽位' : (p?.role ?? '未定义')}
                        {p?.injection_position === 1 ? ' · 深度 ' + (p.injection_depth ?? 4) : ''}
                      </span>
                    </div>
                    <span className="wk-note">{id}</span>
                    {slot ? (
                      <p className="wk-note">{slotHints[id]}</p>
                    ) : (
                      <p className="wk-lines">
                        {p?.content ||
                          (p ? '尚未填写正文' : '原文件未提供条目定义，已保留排序信息。')}
                      </p>
                    )}
                  </div>
                  <div className="wk-buttons wk-prompt-actions">
                    <IconButton
                      name="up"
                      label={'上移' + title}
                      id={'up-' + id}
                      disabled={busy || index === 0}
                      onClick={() => {
                        tactile.select();
                        void save(movePresetPromptOrder(preset, id, -1));
                      }}
                    />
                    <IconButton
                      name="down"
                      label={'下移' + title}
                      id={'down-' + id}
                      disabled={busy || index === preset.order.length - 1}
                      onClick={() => {
                        tactile.select();
                        void save(movePresetPromptOrder(preset, id, 1));
                      }}
                    />
                    {canEdit && (
                      <IconButton
                        name="edit"
                        id={'btn-edit-prompt-' + id}
                        label={'编辑' + title}
                        onClick={() => edit(p)}
                        disabled={busy}
                      />
                    )}
                    {canEdit && (
                      <IconButton
                        name="close"
                        label={'移出排序，保留' + title}
                        id={'unassign-' + id}
                        disabled={busy}
                        onClick={() => void save(setPresetPromptAssigned(preset, id, false))}
                      />
                    )}
                    {canEdit && !p?.marker && (
                      confirmDeletePromptId === id ? (
                        <span className="wk-row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="wk-link"
                            disabled={busy}
                            onClick={() => setConfirmDeletePromptId(null)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="wk-link wk-danger"
                            data-testid={'confirm-delete-prompt-' + id}
                            disabled={busy}
                            onClick={() => {
                              setConfirmDeletePromptId(null);
                              void save(deletePresetPrompt(preset, id));
                            }}
                          >
                            确认删
                          </button>
                        </span>
                      ) : (
                        <IconButton
                          name="remove"
                          label={'删除自定义条目' + title}
                          id={'delete-prompt-' + id}
                          disabled={busy}
                          onClick={() => setConfirmDeletePromptId(id)}
                        />
                      )
                    )}
                  </div>
                  <Switch
                    label={'启用' + title}
                    id={'btn-toggle-prompt-' + id}
                    checked={row.enabled}
                    onChange={() => void save(togglePresetPromptOrder(preset, id))}
                    compact
                    disabled={busy}
                  />
                </article>
              );
            })}
            {!rows.length && (
              <p className="wk-note">
                {filter ? '排序中没有匹配条目' : '尚未编排条目。可以从下方加入条目。'}
              </p>
            )}
          </div>
          {unused.length > 0 && (
            <details className="wk-details">
              <summary>未加入排序 · {unused.length}</summary>
              <p className="wk-note">重新加入后请手动启用。移出排序会保留正文。</p>
              {unused.map((p) => (
                <div key={p.identifier} className="wk-row">
                  <span className="wk-fit">{p.name}</span>
                  <button
                    className="wk-link"
                    disabled={busy}
                    onClick={() => void save(setPresetPromptAssigned(preset, p.identifier, true))}
                  >
                    <Glyph name="plus" />
                    加入
                  </button>
                  {!p.marker && (
                    confirmDeletePromptId === p.identifier ? (
                      <>
                        <button
                          type="button"
                          className="wk-link"
                          disabled={busy}
                          onClick={() => setConfirmDeletePromptId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="wk-link wk-danger"
                          disabled={busy}
                          onClick={() => {
                            setConfirmDeletePromptId(null);
                            void save(deletePresetPrompt(preset, p.identifier));
                          }}
                        >
                          确认删除
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="wk-link wk-danger"
                        disabled={busy}
                        onClick={() => setConfirmDeletePromptId(p.identifier)}
                      >
                        删除
                      </button>
                    )
                  )}
                </div>
              ))}
            </details>
          )}
        </>
      )}
      {editor && (
        <PromptEditor
          preset={preset}
          prompt={editor === 'new' ? undefined : editor}
          commit={save}
          close={() => edit(undefined)}
        />
      )}
      {params && <Sampling preset={preset} save={save} close={() => openParams(false)} />}
    </Sheet>
  );
}

export function PresetStudio() {
  const {
    workspace,
    write,
    query,
    setQuery,
    presets,
    tavernCompat,
    onUpdateTavernCompat,
    busy,
    report,
  } = useWorkshop();
  const [id, view] = useState<string>();
  const [creating, create] = useState(false);
  const current = presets.find((p) => p.id === id);
  const globalPresetId = resolveGlobalPresetId(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    presets,
  );
  const list = presets.filter(
    (p) =>
      matches(query, p.name) ||
      p.prompts.some((item) => matches(query, item.identifier, item.name, item.content)),
  );
  async function add(next: TavernPreset, open: boolean) {
    const cleaned = next.strippedCredentialKeys.length;
    if (
      await write(
        'preset',
        () => workspace.savePreset(next),
        open
          ? undefined
          : '已导入「' + next.name + '」' + (cleaned ? '，已移除 ' + cleaned + ' 项连接信息' : ''),
      )
    ) {
      setQuery('');
      create(false);
      if (open) view(next.id);
    }
  }
  return (
    <Frame
      search="搜索预设或提示词"
      onNew={() => create(true)}
      onFile={async (file) =>
        add(parseTavernPresetJson(await file.text(), file.name.replace(/\.json$/i, '')), false)
      }
    >
      {!list.length ? (
        <Empty hint="可导入酒馆 Chat Completion 预设，或从空白编排开始。" />
      ) : (
        <div className="wk-list">
          {list.map((preset) => {
            const main = preset.prompts.find((p) => p.identifier === 'main');
            const isGlobalActive = preset.id === globalPresetId;
            const sp = getPresetSPresetConfig(preset);
            const rxCount = getPresetEmbeddedRegexScripts(preset).length;
            const helperCount = getPresetEmbeddedHelperScripts(preset).length;
            const taskCount = getPresetScheduledTasks(preset).length;
            return (
              <article
                className={'wk-preset' + (isGlobalActive ? ' is-global-active' : '')}
                key={preset.id}
                data-testid="tavern-preset-item"
                data-global-active={isGlobalActive ? 'true' : 'false'}
              >
                <button
                  className="wk-item-text"
                  data-testid={'btn-expand-preset-' + preset.id}
                  onClick={() => view(preset.id)}
                >
                  <div className="wk-row">
                    <h3>{preset.name}</h3>
                    {preset.source === 'builtin' && <span className="wk-label">内置</span>}
                    {isGlobalActive && (
                      <span
                        className="wk-label is-global"
                        data-testid="preset-global-active-badge"
                      >
                        全局启用中
                      </span>
                    )}
                  </div>
                  <p className="wk-lines">{main?.content || '尚未填写主系统提示'}</p>
                  <span className="wk-note">
                    启用 {preset.order.filter((p) => p.enabled).length} / {preset.order.length} 项 ·{' '}
                    {isGlobalActive
                      ? '当前全局生效 · 所有剧场共用'
                      : '点「设为全局」立即对所有剧场生效'}
                  </span>
                  {(preset.sampling.temperature !== undefined ||
                    preset.sampling.top_p !== undefined ||
                    preset.sampling.max_tokens !== undefined ||
                    sp.present ||
                    rxCount > 0 ||
                    helperCount > 0 ||
                    taskCount > 0) && (
                    <div className="wk-tags wk-preset-chips">
                      {preset.sampling.temperature !== undefined && (
                        <span>T {preset.sampling.temperature}</span>
                      )}
                      {preset.sampling.top_p !== undefined && (
                        <span>Top-P {preset.sampling.top_p}</span>
                      )}
                      {preset.sampling.max_tokens !== undefined && (
                        <span>Max {preset.sampling.max_tokens}</span>
                      )}
                      {sp.present && <span>SPreset</span>}
                      {rxCount > 0 && <span>正则 {rxCount}</span>}
                      {helperCount > 0 && <span>脚本 {helperCount}</span>}
                      {taskCount > 0 && <span>任务 {taskCount}</span>}
                    </div>
                  )}
                </button>
                <div className="wk-buttons">
                  {!isGlobalActive && onUpdateTavernCompat && (
                    <button
                      type="button"
                      className="ub-mini-btn wk-global-btn"
                      data-testid={'btn-set-global-preset-' + preset.id}
                      disabled={busy}
                      onClick={() => {
                        void onUpdateTavernCompat({ activePresetId: preset.id }).then(() => {
                          tactile.confirm();
                          report(`已将「${preset.name}」设为全局对话预设`);
                        });
                      }}
                    >
                      设为全局
                    </button>
                  )}
                  <ExportAction
                    name={preset.name}
                    id="preset"
                    value={() => serializeTavernPresetJson(preset)}
                  />
                  <IconButton
                    label={'编排' + preset.name}
                    name="next"
                    onClick={() => view(preset.id)}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
      {creating && (
        <NameSheet
          kind="preset"
          close={() => create(false)}
          save={(name) => void add(createTavernPreset(name), true)}
        />
      )}
      {current && <PresetDesk preset={current} close={() => view(undefined)} />}
    </Frame>
  );
}
