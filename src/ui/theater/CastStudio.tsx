import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  APPEARANCE_FIELDS,
  APPEARANCE_LABELS,
  LIFE_STATUS_LABELS,
  PRESENCE_LABELS,
  addCastRelationship,
  canSpeak,
  commitCastDossier,
  createCastDossier,
  deleteCastDossier,
  isAppearanceLocked,
  relationshipName,
  removeCastRelationship,
  updateCastAppearance,
  type CastDossier,
  type CastLifeStatus,
  type CastPresence,
  type CastRelationship,
} from '@core/theater/castDossier.js';
import { PeopleReview } from './PeopleReview.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import './castStudio.css';

export type GetPortrait = (filePath: string) => Promise<string | null>;

interface CastStudioProps {
  suggest?: boolean;
  session: TheaterSession;
  save: (s: TheaterSession) => Promise<void>;
  editId?: string;
  onPortrait: (castId: string) => void;
  getPortrait: GetPortrait;
  onDirtyChange?: (dirty: boolean) => void;
}

const strokes = {
  lock: 'M6 10h12a2 2 0 0 1 2 2v8H4v-8a2 2 0 0 1 2-2ZM7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14v2.5',
  unlock: 'M6 10h12a2 2 0 0 1 2 2v8H4v-8a2 2 0 0 1 2-2ZM7.5 10V7a4.5 4.5 0 0 1 9 0M12 14v2.5',

  edit: 'M4 20l4-.75L21 6l-3-3L4.75 16 4 20ZM15 6l3 3M12 20h9',
  search: 'M17 10.5A6.5 6.5 0 1 1 4 10.5a6.5 6.5 0 1 1 13 0Zm-2 4.5 6 6',

  flip: 'M8 4h8v16H8zM5 7c-5 2-4 8 0 9m-4 0h4v-4m14 5c5-2 4-8 0-9m4 0h-4v4',
  voice:
    'M9 13h6M6 9h12M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
};

export function CastIcon({ name, size = 18 }: { name: keyof typeof strokes; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={strokes[name]} />
    </svg>
  );
}

/** Only the explicitly adopted photo belongs on the card. A late file read cannot replace a new identity. */
export function CastEmblem({
  person,
  getPortrait,
  testId,
}: {
  person: CastDossier;
  getPortrait: GetPortrait;
  testId?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const filePath = person.portraitFilePath;
  const [photo, setPhoto] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!filePath) return;
    let live = true,
      visible = true;
    const read = () =>
      void getPortrait(filePath)
        .then((url) => {
          if (live && visible && url) setPhoto({ path: filePath, url });
        })
        .catch(() => {
          if (live) setPhoto(null);
        });
    const target = ref.current;
    let watcher: IntersectionObserver | undefined;
    if (target && typeof IntersectionObserver !== 'undefined') {
      watcher = new IntersectionObserver(
        (entries) => {
          if (!live) return;
          visible = entries.some((entry) => entry.isIntersecting);
          if (visible) read();
          else setPhoto(null);
        },
        { rootMargin: '120px' },
      );
      watcher.observe(target);
    } else read();
    return () => {
      live = false;
      watcher?.disconnect();
    };
  }, [filePath, getPortrait]);
  const first = (person.name.trim() || '？').codePointAt(0)!;
  return (
    <span ref={ref} className="ub-cast-emblem" data-tint={first % 4}>
      {photo && photo.path === filePath ? (
        <img
          alt={person.name + '的定妆照'}
          data-testid={testId}
          src={photo.url}
          onError={() => setPhoto(null)}
        />
      ) : (
        <>
          <svg
            className="ub-cast-seal"
            viewBox="0 0 120 120"
            fill="none"
            stroke="currentColor"
            strokeWidth=".7"
            aria-hidden="true"
          >
            <circle cx="60" cy="60" r="47" strokeDasharray="1 3" />
            <circle cx="60" cy="60" r="41" />
            <path d="M60 1 66 14 60 25 54 14ZM60 119 66 106 60 95 54 106ZM1 60 14 54 25 60 14 66ZM119 60 106 54 95 60 106 66Z" />
            <path d="M19 19Q60 3 101 19Q117 60 101 101Q60 117 19 101Q3 60 19 19Z" opacity=".5" />
          </svg>
          <span aria-hidden="true">{String.fromCodePoint(first)}</span>
        </>
      )}
    </span>
  );
}

const tabs = { identity: '身份', character: '心性', appearance: '外貌', relationships: '关系' };
type Tab = keyof typeof tabs;
type RelationDraft = Omit<CastRelationship, 'id'> & { id?: string };
const editingRelationship = (rel: RelationDraft) =>
  !!(rel.id || rel.targetName || rel.targetCastId || rel.label || rel.note || rel.trust);
const blankRelation = (): RelationDraft => ({
  targetName: '',
  targetCastId: '',
  label: '',
  note: '',
  trust: '',
});

function Roster({
  session,
  onEdit,
  onPortrait,
  getPortrait,
  query,
  setQuery,
}: {
  session: TheaterSession;
  onEdit: (p?: CastDossier) => void;
  onPortrait: (id: string) => void;
  getPortrait: GetPortrait;
  query: string;
  setQuery: (query: string) => void;
}) {
  const cast = session.castDossiers ?? [];
  const castEnabled = !session.pureTavernMode && session.enableCast !== false;
  const visible = cast.filter((p) =>
    [p.name, p.roleTag, ...p.aliases].some((s) =>
      s.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  return (
    <>
      <div className="ub-cast-heading">
        <span>
          本局 {cast.length} 人{' '}
          {castEnabled && (
            <span className="ub-cast-count">可接戏 {cast.filter(canSpeak).length} 人</span>
          )}
        </span>
        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-new-cast"
          onClick={() => onEdit()}
        >
          <Icon name="plus" size={16} />
          新建人物
        </button>
      </div>
      {!castEnabled && (
        <p className="ub-cast-hint">
          {session.pureTavernMode ? '纯酒馆模式下可整理人物。' : '本局已关闭人物增强。'}
          档案不会附入续写，点名接戏已暂停。
        </p>
      )}
      {!cast.length ? (
        <div className="ub-cast-empty">
          <svg
            viewBox="0 0 96 72"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            aria-hidden="true"
            width="96"
            height="72"
          >
            <rect x="26" y="8" width="44" height="56" rx="6" />
            <path d="M35 8v56" opacity="0.35" />
            <circle cx="51" cy="30" r="8" />
            <path d="M38 51c3-8 23-8 26 0" />
            <path d="M58 8v11l2.5-2 2.5 2V8" fill="var(--ub-seal-accent)" stroke="none" />
          </svg>
          <strong>谁会走进这一幕？</strong>
          <p>写下名字就能入册。其他设定可以随故事慢慢补全。</p>
        </div>
      ) : (
        <>
          <label className="ub-cast-search">
            <CastIcon name="search" />
            <input
              type="search"
              value={query}
              placeholder="搜索名字、别名或身份"
              aria-label="搜索本局人物"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="ub-cast-roster">
            {visible.map((p) => {
              const speaking = castEnabled && p.id === session.activeSpeakerCastId && canSpeak(p);
              const lockCount = APPEARANCE_FIELDS.filter((key) =>
                isAppearanceLocked(p.appearance, key),
              ).length;
              return (
                <article
                  key={p.id}
                  className="ub-cast-entry"
                  data-testid="cast-dossier-item"
                  data-speaker={speaking}
                >
                  <button
                    type="button"
                    className="ub-cast-profile"
                    aria-label={'编辑' + p.name + '的档案'}
                    data-testid="btn-edit-cast"
                    onClick={() => onEdit(p)}
                  >
                    <CastEmblem person={p} getPortrait={getPortrait} testId="cast-portrait-img" />
                    <span className="ub-cast-summary">
                      <span className="ub-cast-name">{p.name}</span>
                      <span className="ub-cast-role">
                        {p.roleTag || p.aliases.join(' / ') || '身份待补'}
                      </span>
                      <span className="ub-cast-stamp" data-present={canSpeak(p)}>
                        {speaking
                          ? '主讲'
                          : p.lifeStatus === 'deceased'
                            ? '已离世'
                            : PRESENCE_LABELS[p.presence]}
                      </span>
                    </span>
                    <Icon name="next" size={16} />
                  </button>
                  <div className="ub-cast-footnote">
                    <span>
                      <CastIcon name={lockCount ? 'lock' : 'unlock'} size={14} />
                      {lockCount ? '已锁 ' + lockCount + ' 项' : '未锁外貌'}
                    </span>
                    <span>{p.relationships.length} 条关系</span>
                    <button
                      type="button"
                      data-testid="btn-cast-portrait"
                      aria-label={p.name + '的定妆室'}
                      onClick={() => onPortrait(p.id)}
                    >
                      <Icon name="cinema" size={16} />
                      定妆照
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {!visible.length && (
            <p className="ub-cast-hint">没找到匹配的人物。换个名字或身份试试。</p>
          )}
        </>
      )}
    </>
  );
}

interface FieldsProps {
  person: CastDossier;
  update: (next: CastDossier) => void;
}

function IdentityFields({ person, update }: FieldsProps) {
  return (
    <div className="ub-cast-fields">
      <label>
        角色名
        <input
          className="ub-input"
          data-testid="input-cast-name"
          value={person.name}
          onChange={(e) => update({ ...person, name: e.target.value })}
          placeholder="如何称呼？"
          required
        />
      </label>
      <label>
        身份标签
        <input
          className="ub-input"
          data-testid="input-cast-role"
          value={person.roleTag}
          onChange={(e) => update({ ...person, roleTag: e.target.value })}
          placeholder="身份或职业"
        />
      </label>
      <label>
        出场状态
        <select
          className="ub-select"
          data-testid="select-cast-presence"
          value={person.presence}
          onChange={(e) => update({ ...person, presence: e.target.value as CastPresence })}
        >
          {(Object.keys(PRESENCE_LABELS) as CastPresence[]).map((key) => (
            <option key={key} value={key}>
              {PRESENCE_LABELS[key]}
            </option>
          ))}
        </select>
      </label>
      <label>
        生命状态
        <select
          className="ub-select"
          data-testid="select-cast-life"
          value={person.lifeStatus}
          onChange={(e) => update({ ...person, lifeStatus: e.target.value as CastLifeStatus })}
        >
          {(Object.keys(LIFE_STATUS_LABELS) as CastLifeStatus[]).map((key) => (
            <option key={key} value={key}>
              {LIFE_STATUS_LABELS[key]}
            </option>
          ))}
        </select>
      </label>
      <label className="ub-cast-full">
        别名
        <input
          className="ub-input"
          data-testid="input-cast-aliases"
          value={person.aliases.join('、')}
          onChange={(e) => update({ ...person, aliases: e.target.value.split('、') })}
          placeholder="多个称呼用顿号分隔"
        />
      </label>
      <label className="ub-cast-full">
        人物背景
        <textarea
          className="ub-textarea"
          data-testid="input-cast-bio"
          value={person.bio}
          onChange={(e) => update({ ...person, bio: e.target.value })}
          rows={2}
          placeholder="已揭晓的来历和过往经历"
        />
      </label>
    </div>
  );
}

function CharacterFields({ person, update }: FieldsProps) {
  return (
    <div className="ub-cast-fields">
      <label>
        性格
        <textarea
          className="ub-textarea"
          data-testid="input-cast-personality"
          rows={2}
          value={person.personality ?? ''}
          onChange={(e) => update({ ...person, personality: e.target.value })}
          placeholder="遇事的反应"
        />
      </label>
      <label>
        说话口吻
        <textarea
          className="ub-textarea"
          data-testid="input-cast-voice"
          rows={2}
          value={person.speakingStyle ?? ''}
          onChange={(e) => update({ ...person, speakingStyle: e.target.value })}
          placeholder="措辞与语气"
        />
      </label>
      <label className="ub-cast-full">
        立场与目标
        <textarea
          className="ub-textarea"
          data-testid="input-cast-goal"
          rows={2}
          value={person.goal ?? ''}
          onChange={(e) => update({ ...person, goal: e.target.value })}
          placeholder="想争取什么？又愿意为谁让步？"
        />
      </label>
      <label className="ub-cast-full">
        已知事实
        <textarea
          className="ub-textarea"
          data-testid="input-cast-facts"
          rows={2}
          value={person.knownFacts.join('\n')}
          onChange={(e) => update({ ...person, knownFacts: e.target.value.split('\n') })}
          placeholder="本人已确认的事，每行一条"
        />
      </label>
      <label className="ub-cast-full">
        知情边界
        <textarea
          className="ub-textarea"
          data-testid="input-cast-knowledge"
          rows={2}
          value={person.knowledgeBoundary ?? ''}
          onChange={(e) => update({ ...person, knowledgeBoundary: e.target.value })}
          placeholder="只听过哪些传闻？哪些事仍不知情？"
        />
      </label>
    </div>
  );
}

function AppearanceFields({ person, update }: FieldsProps) {
  const appearance = person.appearance;
  const count = APPEARANCE_FIELDS.filter((key) => isAppearanceLocked(appearance, key)).length;
  const all = count === APPEARANCE_FIELDS.length;
  return (
    <>
      <div className="ub-cast-locks">
        <span>
          外貌防 OOC{' '}
          <strong>
            {count} / {APPEARANCE_FIELDS.length}
          </strong>
        </span>
        <button
          type="button"
          data-testid="btn-toggle-cast-lock"
          className="ub-btn ub-btn-ghost"
          onClick={() => {
            tactile.toggle(!all);
            update(updateCastAppearance(person, { locked: !all }, true));
          }}
        >
          <CastIcon name={all ? 'unlock' : 'lock'} size={16} />
          {all ? '全部解锁' : '全部锁定'}
        </button>
      </div>
      <div className="ub-cast-fields">
        {APPEARANCE_FIELDS.map((field) => {
          const locked = isAppearanceLocked(appearance, field);
          const label = APPEARANCE_LABELS[field];
          return (
            <div key={field} className="ub-cast-attribute">
              <label>
                {label}
                <input
                  className="ub-input"
                  data-testid={'input-cast-' + field}
                  value={appearance[field]}
                  placeholder="按原文填写"
                  onChange={(e) =>
                    update({ ...person, appearance: { ...appearance, [field]: e.target.value } })
                  }
                />
              </label>
              <button
                type="button"
                aria-label={(locked ? '解锁' : '锁定') + label}
                aria-pressed={locked}
                data-testid={'cast-lock-' + field}
                onClick={() => {
                  tactile.toggle(!locked);
                  update(updateCastAppearance(person, { fieldLocks: { [field]: !locked } }, true));
                }}
              >
                <CastIcon name={locked ? 'lock' : 'unlock'} />
              </button>
            </div>
          );
        })}
      </div>
      <p className="ub-cast-hint">锁定后仅可手动修改，空白也会保留。</p>
    </>
  );
}

interface RelationshipProps extends FieldsProps {
  cast: CastDossier[];
  relation: RelationDraft | null;
  setRelation: (value: RelationDraft | null) => void;
}

function RelationshipFields({
  person,
  update,
  cast,
  relation: pending,
  setRelation,
}: RelationshipProps) {
  const incoming = cast.flatMap((other) =>
    other.relationships
      .filter((r) => r.targetCastId === person.id)
      .map((link) => ({ other, link })),
  );
  const hasRelations = person.relationships.length > 0 || incoming.length > 0;
  const showList = !pending && hasRelations;
  const selectTarget = useRef<HTMLSelectElement>(null);
  const focusForm = useRef(false);
  const open = (value: RelationDraft) => {
    focusForm.current = true;
    setRelation(value);
  };
  useLayoutEffect(() => {
    if (focusForm.current) selectTarget.current?.focus();
    focusForm.current = false;
  }, [showList]);
  if (showList) {
    return (
      <>
        <div className="ub-cast-rel-heading">
          <strong>
            人物关系
            <span className="ub-cast-count">
              {person.relationships.length + incoming.length} 条
            </span>
          </strong>
          <button
            type="button"
            className="ub-btn ub-btn-ghost"
            data-testid="btn-new-rel"
            onClick={() => open(blankRelation())}
          >
            <Icon name="plus" size={16} /> 新增关系
          </button>
        </div>
        <div className="ub-cast-edges">
          {person.relationships.map((rel) => (
            <div key={rel.id} className="ub-cast-edge" data-testid="cast-relationship">
              <div>
                <div className="ub-cast-link">
                  <strong>{person.name || '此人'}</strong>
                  <span>{rel.label}</span>
                  <Icon name="next" size={13} />
                  <strong>{relationshipName(rel, cast)}</strong>
                </div>
                {rel.trust && <p>信任程度　{rel.trust}</p>}
                {rel.note && <p>{rel.note}</p>}
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-edit-rel"
                onClick={() => open({ ...rel })}
              >
                编辑
              </button>
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-remove-rel"
                onClick={() => update(removeCastRelationship(person, rel.id))}
              >
                移除
              </button>
            </div>
          ))}
        </div>
        {incoming.length > 0 && (
          <details className="ub-cast-referrals" open={!person.relationships.length}>
            <summary>其他档案里的关系（{incoming.length}）</summary>
            {incoming.map(({ other, link }) => (
              <p key={other.id + '/' + link.id}>
                {other.name} → {person.name} · {link.label}
              </p>
            ))}
          </details>
        )}
        <p className="ub-cast-hint">关系变更会在保存人物时写入档案。</p>
      </>
    );
  }

  const relation = pending ?? blankRelation();
  const target = cast.find((p) => p.id === relation.targetCastId);
  const cancel = () => setRelation(null);
  const save = () => {
    const next = addCastRelationship(
      person,
      { ...relation, targetName: target?.name ?? relation.targetName },
      relation.id,
    );
    if (next === person) return;
    update(next);
    cancel();
  };
  const allowSubmit = (target?.name || relation.targetName.trim()) && relation.label.trim();
  return (
    <div data-testid="cast-relation-form">
      {hasRelations && <strong>{relation.id ? '编辑关系' : '新增关系'}</strong>}
      <p className="ub-cast-hint">关系从本人出发。选用本局人物，姓名会随档案更新。</p>
      <div className="ub-cast-fields">
        <label>
          关系对象
          <select
            ref={selectTarget}
            className="ub-select"
            data-testid="select-rel-target"
            value={target?.id ?? ''}
            onChange={(e) => setRelation({ ...relation, targetCastId: e.target.value })}
          >
            <option value="">手写名字</option>
            {cast
              .filter((p) => p.id !== person.id)
              .map((p, idx) => (
                <option value={p.id} key={p.id}>
                  {idx + 1} · {p.name}
                  {p.roleTag ? ' · ' + p.roleTag : ''}
                </option>
              ))}
          </select>
        </label>
        {!target && (
          <label>
            对象姓名
            <input
              className="ub-input"
              value={relation.targetName}
              data-testid="input-rel-target"
              onChange={(e) => setRelation({ ...relation, targetName: e.target.value })}
              placeholder="尚未入册的人物"
            />
          </label>
        )}
        <label>
          关系标签
          <input
            className="ub-input"
            value={relation.label}
            data-testid="input-rel-label"
            onChange={(e) => setRelation({ ...relation, label: e.target.value })}
            placeholder="例如，旧友"
          />
        </label>
        <label className={target ? 'ub-cast-full' : ''}>
          信任程度
          <input
            className="ub-input"
            value={relation.trust ?? ''}
            data-testid="input-rel-trust"
            onChange={(e) => setRelation({ ...relation, trust: e.target.value })}
            placeholder="可留空"
          />
        </label>
        <label className="ub-cast-full">
          关系说明
          <textarea
            className="ub-textarea"
            rows={2}
            value={relation.note}
            data-testid="input-rel-note"
            onChange={(e) => setRelation({ ...relation, note: e.target.value })}
            placeholder="两人之间发生过什么？"
          />
        </label>
      </div>
      <div className="ub-cast-rel-actions">
        {(hasRelations || editingRelationship(relation)) && (
          <button
            type="button"
            className="ub-btn ub-btn-ghost"
            data-testid="btn-cancel-rel"
            onClick={cancel}
          >
            取消
          </button>
        )}
        <button
          type="button"
          className="ub-btn"
          data-testid="btn-add-rel"
          disabled={!allowSubmit}
          onClick={save}
        >
          {relation.id ? '更新关系' : '登记关系'}
        </button>
      </div>
    </div>
  );
}

interface EditorProps extends CastStudioProps {
  initial: CastDossier;
  creating: boolean;
  onDone: (saved?: CastDossier) => void;
}

function Editor({
  initial,
  creating,
  session,
  save,
  getPortrait,
  onDirtyChange,
  onDone,
}: EditorProps) {
  const [draft, update] = useState(initial);
  const [tab, setTab] = useState<Tab>('identity');
  const [relation, setRelation] = useState<RelationDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState('');
  const relationDirty = !!relation && editingRelationship(relation);
  const dirty = draft !== initial || relationDirty;
  const changeRef = useRef(onDirtyChange);
  changeRef.current = onDirtyChange;
  useLayoutEffect(() => {
    changeRef.current?.(dirty);
  }, [dirty]);
  useLayoutEffect(
    () => () => {
      changeRef.current?.(false);
    },
    [],
  );

  const submit = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setTab('identity');
      setNotice('请先填写角色名。');
      return;
    }
    if (relationDirty) {
      setTab('relationships');
      setNotice('请先' + (relation?.id ? '更新' : '登记') + '关系或取消编辑，再保存人物。');
      return;
    }
    if (
      !creating &&
      session.castDossiers?.find((c) => c.id === initial.id)?.updatedAt !== initial.updatedAt
    ) {
      setNotice('本局的人物资料有变化，请重新打开档案核对。');
      return;
    }
    setSaving(true);
    try {
      await save(commitCastDossier(session, draft));
      onDone(draft);
    } catch {
      setSaving(false);
      setNotice('档案未保存。修改仍保留在此页，请检查本机存储后重试。');
    }
  };
  const removePerson = async () => {
    if (saving || creating) return;
    setSaving(true);
    try {
      await save(deleteCastDossier(session, initial.id));
      onDone();
    } catch {
      setSaving(false);
      setConfirmRemove(false);
      setNotice('删除未完成，请检查本机存储后重试。');
    }
  };
  const props: FieldsProps = {
    person: draft,
    update: (d) => {
      update(d);
      setDiscard(false);
      setNotice('');
    },
  };
  return (
    <div className="ub-cast-editor" data-testid="cast-editor">
      <div className="ub-cast-bust">
        <CastEmblem person={draft} getPortrait={getPortrait} />
        <div>
          <strong>{draft.name.trim() || (creating ? '新建人物' : '未命名')}</strong>
          <span>
            {[
              draft.roleTag,
              PRESENCE_LABELS[draft.presence],
              draft.lifeStatus === 'deceased' ? '已离世' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      </div>
      <SlidingSegmented
        label="档案分栏"
        className="ub-cast-tabs"
        variant="default"
        value={tab}
        onChange={(nextTab) => {
          setTab(nextTab);
          setDiscard(false);
          setNotice('');
        }}
        options={(Object.keys(tabs) as Tab[]).map((key) => ({
          value: key,
          label: tabs[key],
          testId: 'cast-tab-' + key,
        }))}
      />
      <fieldset className="ub-cast-entry-fields" disabled={saving}>
        {tab === 'identity' && <IdentityFields {...props} />}
        {tab === 'character' && <CharacterFields {...props} />}
        {tab === 'appearance' && <AppearanceFields {...props} />}
        {tab === 'relationships' && (
          <RelationshipFields
            {...props}
            cast={session.castDossiers ?? []}
            relation={relation}
            setRelation={(r) => {
              setRelation(r);
              setNotice('');
              setDiscard(false);
            }}
          />
        )}
      </fieldset>
      <div className="ub-cast-save">
        {notice && <p role="alert">{notice}</p>}
        {confirmRemove ? (
          <>
            <span>确认删除「{initial.name}」？</span>
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              disabled={saving}
              onClick={() => setConfirmRemove(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="ub-btn st-danger"
              data-testid="btn-confirm-delete-cast"
              disabled={saving}
              onClick={() => void removePerson()}
            >
              {saving ? '删除中…' : '确认删除'}
            </button>
          </>
        ) : discard ? (
          <>
            <span>舍弃修改？</span>
            <button type="button" className="ub-btn ub-btn-ghost" onClick={() => onDone()}>
              舍弃
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              onClick={() => setDiscard(false)}
            >
              继续编辑
            </button>
          </>
        ) : (
          <>
            {!creating && (
              <button
                type="button"
                disabled={saving}
                className="st-text st-danger"
                data-testid="btn-delete-cast"
                style={{ marginRight: 'auto' }}
                onClick={() => {
                  setDiscard(false);
                  setConfirmRemove(true);
                }}
              >
                删除角色
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              className="ub-btn ub-btn-ghost"
              data-testid="btn-cancel-cast"
              onClick={() => (dirty ? setDiscard(true) : onDone())}
            >
              取消
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill"
              data-testid="btn-add-cast"
              disabled={saving}
              onClick={() => void submit()}
            >
              {saving ? '保存中…' : '保存人物'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** A draft stays local to its branch until one explicit save. */
export function CastStudio(props: CastStudioProps) {
  return <BranchCastStudio key={props.session.id} {...props} />;
}

function BranchCastStudio(props: CastStudioProps) {
  const { session, editId, onPortrait, getPortrait } = props;
  const [initial, setInitial] = useState<CastDossier | undefined>(() =>
    session.castDossiers?.find((p) => p.id === editId),
  );
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const studio = useRef<HTMLElement>(null);
  const rosterOffset = useRef(0);
  useLayoutEffect(() => {
    const body = studio.current?.closest('.st-sheet-body');
    if (body) body.scrollTop = initial ? 0 : rosterOffset.current;
  }, [initial]);
  const open = (person?: CastDossier) => {
    rosterOffset.current = studio.current?.closest('.st-sheet-body')?.scrollTop ?? 0;
    setCreating(!person);
    setInitial(person ?? { ...createCastDossier({ name: '', origin: 'story' }), name: '' });
  };
  return (
    <section ref={studio} data-testid="cast-dossier-section" className="ub-cast-studio">
      {!initial && props.suggest && !session.pureTavernMode && session.enableCast !== false &&
        <PeopleReview session={session} save={props.save} />}
      {initial ? (
        <Editor
          {...props}
          initial={initial}
          creating={creating}
          onDone={(saved) => {
            if (saved && query.trim()) {
              setQuery('');
              rosterOffset.current = 0;
            }
            setInitial(undefined);
          }}
        />
      ) : (
        <Roster
          query={query}
          setQuery={setQuery}
          session={session}
          onEdit={open}
          onPortrait={onPortrait}
          getPortrait={getPortrait}
        />
      )}
    </section>
  );
}
