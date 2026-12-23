import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import {
  DEFAULT_FATE_DICE_CONFIG,
  FATE_INTENSITY_META,
  FATE_QUADRANT_META,
  type FateIntensity,
} from '@core/theater/fateDice.js';
import { INTERACTION_MODE_META, type StoryInteractionMode } from '@core/theater/castDossier.js';
import {
  resolveStoryWorldPalette,
  STORY_READING_DENSITY_META,
  STORY_WORLD_MOTIF_LABELS,
  type StoryReadingDensity,
  type StoryWorldMotif,
} from '@core/theater/storyVisualTheme.js';
import { createDataBankDocument, type DataBankDocument } from '@core/theater/dataBankAndRecap.js';
import { readCanon } from '@ui/tavern/readCanon.js';
import { usesWorldBook, type TheaterSession } from '@core/theater/sessionStore.js';
import { withEditedVariables } from '@core/theater/stageActions.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { TheaterViewProps } from './TheaterView.js';
import { Icon } from './StageUI.js';
import './stagePreferences.css';

type DirtyChange = (dirty: boolean) => void;

function useDraftGuard(dirty: boolean, onDirtyChange: DirtyChange) {
  useLayoutEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
}

// Keep the editor intact until its own write succeeds. Block a second click in the same render.
function usePanelWrite() {
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: string, write: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await write();
    } catch {
      setError(action + '失败。请检查本机存储空间后重试。');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return { busy, error, run, clearError: () => setError('') };
}

function WriteError({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);
  return message ? (
    <p className="st-pref-error" role="alert" ref={ref}>
      {message}
    </p>
  ) : null;
}

function Toggle({
  id,
  label,
  detail,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="st-toggle" data-testid={'toggle-' + id}>
      <span>
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          tactile.toggle(e.target.checked);
          onChange(e.target.checked);
        }}
      />
    </label>
  );
}

function Choice<T extends string>({
  values,
  label,
  name,
  id,
  selected,
  choose,
}: {
  values: T[];
  label: (item: T) => string;
  name: string;
  id: string;
  selected: T;
  choose: (item: T) => void;
}) {
  return (
    <SlidingSegmented
      label={name}
      className="st-select"
      value={selected}
      onChange={choose}
      options={values.map((k) => ({
        value: k,
        label: label(k),
        testId: 'btn-' + id + '-' + k,
      }))}
    />
  );
}

const motifs: (StoryWorldMotif | 'auto')[] = [
  'auto',
  ...(Object.keys(STORY_WORLD_MOTIF_LABELS) as StoryWorldMotif[]),
];

export function StagePreferences({
  s,
  panel,
  app,
  onPreviewFateDice,
}: {
  s: TheaterSession;
  panel: 'visual' | 'mode';
  app: TheaterViewProps;
  onPreviewFateDice?: () => void;
}) {
  const { tokens } = useTheme();
  const { busy, error, run } = usePanelWrite();
  const update = (patch: Partial<TheaterSession>) =>
    void run('保存本局设置', () => app.onSaveSession({ ...s, ...patch }));
  if (panel === 'visual') {
    const motif = s.worldMotif ?? 'auto';
    const density = s.readingDensity ?? 'comfortable';
    const visual = STORY_READING_DENSITY_META[density];
    const palette = (key: StoryWorldMotif | 'auto') =>
      resolveStoryWorldPalette(
        key,
        tokens.colorScheme === 'dark',
        s.canon?.bookTitle ?? s.title,
        s.canon?.excerpt,
      );
    const colors = palette(motif);
    return (
      <fieldset disabled={busy} className="st-pref st-stack" data-testid="theater-visual-controls">
        <div
          className="st-sample"
          style={{
            background: colors?.pageBg,
            lineHeight: visual.lineHeight,
            paddingInline: visual.paddingX,
          }}
        >
          <small>
            {colors?.label || tokens.name}　{visual.label}
          </small>
          雨停了。灯影在水里轻轻晃了一下。
          <p style={{ marginTop: visual.paraGap }}>
            身后有人低声问，
            <span
              style={
                s.dialogueLayering === false
                  ? undefined
                  : { color: colors?.accent ?? tokens.accentPrimary, fontWeight: 600 }
              }
            >
              “还在等那封信吗？”
            </span>
          </p>
        </div>
        <div className="st-pref-motifs" data-testid="motif-grid" role="group" aria-label="题材氛围">
          {motifs.map((k) => {
            const swatch = palette(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={motif === k}
                data-testid={'btn-motif-' + k}
                onClick={() => {
                  tactile.select();
                  update({ worldMotif: k });
                }}
              >
                <span
                  className="st-pref-swatch"
                  aria-hidden="true"
                  style={{
                    background: swatch?.pageBg ?? tokens.bgCanvas,
                    color: swatch?.accent ?? tokens.accentPrimary,
                  }}
                >
                  {k === 'auto' ? (
                    <Icon name="spark" size={19} />
                  ) : k === 'plain' ? (
                    <Icon name="memory" size={18} />
                  ) : (
                    <i style={{ background: swatch?.seal }} />
                  )}
                </span>
                {k === 'auto' ? '自动' : STORY_WORLD_MOTIF_LABELS[k]}
              </button>
            );
          })}
        </div>
        <Choice
          name="排版疏密"
          id="density"
          values={['compact', 'comfortable', 'relaxed'] as StoryReadingDensity[]}
          selected={density}
          choose={(readingDensity) => update({ readingDensity })}
          label={(k) => STORY_READING_DENSITY_META[k].label}
        />
        <Toggle
          id="dialogue"
          label="突出对白"
          detail="按引号为人物对白着色，保留原文。"
          checked={s.dialogueLayering !== false}
          onChange={(dialogueLayering) => update({ dialogueLayering })}
        />
        <WriteError message={error} />
      </fieldset>
    );
  }

  const pure = s.pureTavernMode === true;
  const fate = s.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG;
  const last = s.lastFateOutcome;
  const mode = s.interactionMode ?? 'roleplay';
  return (
    <fieldset className="st-stack st-pref" disabled={busy}>
      <div className="st-pair">
        <label>
          当前预设
          <select
            className="ub-select"
            value={s.presetId}
            onChange={(e) => update({ presetId: e.target.value })}
          >
            {!app.presets.some(p => p.id === s.presetId) &&
              <option disabled value={s.presetId}>原预设不可用，请重新选择</option>}
            {app.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          绑定角色卡
          <select
            className="ub-select"
            value={s.characterCardId ?? ''}
            onChange={(e) => {
              const card = app.cards.find((c) => c.id === e.target.value);
              update({
                characterCardId: card?.id ?? null,
                characterName: card?.name ?? s.characterName,
              });
            }}
          >
            <option value="">不绑定</option>
            {s.characterCardId && !app.cards.some(c => c.id === s.characterCardId) &&
              <option disabled value={s.characterCardId}>原角色卡不可用，请重新选择</option>}
            {app.cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {app.worldBooks.length > 0 && (
        <details className="st-pref-worlds" data-testid="stage-worlds">
          <summary>世界书 · {app.worldBooks.filter(w => w.enabled && usesWorldBook(s, w)).length} 本生效</summary>
          <Toggle id="follow-worlds" label="跟随工坊启用" detail="原著蒸馏只跟随同书已读范围。关闭跟随可手动选书。"
            checked={s.worldBookPolicy === 'all' || (!s.worldBookPolicy && !s.enabledWorldBookIds.length)}
            onChange={all => update({ worldBookPolicy: all ? 'all' : 'selected',
              enabledWorldBookIds: all ? [] : app.worldBooks.filter(w => w.enabled && usesWorldBook(s,w)).map(w => w.id) })} />
          {!(s.worldBookPolicy === 'all' || (!s.worldBookPolicy && !s.enabledWorldBookIds.length)) &&
            app.worldBooks.map(w => <Toggle key={w.id} id={'world-' + w.id} label={w.name}
              detail={!w.enabled ? '已在工坊停用，本局暂不注入。' : w.raw?.source==='unbound-book-distiller' ?
                '手动选用会将这本书的设定交给模型，不再按本局原著、进度或纯酒馆模式过滤。' : undefined}
              checked={usesWorldBook(s, w)}
              onChange={on => {
                // Legacy lists may include distilled books filtered by the current
                // reading position. A different toggle must not opt them back in.
                const chosen = new Set(s.worldBookPolicy === 'selected' ? s.enabledWorldBookIds :
                  app.worldBooks.filter(book => usesWorldBook(s, book)).map(book => book.id));
                if (on) chosen.add(w.id);
                else chosen.delete(w.id);
                update({ worldBookPolicy: 'selected', enabledWorldBookIds: [...chosen] });
              }} />)}
        </details>
      )}
      <Toggle
        id="pure-tavern"
        label="纯酒馆模式"
        detail="按预设与角色卡续写，暂停未完增强提示。"
        checked={pure}
        onChange={(pureTavernMode) => update({ pureTavernMode })}
      />
      <fieldset disabled={pure} data-testid="fate-dice-section">
        <Choice
          name="互动模式"
          id="mode"
          selected={mode}
          values={Object.keys(INTERACTION_MODE_META) as StoryInteractionMode[]}
          choose={(interactionMode) => update({ interactionMode })}
          label={(k) => INTERACTION_MODE_META[k].title}
        />
        <p className="ub-muted">{INTERACTION_MODE_META[mode].guidance}</p>
        <Toggle
          id="fate-dice"
          label="命运骰子"
          detail="随本次续写一起判定，无额外请求。"
          checked={fate.enabled}
          onChange={(enabled) => update({ fateDiceConfig: { ...fate, enabled } })}
        />
        {fate.enabled && (
          <div className="st-pref-intensity">
            <Choice
              name="判定模式"
              id="fate-mode"
              values={['hybrid', 'aiRealismOnly'] as const}
              selected={fate.mode}
              label={(k) => (k === 'hybrid' ? '命运偏折' : '纯现实推演')}
              choose={(nextMode) => update({ fateDiceConfig: { ...fate, mode: nextMode } })}
            />
            {fate.mode === 'hybrid' && (
              <>
                <Choice
                  name="命运强度"
                  id="fate"
                  values={Object.keys(FATE_INTENSITY_META) as FateIntensity[]}
                  selected={fate.intensity}
                  label={(k) => FATE_INTENSITY_META[k].title}
                  choose={(intensity) => update({ fateDiceConfig: { ...fate, intensity } })}
                />
                <div className="st-row" style={{ alignItems: 'center', gap: 10 }}>
                  <span className="ub-muted" style={{ whiteSpace: 'nowrap' }}>
                    气运值 <strong data-testid="fate-fortune-val">{fate.fortune}</strong> / 10
                  </span>
                  <button
                    type="button"
                    className="ub-mini-btn"
                    aria-label="降低气运"
                    data-testid="btn-fate-fortune-dec"
                    disabled={fate.fortune <= 1}
                    onClick={() =>
                      update({ fateDiceConfig: { ...fate, fortune: Math.max(1, fate.fortune - 1) } })
                    }
                  >
                    −
                  </button>
                  <input
                    type="range"
                    className="ub-rd-range st-grow"
                    min={1}
                    max={10}
                    step={1}
                    aria-label="气运值"
                    data-testid="range-fate-fortune"
                    value={fate.fortune}
                    onChange={(e) =>
                      update({ fateDiceConfig: { ...fate, fortune: Number(e.target.value) } })
                    }
                  />
                  <button
                    type="button"
                    className="ub-mini-btn"
                    aria-label="提高气运"
                    data-testid="btn-fate-fortune-inc"
                    disabled={fate.fortune >= 10}
                    onClick={() =>
                      update({ fateDiceConfig: { ...fate, fortune: Math.min(10, fate.fortune + 1) } })
                    }
                  >
                    +
                  </button>
                </div>
                <p className="ub-muted">{FATE_INTENSITY_META[fate.intensity].detail}</p>
                {onPreviewFateDice && (
                  <div className="st-row">
                    <button
                      type="button"
                      className="ub-btn"
                      data-testid="btn-preview-fate-dice"
                      onClick={onPreviewFateDice}
                    >
                      试掷无相因果骰
                    </button>
                  </div>
                )}
              </>
            )}
            {fate.mode === 'aiRealismOnly' && (
              <p className="ub-muted">仅依据场景逻辑、人物实力与已知信息推演，不引入随机偏折。</p>
            )}
          </div>
        )}
        {last && (
          <section className="st-pref-result" data-testid="fate-last-result">
            <h4>
              上次判定
              {last.mode === 'hybrid' &&
                FATE_INTENSITY_META[last.intensity] &&
                '　' + FATE_INTENSITY_META[last.intensity].title}
            </h4>
            <strong>{last.badgeText}</strong>
            <p>
              {last.mode === 'aiRealismOnly'
                ? '按场景逻辑、人物实力与已知信息推演行动结果，不加入随机偏折。'
                : (FATE_QUADRANT_META[last.quadrant]?.narrativeGuidance ?? last.promptGuidance)}
            </p>
            {last.wonderOffered && <p>如果场景允许，这一幕还可能埋下一处伏笔或罕见契机。</p>}
          </section>
        )}
        <Toggle
          id="canon-recall"
          label="原著防剧透召回"
          checked={s.enableCanonRecall !== false}
          onChange={(enableCanonRecall) => update({ enableCanonRecall })}
        />
        <Toggle
          id="memory-ledger"
          label="分支连续记忆"
          checked={s.enableMemoryLedger !== false}
          onChange={(enableMemoryLedger) => update({ enableMemoryLedger })}
        />
        <Toggle
          id="cast"
          label="带入人物档案与主讲"
          checked={s.enableCast !== false}
          onChange={(enableCast) => update({ enableCast })}
        />
      </fieldset>
      <WriteError message={error} />
    </fieldset>
  );
}

function DeleteAction({
  kind,
  name,
  disabled,
  remove,
}: {
  kind: 'var' | 'databank';
  name: string;
  disabled: boolean;
  remove: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const target = (kind === 'var' ? '变量' : '资料') + '「' + name + '」';
  return (
    <div
      className="st-pref-actions"
      role="group"
      aria-label={'删除' + target}
      data-confirming={confirming}
    >
      <button
        type="button"
        className={confirming ? 'st-text' : 'st-text st-pref-delete'}
        disabled={disabled}
        aria-label={(confirming ? '取消删除' : '删除') + target}
        aria-expanded={confirming}
        data-testid={(confirming ? 'btn-cancel-delete-' : 'btn-delete-') + kind}
        onClick={() => setConfirming(!confirming)}
      >
        {confirming ? '取消' : '删除'}
      </button>
      {confirming && (
        <button
          type="button"
          className="ub-btn st-pref-delete"
          disabled={disabled}
          aria-label={'确认删除' + target}
          data-testid={'btn-confirm-delete-' + kind}
          onClick={remove}
        >
          确认删除
        </button>
      )}
    </div>
  );
}

function BankEntry({
  doc,
  disabled,
  toggle,
  retry,
  remove,
}: {
  doc: DataBankDocument;
  disabled: boolean;
  toggle: () => void;
  retry: () => void;
  remove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const firstBreak = doc.content.indexOf('\n');
  return (
    <article className="st-pref-document" data-testid="databank-item">
      <div className="st-pref-heading">
        <strong>
          {doc.title}{' '}
          <small className="ub-muted">{doc.scope === 'session' ? '· 仅本局' : '· 全局'}</small>
        </strong>
        <label className="st-toggle">
          {doc.unavailable ? '暂不可用' : doc.enabled ? '已启用' : '已停用'}
          <input
            type="checkbox"
            data-testid="toggle-databank"
            aria-label={'续写时使用「' + doc.title + '」'}
            checked={doc.enabled}
            disabled={disabled || doc.unavailable}
            onChange={toggle}
          />
        </label>
      </div>
      <p
        id={contentId}
        className="st-pref-excerpt"
        data-expanded={expanded}
        data-testid="databank-content"
      >
        {doc.unavailable ? '未能读取本机正文，已暂停召回。请检查文件后重试。'
          : expanded || firstBreak < 1 ? doc.content : doc.content.slice(0, firstBreak)}
      </p>
      <div className="st-pref-actions">
        <span className="st-pref-meta">{doc.scope === 'global' ? '各局共用' : '仅限本局'}</span>
        {doc.unavailable ? (
          <button type="button" className="st-text" data-testid="btn-reread-databank"
            disabled={disabled} onClick={retry}>重新读取</button>
        ) : <button
          type="button"
          className="st-text"
          data-testid="btn-expand-databank"
          aria-expanded={expanded}
          aria-controls={contentId}
          aria-label={(expanded ? '收起全文' : '查看全文') + '「' + doc.title + '」'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起全文' : '查看全文'}
          <Icon name="down" size={15} />
        </button>}
        <DeleteAction kind="databank" name={doc.title} disabled={disabled} remove={remove} />
      </div>
    </article>
  );
}

export function StageBank({
  s,
  app,
  docs,
  refresh,
  onDirtyChange,
}: {
  s: TheaterSession;
  app: TheaterViewProps;
  docs: DataBankDocument[];
  refresh: () => Promise<void>;
  onDirtyChange: DirtyChange;
}) {
  const { dataBankStore, workspace, onReloadWorkspace, onReloadWorldBooks } = app;
  const visible = docs.filter((d) => d.scope === 'global' || d.sessionId === s.id);
  const { busy, error, run, clearError } = usePanelWrite();
  const [distillNotice, setDistillNotice] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<'global' | 'session'>('global');
  const [reloadPending, setReloadPending] = useState<'bank' | 'worldBook'>();
  const locked = busy || !!reloadPending;
  const dirty = !!(title || content);
  const canon = s.canon;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useDraftGuard(dirty, onDirtyChange);

  function clearDraft() {
    setTitle('');
    setContent('');
    clearError();
  }

  // A failed read after a successful write must never replay the write.
  async function reload(kind: 'bank' | 'worldBook') {
    try {
      if (kind === 'bank') await refresh();
      else if (onReloadWorldBooks) await onReloadWorldBooks();
      else await onReloadWorkspace();
      setReloadPending(undefined);
    } catch {
      setReloadPending(kind);
    }
  }

  function add() {
    if (locked || !title.trim() || !content.trim()) return;
    void run('保存资料', async () => {
      await dataBankStore.saveDocument({
        ...createDataBankDocument(),
        title: title.trim(),
        content,
        scope,
        sessionId: scope === 'session' ? s.id : undefined,
      });
      clearDraft();
      await reload('bank');
    });
  }

  function distill() {
    if (!canon || locked) return;
    setDistillNotice('');
    void run('蒸馏原著世界书', async () => {
      let wb;
      try {
        wb = await readCanon({ id: canon.bookId }, app.bookStore, canon);
      } catch (reason) {
        if (active.current) setDistillNotice(
          reason instanceof Error && /^[\u4e00-\u9fff]/.test(reason.message)
            ? reason.message : '未能读取原书。请先在书架检查本机文件。',
        );
        return;
      }
      // A closed sheet or a different session cancels a pending extraction.
      if (!active.current) return;
      await workspace.saveWorldBook(wb);
      setDistillNotice(
        '已保存世界书「' + wb.name + '」，共 ' + wb.entries.length + ' 条。' +
        String(wb.raw.distillScope) + '。' +
        (usesWorldBook(s, wb) ? '本局已启用。' : '可在本局设置中选用。'),
      );
      await reload('worldBook');
    });
  }

  return (
    <div className="st-stack st-pref" data-testid="data-bank-section">
      <div className="st-pref-fields">
        <label>
          资料标题
          <input
            className="ub-input"
            data-testid="input-databank-title"
            placeholder="如「渡口旧录」"
            value={title}
            readOnly={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          正文
          <textarea
            className="ub-textarea"
            data-testid="input-databank-content"
            placeholder="写下背景设定，或粘贴参考摘录"
            rows={3}
            value={content}
            readOnly={busy}
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
        <Choice
          name="资料作用范围"
          id="databank-scope"
          values={['global', 'session'] as const}
          selected={scope}
          label={(k) => (k === 'global' ? '全局共用' : '仅限本局')}
          choose={setScope}
        />
        <div className="st-pref-actions">
          <span className="st-pref-meta">
            {scope === 'session' ? '仅在当前这局故事生效。' : '新资料各局共用，续写时按话题在本机检索。'}
          </span>
          {dirty && (
            <button
              type="button"
              className="st-text"
              data-testid="btn-cancel-databank"
              disabled={busy}
              onClick={clearDraft}
            >
              放弃
            </button>
          )}
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-add-databank"
            disabled={locked || !title.trim() || !content.trim()}
            onClick={add}
          >
            <Icon name="plus" size={16} />
            收入资料库
          </button>
        </div>
      </div>
      <WriteError message={error} />
      {reloadPending && (
        <div className="st-pref-actions" role="alert">
          <span className="st-pref-meta">
            已写入本机，{reloadPending === 'bank' ? '资料' : '世界书'}列表未能更新。
          </span>
          <button
            type="button"
            className="st-text"
            disabled={busy}
            data-testid="btn-reload-databank"
            onClick={() => void run('重新读取', () => reload(reloadPending))}
          >
            重新读取
          </button>
        </div>
      )}
      {visible.length > 0 && (
        <div className="st-pref-list">
          <h4>已收录 {visible.length} 份</h4>
          {visible.map((doc) => (
            <BankEntry
              key={doc.id}
              doc={doc}
              disabled={locked}
              retry={() => void run('重新读取资料', refresh)}
              toggle={() =>
                void run(doc.enabled ? '停用资料' : '启用资料', async () => {
                  await dataBankStore.saveDocument({ ...doc, enabled: !doc.enabled });
                  await reload('bank');
                })
              }
              remove={() =>
                void run('删除资料', async () => {
                  await dataBankStore.deleteDocument(doc.id);
                  await reload('bank');
                })
              }
            />
          ))}
        </div>
      )}
      {canon && (
        <section className="st-pref-source">
          <h4>
            <Icon name="memory" size={17} />《{canon.bookTitle}》
          </h4>
          <p className="ub-muted">
            本局从「{canon.chapterTitle}」切入。提炼范围以本局切入点和书架进度中较早的位置为准。
            {!canon.readAnchor && '未记录本章段落位置，仅取之前的完整章节。'}
          </p>
          <button
            type="button"
            className="st-text"
            data-testid="btn-distill-canon-wb"
            disabled={locked}
            onClick={distill}
          >
            <Icon name="spark" size={17} />
            一键蒸馏原著世界书
          </button>
          {distillNotice && (
            <p role="status" data-testid="distill-wb-notice">
              {distillNotice}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

export function StageVars({
  activeSession,
  onSaveSession,
  onDirtyChange,
}: {
  activeSession: TheaterSession;
  onSaveSession: TheaterViewProps['onSaveSession'];
  onDirtyChange: DirtyChange;
}) {
  const vars = activeSession.localVars;
  const entries = Object.entries(vars);
  const { busy, error, run, clearError } = usePanelWrite();
  const [editing, setEditing] = useState<{ key: string; value: string }>();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [pendingLoad, setPendingLoad] = useState<{ k: string; v: string } | null>(null);
  const valueField = useRef<HTMLTextAreaElement>(null);
  const dirty = editing ? key !== editing.key || value !== editing.value : !!(key || value);
  const name = editing?.key === key ? key : key.trim();
  const duplicate = editing?.key !== name && Object.prototype.hasOwnProperty.call(vars, name);
  const changed = editing && vars[editing.key] !== editing.value;
  const canSave = dirty && !!name && !duplicate && !changed && !busy;
  useDraftGuard(dirty, onDirtyChange);

  function reset() {
    setEditing(undefined);
    setPendingLoad(null);
    setKey('');
    setValue('');
    clearError();
  }

  function applyEdit(k: string, v: string) {
    setPendingLoad(null);
    setEditing({ key: k, value: v });
    setKey(k);
    setValue(v);
    clearError();
    valueField.current?.focus();
  }

  function edit(k: string, v: string) {
    if (editing?.key !== k || changed) {
      if (dirty) {
        setPendingLoad({ k, v });
        return;
      }
      applyEdit(k, v);
    } else {
      valueField.current?.focus();
    }
  }

  function save() {
    if (!canSave) return;
    void run('保存变量', async () => {
      const next = { ...vars, [name]: value };
      if (editing && editing.key !== name) delete next[editing.key];
      await onSaveSession(withEditedVariables(activeSession, next, editing ? [editing.key, name] : [name]));
      reset();
    });
  }

  function remove(k: string) {
    void run('删除变量', async () => {
      const next = { ...vars };
      delete next[k];
      await onSaveSession(withEditedVariables(activeSession, next, [k]));
      if (editing?.key === k) reset();
    });
  }

  return (
    <div className="st-stack st-pref" data-testid="session-vars-section">
      {pendingLoad && (
        <div className="st-notice" role="alertdialog" aria-label="确认放弃未保存的变量输入">
          <p>当前修改尚未保存，放弃输入并载入变量「{pendingLoad.k}」？</p>
          <div className="st-row">
            <button type="button" className="ub-btn ub-btn-ghost" onClick={() => setPendingLoad(null)}>
              继续编辑
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              onClick={() => applyEdit(pendingLoad.k, pendingLoad.v)}
            >
              放弃并载入
            </button>
          </div>
        </div>
      )}
      <div className="st-pref-fields">
        <div className="st-pref-pair">
          <label>
            变量名
            <input
              className="ub-input"
              data-testid="input-var-key"
              placeholder="如「天气」"
              autoCapitalize="off"
              spellCheck={false}
              readOnly={busy}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <label>
            变量值
            <textarea
              ref={valueField}
              rows={1}
              className="ub-textarea"
              data-testid="input-var-val"
              placeholder="如「夜雨」"
              readOnly={busy}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
        </div>
        {duplicate && (
          <p className="st-pref-error" role="alert">
            这个名字已经使用。请换一个名字，或点选下方变量进行编辑。
          </p>
        )}
        {changed && (
          <p className="st-pref-error" role="alert">
            原值已变更。请复制当前输入，重新载入变量后再修改。
          </p>
        )}
        <WriteError message={error} />
        <div className="st-pref-actions">
          <span className="st-pref-meta">
            {editing ? '编辑「' + editing.key + '」' : '仅在本局中生效。'}
          </span>
          {(editing || dirty) && (
            <button
              type="button"
              className="st-text"
              data-testid="btn-cancel-edit-var"
              disabled={busy}
              onClick={reset}
            >
              取消
            </button>
          )}
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-add-var"
            disabled={!canSave}
            onClick={save}
          >
            {!editing && <Icon name="plus" size={16} />}
            {editing ? '保存修改' : '添加变量'}
          </button>
        </div>
      </div>
      {entries.length > 0 && (
        <div className="st-pref-list">
          <h4>已保存 {entries.length} 项</h4>
          {entries.map(([k, v]) => (
            <div key={k} className="st-pref-var">
              <button
                type="button"
                className="st-text st-pref-edit"
                data-testid="btn-edit-var"
                aria-pressed={editing?.key === k}
                disabled={busy}
                onClick={() => edit(k, v)}
              >
                <span data-testid="session-var-pill">
                  <strong>{k}</strong>
                  <span className="st-pref-equals">=</span>
                  {v}
                </span>
                <span>{editing?.key === k ? '编辑中' : '编辑'}</span>
              </button>
              <DeleteAction
                kind="var"
                name={k}
                disabled={busy || (editing?.key === k && dirty)}
                remove={() => remove(k)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
