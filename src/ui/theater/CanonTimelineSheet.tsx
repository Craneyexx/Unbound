/**
 * CanonTimelineSheet (Stage 7D) — Living Canon Timeline, Horizon Pacing,
 * Divergence Sandbox & Offstage Threads Editor.
 *
 * Aligned with YueJing's `StoryCanonTimelineEditor.swift`:
 * - Strictly modifies only the active branch (never touches the original book or sibling branches).
 * - Supports player agency, reference scope & excerpt count, horizon pace & manual segment step,
 *   altered causes, divergence level, forbidden events, canon event anchors (4 states), and
 *   offstage actor threads, with live prompt block preview.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  resolveFeatureProfiles,
  type AssistanceSettings,
  type FeatureModelRouting,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import {
  buildCanonTimelinePromptBlock,
  CANON_EVENT_STATUS_LABELS,
  CANON_EVENT_STATUSES,
  CANON_HORIZON_PACE_META,
  CANON_HORIZON_PACES,
  createDefaultDivergenceProfile,
  normalizeDivergenceProfile,
  STORY_PLAYER_AGENCIES,
  STORY_PLAYER_AGENCY_HINTS,
  STORY_PLAYER_AGENCY_LABELS,
  STORY_REFERENCE_SCOPE_LABELS,
  STORY_REFERENCE_SCOPES,
  type CanonDivergenceProfile,
  type CanonEventAnchor,
  type CanonEventStatus,
  type CanonHorizonPace,
  type OffstageThread,
  type StoryPlayerAgency,
  type StoryReferenceScope,
} from '@core/theater/canonTimeline.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { CanonDivergenceSvg } from './CanonDivergenceSvg.js';
import type { RunAiStoryChroniclerOutcome } from './useStoryChronicler.js';
import './cinema7c.css';
import './continuity7d.css';

export interface CanonTimelineSheetProps {
  session: TheaterSession;
  profiles?: ModelProfile[];
  profileStore?: ModelProfileStore;
  onRunAiChronicler?: () => Promise<RunAiStoryChroniclerOutcome>;
  onSaveSession: (session: TheaterSession) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

type TimelineTab = 'overview' | 'sandbox' | 'events';

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export const CanonTimelineSheet: React.FC<CanonTimelineSheetProps> = ({
  session,
  profiles = [],
  profileStore,
  onRunAiChronicler,
  onSaveSession,
  onDirtyChange,
}) => {
  const initial = useMemo(
    () =>
      session.canonDivergence
        ? normalizeDivergenceProfile(session.canonDivergence)
        : createDefaultDivergenceProfile(
            session.canon?.chapterIndex ?? 0,
            session.canon?.chapterTitle ?? '',
          ),
    [session.canon?.chapterIndex, session.canon?.chapterTitle, session.canonDivergence],
  );

  const [tab, setTab] = useState<TimelineTab>('overview');
  const [agency, setAgency] = useState<StoryPlayerAgency>(initial.agency);
  const [scope, setScope] = useState<StoryReferenceScope>(initial.references.scope);
  const [excerptText, setExcerptText] = useState<string>(
    initial.references.excerptCount === null ? '' : String(initial.references.excerptCount),
  );
  const [horizon, setHorizon] = useState(initial.horizon);
  const [level, setLevel] = useState<number>(initial.level);
  const [causesText, setCausesText] = useState<string>(initial.alteredCauses.join('\n'));
  const [forbiddenText, setForbiddenText] = useState<string>(initial.forbiddenEvents.join('\n'));
  const [events, setEvents] = useState<CanonEventAnchor[]>(initial.pendingCanonEvents);
  const [threads, setThreads] = useState<OffstageThread[]>(initial.offstageThreads);
  const [editingEventIds, setEditingEventIds] = useState<Record<string, boolean>>({});
  const [editingThreadIds, setEditingThreadIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [chronicling, setChronicling] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [assistance, setAssistance] = useState<AssistanceSettings | null>(null);
  const [routing, setRouting] = useState<FeatureModelRouting | null>(null);

  useEffect(() => {
    if (!profileStore) return;
    let alive = true;
    void Promise.all([
      profileStore.getAssistance().catch(() => null),
      profileStore.getFeatureRouting().catch(() => null),
    ]).then(([a, r]) => {
      if (!alive) return;
      if (a) setAssistance(a);
      if (r) setRouting(r);
    });
    return () => {
      alive = false;
    };
  }, [profileStore]);

  // Sync draft when background/manual AI Chronicler updates session.canonDivergence
  useEffect(() => {
    setAgency(initial.agency);
    setScope(initial.references.scope);
    setExcerptText(initial.references.excerptCount === null ? '' : String(initial.references.excerptCount));
    setHorizon(initial.horizon);
    setLevel(initial.level);
    setCausesText(initial.alteredCauses.join('\n'));
    setForbiddenText(initial.forbiddenEvents.join('\n'));
    setEvents(initial.pendingCanonEvents);
    setThreads(initial.offstageThreads);
  }, [initial]);

  const summaryModel = useMemo(
    () => resolveFeatureProfiles(profiles, routing, 'summary', false)[0] ?? null,
    [profiles, routing],
  );

  async function handleToggleAutoChronicle(checked: boolean) {
    if (!profileStore || !assistance) return;
    tactile.toggle(checked);
    const next: AssistanceSettings = { ...assistance, chronicle: checked };
    setAssistance(next);
    try {
      await profileStore.saveAssistance(next);
      setNotice(
        checked
          ? '已开启摘要模型后台自动场记（自动追踪偏离因果、事件状态与暗线）。'
          : '已关闭后台自动场记，仍可随时手动编辑或点「立即复盘」。',
      );
    } catch {
      setNotice('保存自动场记开关失败，请重试。');
    }
  }

  async function handleManualChronicle() {
    if (!onRunAiChronicler || chronicling) return;
    tactile.tap();
    setChronicling(true);
    setProblem('');
    setNotice('正在由摘要模型复盘原著偏离与场外暗线…');
    try {
      const outcome = await onRunAiChronicler();
      setNotice(outcome.message);
      onDirtyChange?.(false);
    } catch {
      setProblem('AI 场记复盘未能完成，当前编辑未丢失。');
    } finally {
      setChronicling(false);
    }
  }

  const markDirty = () => {
    onDirtyChange?.(true);
    setNotice('');
    setProblem('');
  };

  const prepared = useMemo<CanonDivergenceProfile>(() => {
    const parsedCount = excerptText.trim() === '' ? null : Number.parseInt(excerptText.trim(), 10);
    return {
      level: Number.isFinite(level) ? Math.max(0, Math.round(level)) : 0,
      alteredCauses: splitLines(causesText),
      pendingCanonEvents: events.map((e) => ({
        ...e,
        chapterTitle: e.chapterTitle.trim(),
        summary: e.summary.trim(),
        note: e.note.trim(),
      })),
      offstageThreads: threads.map((t) => ({
        ...t,
        actorName: t.actorName.trim(),
        goal: t.goal.trim(),
        progress: t.progress.trim(),
        revealThrough: t.revealThrough.trim(),
      })),
      references: {
        scope,
        excerptCount: parsedCount !== null && Number.isFinite(parsedCount) && parsedCount >= 1 ? parsedCount : null,
      },
      agency,
      horizon,
      forbiddenEvents: splitLines(forbiddenText),
    };
  }, [agency, causesText, events, excerptText, forbiddenText, horizon, level, scope, threads]);

  const promptPreview = useMemo(() => buildCanonTimelinePromptBlock(prepared), [prepared]);

  function addEventAnchor() {
    tactile.tap();
    markDirty();
    const id = `ce_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setEvents((prev) => [
      ...prev,
      {
        id,
        chapterTitle: session.canon?.chapterTitle ?? '',
        summary: '',
        status: 'upcoming',
        note: '',
      },
    ]);
    setEditingEventIds((prev) => ({ ...prev, [id]: true }));
  }

  function updateEvent(id: string, patch: Partial<CanonEventAnchor>) {
    markDirty();
    setEvents((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function removeEvent(id: string) {
    tactile.tap();
    markDirty();
    setEvents((prev) => prev.filter((item) => item.id !== id));
    setEditingEventIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function addOffstageThread() {
    tactile.tap();
    markDirty();
    const id = `ot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setThreads((prev) => [
      ...prev,
      {
        id,
        actorName: '',
        goal: '',
        progress: '',
        revealThrough: '',
        resolved: false,
      },
    ]);
    setEditingThreadIds((prev) => ({ ...prev, [id]: true }));
  }

  function updateThread(id: string, patch: Partial<OffstageThread>) {
    markDirty();
    setThreads((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function removeThread(id: string) {
    tactile.tap();
    markDirty();
    setThreads((prev) => prev.filter((item) => item.id !== id));
    setEditingThreadIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function applyWorldSandboxPreset(mode: 'canon' | 'butterfly' | 'free') {
    tactile.select();
    markDirty();
    if (mode === 'canon') {
      setScope('guarded');
      setHorizon((prev) => ({ ...prev, pace: 'active', paused: false }));
    } else if (mode === 'butterfly') {
      setScope('guarded');
      setHorizon((prev) => ({ ...prev, pace: 'dynamic', paused: false }));
    } else {
      setScope('openingOnly');
      setHorizon((prev) => ({ ...prev, pace: 'silent', paused: true }));
    }
  }

  async function handleSave() {
    if (saving) return;
    if (session.canon && scope !== 'openingOnly' && excerptText.trim() !== '') {
      const n = Number.parseInt(excerptText.trim(), 10);
      if (!Number.isFinite(n) || n < 1) {
        setProblem('匹配片段数请填正整数，或留空表示不限。');
        return;
      }
    }
    if (prepared.pendingCanonEvents.some((e) => !e.summary)) {
      setProblem('请补全原著事件概要，或移除空白事件项。');
      setTab('events');
      return;
    }
    if (prepared.offstageThreads.some((t) => !t.actorName || !t.goal)) {
      setProblem('请写明场外人物姓名与目标，或移除空白暗线。');
      setTab('events');
      return;
    }

    setSaving(true);
    setProblem('');
    try {
      await onSaveSession({
        ...session,
        canonDivergence: prepared,
      });
      onDirtyChange?.(false);
      setNotice('已保存本分支的原著时间线与偏离沙盒设定。');
    } catch {
      setProblem('保存未能完成，改动仍保留在当前页面，请检查本机存储。');
    } finally {
      setSaving(false);
    }
  }

  const hasCanonBook = Boolean(session.canon);

  return (
    <div className="ub-7c-stack" data-testid="canon-timeline-sheet">
      {!session.pureTavernMode && onRunAiChronicler ? (
        <div className="ub-7d-chronicler-strip" data-testid="timeline-ai-chronicler-bar">
          <div className="ub-7d-chronicler-copy">
            <span className={`ub-7d-status-dot ${summaryModel ? 'is-ready' : ''}`} aria-hidden="true" />
            <span className="ub-7d-chronicler-label">
              {summaryModel ? `AI 场记 · ${summaryModel.label}` : 'AI 场记 · 未配置摘要模型'}
            </span>
          </div>
          <div className="ub-7d-chronicler-actions">
            {assistance && (
              <label className="ub-7d-inline-toggle" title="每幕保存后自动追踪偏离因果、事件状态与暗线">
                <input
                  type="checkbox"
                  data-testid="toggle-timeline-auto-chronicler"
                  checked={assistance.chronicle === true}
                  disabled={saving || chronicling}
                  onChange={(e) => void handleToggleAutoChronicle(e.target.checked)}
                />
                <span>自动</span>
              </label>
            )}
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill ub-7d-compact-btn"
              data-testid="btn-run-timeline-chronicler"
              disabled={chronicling || saving || !summaryModel || session.messages.length === 0}
              onClick={() => void handleManualChronicle()}
            >
              {chronicling ? '复盘中…' : '立即复盘'}
            </button>
          </div>
        </div>
      ) : (
        session.pureTavernMode && (
          <p className="ub-7d-quiet-note">纯酒馆模式已开启，时间线仅保存在本机，关闭后参与提示词推演。</p>
        )
      )}

      {problem && (
        <p className="st-notice" role="alert" data-testid="canon-timeline-error">
          {problem}
        </p>
      )}

      <SlidingSegmented<TimelineTab>
        label="原著时间线分栏"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'overview', label: '分叉图谱', testId: 'timeline-tab-overview' },
          { value: 'sandbox', label: '沙盒规则', testId: 'timeline-tab-sandbox' },
          {
            value: 'events',
            label: `事件暗线 (${events.length + threads.length})`,
            testId: 'timeline-tab-events',
          },
        ]}
      />

      {tab === 'overview' && (
        <>
          <CanonDivergenceSvg
            level={level}
            chapterTitle={horizon.lastChapterTitle || session.canon?.chapterTitle || session.title}
            events={events}
            alteredCausesCount={prepared.alteredCauses.length}
            offstageCount={threads.filter((t) => !t.resolved).length}
            hasCanonBook={hasCanonBook}
          />

          <section className="ub-7c-card" data-testid="canon-overview-causes">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">已改写的因果</span>
                <h3 className="ub-7c-heading">
                  {prepared.alteredCauses.length > 0
                    ? `已偏离原著 ${prepared.alteredCauses.length} 处`
                    : '尚未记录因果偏离'}
                </h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                onClick={() => setTab('sandbox')}
              >
                编辑规则
              </button>
            </div>
            {prepared.alteredCauses.length > 0 ? (
              <ul className="ub-7d-readable-list">
                {prepared.alteredCauses.map((cause, i) => (
                  <li key={`${i}_${cause}`}>{cause}</li>
                ))}
              </ul>
            ) : (
              <p className="ub-7c-muted">
                当前支线仍沿原著脉络前行。你在剧场中改变关键事件后，AI 场记或你均可在此记下蝴蝶效应。
              </p>
            )}
          </section>

          <section className="ub-7c-card" data-testid="canon-overview-events">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">原著事件节点与幕后暗线</span>
                <h3 className="ub-7c-heading">
                  {events.length} 项节点 · {threads.filter((t) => !t.resolved).length} 条活跃暗线
                </h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                onClick={() => setTab('events')}
              >
                管理节点
              </button>
            </div>
            {events.length === 0 && threads.length === 0 ? (
              <p className="ub-7c-muted">暂无登记的事件节点或场外暗线。</p>
            ) : (
              <div className="ub-7d-overview-items">
                {events.map((ev) => (
                  <div key={ev.id} className="ub-7d-overview-row">
                    <span className={`ub-7d-event-badge is-${ev.status}`}>
                      {CANON_EVENT_STATUS_LABELS[ev.status]}
                    </span>
                    <div className="ub-7d-overview-copy">
                      <strong>{ev.summary || '未命名事件'}</strong>
                      <small>{ev.chapterTitle || ev.note || '原著节点'}</small>
                    </div>
                  </div>
                ))}
                {threads.map((th) => (
                  <div key={th.id} className="ub-7d-overview-row">
                    <span className={`ub-7d-event-badge ${th.resolved ? 'is-unfolded' : 'is-upcoming'}`}>
                      {th.resolved ? '已收束' : '暗线'}
                    </span>
                    <div className="ub-7d-overview-copy">
                      <strong>{th.actorName || '场外人物'} · {th.goal || '未定目标'}</strong>
                      <small>{th.progress || th.revealThrough || '尚待风声传出'}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'sandbox' && (
        <>
          <section className="ub-7c-card" data-testid="canon-agency-scope-card">
            <span className="ub-7c-kicker">一键沙盒风格</span>
            <div className="ub-7d-preset-strip" role="group" aria-label="快捷沙盒风格">
              <button
                type="button"
                className="ub-7d-preset-pill"
                aria-pressed={scope === 'guarded' && horizon.pace === 'active'}
                onClick={() => applyWorldSandboxPreset('canon')}
              >
                <strong>尊重原著</strong>
                <small>紧扣脉络</small>
              </button>
              <button
                type="button"
                className="ub-7d-preset-pill"
                aria-pressed={scope === 'guarded' && horizon.pace === 'dynamic'}
                onClick={() => applyWorldSandboxPreset('butterfly')}
              >
                <strong>动态蝴蝶效应</strong>
                <small>改写即生效</small>
              </button>
              <button
                type="button"
                className="ub-7d-preset-pill"
                aria-pressed={scope === 'openingOnly' || horizon.pace === 'silent'}
                onClick={() => applyWorldSandboxPreset('free')}
              >
                <strong>彻底脱轨</strong>
                <small>自由原创</small>
              </button>
            </div>

            <label className="ub-7c-field">
              防抢话与代演控制（角色自主权）
              <select
                className="ub-select"
                data-testid="select-player-agency"
                value={agency}
                onChange={(e) => {
                  markDirty();
                  setAgency(e.target.value as StoryPlayerAgency);
                }}
              >
                {STORY_PLAYER_AGENCIES.map((opt) => (
                  <option key={opt} value={opt}>
                    {STORY_PLAYER_AGENCY_LABELS[opt]}
                  </option>
                ))}
              </select>
              <small className="ub-7c-muted" style={{ marginTop: 4, display: 'block' }}>
                {STORY_PLAYER_AGENCY_HINTS[agency]}
              </small>
            </label>

            {hasCanonBook && (
              <details className="ub-7d-fold" data-testid="canon-reference-bounds-fold">
                <summary className="ub-7d-fold-summary">
                  <span>进阶原著参考边界</span>
                  <small>{STORY_REFERENCE_SCOPE_LABELS[scope].slice(0, 6)}</small>
                </summary>
                <div className="ub-7c-stack ub-7d-fold-body">
                  <label className="ub-7c-field">
                    原著参考范围
                    <select
                      className="ub-select"
                      data-testid="select-reference-scope"
                      value={scope}
                      onChange={(e) => {
                        markDirty();
                        setScope(e.target.value as StoryReferenceScope);
                      }}
                    >
                      {STORY_REFERENCE_SCOPES.map((opt) => (
                        <option key={opt} value={opt}>
                          {STORY_REFERENCE_SCOPE_LABELS[opt]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {scope !== 'openingOnly' && (
                    <label className="ub-7c-field">
                      每轮匹配片段上限（留空表示不限）
                      <input
                        className="ub-input"
                        inputMode="numeric"
                        data-testid="input-excerpt-count"
                        value={excerptText}
                        placeholder="默认 6 条，留空不限"
                        onChange={(e) => {
                          markDirty();
                          setExcerptText(e.target.value);
                        }}
                      />
                    </label>
                  )}
                </div>
              </details>
            )}
          </section>

          {hasCanonBook && (
            <section className="ub-7c-card" data-testid="canon-horizon-card">
              <div className="ub-7c-row">
                <div>
                  <span className="ub-7c-kicker">原著沙盒风向</span>
                  <h3 className="ub-7c-heading">
                    {horizon.lastChapterTitle || session.canon?.chapterTitle || '当前章节'} · 第{' '}
                    {horizon.segmentIndex + 1} 段
                  </h3>
                </div>
                <span className="ub-7c-pill">{CANON_HORIZON_PACE_META[horizon.pace].title}</span>
              </div>

              <label className="ub-7c-field">
                风向推进节奏
                <select
                  className="ub-select"
                  data-testid="select-horizon-pace"
                  value={horizon.pace}
                  onChange={(e) => {
                    markDirty();
                    setHorizon((prev) => ({
                      ...prev,
                      pace: e.target.value as CanonHorizonPace,
                    }));
                  }}
                >
                  {CANON_HORIZON_PACES.map((p) => (
                    <option key={p} value={p}>
                      {CANON_HORIZON_PACE_META[p].title}
                    </option>
                  ))}
                </select>
                <small className="ub-7c-muted">{CANON_HORIZON_PACE_META[horizon.pace].summary}</small>
              </label>

              {horizon.pace !== 'silent' && (
                <>
                  <div className="ub-7d-horizon-step">
                    <button
                      type="button"
                      className="ub-btn ub-btn-pill"
                      data-testid="btn-horizon-back"
                      disabled={horizon.segmentIndex === 0}
                      onClick={() => {
                        tactile.tap();
                        markDirty();
                        setHorizon((prev) => ({
                          ...prev,
                          segmentIndex: Math.max(0, prev.segmentIndex - 1),
                          turnsWithoutCanonTouch: 0,
                        }));
                      }}
                    >
                      回退一段
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-pill"
                      data-testid="btn-horizon-forward"
                      onClick={() => {
                        tactile.tap();
                        markDirty();
                        setHorizon((prev) => ({
                          ...prev,
                          segmentIndex: prev.segmentIndex + 1,
                          turnsWithoutCanonTouch: 0,
                        }));
                      }}
                    >
                      推进一段
                    </button>
                  </div>
                  <label className="ub-7c-check">
                    <input
                      type="checkbox"
                      data-testid="toggle-horizon-paused"
                      checked={horizon.paused}
                      onChange={(e) => {
                        tactile.toggle(e.target.checked);
                        markDirty();
                        setHorizon((prev) => ({ ...prev, paused: e.target.checked }));
                      }}
                    />
                    <span>暂停自动推进风向窗</span>
                  </label>
                </>
              )}
            </section>
          )}

          <section className="ub-7c-card" data-testid="canon-divergence-causes-card">
            <div className="ub-7c-row">
              <span className="ub-7c-kicker">改写因果与禁演清单</span>
              <span className="ub-7c-pill is-warm" data-testid="divergence-level-badge">
                分歧度 {level}
              </span>
            </div>

            <label className="ub-7c-field">
              已改写的因果（每行一条）
              <textarea
                className="ub-textarea"
                rows={3}
                data-testid="input-altered-causes"
                value={causesText}
                placeholder="例如：主角在城西渡口提前截获密笺，林晚未赴死局"
                onChange={(e) => {
                  markDirty();
                  setCausesText(e.target.value);
                }}
              />
            </label>

            <label className="ub-7c-field">
              分歧度数值
              <input
                type="number"
                min={0}
                className="ub-input"
                data-testid="input-divergence-level"
                value={level}
                onChange={(e) => {
                  markDirty();
                  setLevel(Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0));
                }}
              />
            </label>

            <label className="ub-7c-field">
              本局禁演清单（每行一条）
              <textarea
                className="ub-textarea"
                rows={2}
                data-testid="input-forbidden-events"
                value={forbiddenText}
                placeholder="例如：强行复演原著渡口伏击灭门桥段"
                onChange={(e) => {
                  markDirty();
                  setForbiddenText(e.target.value);
                }}
              />
            </label>
          </section>
        </>
      )}

      {tab === 'events' && (
        <>
          <section className="ub-7c-card" data-testid="canon-events-section">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">原著事件锚点</span>
                <h3 className="ub-7c-heading">标记待发生、已发生、已改写或已失效</h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-add-canon-event"
                onClick={addEventAnchor}
              >
                + 增加事件
              </button>
            </div>

            {events.length === 0 ? (
              <p className="ub-7c-muted">
                尚未登记原著事件锚点。标记为「已失效」后，模型将被严禁触发该桥段。
              </p>
            ) : (
              <div className="ub-7c-stack">
                {events.map((ev, idx) => {
                  const isEditing = Boolean(editingEventIds[ev.id]);
                  if (!isEditing) {
                    return (
                      <article
                        key={ev.id}
                        className="ub-7d-story-card"
                        data-testid="canon-event-card"
                      >
                        <div className="ub-7d-story-head">
                          <span className={`ub-7d-event-badge is-${ev.status}`}>
                            {CANON_EVENT_STATUS_LABELS[ev.status]}
                          </span>
                          <strong className="ub-7d-story-title">
                            {ev.summary || `事件锚点 #${idx + 1}`}
                          </strong>
                          <div className="ub-7d-story-actions">
                            <button
                              type="button"
                              className="ub-7d-item-remove"
                              onClick={() =>
                                setEditingEventIds((prev) => ({ ...prev, [ev.id]: true }))
                              }
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="ub-7d-item-remove"
                              onClick={() => removeEvent(ev.id)}
                            >
                              移除
                            </button>
                          </div>
                        </div>
                        {(ev.chapterTitle || ev.note) && (
                          <p className="ub-7d-story-body">
                            {ev.chapterTitle && <span>{ev.chapterTitle}</span>}
                            {ev.chapterTitle && ev.note && ' · '}
                            {ev.note && <span>{ev.note}</span>}
                          </p>
                        )}
                      </article>
                    );
                  }
                  return (
                    <article
                      key={ev.id}
                      className="ub-7c-sheet-item"
                      data-testid="canon-event-card"
                    >
                      <div className="ub-7d-item-bar">
                        <strong>事件锚点 #{idx + 1}</strong>
                        <div className="ub-7d-story-actions">
                          <button
                            type="button"
                            className="ub-7d-item-remove"
                            onClick={() =>
                              setEditingEventIds((prev) => ({ ...prev, [ev.id]: false }))
                            }
                          >
                            收起
                          </button>
                          <button
                            type="button"
                            className="ub-7d-item-remove"
                            onClick={() => removeEvent(ev.id)}
                          >
                            移除
                          </button>
                        </div>
                      </div>
                      <label className="ub-7c-field">
                        章节或时点
                        <input
                          className="ub-input"
                          data-testid="input-event-chapter"
                          value={ev.chapterTitle}
                          placeholder="如：第三章 · 雨夜渡口"
                          onChange={(e) => updateEvent(ev.id, { chapterTitle: e.target.value })}
                        />
                      </label>
                      <label className="ub-7c-field">
                        事件概要
                        <textarea
                          className="ub-textarea"
                          rows={2}
                          data-testid="input-event-summary"
                          value={ev.summary}
                          placeholder="如：青铜古镜在渡口易手"
                          onChange={(e) => updateEvent(ev.id, { summary: e.target.value })}
                        />
                      </label>
                      <div className="ub-7d-status-grid" role="group" aria-label="事件状态">
                        {CANON_EVENT_STATUSES.map((st: CanonEventStatus) => (
                          <button
                            key={st}
                            type="button"
                            className={'ub-7d-status-btn' + (st === 'averted' ? ' is-averted' : '')}
                            data-testid={`event-status-${st}`}
                            aria-pressed={ev.status === st}
                            onClick={() => {
                              tactile.select();
                              updateEvent(ev.id, { status: st });
                            }}
                          >
                            {CANON_EVENT_STATUS_LABELS[st]}
                          </button>
                        ))}
                      </div>
                      <label className="ub-7c-field">
                        前提、改写原因或后续影响（可选）
                        <textarea
                          className="ub-textarea"
                          rows={2}
                          data-testid="input-event-note"
                          value={ev.note}
                          placeholder="如：因主角提前毁镜，此局前提已破坏"
                          onChange={(e) => updateEvent(ev.id, { note: e.target.value })}
                        />
                      </label>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="ub-7c-card" data-testid="offstage-threads-section">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">幕后场外暗线</span>
                <h3 className="ub-7c-heading">未结束的暗线会随剧情自然演化</h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-add-offstage-thread"
                onClick={addOffstageThread}
              >
                + 添加暗线
              </button>
            </div>

            {threads.length === 0 ? (
              <p className="ub-7c-muted">
                尚未登记场外行动。可在剧情推进中由 AI 场记自动汇总，或点击右上角手动添加。
              </p>
            ) : (
              <div className="ub-7c-stack">
                {threads.map((th, idx) => {
                  const isEditing = Boolean(editingThreadIds[th.id]);
                  if (!isEditing) {
                    return (
                      <article
                        key={th.id}
                        className="ub-7d-story-card"
                        data-testid="offstage-thread-card"
                      >
                        <div className="ub-7d-story-head">
                          <span
                            className={`ub-7d-event-badge ${th.resolved ? 'is-unfolded' : 'is-upcoming'}`}
                          >
                            {th.resolved ? '已收束' : '暗线'}
                          </span>
                          <strong className="ub-7d-story-title">
                            {th.actorName || `场外人物 #${idx + 1}`}
                          </strong>
                          <div className="ub-7d-story-actions">
                            <button
                              type="button"
                              className="ub-7d-item-remove"
                              onClick={() =>
                                setEditingThreadIds((prev) => ({ ...prev, [th.id]: true }))
                              }
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="ub-7d-item-remove"
                              onClick={() => removeThread(th.id)}
                            >
                              移除
                            </button>
                          </div>
                        </div>
                        {th.goal && (
                          <p className="ub-7d-story-body">
                            <b>目标：</b>
                            {th.goal}
                          </p>
                        )}
                        {th.progress && (
                          <p className="ub-7d-story-body">
                            <b>进展：</b>
                            {th.progress}
                          </p>
                        )}
                        {th.revealThrough && (
                          <p className="ub-7d-story-meta">风声渠道：{th.revealThrough}</p>
                        )}
                      </article>
                    );
                  }
                  return (
                    <article
                      key={th.id}
                      className="ub-7c-sheet-item"
                      data-testid="offstage-thread-card"
                    >
                      <div className="ub-7d-item-bar">
                        <strong>场外暗线 #{idx + 1}</strong>
                        <div className="ub-7d-story-actions">
                          <button
                            type="button"
                            className="ub-7d-item-remove"
                            onClick={() =>
                              setEditingThreadIds((prev) => ({ ...prev, [th.id]: false }))
                            }
                          >
                            收起
                          </button>
                          <button
                            type="button"
                            className="ub-7d-item-remove"
                            onClick={() => removeThread(th.id)}
                          >
                            移除
                          </button>
                        </div>
                      </div>
                      <label className="ub-7c-field">
                        谁在场外行动
                        <input
                          className="ub-input"
                          data-testid="input-thread-actor"
                          value={th.actorName}
                          placeholder="如：陈掌柜"
                          onChange={(e) => updateThread(th.id, { actorName: e.target.value })}
                        />
                      </label>
                      <label className="ub-7c-field">
                        目标（尚未实现，不作为既成事实）
                        <input
                          className="ub-input"
                          data-testid="input-thread-goal"
                          value={th.goal}
                          placeholder="如：赶在三更前把假账本送出城"
                          onChange={(e) => updateThread(th.id, { goal: e.target.value })}
                        />
                      </label>
                      <label className="ub-7c-field">
                        已发生的进展（可选）
                        <textarea
                          className="ub-textarea"
                          rows={2}
                          data-testid="input-thread-progress"
                          value={th.progress}
                          placeholder="如：已雇好城南快马"
                          onChange={(e) => updateThread(th.id, { progress: e.target.value })}
                        />
                      </label>
                      <label className="ub-7c-field">
                        消息可能经由何处传出（可选）
                        <input
                          className="ub-input"
                          data-testid="input-thread-reveal"
                          value={th.revealThrough}
                          placeholder="如：茶楼跑堂的醉话或城门守卒巡查"
                          onChange={(e) => updateThread(th.id, { revealThrough: e.target.value })}
                        />
                      </label>
                      <label className="ub-7c-check">
                        <input
                          type="checkbox"
                          checked={th.resolved}
                          onChange={(e) => {
                            tactile.toggle(e.target.checked);
                            updateThread(th.id, { resolved: e.target.checked });
                          }}
                        />
                        <span>已收束此暗线（不再继续注入）</span>
                      </label>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <details className="ub-7c-card ub-7d-fold">
        <summary className="ub-7d-fold-summary">
          <span>高级：预览提示词时间线注入内容</span>
          <small>调试用</small>
        </summary>
        <pre className="ub-7d-preview-pre" data-testid="canon-timeline-prompt-preview">
          {promptPreview || '当前尚无待注入的时间线沙盒内容。'}
        </pre>
      </details>

      <div className="ub-cin-actions">
        <span role="status" data-testid="canon-timeline-notice">
          {notice || '保存后仅影响本分支后续推演'}
        </span>
        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-save-canon-timeline"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? '保存中…' : '保存时间线沙盒'}
        </button>
      </div>
    </div>
  );
};
