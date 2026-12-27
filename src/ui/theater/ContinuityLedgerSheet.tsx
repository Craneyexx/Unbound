/**
 * ContinuityLedgerSheet (Stage 7D) — Branch-Isolated Continuity Facts, State Anchor &
 * Contradiction Arbitration Panel.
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
  applyManualStateAnchorEdit,
  buildContinuityPromptBlock,
  CONTINUITY_FACT_KIND_LABELS,
  CONTINUITY_FACT_KINDS,
  deleteContinuityFact,
  dismissTimelineAnachronism,
  isProtectedContinuityFact,
  normalizeContinuityLedger,
  partitionContinuityFacts,
  promoteAnachronismToRedline,
  resolveContinuityContradiction,
  upsertContinuityFact,
  type ContinuityFact,
  type ContinuityFactKind,
  type ContinuityLedgerState,
  type EditableAnchorField,
} from '@core/theater/continuityLedger.js';
import { countNarrativeActs } from '@core/theater/actNumbering.js';
import {
  createDefaultDivergenceProfile,
  normalizeDivergenceProfile,
} from '@core/theater/canonTimeline.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { RunAiStoryChroniclerOutcome } from './useStoryChronicler.js';
import './cinema7c.css';
import './continuity7d.css';

export interface ContinuityLedgerSheetProps {
  session: TheaterSession;
  profiles?: ModelProfile[];
  profileStore?: ModelProfileStore;
  onRunAiChronicler?: () => Promise<RunAiStoryChroniclerOutcome>;
  onSaveSession: (session: TheaterSession) => Promise<void>;
  onWarningsCleared?: () => void;
}

type LedgerTab = 'facts' | 'anchor';

const ANCHOR_FIELD_LABELS: Record<EditableAnchorField, string> = {
  currentTime: '当前时间',
  currentLocation: '当前地点',
  presentCharacters: '在场角色',
  keyItems: '随身物品',
};

function splitListInput(raw: string): string[] {
  return raw
    .split(/[,，、\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const ContinuityLedgerSheet: React.FC<ContinuityLedgerSheetProps> = ({
  session,
  profiles = [],
  profileStore,
  onRunAiChronicler,
  onSaveSession,
  onWarningsCleared,
}) => {
  const [tab, setTab] = useState<LedgerTab>('facts');
  const [ledger, setLedger] = useState<ContinuityLedgerState>(() =>
    normalizeContinuityLedger(session.continuityLedger),
  );
  const [filterKind, setFilterKind] = useState<ContinuityFactKind | 'all'>('all');
  const [managingFacts, setManagingFacts] = useState(false);

  // Add fact form
  const [newKind, setNewKind] = useState<ContinuityFactKind>('establishedFact');
  const [newSubject, setNewSubject] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newLocked, setNewLocked] = useState(true);

  // State anchor form draft
  const [timeText, setTimeText] = useState(ledger.stateAnchor.currentTime);
  const [locationText, setLocationText] = useState(ledger.stateAnchor.currentLocation);
  const [presentText, setPresentText] = useState(ledger.stateAnchor.presentCharacters.join('、'));
  const [itemsText, setItemsText] = useState(ledger.stateAnchor.keyItems.join('、'));

  const [saving, setSaving] = useState(false);
  const [chronicling, setChronicling] = useState(false);
  const [notice, setNotice] = useState('');
  const [assistance, setAssistance] = useState<AssistanceSettings | null>(null);
  const [routing, setRouting] = useState<FeatureModelRouting | null>(null);

  useEffect(() => {
    const synced = normalizeContinuityLedger(session.continuityLedger);
    setLedger(synced);
    setTimeText(synced.stateAnchor.currentTime);
    setLocationText(synced.stateAnchor.currentLocation);
    setPresentText(synced.stateAnchor.presentCharacters.join('、'));
    setItemsText(synced.stateAnchor.keyItems.join('、'));
  }, [session.continuityLedger]);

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
          ? '已开启摘要模型后台自动场记（绝不占用主 AI 输出预算）。'
          : '已关闭后台自动场记，仍可随时手动登记或点「立即复盘」。',
      );
    } catch {
      setNotice('保存自动场记开关失败，请重试。');
    }
  }

  async function handleManualChronicle() {
    if (!onRunAiChronicler || chronicling) return;
    tactile.tap();
    setChronicling(true);
    setNotice('正在由摘要模型复盘最新正文…');
    try {
      const outcome = await onRunAiChronicler();
      setNotice(outcome.message);
    } catch {
      setNotice('AI 场记复盘未能完成，正文与既有账本未受影响。');
    } finally {
      setChronicling(false);
    }
  }

  const filteredFacts = useMemo(() => {
    if (filterKind === 'all') return ledger.facts;
    return ledger.facts.filter((f) => f.kind === filterKind);
  }, [filterKind, ledger.facts]);

  const currentTurnIndex = useMemo(
    () =>
      Math.max(
        ledger.stateAnchor.effectiveTurnIndex,
        countNarrativeActs(session.messages),
      ),
    [ledger.stateAnchor.effectiveTurnIndex, session.messages],
  );

  const partitionedFacts = useMemo(
    () => partitionContinuityFacts(filteredFacts, { currentTurnIndex }),
    [filteredFacts, currentTurnIndex],
  );

  const promptPreview = useMemo(
    () => buildContinuityPromptBlock(ledger, { currentTurnIndex }),
    [ledger, currentTurnIndex],
  );

  function renderFactCard(fact: ContinuityFact) {
    const protectedFact = isProtectedContinuityFact(fact);
    return (
      <article
        key={fact.id}
        className="ub-7d-fact-card"
        data-testid="continuity-fact-item"
        data-fact-subject={fact.subject}
      >
        <div className="ub-7d-fact-head">
          <div className="ub-7d-fact-title">
            <span>{fact.subject}</span>
            <span className="ub-7c-pill">
              {CONTINUITY_FACT_KIND_LABELS[fact.kind]}
            </span>
            {protectedFact && (
              <span className="ub-7c-pill is-warm">
                {fact.locked ? '已锁定' : '受保护'}
              </span>
            )}
          </div>
          <small className="ub-7c-muted">
            {(fact.turnSequence ?? fact.effectiveTurnIndex) === 0
              ? '序幕'
              : `第 ${fact.turnSequence ?? fact.effectiveTurnIndex} 幕`}
          </small>
        </div>
        <p className="ub-7d-fact-detail">{fact.detail}</p>
        {managingFacts && (
          <div className="ub-7d-fact-foot">
            <button
              type="button"
              className="ub-btn ub-btn-pill"
              data-testid="btn-toggle-fact-lock"
              disabled={saving}
              onClick={() => void handleToggleLock(fact.id)}
            >
              {fact.locked ? '解除锁定' : '锁定防吃书'}
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              data-testid="btn-delete-continuity-fact"
              disabled={saving}
              onClick={() => void handleDeleteFact(fact.id)}
            >
              删除
            </button>
          </div>
        )}
      </article>
    );
  }

  async function commitLedger(next: ContinuityLedgerState, message: string) {
    if (saving) return;
    setSaving(true);
    setNotice('');
    try {
      setLedger(next);
      await onSaveSession({
        ...session,
        continuityLedger: next,
      });
      setNotice(message);
    } catch {
      setNotice('保存连续性账本失败，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddFact() {
    if (!newSubject.trim() || !newDetail.trim()) {
      setNotice('请填写事实主体与具体内容。');
      return;
    }
    tactile.tap();
    const next = upsertContinuityFact(ledger, {
      kind: newKind,
      subject: newSubject,
      detail: newDetail,
      locked: newLocked,
      turnSequence: Math.max(1, session.messages.length),
      effectiveTurnIndex: Math.max(1, session.messages.length),
    });
    setNewSubject('');
    setNewDetail('');
    await commitLedger(next, '已登记连续性事实并同步至本分支。');
  }

  async function handleToggleLock(factId: string) {
    const target = ledger.facts.find((f) => f.id === factId);
    if (!target) return;
    tactile.toggle(!target.locked);
    const next = upsertContinuityFact(ledger, {
      id: target.id,
      kind: target.kind,
      subject: target.subject,
      detail: target.detail,
      turnSequence: target.turnSequence,
      locked: !target.locked,
      effectiveTurnIndex: target.effectiveTurnIndex,
    });
    await commitLedger(next, target.locked ? '已解除手动锁定。' : '已锁定该事实，后续冲突将被拦截。');
  }

  async function handleDeleteFact(factId: string) {
    tactile.tap();
    const next = deleteContinuityFact(ledger, factId);
    await commitLedger(next, '已移除该连续性事实。');
  }

  async function handleResolveContradiction(
    contradictionId: string,
    resolution: 'keep-existing' | 'accept-candidate',
  ) {
    tactile.select();
    const next = resolveContinuityContradiction(ledger, contradictionId, resolution);
    await commitLedger(
      next,
      resolution === 'keep-existing'
        ? '已保留原确立事实并驳回冲突候选。'
        : '已采纳新事实并重新锁定防吃书红线。',
    );
    if (next.contradictions.length === 0 && (next.anachronisms?.length ?? 0) === 0) {
      onWarningsCleared?.();
    }
  }

  async function handlePromoteAnachronism(alertId: string) {
    if (saving) return;
    tactile.select();
    const { ledger: next, redlineText } = promoteAnachronismToRedline(
      ledger,
      alertId,
      Math.max(1, session.messages.length),
    );
    if (!redlineText) return;
    setSaving(true);
    setNotice('');
    try {
      setLedger(next);
      const baseDiv = normalizeDivergenceProfile(
        session.canonDivergence ??
          createDefaultDivergenceProfile(
            session.canon?.chapterIndex ?? 0,
            session.canon?.chapterTitle ?? '',
          ),
      );
      const existsForbidden = baseDiv.forbiddenEvents.some(
        (item) => item.trim() === redlineText.trim(),
      );
      const nextDiv = existsForbidden
        ? baseDiv
        : { ...baseDiv, forbiddenEvents: [...baseDiv.forbiddenEvents, redlineText] };
      await onSaveSession({
        ...session,
        continuityLedger: next,
        canonDivergence: nextDiv,
      });
      setNotice('已记入时间线红线并锁定防吃书，后续回合将不再提前出现。');
      if (next.contradictions.length === 0 && (next.anachronisms?.length ?? 0) === 0) {
        onWarningsCleared?.();
      }
    } catch {
      setNotice('保存时间线红线失败，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  }

  async function handleDismissAnachronism(alertId: string) {
    tactile.tap();
    const next = dismissTimelineAnachronism(ledger, alertId);
    await commitLedger(next, '已忽略该提示（视为世界原本已存在的事物）。');
    if (next.contradictions.length === 0 && (next.anachronisms?.length ?? 0) === 0) {
      onWarningsCleared?.();
    }
  }

  async function handleSaveAnchor() {
    tactile.tap();
    const patch: {
      currentTime?: string;
      currentLocation?: string;
      presentCharacters?: string[];
      keyItems?: string[];
    } = {};
    if (timeText.trim() !== ledger.stateAnchor.currentTime) {
      patch.currentTime = timeText.trim();
    }
    if (locationText.trim() !== ledger.stateAnchor.currentLocation) {
      patch.currentLocation = locationText.trim();
    }
    const nextPresent = splitListInput(presentText);
    if (nextPresent.join('\u0000') !== ledger.stateAnchor.presentCharacters.join('\u0000')) {
      patch.presentCharacters = nextPresent;
    }
    const nextItems = splitListInput(itemsText);
    if (nextItems.join('\u0000') !== ledger.stateAnchor.keyItems.join('\u0000')) {
      patch.keyItems = nextItems;
    }
    const next = applyManualStateAnchorEdit(ledger, Math.max(1, session.messages.length), patch);
    await commitLedger(next, '已更新场景与随身状态锚点（人工修订项已自动保护）。');
  }

  async function handleReleaseAnchorLock(field: EditableAnchorField) {
    tactile.tap();
    const next: ContinuityLedgerState = {
      ...ledger,
      stateAnchor: {
        ...ledger.stateAnchor,
        manuallyEditedFields: ledger.stateAnchor.manuallyEditedFields.filter((f) => f !== field),
      },
    };
    await commitLedger(next, `已解除「${ANCHOR_FIELD_LABELS[field]}」的人工保护，允许后续自动更新。`);
  }

  return (
    <div className="ub-7c-stack" data-testid="continuity-ledger-sheet">
      {!session.pureTavernMode && onRunAiChronicler ? (
        <div className="ub-7d-chronicler-strip" data-testid="ai-chronicler-bar">
          <div className="ub-7d-chronicler-copy">
            <span className={`ub-7d-status-dot ${summaryModel ? 'is-ready' : ''}`} aria-hidden="true" />
            <span className="ub-7d-chronicler-label">
              {summaryModel ? `AI 场记 · ${summaryModel.label}` : 'AI 场记 · 未配置摘要模型'}
            </span>
          </div>
          <div className="ub-7d-chronicler-actions">
            {assistance && (
              <label className="ub-7d-inline-toggle" title="每幕保存后自动更新账本、锚点与时间线">
                <input
                  type="checkbox"
                  data-testid="toggle-auto-chronicler"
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
              data-testid="btn-run-ai-chronicler"
              disabled={chronicling || saving || !summaryModel || session.messages.length === 0}
              onClick={() => void handleManualChronicle()}
            >
              {chronicling ? '复盘中…' : '立即复盘'}
            </button>
          </div>
        </div>
      ) : (
        session.pureTavernMode && (
          <p className="ub-7d-quiet-note">纯酒馆模式已开启，账本仅保存在本机，关闭后自动参与防吃书校验。</p>
        )
      )}

      <SlidingSegmented<LedgerTab>
        label="连续性账本分栏"
        value={tab}
        onChange={setTab}
        options={[
          {
            value: 'facts',
            label:
              ledger.contradictions.length + (ledger.anachronisms?.length ?? 0) > 0
                ? `此刻场记 (${ledger.contradictions.length + (ledger.anachronisms?.length ?? 0)} 待核)`
                : `此刻场记 (${ledger.facts.length})`,
            testId: 'continuity-tab-facts',
          },
          {
            value: 'anchor',
            label: '修订锚点',
            testId: 'continuity-tab-anchor',
          },
        ]}
      />

      {tab === 'facts' && (
        <>
          {/* Player-first CSS 3D Obsidian/Paper State Anchor Folio Card */}
          <section className="ub-anchor-folio-card" data-testid="continuity-anchor-summary">
            <div className="ub-anchor-folio-head">
              <div>
                <span className="ub-anchor-folio-kicker">此刻时空锚点</span>
                <strong className="ub-anchor-folio-title">
                  {ledger.stateAnchor.currentLocation || '尚未定格地点'}
                </strong>
              </div>
              <button
                type="button"
                className="ub-anchor-folio-edit"
                onClick={() => {
                  tactile.tap();
                  setTab('anchor');
                }}
              >
                修订
              </button>
            </div>
            <div className="ub-anchor-folio-grid">
              <div className="ub-anchor-folio-cell">
                <small>时间</small>
                <span>{ledger.stateAnchor.currentTime || '待记录'}</span>
              </div>
              <div className="ub-anchor-folio-cell">
                <small>地点</small>
                <span>{ledger.stateAnchor.currentLocation || '待记录'}</span>
              </div>
              <div className="ub-anchor-folio-cell">
                <small>在场人物</small>
                <span>
                  {ledger.stateAnchor.presentCharacters.length > 0
                    ? ledger.stateAnchor.presentCharacters.join(' · ')
                    : '暂无'}
                </span>
              </div>
              <div className="ub-anchor-folio-cell">
                <small>随身关键物</small>
                <span>
                  {ledger.stateAnchor.keyItems.length > 0
                    ? ledger.stateAnchor.keyItems.join(' · ')
                    : '暂无'}
                </span>
              </div>
            </div>
          </section>

          {(ledger.anachronisms?.length ?? 0) > 0 && (
            <section className="ub-7c-stack" data-testid="continuity-anachronisms-panel">
              <div className="ub-7c-row">
                <span className="ub-7c-kicker">
                  疑似时间线超前提醒（{ledger.anachronisms!.length}）
                </span>
              </div>
              {ledger.anachronisms!.map((alert) => (
                <article
                  key={alert.id}
                  className="ub-7d-anachronism-card"
                  data-testid="continuity-anachronism-card"
                >
                  <div className="ub-7d-fact-head">
                    <strong className="ub-7d-fact-title">
                      <span>{alert.term}</span>
                      {typeof alert.chapterLead === 'number' && alert.chapterLead > 0 && (
                        <span className="ub-7c-pill is-warm">
                          原著 +{alert.chapterLead} 章首现
                        </span>
                      )}
                    </strong>
                    <span className="ub-7c-muted">
                      {alert.firstChapterTitle
                        ? `首见于 ${alert.firstChapterTitle}`
                        : `第 ${alert.turnIndex} 幕`}
                    </span>
                  </div>
                  <p className="ub-7d-anachronism-reason">{alert.reason}</p>
                  {alert.evidence && (
                    <blockquote className="ub-7d-anachronism-evidence">
                      「{alert.evidence}」
                    </blockquote>
                  )}
                  <div className="ub-7d-anachronism-redline">
                    <small>建议红线：</small>
                    <span>{alert.suggestedRedline}</span>
                  </div>
                  <div className="ub-7d-conflict-actions">
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary ub-btn-pill"
                      data-testid="btn-promote-anachronism-redline"
                      disabled={saving}
                      onClick={() => void handlePromoteAnachronism(alert.id)}
                    >
                      记入时间线红线
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-pill"
                      data-testid="btn-dismiss-anachronism"
                      disabled={saving}
                      onClick={() => void handleDismissAnachronism(alert.id)}
                    >
                      忽略（本来就有）
                    </button>
                  </div>
                </article>
              ))}
            </section>
          )}

          {ledger.contradictions.length > 0 && (
            <section className="ub-7c-stack" data-testid="continuity-contradictions-panel">
              <div className="ub-7c-row">
                <span className="ub-7c-kicker">检测到 {ledger.contradictions.length} 处吃书冲突（已自动拦截）</span>
              </div>
              {ledger.contradictions.map((conflict) => (
                <article
                  key={conflict.id}
                  className="ub-7d-conflict-card"
                  data-testid="continuity-contradiction-card"
                >
                  <div className="ub-7d-fact-head">
                    <strong className="ub-7d-fact-title">
                      {conflict.subject}
                      <span className="ub-7c-pill is-warm">
                        {CONTINUITY_FACT_KIND_LABELS[conflict.kind]}
                      </span>
                    </strong>
                    <span className="ub-7c-muted">第 {conflict.turnIndex} 幕 · {conflict.reason}</span>
                  </div>
                  <div className="ub-7d-conflict-compare">
                    <div className="ub-7d-conflict-side">
                      <small>已确立真相（当前保留）</small>
                      <p>{conflict.existingFact.detail}</p>
                    </div>
                    <div className="ub-7d-conflict-side is-rejected">
                      <small>新幕冲突候选（已拦截）</small>
                      <p>{conflict.rejectedCandidate.detail}</p>
                    </div>
                  </div>
                  <div className="ub-7d-conflict-actions">
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary ub-btn-pill"
                      data-testid="btn-resolve-keep-existing"
                      disabled={saving}
                      onClick={() => void handleResolveContradiction(conflict.id, 'keep-existing')}
                    >
                      保留原真相
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-pill"
                      data-testid="btn-resolve-accept-candidate"
                      disabled={saving}
                      onClick={() => void handleResolveContradiction(conflict.id, 'accept-candidate')}
                    >
                      采纳新事实并锁定
                    </button>
                  </div>
                </article>
              ))}
            </section>
          )}

          <section className="ub-7c-card" data-testid="continuity-facts-list-card">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">既定档案</span>
                <h3 className="ub-7c-heading">共 {ledger.facts.length} 条记录</h3>
              </div>
              {ledger.facts.length > 0 && (
                <button
                  type="button"
                  className="ub-btn ub-btn-pill"
                  data-testid="btn-toggle-continuity-manage"
                  aria-pressed={managingFacts}
                  onClick={() => {
                    tactile.tap();
                    setManagingFacts((prev) => !prev);
                  }}
                >
                  {managingFacts ? '完成' : '管理'}
                </button>
              )}
            </div>

            <div className="ub-7d-filter-row" role="group" aria-label="按分类筛选事实">
              <button
                type="button"
                className="ub-7d-filter-chip"
                aria-pressed={filterKind === 'all'}
                onClick={() => setFilterKind('all')}
              >
                全部 ({ledger.facts.length})
              </button>
              {CONTINUITY_FACT_KINDS.map((k) => {
                const count = ledger.facts.filter((f) => f.kind === k).length;
                if (count === 0 && filterKind !== k) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    className="ub-7d-filter-chip"
                    aria-pressed={filterKind === k}
                    onClick={() => setFilterKind(k)}
                  >
                    {CONTINUITY_FACT_KIND_LABELS[k]} ({count})
                  </button>
                );
              })}
            </div>

            {partitionedFacts.hotFacts.length === 0 && partitionedFacts.archivedFacts.length === 0 ? (
              <p className="ub-7c-muted">
                当前分类尚无登记事实。开启自动场记或点击下方「手动登记事实」即可建档。
              </p>
            ) : (
              <div className="ub-7c-stack">
                {partitionedFacts.hotFacts.map(renderFactCard)}
                {partitionedFacts.hotFacts.length === 0 && partitionedFacts.archivedFacts.length > 0 && (
                  <p className="ub-7c-muted">
                    当前无活跃或锁定事实，较早记录已收进下方「历史归档」。
                  </p>
                )}
                {partitionedFacts.archivedFacts.length > 0 && (
                  <details className="ub-7d-fold" data-testid="continuity-archived-facts-fold">
                    <summary className="ub-7d-fold-summary">
                      <span>历史归档（{partitionedFacts.archivedFacts.length} 条）</span>
                      <small>按需自动召回 · 锁定可常驻</small>
                    </summary>
                    <div className="ub-7c-stack ub-7d-fold-body">
                      {partitionedFacts.archivedFacts.map(renderFactCard)}
                    </div>
                  </details>
                )}
              </div>
            )}
          </section>

          <details className="ub-7c-card ub-7d-fold" data-testid="continuity-add-fact-fold">
            <summary className="ub-7d-fold-summary" data-testid="btn-toggle-add-fact">
              <span>+ 手动登记事实 / 纠偏</span>
              <small>仅作用于当前分支</small>
            </summary>
            <div className="ub-7c-stack ub-7d-fold-body" data-testid="continuity-add-fact-card">
              <div className="ub-7c-row" style={{ alignItems: 'stretch' }}>
                <label className="ub-7c-field" style={{ flex: 1, minWidth: 140 }}>
                  分类
                  <select
                    className="ub-select"
                    data-testid="select-continuity-kind"
                    value={newKind}
                    onChange={(e) => setNewKind(e.target.value as ContinuityFactKind)}
                  >
                    {CONTINUITY_FACT_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {CONTINUITY_FACT_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ub-7c-field" style={{ flex: 1.4, minWidth: 150 }}>
                  主体（人物 / 物品 / 事件）
                  <input
                    className="ub-input"
                    data-testid="input-continuity-subject"
                    value={newSubject}
                    placeholder="如：青铜古镜 / 沈青知情"
                    onChange={(e) => setNewSubject(e.target.value)}
                  />
                </label>
              </div>
              <label className="ub-7c-field">
                已确立内容
                <textarea
                  className="ub-textarea"
                  rows={2}
                  data-testid="input-continuity-detail"
                  value={newDetail}
                  placeholder="如：已在渡口彻底碎裂（不可逆）"
                  onChange={(e) => setNewDetail(e.target.value)}
                />
              </label>
              <div className="ub-7c-row">
                <label className="ub-7c-check">
                  <input
                    type="checkbox"
                    data-testid="toggle-continuity-lock"
                    checked={newLocked}
                    onChange={(e) => setNewLocked(e.target.checked)}
                  />
                  <span>锁定防覆盖</span>
                </label>
                <button
                  type="button"
                  className="ub-btn ub-btn-primary ub-btn-pill"
                  data-testid="btn-add-continuity-fact"
                  disabled={saving || !newSubject.trim() || !newDetail.trim()}
                  onClick={() => void handleAddFact()}
                >
                  登记事实
                </button>
              </div>
            </div>
          </details>

          <details className="ub-7c-card ub-7d-fold">
            <summary className="ub-7d-fold-summary">
              <span>高级：查看提示词防吃书红线</span>
              <small>调试用</small>
            </summary>
            <pre className="ub-7d-preview-pre" data-testid="continuity-prompt-preview">
              {promptPreview || '当前尚无待注入的连续性锚点或事实。'}
            </pre>
          </details>
        </>
      )}

      {tab === 'anchor' && (
        <>
          <section className="ub-7c-card" data-testid="continuity-state-anchor-card">
            <span className="ub-7c-kicker">当前场景与随身状态锚点（State Anchor）</span>
            <p className="ub-7c-muted">
              手动修订后的字段会自动标记「人工保护」，防止后续自动抽取误覆盖你的纠偏。
            </p>

            <label className="ub-7c-field">
              <span>
                当前时间
                {ledger.stateAnchor.manuallyEditedFields.includes('currentTime') && (
                  <span className="ub-7c-pill" style={{ marginLeft: 8 }}>人工保护</span>
                )}
              </span>
              <input
                className="ub-input"
                data-testid="input-anchor-time"
                value={timeText}
                placeholder="例如：三更细雨夜 / 开学第三日黄昏"
                onChange={(e) => setTimeText(e.target.value)}
              />
            </label>

            <label className="ub-7c-field">
              <span>
                当前地点
                {ledger.stateAnchor.manuallyEditedFields.includes('currentLocation') && (
                  <span className="ub-7c-pill" style={{ marginLeft: 8 }}>人工保护</span>
                )}
              </span>
              <input
                className="ub-input"
                data-testid="input-anchor-location"
                value={locationText}
                placeholder="例如：城西旧渡口茶楼二层"
                onChange={(e) => setLocationText(e.target.value)}
              />
            </label>

            <label className="ub-7c-field">
              <span>
                在场角色（顿号或逗号分隔）
                {ledger.stateAnchor.manuallyEditedFields.includes('presentCharacters') && (
                  <span className="ub-7c-pill" style={{ marginLeft: 8 }}>人工保护</span>
                )}
              </span>
              <input
                className="ub-input"
                data-testid="input-anchor-present"
                value={presentText}
                placeholder="例如：林晚、沈青"
                onChange={(e) => setPresentText(e.target.value)}
              />
            </label>

            <label className="ub-7c-field">
              <span>
                随身关键物品（顿号或逗号分隔，自动忽略桌椅茶杯等背景摆设）
                {ledger.stateAnchor.manuallyEditedFields.includes('keyItems') && (
                  <span className="ub-7c-pill" style={{ marginLeft: 8 }}>人工保护</span>
                )}
              </span>
              <input
                className="ub-input"
                data-testid="input-anchor-items"
                value={itemsText}
                placeholder="例如：铜钥匙、染血密笺"
                onChange={(e) => setItemsText(e.target.value)}
              />
            </label>

            {ledger.stateAnchor.manuallyEditedFields.length > 0 && (
              <div className="ub-7d-tag-row">
                {ledger.stateAnchor.manuallyEditedFields.map((field) => (
                  <button
                    key={field}
                    type="button"
                    className="ub-7d-unlock-chip"
                    onClick={() => void handleReleaseAnchorLock(field)}
                  >
                    解除「{ANCHOR_FIELD_LABELS[field]}」保护
                  </button>
                ))}
              </div>
            )}
          </section>

          {(ledger.stateAnchor.visitedLocations.length > 0 ||
            ledger.stateAnchor.metCharacters.length > 0) && (
            <section className="ub-7c-card">
              <span className="ub-7c-kicker">本分支足迹索引</span>
              {ledger.stateAnchor.visitedLocations.length > 0 && (
                <div>
                  <small className="ub-7c-muted">已踏足地点</small>
                  <div className="ub-7d-tag-row" style={{ marginTop: 6 }}>
                    {ledger.stateAnchor.visitedLocations.map((loc) => (
                      <span key={loc} className="ub-7c-pill">
                        {loc}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {ledger.stateAnchor.metCharacters.length > 0 && (
                <div>
                  <small className="ub-7c-muted">已照面人物</small>
                  <div className="ub-7d-tag-row" style={{ marginTop: 6 }}>
                    {ledger.stateAnchor.metCharacters.map((name) => (
                      <span key={name} className="ub-7c-pill">
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          <div className="ub-cin-actions">
            <span role="status" data-testid="continuity-ledger-notice">
              {notice || '保存后立即可用于本分支防吃书注入'}
            </span>
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill"
              data-testid="btn-save-state-anchor"
              disabled={saving}
              onClick={() => void handleSaveAnchor()}
            >
              {saving ? '保存中…' : '保存状态锚点'}
            </button>
          </div>
        </>
      )}

      {tab === 'facts' && notice && (
        <p className="st-notice" role="status" data-testid="continuity-ledger-notice">
          {notice}
        </p>
      )}
    </div>
  );
};
