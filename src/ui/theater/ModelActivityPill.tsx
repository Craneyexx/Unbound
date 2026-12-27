import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ACTIVITY_FLASH_MS,
  formatActivityElapsed,
  getRecentPopoverActivities,
  isRetryableActivity,
  retryButtonLabel,
  summarizeActivityPill,
  type ModelActivityItem,
} from '@core/theater/modelActivity.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface ModelActivityPillProps {
  sessionId: string;
  activities: readonly ModelActivityItem[];
  compact?: boolean;
  onRetry: (item: ModelActivityItem) => void;
  onDismiss: (id: string) => void;
  onClearFinished: () => void;
  onOpenContinuity?: () => void;
  onOpenLogs?: () => void;
}

function statusBadgeLabel(status: ModelActivityItem['status']): string {
  switch (status) {
    case 'running':
      return '进行中';
    case 'done':
      return '已完成';
    case 'degraded':
      return '已降级本地';
    case 'error':
      return '未完成';
  }
}

export function ModelActivityPill({
  sessionId,
  activities,
  compact = false,
  onRetry,
  onDismiss,
  onClearFinished,
  onOpenContinuity,
  onOpenLogs,
}: ModelActivityPillProps) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(
    () => getRecentPopoverActivities(activities, sessionId),
    [activities, sessionId],
  );

  // Only tick while at least one task is running, popover is open with running tasks,
  // or a freshly completed item is still inside its 2.5s auto-fade window.
  const hasRunning = groups.active.length > 0;
  const flashExpiry = useMemo(() => {
    let maxEnd = 0;
    for (const item of groups.recent) {
      if (typeof item.endedAt === 'number' && item.status !== 'error') {
        maxEnd = Math.max(maxEnd, item.endedAt + DEFAULT_ACTIVITY_FLASH_MS);
      }
    }
    return maxEnd;
  }, [groups.recent]);

  useEffect(() => {
    const currentNow = Date.now();
    setNow(currentNow);
    if (!hasRunning && flashExpiry <= currentNow) {
      return;
    }
    if (hasRunning) {
      const id = window.setInterval(() => setNow(Date.now()), 1000);
      return () => window.clearInterval(id);
    }
    const remaining = Math.max(50, flashExpiry - currentNow + 30);
    const timer = window.setTimeout(() => setNow(Date.now()), remaining);
    return () => window.clearTimeout(timer);
  }, [hasRunning, flashExpiry, activities]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Close popover when switching stories
  useEffect(() => {
    setOpen(false);
  }, [sessionId]);

  const summary = useMemo(
    () => summarizeActivityPill(activities, sessionId, now),
    [activities, sessionId, now],
  );

  const runningKinds = useMemo(
    () => new Set(groups.active.map((item) => item.kind)),
    [groups.active],
  );

  if (!summary.visible && !open) return null;

  const items = [...groups.active, ...groups.recent];
  const hasFinished = groups.recent.length > 0;
  const pillTone = summary.visible ? summary.tone : groups.recent[0]?.status === 'error' ? 'error' : 'success';

  return (
    <div ref={wrapRef} className={`st-activity-wrap ${compact ? 'is-compact' : ''}`}>
      <button
        type="button"
        className="st-activity-pill"
        data-testid="theater-model-activity-pill"
        data-tone={pillTone}
        aria-expanded={open}
        aria-label={summary.visible ? `模型活动：${summary.fullLabel}` : '查看最近模型活动'}
        onClick={() => {
          tactile.tap();
          setOpen((prev) => !prev);
        }}
      >
        <span className="st-activity-dot" aria-hidden="true" />
        <span className="st-activity-label-full">{summary.visible ? summary.fullLabel : '模型活动'}</span>
        <span className="st-activity-label-compact">{summary.visible ? summary.compactLabel : '活动'}</span>
      </button>

      {open && (
        <div
          className="st-activity-popover"
          data-testid="theater-model-activity-popover"
          role="dialog"
          aria-label="模型活动与重试面板"
        >
          <div className="st-activity-pop-head">
            <div className="st-activity-pop-title">
              <strong>模型活动</strong>
              <span className="st-activity-pop-count">
                {groups.active.length > 0
                  ? `${groups.active.length} 项进行中`
                  : summary.failedCount > 0
                    ? `${summary.failedCount} 项未完成`
                    : '已就绪'}
              </span>
            </div>
            {hasFinished && (
              <button
                type="button"
                className="st-activity-text-btn"
                data-testid="btn-activity-clear"
                onClick={() => {
                  tactile.tap();
                  onClearFinished();
                }}
              >
                清空记录
              </button>
            )}
          </div>

          <div className="st-activity-list">
            {items.length === 0 ? (
              <p className="st-activity-empty">当前无活跃或待处理的模型任务。</p>
            ) : (
              items.map((item) => {
                const retryable = isRetryableActivity(item);
                const retryLabel = retryButtonLabel(item);
                const kindBusy =
                  item.retryMode === 'post_turn'
                    ? runningKinds.has('post_turn')
                    : item.retryMode === 'narration_resume'
                      ? runningKinds.has('narration')
                      : item.retryMode === 'opening'
                        ? runningKinds.has('opening')
                        : item.retryMode === 'cinema'
                          ? runningKinds.has('cinema')
                          : false;
                const retryTestId =
                  item.retryMode === 'post_turn'
                    ? 'btn-activity-retry-post-turn'
                    : item.retryMode === 'narration_save_only'
                      ? 'btn-activity-retry-save'
                      : item.retryMode === 'narration_resume'
                        ? 'btn-activity-retry-narration'
                        : `btn-activity-retry-${item.retryMode}`;
                return (
                  <article
                    key={item.id}
                    className="st-activity-item"
                    data-status={item.status}
                    data-kind={item.kind}
                  >
                    <div className="st-activity-item-top">
                      <span className="st-activity-item-title">{item.title}</span>
                      <span className="st-activity-item-meta">
                        <span className="st-activity-status-tag" data-status={item.status}>
                          {statusBadgeLabel(item.status)}
                        </span>
                        <span className="st-activity-elapsed">
                          {formatActivityElapsed(item.startedAt, item.endedAt, now)}
                        </span>
                      </span>
                    </div>
                    <div className="st-activity-item-model">
                      <span>{item.routeLabel || '默认路线'}</span>
                      {item.modelName && item.modelName !== item.routeLabel && (
                        <code>{item.modelName}</code>
                      )}
                    </div>
                    {item.status === 'running' && item.phase && (
                      <p className="st-activity-item-detail">{item.phase}</p>
                    )}
                    {item.status !== 'running' && item.detail && !item.errorMessage && (
                      <p className="st-activity-item-detail">{item.detail}</p>
                    )}
                    {item.errorMessage && (
                      <p className="st-activity-item-error">
                        {item.errorMessage}
                        {typeof item.requestSent === 'boolean' && (
                          <span className="st-activity-sent-tag">
                            {item.requestSent ? '请求已发出' : '未发出请求'}
                          </span>
                        )}
                      </p>
                    )}
                    {(retryable || item.status === 'error' || item.status === 'degraded') && (
                      <div className="st-activity-item-actions">
                        {retryable && (
                          <button
                            type="button"
                            className="st-activity-action-primary"
                            data-testid={retryTestId}
                            disabled={kindBusy}
                            onClick={() => {
                              tactile.tap();
                              onRetry(item);
                            }}
                          >
                            {kindBusy ? '执行中…' : retryLabel}
                          </button>
                        )}
                        {item.status === 'degraded' && item.persistentWarning && onOpenContinuity && (
                          <button
                            type="button"
                            className="st-activity-action-primary"
                            data-testid="btn-activity-open-continuity"
                            onClick={() => {
                              tactile.tap();
                              setOpen(false);
                              onOpenContinuity();
                            }}
                          >
                            查看/记入红线
                          </button>
                        )}
                        {item.status === 'degraded' && onOpenLogs && (
                          <button
                            type="button"
                            className="st-activity-text-btn"
                            onClick={() => {
                              tactile.tap();
                              setOpen(false);
                              onOpenLogs();
                            }}
                          >
                            查日志
                          </button>
                        )}
                        {(item.status === 'error' || item.status === 'degraded') && (
                          <button
                            type="button"
                            className="st-activity-text-btn is-muted"
                            data-testid="btn-activity-dismiss"
                            onClick={() => {
                              tactile.tap();
                              onDismiss(item.id);
                            }}
                          >
                            × 忽略
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          {onOpenLogs && (
            <div className="st-activity-pop-foot">
              <button
                type="button"
                className="st-activity-log-link"
                data-testid="btn-activity-open-logs"
                onClick={() => {
                  tactile.tap();
                  setOpen(false);
                  onOpenLogs();
                }}
              >
                查看完整请求日志 →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
