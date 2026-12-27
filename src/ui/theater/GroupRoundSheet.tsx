/**
 * GroupRoundSheet (Stage 7C) — Multi-Cast Group Round Scheduler Sheet.
 *
 * Ported cleanly from YueJing's `StoryGroupRoundSheet.swift` with 3 scheduling modes:
 * sequential, random shuffle, and directed roster (allowing repeat callouts).
 */

import React, { useMemo, useState } from 'react';
import { canSpeak, type CastDossier } from '@core/theater/castDossier.js';
import {
  createGroupRound,
  GROUP_ROUND_MODE_META,
  shuffleQueueItems,
  type GroupRoundMode,
  type GroupRoundState,
} from '@core/theater/groupRound.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import './cinema7c.css';

export interface GroupRoundSheetProps {
  session: TheaterSession;
  draft: string;
  hasModel: boolean;
  onStartRound: (round: GroupRoundState) => void;
  onOpenCast: () => void;
  onGoSettings: () => void;
}

export const GroupRoundSheet: React.FC<GroupRoundSheetProps> = ({
  session,
  draft,
  hasModel,
  onStartRound,
  onOpenCast,
  onGoSettings,
}) => {
  const presentMembers = useMemo(
    () => (session.castDossiers ?? []).filter(canSpeak),
    [session.castDossiers],
  );

  const [mode, setMode] = useState<GroupRoundMode>('sequential');
  const [orderedMembers, setOrderedMembers] = useState<CastDossier[]>(() => presentMembers);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(presentMembers.map((m) => m.id)),
  );
  const [directedQueue, setDirectedQueue] = useState<string[]>(() =>
    presentMembers.slice(0, 2).map((m) => m.id),
  );
  const [useDraftFirst, setUseDraftFirst] = useState<boolean>(() => Boolean(draft.trim()));
  const [autoAdvance, setAutoAdvance] = useState<boolean>(false);
  const [error, setError] = useState('');

  const activeOrderedIds = useMemo(() => {
    if (mode === 'directed') {
      const validIds = new Set(presentMembers.map((m) => m.id));
      return directedQueue.filter((id) => validIds.has(id));
    }
    return orderedMembers.filter((m) => selectedIds.has(m.id)).map((m) => m.id);
  }, [directedQueue, mode, orderedMembers, presentMembers, selectedIds]);

  function toggleMember(id: string) {
    tactile.select();
    setError('');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function moveMember(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= orderedMembers.length) return;
    tactile.select();
    setOrderedMembers((prev) => {
      const copy = [...prev];
      const tmp = copy[index];
      copy[index] = copy[target];
      copy[target] = tmp;
      return copy;
    });
  }

  function shufflePreviewOrder() {
    tactile.select();
    setOrderedMembers((prev) => shuffleQueueItems(prev));
  }

  function addDirectedMember(id: string) {
    tactile.select();
    setDirectedQueue((prev) => [...prev, id]);
    setError('');
  }

  function removeDirectedAt(idx: number) {
    tactile.tap();
    setDirectedQueue((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleBegin() {
    setError('');
    try {
      const round = createGroupRound({
        session,
        mode,
        orderedCastIds: activeOrderedIds,
        firstAction: useDraftFirst && draft.trim() ? draft.trim() : null,
        autoAdvance,
      });
      tactile.page();
      onStartRound(round);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法启动群聊轮次，请核对在场名单。');
    }
  }

  if (presentMembers.length === 0) {
    return (
      <div className="ub-7c-stack" data-testid="group-round-sheet-empty">
        <div className="ub-7c-card">
          <h3 className="ub-7c-heading">还没有可参与群聊的在场人物</h3>
          <p className="ub-7c-muted">
            请先在「人物工作室」添加至少 1 位状态为「在场」的角色，即可安排顺序、随机或点名轮次接龙。
          </p>
          <div>
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill"
              onClick={onOpenCast}
            >
              前往人物工作室
            </button>
          </div>
        </div>
      </div>
    );
  }

  const memberById = new Map(presentMembers.map((m) => [m.id, m]));

  return (
    <div className="ub-7c-stack" data-testid="group-round-sheet">
      <SlidingSegmented<GroupRoundMode>
        label="群聊调度模式"
        value={mode}
        onChange={(next) => {
          setMode(next);
          setError('');
        }}
        options={[
          { value: 'sequential', label: '顺序接龙', testId: 'group-mode-sequential' },
          { value: 'random', label: '随机轮次', testId: 'group-mode-random' },
          { value: 'directed', label: '点名排程', testId: 'group-mode-directed' },
        ]}
      />

      <p className="ub-7c-muted">{GROUP_ROUND_MODE_META[mode].detail}</p>

      {draft.trim() && (
        <section className="ub-7c-card">
          <label className="ub-7c-check">
            <input
              type="checkbox"
              data-testid="toggle-group-use-draft"
              checked={useDraftFirst}
              onChange={(e) => setUseDraftFirst(e.target.checked)}
            />
            <span>先发出我当前的草稿行动（仅首轮消耗，不重复发送）</span>
          </label>
          <p className="ub-7c-muted" style={{ paddingLeft: 44 }}>
            「{draft.trim()}」
          </p>
        </section>
      )}

      {mode !== 'directed' ? (
        <section className="ub-7c-card">
          <div className="ub-7c-row">
            <span className="ub-7c-kicker">
              本轮参演名单 · 已选 {activeOrderedIds.length} / {orderedMembers.length} 人
            </span>
            {mode === 'random' && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-shuffle-group-order"
                onClick={shufflePreviewOrder}
              >
                重新洗牌
              </button>
            )}
          </div>
          <div className="ub-7c-stack" style={{ gap: 8 }}>
            {orderedMembers.map((member, index) => {
              const picked = selectedIds.has(member.id);
              const activeRank = picked
                ? orderedMembers
                    .slice(0, index + 1)
                    .filter((m) => selectedIds.has(m.id)).length
                : null;
              return (
                <div
                  key={member.id}
                  className={`ub-7c-roster-item ${picked ? 'is-selected' : ''}`}
                  data-testid="group-round-member-row"
                  data-cast-name={member.name}
                >
                  <button
                    type="button"
                    className="ub-7c-roster-pick"
                    aria-pressed={picked}
                    onClick={() => toggleMember(member.id)}
                  >
                    <span className="ub-7c-order-badge">{activeRank ?? '—'}</span>
                    <div>
                      <strong>{member.name}</strong>
                      {member.roleTag && (
                        <small className="ub-7c-muted" style={{ display: 'block' }}>
                          {member.roleTag}
                        </small>
                      )}
                    </div>
                  </button>
                  {mode === 'sequential' && (
                    <div className="ub-7c-move-btns">
                      <button
                        type="button"
                        aria-label={`上移 ${member.name}`}
                        disabled={index === 0}
                        onClick={() => moveMember(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`下移 ${member.name}`}
                        disabled={index === orderedMembers.length - 1}
                        onClick={() => moveMember(index, 1)}
                      >
                        ↓
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="ub-7c-card" data-testid="group-directed-builder">
          <span className="ub-7c-kicker">点击角色追加到点名队列（可重复点名）</span>
          <div className="ub-tts-voice-chips">
            {presentMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                className="ub-tts-voice-chip"
                data-testid={`directed-add-${m.name}`}
                onClick={() => addDirectedMember(m.id)}
              >
                + {m.name}
              </button>
            ))}
          </div>
          {directedQueue.length === 0 ? (
            <p className="ub-7c-muted">队列为空，请点选上方在场角色加入。</p>
          ) : (
            <div className="ub-7c-stack" style={{ gap: 6 }}>
              {directedQueue.map((id, idx) => {
                const person = memberById.get(id);
                if (!person) return null;
                return (
                  <div key={`${id}_${idx}`} className="ub-7c-roster-item is-selected">
                    <span className="ub-7c-order-badge">{idx + 1}</span>
                    <strong style={{ flex: 1 }}>{person.name}</strong>
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      onClick={() => removeDirectedAt(idx)}
                    >
                      移除
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="ub-7c-card">
        <label className="ub-7c-check">
          <input
            type="checkbox"
            data-testid="toggle-group-auto-advance"
            checked={autoAdvance}
            onChange={(e) => setAutoAdvance(e.target.checked)}
          />
          <span>本轮自动连续接龙（关闭则每轮结束后由你手动点「下一位」）</span>
        </label>
        <p className="ub-7c-muted">
          自动接龙仅限本次排定的名单，遇报错、手动中止或切换分支立即暂停，绝不后台静默续发。
        </p>
      </section>

      {error && (
        <p role="alert" className="pref-error">
          {error}
        </p>
      )}

      {!hasModel && (
        <div className="ub-7c-card">
          <p className="ub-7c-muted">尚未启用文字对话模型，请先配置后再启动群聊轮次。</p>
          <div>
            <button type="button" className="ub-btn ub-btn-pill" onClick={onGoSettings}>
              前往配置模型路线
            </button>
          </div>
        </div>
      )}

      <div className="ub-cin-actions">
        <span role="status">
          共排定 {activeOrderedIds.length} 轮发言
          {autoAdvance ? ' · 连续接龙' : ' · 逐位确认'}
        </span>
        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-start-group-round"
          disabled={!hasModel || activeOrderedIds.length === 0}
          onClick={handleBegin}
        >
          开始本轮群聊
        </button>
      </div>
    </div>
  );
};
