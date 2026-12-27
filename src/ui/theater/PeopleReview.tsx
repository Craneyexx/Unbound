/**
 * Stage 7B — AI Cast Review & Dynamic Bond Sync Bar inside Cast Studio.
 *
 * Replaces brittle local regex extraction (which misidentified locations and body descriptions
 * like "前门" / "一张略显圆润" as character names) with structured AI reasoning aligned with
 * YueJing's `StoryCastReview.swift`.
 */

import { useState } from 'react';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import type { RunAiCastReviewOutcome } from './useCastReview.js';

export function PeopleReview({
  session,
  autoEnabled,
  hasModel,
  onRunAiReview,
}: {
  session: TheaterSession;
  autoEnabled?: boolean;
  hasModel: boolean;
  onRunAiReview: () => Promise<RunAiCastReviewOutcome>;
}) {
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (session.pureTavernMode || session.enableCast === false || session.messages.length === 0) {
    return null;
  }

  const handleScan = async () => {
    if (running) return;
    tactile.tap();
    setRunning(true);
    setFeedback(null);
    try {
      const outcome = await onRunAiReview();
      setFeedback({ ok: outcome.ok, text: outcome.message });
      if (outcome.ok) tactile.confirm();
    } catch {
      setFeedback({ ok: false, text: 'AI 人物审阅未能完成，原人物档案不受影响。' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="st-stack ub-people-review" data-testid="people-review">
      <div className="st-row">
        <div>
          <strong>AI 人物建档与羁绊审阅</strong>
          <p className="ub-muted" style={{ fontSize: 12, marginTop: 2 }}>
            {autoEnabled
              ? '已开启每幕自动 AI 同步（优先辅助模型）；也可随时手动重扫最新剧情。'
              : '由 AI 精准识别到场主要角色、自动合并真名与同步配角好感羁绊，过滤地点与描写误报。'}
          </p>
        </div>
        <button
          type="button"
          className="ub-btn ub-btn-primary"
          data-testid="btn-ai-cast-review"
          disabled={running || !hasModel}
          onClick={() => void handleScan()}
        >
          <Icon name="spark" size={15} />
          {running ? 'AI 审阅中…' : 'AI 识别本幕人物'}
        </button>
      </div>
      {!hasModel && (
        <p className="ub-muted" style={{ fontSize: 12 }}>
          尚未配置文字模型；配置后即可启用 AI 自动人物建档与羁绊更新，或直接点击下方「新建人物」手动建档。
        </p>
      )}
      {feedback && (
        <p
          role="status"
          data-testid="ai-cast-review-status"
          style={{
            fontSize: 13,
            color: feedback.ok ? 'var(--ub-accent-primary)' : 'var(--ub-danger)',
          }}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
