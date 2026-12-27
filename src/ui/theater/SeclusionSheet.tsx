/**
 * Seclusion / Cultivation / Time-Skip Action Sheet.
 *
 * Bridges the "1 turn = 5 minutes" pacing gap cleanly across genres:
 * - Xianxia: 潜修闭关 (一夜 / 数日 / 半月 / 数月 / 自定义)
 * - Mystery: 稳固压制
 * - Wuxia: 闭关参悟
 * Automatically pairs with Fate Dice & World Timeline advance.
 */

import React, { useMemo, useState } from 'react';
import {
  buildSeclusionDraftText,
  getProgressionSkin,
  type SeclusionDirective,
} from '@core/theater/progressionEngine.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { inferWorldGenre } from '@core/theater/worldDeconstruction.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface SeclusionSheetProps {
  session: TheaterSession;
  busy?: boolean;
  onStartSeclusion: (text: string, directive: SeclusionDirective) => void;
}

export const SeclusionSheet: React.FC<SeclusionSheetProps> = ({
  session,
  busy = false,
  onStartSeclusion,
}) => {
  const genre = useMemo(
    () =>
      session.progression?.genreSkin ??
      inferWorldGenre(session.canon?.bookTitle ?? session.title, session.canon?.excerpt ?? ''),
    [session.progression?.genreSkin, session.canon?.bookTitle, session.canon?.excerpt, session.title],
  );
  const skin = getProgressionSkin(genre);
  const readyToBreak = (session.progression?.stageProgress ?? 0) >= 85;

  const [spanChoice, setSpanChoice] = useState(skin.quickSpans[1] ?? '数日');
  const [customSpan, setCustomSpan] = useState('');
  const [focusGoal, setFocusGoal] = useState(
    readyToBreak ? skin.breakthroughButton : skin.seclusionVerb,
  );
  const [advanceWorld, setAdvanceWorld] = useState(true);

  const effectiveSpan = spanChoice === 'custom' ? customSpan.trim() || '数日' : spanChoice;
  const directive: SeclusionDirective = {
    durationLabel: effectiveSpan,
    focusGoal: focusGoal.trim() || skin.seclusionVerb,
    advanceWorldTimeline: advanceWorld,
    skinGenre: genre,
  };
  const previewText = buildSeclusionDraftText(directive, skin);

  const abilityGoals = (session.progression?.abilities ?? []).map((a) => `参悟${a.name}`);
  const presetGoals = Array.from(
    new Set([
      ...(readyToBreak ? [skin.breakthroughButton] : []),
      skin.seclusionVerb,
      ...abilityGoals.slice(0, 4),
    ]),
  );

  return (
    <div className="pg-root" data-testid="seclusion-sheet">
      <section className="pg-realm-card">
        <span className="pg-kicker">{skin.sectionTitle} · 主动推进</span>
        <strong className="pg-realm-name">{skin.seclusionTitle}</strong>
        <p className="cb-muted">
          顺畅跨过一段静修时间，交由无相因果骰与主 AI 决定过程、代价与真实结果；后台自动结算境界、功法与消耗品。
        </p>

        <div className="pg-field">
          <label className="pg-field-label">时间跨度</label>
          <div className="pg-mode-row" role="group" aria-label="闭关时间跨度">
            {skin.quickSpans.map((sp) => (
              <button
                key={sp}
                type="button"
                className="pg-mode-chip"
                aria-pressed={spanChoice === sp}
                onClick={() => {
                  tactile.select();
                  setSpanChoice(sp);
                }}
              >
                {sp}
              </button>
            ))}
            <button
              type="button"
              className="pg-mode-chip"
              aria-pressed={spanChoice === 'custom'}
              onClick={() => {
                tactile.select();
                setSpanChoice('custom');
              }}
            >
              自定义
            </button>
          </div>
          {spanChoice === 'custom' && (
            <input
              className="ub-input"
              placeholder="如：三个月、整整一冬…"
              value={customSpan}
              onChange={(e) => setCustomSpan(e.target.value)}
            />
          )}
        </div>

        <div className="pg-field">
          <label className="pg-field-label">专注目标</label>
          <div className="pg-chip-list">
            {presetGoals.map((g) => (
              <button
                key={g}
                type="button"
                className="pg-goal-chip"
                aria-pressed={focusGoal === g}
                onClick={() => {
                  tactile.select();
                  setFocusGoal(g);
                }}
              >
                {g}
              </button>
            ))}
          </div>
          <input
            className="ub-input"
            data-testid="input-seclusion-goal"
            placeholder="也可自由填写本次闭关想做的事"
            value={focusGoal}
            onChange={(e) => setFocusGoal(e.target.value)}
          />
        </div>

        <label className="pg-check-row">
          <input
            type="checkbox"
            className="pg-check-input"
            checked={advanceWorld}
            onChange={(e) => {
              tactile.toggle(e.target.checked);
              setAdvanceWorld(e.target.checked);
            }}
          />
          <span className="pg-check-box" aria-hidden="true" />
          <span>同步推进外界局势与原著风向（出关后世界已变化）</span>
        </label>

        <blockquote className="pg-preview-quote">{previewText}</blockquote>

        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-confirm-seclusion"
          disabled={busy}
          onClick={() => {
            tactile.confirm();
            onStartSeclusion(previewText, directive);
          }}
        >
          {busy ? '正在推演…' : `开始${skin.seclusionTitle}`}
        </button>
      </section>
    </div>
  );
};
