import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  estimateSingleMessageTokens,
  extractSamplingSummary,
  formatRequestDuration,
  parseLoreHitString,
  type RequestLogStore,
  type TheaterRequestLogEntry,
} from '@core/theater/requestLog.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export type LogPurposeFilter = 'all' | 'narration' | 'background' | 'other';
type PayloadViewMode = 'messages' | 'raw';
type RoleFilter = 'all' | 'system' | 'user' | 'assistant';

export interface RequestLogCenterProps {
  store: RequestLogStore;
  sessions: TheaterSession[];
  activeSessionId?: string | null;
}

const BACKGROUND_PURPOSES = new Set<string>([
  '场记复盘',
  '人物审阅',
  '记忆补记',
  '前情润色',
  '情境建议',
]);

const OTHER_PURPOSES = new Set<string>(['拆书', '序幕生成']);

const LONG_MSG_CHARS = 360;
const LONG_MSG_LINES = 8;

function matchesPurposeFilter(entry: TheaterRequestLogEntry, filter: LogPurposeFilter): boolean {
  if (filter === 'all') return true;
  const purpose = entry.purpose;
  if (filter === 'narration') return !purpose || purpose === '续写' || purpose === '重生成';
  if (filter === 'background') return Boolean(purpose && BACKGROUND_PURPOSES.has(purpose));
  return Boolean(purpose && OTHER_PURPOSES.has(purpose));
}

function statusLabel(status: TheaterRequestLogEntry['status']): string {
  if (status === 'ok') return '已完成';
  if (status === 'aborted') return '已取消';
  return '未完成';
}

function purposeTone(purpose?: string): string {
  if (!purpose || purpose === '续写' || purpose === '重生成') return 'is-narration';
  if (BACKGROUND_PURPOSES.has(purpose)) return 'is-background';
  return 'is-other';
}

function isLongText(text: string): boolean {
  if (text.length > LONG_MSG_CHARS) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines += 1;
      if (lines > LONG_MSG_LINES) return true;
    }
  }
  return false;
}

function getDisplayMessages(
  entry: TheaterRequestLogEntry,
): Array<{ role: string; content: string; name?: string }> {
  if (entry.body && Array.isArray(entry.body.messages)) {
    const out: Array<{ role: string; content: string; name?: string }> = [];
    for (const raw of entry.body.messages) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const role = typeof obj.role === 'string' ? obj.role : 'user';
      const content =
        typeof obj.content === 'string'
          ? obj.content
          : Array.isArray(obj.content)
            ? JSON.stringify(obj.content, null, 2)
            : String(obj.content ?? '');
      const name = typeof obj.name === 'string' ? obj.name : undefined;
      out.push({ role, content, name });
    }
    if (out.length > 0) return out;
  }
  return entry.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
}

function normalizeRoleBucket(role: string): 'system' | 'user' | 'assistant' {
  const lower = role.toLowerCase();
  if (lower === 'system' || lower === 'developer') return 'system';
  if (lower === 'assistant') return 'assistant';
  return 'user';
}

export function RequestLogCenter({ store, sessions }: RequestLogCenterProps) {
  const [logs, setLogs] = useState<TheaterRequestLogEntry[] | null>(null);
  const [error, setError] = useState('');
  const [sessionFilter, setSessionFilter] = useState<string>('all');
  const [purposeFilter, setPurposeFilter] = useState<LogPurposeFilter>('all');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [payloadView, setPayloadView] = useState<PayloadViewMode>('messages');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [msgQuery, setMsgQuery] = useState('');
  const [expandedMsgs, setExpandedMsgs] = useState<Record<number, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await store.listLogs();
      setLogs(data);
      setError('');
    } catch {
      setError('读取请求日志失败，请检查本机存储。');
    } finally {
      setRefreshing(false);
    }
  }, [store]);

  useEffect(() => {
    let alive = true;
    void store.listLogs().then(
      (data) => {
        if (!alive) return;
        setLogs(data);
        setError('');
      },
      () => {
        if (alive) setError('读取请求日志失败，请检查本机存储。');
      },
    );
    return () => {
      alive = false;
    };
  }, [store]);

  const sessionMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of sessions) map.set(item.id, item.title);
    return map;
  }, [sessions]);

  const sessionOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of sessions) {
      seen.set(item.id, item.title);
    }
    if (logs) {
      for (const entry of logs) {
        if (!seen.has(entry.sessionId)) {
          seen.set(entry.sessionId, `已归档故事 (${entry.sessionId.slice(-6)})`);
        }
      }
    }
    return Array.from(seen.entries()).map(([id, title]) => ({ id, title }));
  }, [logs, sessions]);

  const filtered = useMemo(() => {
    if (!logs) return [];
    return logs.filter((entry) => {
      if (sessionFilter !== 'all' && entry.sessionId !== sessionFilter) return false;
      return matchesPurposeFilter(entry, purposeFilter);
    });
  }, [logs, purposeFilter, sessionFilter]);

  const stats = useMemo(() => {
    let ok = 0;
    let aborted = 0;
    let failed = 0;
    for (const item of filtered) {
      if (item.status === 'ok') ok += 1;
      else if (item.status === 'aborted') aborted += 1;
      else failed += 1;
    }
    return { total: filtered.length, ok, aborted, failed };
  }, [filtered]);

  const activeEntry = useMemo(() => {
    if (!filtered.length) return null;
    if (activeId) {
      const found = filtered.find((item) => item.id === activeId);
      if (found) return found;
    }
    const preferred = filtered.find(
      (item) => !item.purpose || item.purpose === '续写' || item.purpose === '重生成',
    );
    return preferred ?? filtered[0];
  }, [activeId, filtered]);

  useEffect(() => {
    setExpandedMsgs({});
    setAllExpanded(false);
    setMsgQuery('');
    setRoleFilter('all');
  }, [activeEntry?.id]);

  const messages = useMemo(
    () => (activeEntry ? getDisplayMessages(activeEntry) : []),
    [activeEntry],
  );

  const visibleMessages = useMemo(() => {
    const q = msgQuery.trim().toLowerCase();
    return messages
      .map((msg, idx) => ({ msg, idx, bucket: normalizeRoleBucket(msg.role) }))
      .filter(({ msg, bucket }) => {
        if (roleFilter !== 'all' && bucket !== roleFilter) return false;
        if (q && !msg.content.toLowerCase().includes(q) && !msg.role.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
  }, [messages, msgQuery, roleFilter]);

  const samplingChips = useMemo(
    () => extractSamplingSummary(activeEntry?.body),
    [activeEntry?.body],
  );

  const clearTargetId = sessionFilter === 'all' ? undefined : sessionFilter;

  const handleConfirmClear = async () => {
    setConfirmingClear(false);
    try {
      await store.clearLogs(clearTargetId);
      setError('');
      await loadAll();
    } catch {
      setError('本次未能清空日志，请检查本机空间。');
    }
  };

  const toggleAllMessages = () => {
    const next = !allExpanded;
    setAllExpanded(next);
    const map: Record<number, boolean> = {};
    if (next) {
      for (let i = 0; i < messages.length; i += 1) map[i] = true;
    }
    setExpandedMsgs(map);
  };

  const totalHitsCount = activeEntry
    ? activeEntry.activatedLoreCount +
      activeEntry.recallHitCount +
      (activeEntry.hits?.bank.length ?? 0)
    : 0;

  return (
    <div className="pref-groups log-center" data-testid="request-log-center">
      {/* Top Toolbar & Filters */}
      <section className="pref-card pref-stack">
        <div className="pref-split">
          <div>
            <h3>请求日志中心</h3>
            <small className="ub-muted" data-testid="log-center-summary">
              {logs === null
                ? '正在读取本机请求记录…'
                : `共 ${stats.total} 条 · 完成 ${stats.ok} / 取消 ${stats.aborted} / 失败 ${stats.failed}`}
            </small>
          </div>
          <div className="log-center-actions">
            <button
              type="button"
              className="ub-btn ub-btn-pill"
              data-testid="btn-refresh-logs"
              disabled={refreshing}
              onClick={() => {
                tactile.tap();
                void loadAll();
              }}
            >
              {refreshing ? '刷新中…' : '刷新'}
            </button>
            {activeEntry && (
              <CopyButton
                label="复制报文"
                value={JSON.stringify(activeEntry, null, 2)}
                testId="btn-copy-log"
              />
            )}
          </div>
        </div>

        <div className="log-center-filters">
          <label className="pref-field">
            <span>故事范围</span>
            <select
              className="ub-select"
              data-testid="log-center-session-filter"
              value={sessionFilter}
              onChange={(e) => {
                setSessionFilter(e.target.value);
                setActiveId(null);
              }}
            >
              <option value="all">全部故事（{logs?.length ?? 0}）</option>
              {sessionOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.title}
                </option>
              ))}
            </select>
          </label>

          <div data-testid="log-center-purpose-filter">
            <SlidingSegmented<LogPurposeFilter>
              label="按请求用途筛选"
              value={purposeFilter}
              onChange={(next) => {
                setPurposeFilter(next);
                setActiveId(null);
              }}
              options={[
                { value: 'all', label: '全部', testId: 'log-filter-all' },
                { value: 'narration', label: '主续写', testId: 'log-filter-narration' },
                { value: 'background', label: '场记摘要', testId: 'log-filter-background' },
                { value: 'other', label: '拆书序幕', testId: 'log-filter-other' },
              ]}
            />
          </div>
        </div>
      </section>

      {error && (
        <p role="alert" className="pref-error">
          {error}
        </p>
      )}

      {!activeEntry ? (
        <section className="pref-card pref-stack">
          <p className="ub-muted">
            {logs === null
              ? '正在读取…'
              : logs.length === 0
                ? '尚无文字请求记录。在文学剧场完成一次续写或触发场记后，可在这里核对脱敏报文。'
                : '当前筛选条件下没有匹配的日志，请切换故事范围或用途筛选。'}
          </p>
        </section>
      ) : (
        <div className="log-workbench">
          {/* Left Timeline List */}
          <aside className="pref-card log-rail" aria-label="请求记录列表">
            <div className="log-rail-head">
              <strong>请求记录</strong>
              <small className="ub-muted">{filtered.length} 条</small>
            </div>
            <div className="log-list">
              {filtered.map((item) => {
                const storyName = sessionMap.get(item.sessionId) ?? '已归档故事';
                const isActive = item.id === activeEntry.id;
                const purpose = item.purpose || '续写';
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`log-item-card ${isActive ? 'is-active' : ''}`}
                    data-testid="request-log-item"
                    aria-pressed={isActive}
                    onClick={() => {
                      tactile.tap();
                      setActiveId(item.id);
                    }}
                  >
                    <div className="log-item-top">
                      <span className={`log-status-dot is-${item.status}`} aria-hidden="true" />
                      <span className={`log-purpose-pill ${purposeTone(item.purpose)}`}>
                        {purpose}
                      </span>
                      <span className="log-item-time">
                        {new Date(item.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                      </span>
                    </div>
                    <strong className="log-item-story">{storyName}</strong>
                    <div className="log-item-meta">
                      <span>{item.model}</span>
                      <span>{formatRequestDuration(item.durationMs)}</span>
                      <span>~{item.estimatedTokens} tok</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Detailed Inspector */}
          <div className="log-inspector" data-testid="request-log-section">
            {/* Telemetry Summary Card */}
            <section className="pref-card pref-stack">
              <div className="log-inspector-head">
                <div className="log-inspector-title">
                  <span className={`log-status-pill is-${activeEntry.status}`}>
                    {statusLabel(activeEntry.status)}
                  </span>
                  <span className={`log-purpose-pill ${purposeTone(activeEntry.purpose)}`}>
                    {activeEntry.purpose || '续写'}
                  </span>
                  <strong>{sessionMap.get(activeEntry.sessionId) ?? '已归档故事'}</strong>
                </div>
                <small className="ub-muted">
                  {new Date(activeEntry.createdAt).toLocaleString('zh-CN')}
                </small>
              </div>

              <div className="log-kpi-grid">
                <div className="log-kpi-tile">
                  <small>耗时</small>
                  <strong>{formatRequestDuration(activeEntry.durationMs)}</strong>
                </div>
                <div className="log-kpi-tile">
                  <small>估算 Tokens</small>
                  <strong>~{activeEntry.estimatedTokens}</strong>
                </div>
                <div className="log-kpi-tile">
                  <small>消息 / 记忆</small>
                  <strong>
                    {activeEntry.messageCount} / {activeEntry.memoryFactCount}
                  </strong>
                </div>
                <div className="log-kpi-tile">
                  <small>上下文命中</small>
                  <strong>{totalHitsCount} 条</strong>
                </div>
              </div>

              <div className="log-endpoint-row">
                <span className="log-model-badge">{activeEntry.model}</span>
                {samplingChips.map((chip) => (
                  <span key={chip.label} className="log-param-chip">
                    {chip.label} <strong>{chip.value}</strong>
                  </span>
                ))}
              </div>
              <small className="log-endpoint-url ub-mono">
                {activeEntry.endpointUrl} · 已移除连接凭据（正文仍含私人内容）
              </small>

              {activeEntry.retrieval && (
                <p className="log-center-recall" data-testid="recall-status">
                  {activeEntry.retrieval.mode === 'semantic' ? '语义排序' : '已使用本地检索'} ·{' '}
                  {activeEntry.retrieval.model}
                  {activeEntry.retrieval.sent
                    ? ' · 已提交向量请求，可能计费'
                    : ' · 向量请求未发出'}
                  {activeEntry.retrieval.reason && ' · ' + activeEntry.retrieval.reason}
                </p>
              )}
              {activeEntry.errorMessage && <p className="pref-error">{activeEntry.errorMessage}</p>}
            </section>

            {/* Structured Context Hits */}
            <section className="pref-card pref-stack">
              <div className="log-section-head">
                <h4>上下文命中明细</h4>
                <small className="ub-muted">
                  世界书 {activeEntry.activatedLoreCount} · 引文 {activeEntry.recallHitCount} ·
                  资料库 {activeEntry.hits?.bank.length ?? 0}
                </small>
              </div>
              <div className="log-center-details" key={activeEntry.id}>
                {(
                  [
                    ['lore', '世界书', activeEntry.activatedLoreCount],
                    ['recall', '原著与重逢引文', activeEntry.recallHitCount],
                    ['bank', '参考资料库', activeEntry.hits?.bank.length ?? 0],
                  ] as const
                ).map(([key, label, n]) => (
                  <details
                    key={key}
                    className="log-center-fold"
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
                    {activeEntry.hits?.[key].length ? (
                      <div className="log-hit-list">
                        {activeEntry.hits[key].map((rawHit, i) => {
                          if (key === 'lore') {
                            const parsed = parseLoreHitString(rawHit);
                            return (
                              <article
                                key={i}
                                className="log-hit-card"
                                data-testid="worldbook-hit-item"
                              >
                                <div className="log-hit-head">
                                  <div className="log-hit-title-group">
                                    <strong>{parsed.entryTitle}</strong>
                                    {parsed.bookName && (
                                      <span className="log-hit-book">{parsed.bookName}</span>
                                    )}
                                  </div>
                                  {parsed.positionLabel && (
                                    <span className="log-hit-pos">{parsed.positionLabel}</span>
                                  )}
                                </div>
                                {parsed.keywords.length > 0 && (
                                  <div className="log-hit-keywords">
                                    {parsed.keywords.map((kw, kwIdx) => (
                                      <span key={kwIdx} className="log-hit-kw">
                                        {kw}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <p className="log-hit-body">{parsed.content}</p>
                              </article>
                            );
                          }
                          return (
                            <article key={i} className="log-hit-card is-prose">
                              <p className="log-hit-body">{rawHit}</p>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <small className="ub-muted log-empty-hint">
                        {activeEntry.hits ? '本次没有命中。' : '旧记录未存明细。'}
                      </small>
                    )}
                  </details>
                ))}
              </div>
            </section>

            {/* Human-Readable Message Stream vs Raw JSON */}
            <section className="pref-card pref-stack">
              <div className="pref-split">
                <h4>请求报文</h4>
                <SlidingSegmented<PayloadViewMode>
                  label="报文视图"
                  value={payloadView}
                  onChange={setPayloadView}
                  options={[
                    {
                      value: 'messages',
                      label: `可读消息流 (${messages.length})`,
                      testId: 'log-view-messages',
                    },
                    { value: 'raw', label: '原始 JSON', testId: 'log-view-raw' },
                  ]}
                />
              </div>

              {payloadView === 'raw' ? (
                <pre className="log-center-pre is-tall" data-testid="request-payload">
                  {JSON.stringify(activeEntry.body ?? { messages: activeEntry.messages }, null, 2)}
                </pre>
              ) : (
                <div className="log-msg-panel" data-testid="request-payload">
                  <div className="log-msg-toolbar">
                    <input
                      type="search"
                      className="ub-input log-msg-search"
                      aria-label="搜索消息内容"
                      placeholder="搜索消息关键词…"
                      data-testid="log-msg-search"
                      value={msgQuery}
                      onChange={(e) => setMsgQuery(e.target.value)}
                    />
                    <div className="log-role-pills" role="group" aria-label="按角色筛选">
                      {(
                        [
                          ['all', '全部'],
                          ['system', 'System'],
                          ['user', 'User'],
                          ['assistant', 'Assistant'],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={`log-role-pill ${roleFilter === value ? 'is-selected' : ''}`}
                          aria-pressed={roleFilter === value}
                          data-testid={`log-role-filter-${value}`}
                          onClick={() => setRoleFilter(value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="ub-mini-btn log-expand-all-btn"
                      onClick={toggleAllMessages}
                    >
                      {allExpanded ? '全部收起' : '全部展开'}
                    </button>
                  </div>

                  {visibleMessages.length === 0 ? (
                    <p className="ub-muted log-empty-hint">没有符合当前搜索或角色筛选的消息。</p>
                  ) : (
                    <div className="log-msg-list">
                      {visibleMessages.map(({ msg, idx, bucket }) => {
                        const long = isLongText(msg.content);
                        const expanded = !long || Boolean(expandedMsgs[idx]);
                        const tok = estimateSingleMessageTokens(msg.content);
                        return (
                          <article
                            key={`${activeEntry.id}-msg-${idx}`}
                            className={`log-msg-card is-role-${bucket}`}
                            data-testid="log-message-card"
                          >
                            <header className="log-msg-head">
                              <span className="log-msg-index">
                                #{String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className={`log-msg-role is-role-${bucket}`}>
                                {msg.role.toUpperCase()}
                                {msg.name ? ` · ${msg.name}` : ''}
                              </span>
                              <span className="log-msg-stats">
                                ~{tok} tok · {msg.content.length} 字
                              </span>
                              <CopyButton
                                label="复制"
                                value={msg.content}
                              />
                            </header>
                            <div
                              className={`log-msg-body ${expanded ? 'is-expanded' : 'is-collapsed'}`}
                            >
                              {msg.content || '（空内容）'}
                            </div>
                            {long && (
                              <button
                                type="button"
                                className="log-msg-toggle"
                                onClick={() =>
                                  setExpandedMsgs((prev) => ({
                                    ...prev,
                                    [idx]: !prev[idx],
                                  }))
                                }
                              >
                                {expanded ? '收起' : `展开全文（共 ${msg.content.length} 字）`}
                              </button>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="log-center-clear-row">
                {confirmingClear ? (
                  <div className="log-center-actions">
                    <small className="ub-muted">
                      {clearTargetId
                        ? '清空当前筛选故事的请求日志？正文和分支会保留。'
                        : '清空全部故事的请求日志？正文和分支会保留。'}
                    </small>
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost ub-btn-pill"
                      onClick={() => setConfirmingClear(false)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-seal ub-btn-pill"
                      data-testid="btn-confirm-clear-logs"
                      onClick={() => void handleConfirmClear()}
                    >
                      确认清空
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="ub-btn ub-btn-ghost ub-btn-pill log-center-clear-btn"
                    onClick={() => setConfirmingClear(true)}
                  >
                    {clearTargetId ? '清空该故事日志' : '清空全部日志'}
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
