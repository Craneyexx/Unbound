import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PromptChatMessage } from '@core/ai/client.js';
import {
  resolveFeatureProfiles,
  type FeatureModelRouting,
  type ModelProfile,
} from '@core/ai/modelProfiles.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { buildBranchFamilyTree, compareBranches } from '@core/theater/branchGraph.js';
import {
  markPendingTurnsLocallySettled,
  projectBranchMemoryState,
  recoverPendingTurnsLocally,
  validateModelMemoryPayload,
  upsertTurnMemoryRecord,
} from '@core/theater/memoryLedger.js';
import { buildSessionRecapTimeline } from '@core/theater/dataBankAndRecap.js';
import type { RequestLogStore, TheaterRequestLogEntry } from '@core/theater/requestLog.js';
import {
  chatEndpoint,
  makeRepairSnapshot,
  matchesRepair,
  parseSuggestedActions,
  suggestionMessages,
  visibleText,
  type RepairSnapshot,
} from '@core/theater/stageActions.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  inspectChatJsonlDependencies,
  type ChatJsonlDependencyReport,
  type ChatTurnMessage,
  type ImportedJsonlChat,
  parseChatJsonl,
  serializeChatJsonl,
} from '@core/tavern/chatJsonl.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { saveText } from './StageUI.js';
import { type RequestContext, useStageRequest } from './useStageRequest.js';

type Save = (s: TheaterSession) => Promise<void>;
type RecordProps = {
  session: TheaterSession;
  getDisplayText: (turn: ChatTurnMessage) => string;
  save: Save;
  context: RequestContext;
  goSettings: () => void;
};
// Preserve user-supplied names. Only abbreviate the suffix the fork command generated.
export function branchTitle(s: TheaterSession) {
  const suffix = s.forkLabel ? ' [' + s.forkLabel + ']' : '';
  if (suffix && s.title.endsWith(suffix))
    return { base: s.title.slice(0, -suffix.length), label: s.forkLabel };
  return { base: s.title, label: undefined };
}
function branchLayout(sessions: TheaterSession[], current: string) {
  const tree = buildBranchFamilyTree(sessions, current);
  const byId = new Map(sessions.map((item) => [item.id, item]));
  const positions = new Map<string, number>();
  const rails = new Map<string, { start: number; end: number; left: string }>();
  const indent = (depth: number) => 'min(' + Math.max(depth, 0) * 20 + 'px, 27%)';
  const named = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const { session: item, depth } of tree) {
    const label = branchTitle(item).label || item.title;
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    named.set(item.id, label + (count > 1 ? ' · ' + count : ''));
    const row = positions.size + 1;
    positions.set(item.id, row);
    const parent = item.parentSessionId && positions.get(item.parentSessionId);
    if (parent && parent < row && depth > 0) {
      rails.set(item.parentSessionId!, { start: parent, end: row, left: indent(depth - 1) });
    }
  }
  return { tree, byId, rails, named, indent };
}
export function Branches({
  s,
  sessions,
  activePresetId,
  dependencyWorkspace,
  save,
  select,
  create,
  remove,
}: {
  s: TheaterSession | null;
  sessions: TheaterSession[];
  activePresetId?: string;
  dependencyWorkspace?: {
    cards: ReadonlyArray<{ name: string }>;
    worldBooks: ReadonlyArray<{ name: string }>;
    presets: ReadonlyArray<{ name: string }>;
    plugins?: ReadonlyArray<{ name: string }>;
  };
  save: Save;
  select: (id: string) => void;
  create: () => void;
  remove: (id: string) => Promise<void>;
}) {
  const [diffId, setDiffId] = useState<string>();
  const [notice, setNotice] = useState('');
  const [precheck, setPrecheck] = useState<{
    imported: ImportedJsonlChat;
    report: ChatJsonlDependencyReport;
  } | null>(null);
  const [title, setTitle] = useState(s?.title || '');
  const { tree, byId, rails, named, indent } = useMemo(
    () => branchLayout(sessions, s?.id ?? ''),
    [s?.id, sessions],
  );
  const me = diffId ? byId.get(diffId) : null;
  const parent = me?.parentSessionId ? byId.get(me.parentSessionId) : null;
  const [working, setWorking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingDeleteNodeId, setPendingDeleteNodeId] = useState<string | null>(null);
  const importEpoch = useRef(0);
  useLayoutEffect(
    () => () => {
      importEpoch.current++;
      setConfirmDelete(false);
      setPendingDeleteNodeId(null);
    },
    [s?.id],
  );
  const choose = (id: string) => {
    importEpoch.current++;
    select(id);
  };
  const removeById = async (id: string) => {
    if (working) return;
    setWorking(true);
    setConfirmDelete(false);
    setPendingDeleteNodeId(null);
    importEpoch.current++;
    try {
      await remove(id);
      if (id !== s?.id) {
        setNotice('已删除该存档。');
      }
    } catch {
      setNotice('删除未完成，请检查本机存储。');
    } finally {
      setWorking(false);
    }
  };
  const rename = async () => {
    if (!s || working || !title.trim()) return;
    setWorking(true);
    try {
      await save({ ...s, title: title.trim() });
      setTitle(title.trim());
      setNotice('存档名已更新。');
    } catch {
      setNotice('改名未能保存，请检查本机空间。');
    } finally {
      setWorking(false);
    }
  };
  const diff = useMemo(() => (parent && me ? compareBranches(parent, me) : null), [parent, me]);
  const jsonl = () =>
    s ? serializeChatJsonl({ ...s, variables: s.localVars, headerExtra: s.chatHeader }) : '';
  const commitImported = async (imported: ImportedJsonlChat, ticket: number) => {
    const now = Date.now(),
      id = 'session_' + now + '_' + Math.random().toString(36).slice(2);
    await save({
      id,
      title: imported.characterName + '（导入 .jsonl）',
      userName: imported.userName,
      characterName: imported.characterName,
      persona: '',
      presetId: activePresetId ?? DEFAULT_UNBOUND_PRESET.id,
      characterCardId: null,
      worldBookPolicy: 'all',
      enabledWorldBookIds: [],
      canon: null,
      chatHeader: imported.header,
      messages: imported.messages,
      localVars: imported.variables,
      createdAt: now,
      updatedAt: now,
    });
    if (dependencyWorkspace) {
      const report = inspectChatJsonlDependencies(imported, dependencyWorkspace);
      if (report.warnings.length > 0 && ticket === importEpoch.current) {
        setNotice(`已导入，提示：${report.warnings.join('；')}`);
      }
    }
    if (ticket === importEpoch.current) select(id);
  };
  const load = async (file: File) => {
    const ticket = ++importEpoch.current;
    setWorking(true);
    try {
      const imported = parseChatJsonl(await file.text());
      await commitImported(imported, ticket);
    } catch {
      if (ticket === importEpoch.current)
        setNotice('导入未完成，原存档未改动。请检查 JSONL 格式及本机空间。');
    } finally {
      if (ticket === importEpoch.current) setWorking(false);
    }
  };
  const precheckFile = async (file: File) => {
    try {
      const imported = parseChatJsonl(await file.text());
      const report = inspectChatJsonlDependencies(
        imported,
        dependencyWorkspace ?? { cards: [], worldBooks: [], presets: [] },
      );
      setPrecheck({ imported, report });
      setNotice('');
    } catch {
      setNotice('依赖预检失败：请确认 JSONL 格式有效。');
    }
  };
  return (
    <div className="st-stack">
      <div className="st-row">
        {s && (
          <select
            className="ub-select st-grow"
            aria-label="切换存档"
            data-testid="select-session"
            value={s.id}
            onChange={(e) => choose(e.target.value)}
          >
            {sessions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}（{item.messages.length}）
              </option>
            ))}
          </select>
        )}
        <button
          className="ub-btn ub-btn-primary"
          data-testid="btn-new-session"
          disabled={working}
          onClick={create}
        >
          新建存档
        </button>
      </div>
      {s && (
        <>
          <div data-testid="branch-tree-section">
            <h3 className="st-caption">分支谱系</h3>
            <div className="st-tree">
              {Array.from(rails, ([key, rail]) => (
                <i
                  key={'rail-' + key}
                  aria-hidden="true"
                  style={{ gridRow: rail.start + ' / ' + rail.end, marginLeft: rail.left }}
                />
              ))}
              {tree.map(({ session: item, isCurrent, depth, turnCount }, i) => (
                <div
                  key={item.id}
                  style={
                    {
                      gridRow: i + 1,
                      '--indent': indent(depth),
                      '--parent': indent(depth - 1),
                    } as CSSProperties
                  }
                  className={'st-tree-node' + (isCurrent ? ' is-current' : '')}
                  data-testid="branch-tree-node"
                >
                  <button
                    className="st-tree-link"
                    disabled={isCurrent}
                    onClick={() => {
                      tactile.page();
                      choose(item.id);
                    }}
                  >
                    <span className="st-tree-title-row">
                      <strong>{named.get(item.id)}</strong>
                      {isCurrent && (
                        <em className="st-tree-folio-pill" data-testid="branch-active-folio">
                          当前活页
                        </em>
                      )}
                    </span>
                    <span>
                      {turnCount} 幕
                      {!branchTitle(item).label && item.forkFromTurnIndex != null
                        ? ' · 分自第 ' + (item.forkFromTurnIndex + 1) + ' 幕'
                        : ''}
                    </span>
                  </button>
                  <div className="st-tree-actions">
                    {item.parentSessionId && byId.has(item.parentSessionId) && (
                      <button
                        type="button"
                        data-testid="btn-toggle-branch-diff"
                        className="ub-mini-btn"
                        disabled={working}
                        onClick={() => setDiffId(diffId === item.id ? undefined : item.id)}
                      >
                        {diffId === item.id ? '收起' : '对比父局'}
                      </button>
                    )}
                    {pendingDeleteNodeId === item.id ? (
                      <>
                        <button
                          type="button"
                          className="ub-mini-btn"
                          disabled={working}
                          onClick={() => setPendingDeleteNodeId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="ub-mini-btn st-danger"
                          data-testid={`btn-confirm-delete-node-${item.id}`}
                          disabled={working}
                          onClick={() => void removeById(item.id)}
                        >
                          确认删除
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ub-mini-btn st-tree-delete-btn"
                        data-testid={`btn-delete-node-${item.id}`}
                        disabled={working}
                        onClick={() => {
                          setConfirmDelete(false);
                          setPendingDeleteNodeId(item.id);
                        }}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {diff && (
            <div className="st-block" data-testid="branch-diff-panel">
              <strong>
                {diff.firstDifferenceTurn
                  ? '从第 ' + diff.firstDifferenceTurn + ' 幕起不同'
                  : '两条路线正文相同'}
              </strong>
              <div className="st-diff">
                {(
                  [
                    ['父分支：', named.get(diff.parentSessionId), diff.onlyInParentFacts],
                    ['本分支：', named.get(diff.childSessionId), diff.onlyInChildFacts],
                  ] as const
                ).map(([label, name, facts]) => (
                  <div key={label}>
                    <h4>
                      <small>{label}</small>
                      {name}
                    </h4>
                    {facts.length ? (
                      facts.map((f) => (
                        <p key={f.kind + f.subject}>
                          {f.subject} → {f.value}
                          <small>
                            第 {f.turnSequence} 幕 · {f.evidence}
                          </small>
                        </p>
                      ))
                    ) : (
                      <small>没有独有事实</small>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <div>
        <h3 className="st-caption">酒馆聊天记录</h3>
        <div className="st-row">
          <label className="ub-btn st-file">
            导入 JSONL
            <input
              disabled={working}
              type="file"
              accept=".jsonl,text/plain,application/json"
              aria-label="导入 JSONL"
              data-testid="input-import-jsonl"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void load(file);
                e.target.value = '';
              }}
            />
          </label>
          <label className="ub-btn st-file">
            依赖预检
            <input
              disabled={working}
              type="file"
              accept=".jsonl,text/plain,application/json"
              aria-label="预检 JSONL 依赖"
              data-testid="input-precheck-jsonl"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void precheckFile(file);
                e.target.value = '';
              }}
            />
          </label>
          {s && (
            <>
              <button
                className="ub-btn"
                onClick={() => {
                  void saveText(jsonl(), s.title + '.jsonl', 'application/x-ndjson').then(
                    (msg) => setNotice(msg),
                    () => setNotice('导出未完成，请改用复制记录或检查本机空间。'),
                  );
                }}
              >
                导出 JSONL
              </button>
              <CopyButton value={async () => jsonl()} label="复制记录" />
            </>
          )}
        </div>
        {precheck && (
          <div className="st-dep-preview" data-testid="jsonl-dependency-preview">
            <strong>
              依赖预检：{precheck.imported.characterName} · {precheck.report.messageCount} 条消息 ·{' '}
              {precheck.report.variableCount} 项变量
            </strong>
            {precheck.report.traces.length > 0 ? (
              <ul className="st-dep-list">
                {precheck.report.traces.map((t, i) => (
                  <li key={`${t.kind}_${i}`} className={t.matched ? 'is-matched' : 'is-missing'}>
                    [{t.matched ? '已就绪' : '缺失'}] {t.name}
                    {t.detail ? ` — ${t.detail}` : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <small className="ub-muted">未检测到外部角色卡、世界书或预设引用。</small>
            )}
            <div className="st-row">
              <button
                type="button"
                className="ub-btn ub-btn-primary"
                data-testid="btn-confirm-precheck-import"
                disabled={working}
                onClick={() => {
                  const ticket = ++importEpoch.current;
                  setWorking(true);
                  void commitImported(precheck.imported, ticket)
                    .then(() => setPrecheck(null))
                    .finally(() => {
                      if (ticket === importEpoch.current) setWorking(false);
                    });
                }}
              >
                确认导入
              </button>
              <button type="button" className="ub-btn" onClick={() => setPrecheck(null)}>
                取消
              </button>
            </div>
          </div>
        )}
      </div>
      {s && (
        <div className="st-manage-session-card" data-testid="session-manage-section">
          <h3 className="st-caption">管理当前存档</h3>
          <div className="st-row">
            <input
              className="ub-input st-grow"
              aria-label="存档名"
              readOnly={working}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button
              type="button"
              className="ub-btn"
              disabled={working || !title.trim() || title.trim() === s.title}
              onClick={() => void rename()}
            >
              改名
            </button>
          </div>
          <div className="st-manage-danger-row">
            <small className="ub-muted">删除后无法恢复，不影响原著与酒馆预设</small>
            {confirmDelete ? (
              <div className="st-tree-actions">
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost"
                  disabled={working}
                  onClick={() => setConfirmDelete(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ub-btn st-danger-outline"
                  data-testid="btn-confirm-delete-session"
                  disabled={working}
                  onClick={() => void removeById(s.id)}
                >
                  确认删除
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="ub-btn st-danger-outline"
                disabled={working}
                onClick={() => {
                  setPendingDeleteNodeId(null);
                  setConfirmDelete(true);
                }}
              >
                删除当前存档
              </button>
            )}
          </div>
        </div>
      )}
      {notice && <p role="alert">{notice}</p>}
    </div>
  );
}

function ConfirmRequest({
  profile,
  messages,
  busy,
  saving,
  confirm,
  cancel,
  repair = false,
}: {
  profile: ModelProfile;
  messages: PromptChatMessage[];
  busy: boolean;
  saving: boolean;
  confirm: () => void;
  cancel: () => void;
  repair?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const box = preview.current;
    if (!box) return;
    const update = () => setMore(box.scrollHeight - box.clientHeight - box.scrollTop > 1);
    const observer = new ResizeObserver(update);
    observer.observe(box);
    for (const part of Array.from(box.children)) observer.observe(part);
    box.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', update);
    };
  }, []);
  useLayoutEffect(() => {
    const body = panel.current?.closest('.st-sheet-body');
    if (body) body.scrollTop = 0;
    panel.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      className="st-stack st-preview"
      ref={panel}
      tabIndex={-1}
      data-testid={repair ? 'memory-repair-preview' : 'assist-preview'}
    >
      <div className="st-destination">
        <strong>{profile.model}</strong>
        <small>{chatEndpoint(profile)}</small>
      </div>
      <p>
        {profile.baseUrl.startsWith('http:') ? '明文 HTTP，请确认网络可信。' : ''}
        确认后仅向此路线发送一次，可能计费。
      </p>
      <div
        ref={preview}
        className="st-report"
        tabIndex={0}
        role="region"
        aria-label="即将发送的完整内容"
      >
        {messages.map((m, i) =>
          m.role === 'system' ? (
            <details key={i}>
              <summary>系统提示 · system</summary>
              <pre>{m.content}</pre>
            </details>
          ) : (
            <div key={i}>
              <small>发送正文 · {m.role}</small>
              <pre>{m.content}</pre>
            </div>
          ),
        )}
      </div>
      <div className="st-row st-confirm">
        <button
          className="ub-btn ub-btn-primary"
          disabled={busy}
          data-testid={repair ? 'btn-confirm-memory-repair' : 'btn-confirm-assist'}
          onClick={confirm}
        >
          {busy ? '请求中…' : repair ? '确认补记' : '确认生成'}
        </button>
        <button className="ub-btn ub-btn-ghost" disabled={saving} onClick={cancel}>
          {saving ? '正在保存' : busy ? '停止请求' : '取消'}
        </button>
        {more && (
          <small className="st-grow" data-testid="preview-more">
            向下滚动查看全文 ↓
          </small>
        )}
      </div>
    </div>
  );
}

export function MemorySheet({ session: s, save, context, goSettings }: RecordProps) {
  const [preview, setPreview] = useState<RepairSnapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [routing, setRouting] = useState<FeatureModelRouting | null>(null);
  useEffect(() => {
    let active = true;
    void context.profileStore.getFeatureRouting().then(
      (r) => { if (active) setRouting(r); },
      () => {},
    );
    return () => { active = false; };
  }, [context.profileStore]);
  const request = useStageRequest(context);
  const profile = resolveFeatureProfiles(context.profiles, routing, 'summary', false)[0];
  const memory = useMemo(() => projectBranchMemoryState(s.memoryLedger), [s.memoryLedger]);
  const live = useRef(s);
  live.current = s;
  const locked = saving || request.busy;
  async function recover() {
    setPreview(null);
    const { ledger, recoveredCount } = recoverPendingTurnsLocally(s.memoryLedger, s.messages);
    if (!recoveredCount) {
      setNotice('本地无法从原文确认更多事实，仍可按幕预览并补记。');
      return;
    }
    setSaving(true);
    try {
      await save({ ...s, memoryLedger: ledger });
      setNotice('已在本机恢复 ' + recoveredCount + ' 幕，正文未改动。');
    } catch {
      setNotice('未能保存，原文与待办已保留。请检查本机空间。');
    } finally {
      setSaving(false);
    }
  }
  async function settleLegacyPending() {
    setPreview(null);
    const { ledger, settledCount } = markPendingTurnsLocallySettled(s.memoryLedger, s.messages);
    if (!settledCount) {
      setNotice('当前没有待归档的旧幕次。');
      return;
    }
    setSaving(true);
    try {
      await save({ ...s, memoryLedger: ledger });
      setNotice(`已静默归档 ${settledCount} 幕记忆（保留原文与已核实片段）。`);
    } catch {
      setNotice('未能保存，原文与待办已保留。请检查本机空间。');
    } finally {
      setSaving(false);
    }
  }
  async function repair() {
    if (!profile || !preview || locked) return;
    if (!matchesRepair(preview, s, profile)) {
      setNotice('原文或配置已变化，未发送。请重新预览。');
      setPreview(null);
      return;
    }
    try {
      setNotice('');
      const response = await request.run({
        purpose: '记忆补记',
        sessionId: s.id,
        profiles: [profile],
        messages: preview.messages,
        sampling: { temperature: 0.1 },
      });
      if (!response) return;
      const latest = live.current;
      if (!matchesRepair(preview, latest, profile)) {
        setNotice('补记期间本局内容已变动，已舍弃旧结果。');
        setPreview(null);
        return;
      }
      const { turnId, turnSequence } = preview;
      const result = validateModelMemoryPayload({
        rawJson: response.content,
        visibleProse: preview.sourceProse,
        turnId,
        turnSequence,
        source: 'remote-repair',
      });
      if (!result.ok) {
        setNotice('补记未通过证据核对，原文与待办已保留。' + result.reason);
        return;
      }
      setSaving(true);
      const corrected = upsertTurnMemoryRecord(latest.memoryLedger, {
        turnId,
        turnSequence,
        status: 'done',
        facts: result.facts,
        recallClips: latest.memoryLedger!.turns[turnId].recallClips,
        updatedAt: Date.now(),
      });
      await save({ ...latest, memoryLedger: corrected });
      setPreview(null);
      setNotice('第 ' + turnSequence + ' 幕已补记，核实 ' + result.facts.length + ' 条事实。');
    } catch (e) {
      setNotice(
        '补记未完成，正文与待办已保留。' +
          (e instanceof Error && e.message.includes('请求') ? e.message : '请检查存储空间。'),
      );
    } finally {
      setSaving(false);
    }
  }
  if (preview && profile)
    return (
      <div className="st-stack" data-testid="memory-ledger-section">
        <strong data-testid="memory-pending-item">第 {preview.turnSequence} 幕 · 待补记</strong>
        {notice && (
          <p className="st-notice" role="status" data-testid="memory-repair-notice">
            {notice}
          </p>
        )}
        <ConfirmRequest
          saving={saving}
          profile={profile}
          messages={preview.messages}
          repair
          busy={locked}
          confirm={() => void repair()}
          cancel={() => {
            request.cancel();
            setPreview(null);
            setNotice('已取消，本幕保持待补记。');
          }}
        />
      </div>
    );
  return (
    <div className="st-stack" data-testid="memory-ledger-section">
      <div className="st-row">
        <div className="st-grow">
          <strong>
            {memory.currentFacts.length} 条现状　{memory.pendingRecords.length} 幕待补记
          </strong>
          <small>先从本机原文恢复，补记不会增写剧情。</small>
        </div>
        <button
          className="ub-btn"
          data-testid="btn-local-memory-recover"
          disabled={locked || !memory.pendingRecords.length}
          onClick={() => void recover()}
        >
          本地恢复
        </button>
        {memory.pendingRecords.length > 0 && (
          <button
            className="ub-btn ub-btn-ghost"
            data-testid="btn-settle-legacy-memory"
            disabled={locked}
            onClick={() => void settleLegacyPending()}
          >
            静默归档
          </button>
        )}
      </div>
      {notice && (
        <p className="st-notice" role="status" data-testid="memory-repair-notice">
          {notice}
        </p>
      )}
      {!!memory.pendingRecords.length && (
        <div>
          {memory.pendingRecords.map((r) => (
            <div key={r.turnId} className="st-pending">
              <div data-testid="memory-pending-item">
                <div className="st-row">
                  <strong className="st-grow">第 {r.turnSequence} 幕 · 待补记</strong>
                  {profile ? (
                    <button
                      className="ub-btn"
                      data-testid="btn-preview-memory-repair"
                      disabled={locked}
                      onClick={() => {
                        setNotice('');
                        setPreview(makeRepairSnapshot(s, r.turnId, profile));
                      }}
                    >
                      预览补记
                    </button>
                  ) : (
                    <button className="ub-btn" onClick={goSettings}>
                      去配置
                    </button>
                  )}
                </div>
                <small>{r.failureReason || '尚未完成证据核对'}</small>
              </div>
            </div>
          ))}
        </div>
      )}
      <div>
        <h3 className="st-caption">现状与原文证据</h3>
        {memory.currentFacts.map(({ fact: f, slotKey }) => (
          <div className="st-fact" key={slotKey} data-testid="memory-fact-item">
            <strong>
              {f.subject} → {f.value}
            </strong>
            <small>
              第 {f.turnSequence} 幕 ·{' '}
              {s.memoryLedger?.turns[f.turnId]?.status === 'pending'
                ? '部分证据'
                : f.source === 'remote-repair'
                  ? '补记核实'
                  : f.source === 'local-recovery'
                    ? '本地恢复'
                    : '场记核实'}
            </small>
            <blockquote>{f.evidence}</blockquote>
          </div>
        ))}
        {!memory.currentFacts.length && (
          <p className="ub-muted">尚无已核实的事实。人物对白和传闻不会直接计入。</p>
        )}
      </div>
      {!!memory.historicalFacts.length && (
        <details>
          <summary>已变化的旧事实</summary>
          {memory.historicalFacts.map((f, i) => (
            <p key={i}>
              第 {f.turnSequence} 幕　{f.subject} → {f.value}
              <small>{f.evidence}</small>
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

export function Assist({
  session: s,
  getDisplayText,
  save,
  context,
  goSettings,
  choices,
  onCancel,
  recap,
}: RecordProps & { choices?: (items: string[]) => void; onCancel: () => void; recap?: string }) {
  const [issue, setIssue] = useState('');
  const [routing, setRouting] = useState<FeatureModelRouting | null>(null);
  useEffect(() => {
    let active = true;
    void context.profileStore.getFeatureRouting().then(
      (r) => { if (active) setRouting(r); },
      () => {},
    );
    return () => { active = false; };
  }, [context.profileStore]);
  const request = useStageRequest(context);
  const profile = resolveFeatureProfiles(
    context.profiles,
    routing,
    choices ? 'suggestions' : 'summary',
    false,
  )[0];
  const current = useRef(s);
  current.current = s;
  const [saving, setSaving] = useState(false);
  const messages = useMemo<PromptChatMessage[]>(() => {
    if (choices) {
      const last = [...s.messages].reverse().find((m) => m.role === 'assistant');
      return suggestionMessages({
        ...s,
        messages: last ? [{ ...last, content: getDisplayText(last) }] : [],
      });
    }
    return [
      {
        role: 'system',
        content:
          '将这条分支的前情整理为简洁流畅的中文 Markdown 摘要，遵守原有先后顺序。分清亲历、传闻与未决事项，不增写新剧情，不替玩家决定。只返回摘要。',
      },
      { role: 'user', content: recap ?? '' },
    ];
  }, [choices, s, recap, getDisplayText]);
  async function run() {
    if (!profile || saving || request.busy) return;
    setIssue('');
    try {
      const result = await request.run({
        sessionId: s.id,
        profiles: [profile],
        purpose: choices ? '情境建议' : '前情润色',
        messages,
      });
      if (!result || current.current.id !== s.id || current.current.messages !== s.messages) return;
      const value = visibleText(result.content);
      if (choices) {
        const items = parseSuggestedActions(
          result.content.replace(/<think>[\s\S]*?<\/think>/gi, ''),
        );
        if (!items.length) {
          setIssue('未收到有效建议。已保留本地建议和草稿。');
          return;
        }
        choices(items);
      } else {
        if (!value) {
          setIssue('没有可用的摘要，原时间轴已保留。');
          return;
        }
        setSaving(true);
        await save({ ...current.current, polishedRecap: value });
        onCancel();
      }
    } catch (e) {
      setIssue(
        e instanceof Error && e.message.includes('请求')
          ? e.message
          : '未能保存结果，请检查本机空间。',
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="st-stack">
      {choices && (
        <p className="ub-muted">
          用上一幕的可见正文生成建议。草稿留在本机，选中建议也不会自动发送。
        </p>
      )}
      {profile ? (
        <ConfirmRequest
          saving={saving}
          profile={profile}
          messages={messages}
          busy={request.busy || saving}
          confirm={() => void run()}
          cancel={() => {
            request.cancel();
            onCancel();
          }}
        />
      ) : (
        <div className="st-row">
          <span>还未启用模型，本地功能可继续使用。</span>
          <button className="ub-btn" onClick={goSettings}>
            去配置
          </button>
        </div>
      )}
      {issue && (
        <p className="st-notice" role="alert">
          {issue}
        </p>
      )}
    </div>
  );
}

export function RecapSheet(props: RecordProps & { allowPolish: boolean; jump: (index: number) => void }) {
  const { session: s, jump, getDisplayText } = props;
  const [q, setQuery] = useState('');
  const [recent, setRecent] = useState(true);
  const [preview, setPreview] = useState(false);
  const [exportNote, setExportNote] = useState('');
  const [expandedTurnIds, setExpandedTurnIds] = useState<Record<string, boolean>>({});
  const recap = useMemo(
    () =>
      buildSessionRecapTimeline(
        s.title,
        s.messages.map((m) => ({ ...m, content: visibleText(getDisplayText(m)) })),
        s.memoryLedger,
      ),
    [s, getDisplayText],
  );
  const query = q.trim().toLowerCase();
  const list = recap.milestones.filter((m) => {
    if (!query) return true;
    const label = m.actNumber !== null ? `第${m.actNumber}幕 第 ${m.actNumber} 幕` : '你的行动';
    return `${m.speaker} ${label} ${m.summary} ${m.fullText}`.toLowerCase().includes(query);
  });
  if (recent) list.reverse();
  const toggleExpanded = (turnId: string) => {
    tactile.tap();
    setExpandedTurnIds((prev) => ({ ...prev, [turnId]: !prev[turnId] }));
  };
  if (preview)
    return (
      <div className="st-stack" data-testid="recap-timeline-section">
        <strong>润色这条分支的前情</strong>
        <Assist {...props} recap={recap.markdownSummary} onCancel={() => setPreview(false)} />
      </div>
    );
  return (
    <div className="st-stack" data-testid="recap-timeline-section">
      <div className="st-recap-head-card">
        <div className="st-recap-stats">
          <strong>共 {recap.totalActs} 幕</strong>
          <small>
            已归档 {recap.verifiedFactCount} 条记忆
            {recap.pendingCount > 0 ? ` · ${recap.pendingCount} 幕待确认` : ''}
          </small>
        </div>
        <div className="st-recap-head-actions">
          <CopyButton value={recap.markdownSummary} label="复制" testId="btn-copy-recap" />
          <button
            type="button"
            className="ub-btn ub-btn-pill"
            onClick={() => {
              void saveText(recap.markdownSummary, s.title + '.md', 'text/markdown').then(
                (msg) => setExportNote(msg),
                () => setExportNote('导出未完成，请改用复制或检查本机空间。'),
              );
            }}
          >
            导出
          </button>
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-polish-recap"
            disabled={!props.allowPolish || !s.messages.length}
            onClick={() => setPreview(true)}
          >
            {props.allowPolish ? 'AI 润色' : '润色已关'}
          </button>
        </div>
      </div>
      {exportNote && <small role="status">{exportNote}</small>}
      {s.polishedRecap && (
        <div className="st-block st-recap-polished" data-testid="polished-recap">
          <div className="st-row">
            <strong className="st-grow">润色摘要</strong>
            <CopyButton label="复制摘要" value={s.polishedRecap} />
          </div>
          <pre>{s.polishedRecap}</pre>
          <small>仅供回顾，不会写入本局记忆。</small>
        </div>
      )}
      <div className="st-row">
        <input
          className="ub-input st-grow"
          aria-label="搜索前情"
          placeholder="搜人物、幕次或剧情关键词"
          value={q}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="st-text" onClick={() => setRecent(!recent)}>
          {recent ? '由近到远' : '由远到近'} ↕
        </button>
      </div>
      <div className="st-timeline" data-testid="recap-timeline-list">
        {list.map((m) => {
          const isAct = m.actNumber !== null;
          const isExpanded = Boolean(expandedTurnIds[m.turnId]);
          if (!isAct) {
            return (
              <div className="st-recap-user-pill" key={m.turnId} data-testid="recap-user-action">
                <span className="st-recap-user-tag">你的行动</span>
                <span className="st-recap-user-text">{m.summary}</span>
                <button type="button" className="st-text" onClick={() => jump(m.messageIndex)}>
                  定位
                </button>
              </div>
            );
          }
          return (
            <article
              className="st-milestone st-recap-act-card"
              key={m.turnId}
              data-testid="recap-act-card"
              data-act-number={m.actNumber}
            >
              <div className="st-recap-card-head">
                <div className="st-recap-card-title">
                  <span className="st-recap-act-badge">第 {m.actNumber} 幕</span>
                  <strong>{m.speaker}</strong>
                  {s.continuityLedger?.stateAnchor.currentLocation &&
                    m.messageIndex ===
                      [...s.messages].map((msg, i) => (msg.role === 'assistant' ? i : -1)).reduce((a, b) => Math.max(a, b), -1) && (
                      <small className="st-recap-loc">
                        · {s.continuityLedger.stateAnchor.currentLocation}
                      </small>
                    )}
                </div>
                <button type="button" className="st-text" onClick={() => jump(m.messageIndex)}>
                  回到这里
                </button>
              </div>
              <p className={isExpanded ? 'st-recap-fulltext' : 'st-recap-digest'}>
                {isExpanded ? m.fullText : m.summary}
              </p>
              {m.verifiedFacts.length > 0 && (
                <div className="st-recap-fact-chips">
                  {m.verifiedFacts.map((f) => (
                    <span key={f} className="st-recap-fact-chip">
                      {f}
                    </span>
                  ))}
                </div>
              )}
              {m.isTruncated && (
                <button
                  type="button"
                  className="st-recap-expand-btn"
                  data-testid="btn-recap-expand"
                  onClick={() => toggleExpanded(m.turnId)}
                >
                  {isExpanded ? '收起本幕全文 ▴' : '展开本幕原文 ▾'}
                </button>
              )}
            </article>
          );
        })}
        {!list.length && (
          <p className="ub-muted">{q ? '没有匹配的幕次。' : '第一幕落笔后，便能在这里回顾。'}</p>
        )}
      </div>
    </div>
  );
}

export function LogSheet({ store, id }: { store: RequestLogStore; id: string }) {
  const [logs, setLogs] = useState<TheaterRequestLogEntry[] | null>(null);
  const [error, setError] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => {
    let alive = true;
    void store.listLogs(id).then(
      (data) => {
        if (alive) {
          setLogs(data);
          const preferred = data.findIndex(
            (item) => !item.purpose || item.purpose === '续写' || item.purpose === '重生成',
          );
          setActive(preferred >= 0 ? preferred : 0);
        }
      },
      () => {
        if (alive) setError('读取本局日志失败。');
      },
    );
    return () => {
      alive = false;
    };
  }, [id, store]);
  const entry = logs?.[active];
  if (!entry)
    return (
      <p className="ub-muted">
        {error || (logs ? '本局尚无文字请求。完成一次续写后可在这里核对报文。' : '正在读取…')}
      </p>
    );
  const hits = entry.hits;
  return (
    <div className="st-stack" data-testid="request-log-section">
      <div className="st-row">
        <select
          className="ub-select st-grow"
          aria-label="选择请求"
          value={active}
          onChange={(e) => setActive(Number(e.target.value))}
        >
          {logs!.map((l, i) => (
            <option key={l.id} data-testid="request-log-item" value={i}>
              {l.purpose || '续写'} ·{' '}
              {new Date(l.createdAt).toLocaleTimeString('zh-CN', { hour12: false })} · {l.model} ·{' '}
              {new Date(l.createdAt).toLocaleDateString('zh-CN')}
            </option>
          ))}
        </select>
        <CopyButton label="复制报文" value={JSON.stringify(entry, null, 2)} testId="btn-copy-log" />
      </div>
      <div className="st-block">
        <strong>
          {entry.status === 'ok' ? '已完成' : entry.status === 'aborted' ? '已取消' : '未完成'}　
          {' · '}
          {entry.durationMs} ms　约 {entry.estimatedTokens} tokens
        </strong>
        <small>
          {entry.model} · {new Date(entry.createdAt).toLocaleString('zh-CN')}
        </small>
        <small>{entry.endpointUrl}</small>
        <small>
          {entry.messageCount} 条消息　{entry.memoryFactCount}{' '}
          条记忆　已移除连接凭据，正文仍含私人内容。
        </small>
        {entry.retrieval && <p data-testid="recall-status">
          {entry.retrieval.mode === 'semantic' ? '语义排序' : '已使用本地检索'} · {entry.retrieval.model}
          {entry.retrieval.sent ? ' · 已提交向量请求，可能计费' : ' · 向量请求未发出'}
          {entry.retrieval.reason && ' · ' + entry.retrieval.reason}
        </p>}
        {entry.errorMessage && <p>{entry.errorMessage}</p>}
      </div>
      <div key={entry.id}>
        {(
          [
            ['lore', '世界书', entry.activatedLoreCount],
            ['recall', '原著与重逢引文', entry.recallHitCount],
            ['bank', '参考资料库', hits?.bank.length ?? 0],
          ] as const
        ).map(([key, label, n]) => (
          <details
            key={key}
            data-testid={
              key === 'lore'
                ? 'worldbook-hits-section'
                : key === 'recall'
                  ? 'recall-hits-section'
                  : 'bank-hits-section'
            }
            open={n > 0}
          >
            <summary>
              {label} · {n}
            </summary>
            {hits?.[key].length ? (
              hits[key].map((v, i) => (
                <pre
                  className="st-report"
                  key={i}
                  data-testid={key === 'lore' ? 'worldbook-hit-item' : undefined}
                >
                  {v}
                </pre>
              ))
            ) : (
              <small>{hits ? '本次没有命中。' : '旧记录未存明细。'}</small>
            )}
          </details>
        ))}
        <details open>
          <summary>完整请求体</summary>
          <pre className="st-report" data-testid="request-payload">
            {JSON.stringify(entry.body ?? { messages: entry.messages }, null, 2)}
          </pre>
        </details>
      </div>
      {error && <p role="alert">{error}</p>}
      <ClearLogsControl
        onConfirm={async () => {
          try {
            await store.clearLogs(id);
            setError('');
            setLogs([]);
          } catch {
            setError('本次未能清空日志，请检查本机空间。');
          }
        }}
      />
    </div>
  );
}

function ClearLogsControl({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div className="st-row">
        <small className="st-grow">清空本局请求日志？正文和其他分支会保留。</small>
        <button type="button" className="ub-btn ub-btn-ghost" onClick={() => setConfirming(false)}>
          取消
        </button>
        <button
          type="button"
          className="ub-btn st-danger"
          data-testid="btn-confirm-clear-logs"
          onClick={() => {
            setConfirming(false);
            void onConfirm();
          }}
        >
          确认清空
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="st-text st-danger" onClick={() => setConfirming(true)}>
      清空本局日志
    </button>
  );
}
