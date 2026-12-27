/**
 * Stage 7B — Multi-Greeting Preview & Smooth Left/Right Switcher.
 *
 * Clean TypeScript/React port of YueJing's `StoryGreetingPreview.swift`:
 * - `variant="preview"`: used inside the character card picker before launching a session so
 *   players can browse `first_mes` + all `alternate_greetings` and pick their preferred opening.
 * - `variant="stage"`: rendered right below the opening turn while no user turn has been sent yet,
 *   allowing instant swipe/step switching between alternate greetings with live variable sync.
 */

import React from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import './cardBook.css';

export interface GreetingOptionItem {
  index: number;
  title: string;
  text: string;
}

export interface GreetingSwitcherProps {
  speaker: string;
  options: readonly GreetingOptionItem[];
  currentIndex: number;
  variant: 'preview' | 'stage';
  disabled?: boolean;
  onSelectIndex: (nextIndex: number) => void;
}

export function buildGreetingOptions(
  firstMes: string,
  alternateGreetings: readonly string[],
): GreetingOptionItem[] {
  const all = [firstMes, ...alternateGreetings].filter((g) => g.trim().length > 0);
  return all.map((text, idx) => ({
    index: idx,
    title: idx === 0 ? '默认开场白' : `备选开场白 ${idx}`,
    text,
  }));
}

export const GreetingSwitcher: React.FC<GreetingSwitcherProps> = ({
  speaker,
  options,
  currentIndex,
  variant,
  disabled = false,
  onSelectIndex,
}) => {
  if (options.length === 0) return null;
  const safeIndex = Math.max(0, Math.min(options.length - 1, currentIndex));
  const active = options[safeIndex];
  const hasMultiple = options.length > 1;

  const step = (delta: -1 | 1) => {
    if (disabled || !hasMultiple) return;
    const next = (safeIndex + delta + options.length) % options.length;
    tactile.select();
    onSelectIndex(next);
  };

  if (variant === 'stage') {
    if (!hasMultiple) return null;
    return (
      <div
        className="cb-greeting-stage-bar ub-yue-paper"
        data-testid="stage-greeting-switcher"
        role="region"
        aria-label="切换本局开场白"
      >
        <div className="cb-greeting-stage-meta">
          <span className="cb-greeting-stage-label">
            <Icon name="spark" size={14} />
            开场白切换
          </span>
          <strong data-testid="stage-greeting-counter">
            {active.title} · {safeIndex + 1} / {options.length}
          </strong>
        </div>
        <div className="cb-greeting-stage-controls">
          <button
            type="button"
            className="cb-greeting-step-btn"
            data-testid="btn-stage-greeting-prev"
            disabled={disabled}
            aria-label="上一条开场白"
            onClick={() => step(-1)}
          >
            <Icon name="prev" size={16} />
          </button>
          <div className="cb-greeting-dots" role="tablist" aria-label="选择开场白编号">
            {options.map((opt) => (
              <button
                key={opt.index}
                type="button"
                role="tab"
                aria-selected={opt.index === safeIndex}
                aria-label={`${opt.title}（第 ${opt.index + 1} 条）`}
                className={`cb-greeting-dot ${opt.index === safeIndex ? 'is-active' : ''}`}
                disabled={disabled}
                onClick={() => {
                  if (opt.index !== safeIndex) {
                    tactile.select();
                    onSelectIndex(opt.index);
                  }
                }}
              />
            ))}
          </div>
          <button
            type="button"
            className="cb-greeting-step-btn"
            data-testid="btn-stage-greeting-next"
            disabled={disabled}
            aria-label="下一条开场白"
            onClick={() => step(1)}
          >
            <Icon name="next" size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="cb-greeting-preview ub-yue-paper"
      data-testid="greeting-preview-card"
      role="region"
      aria-label={`${speaker}的开场白预览`}
    >
      <div className="cb-greeting-preview-head">
        <strong>{speaker}</strong>
        <span>
          {active.title} · {safeIndex + 1} / {options.length}
        </span>
      </div>
      <div
        key={safeIndex}
        className="cb-greeting-preview-body"
        data-testid="greeting-preview-text"
      >
        {active.text}
      </div>
      {hasMultiple && (
        <div className="cb-greeting-preview-nav">
          <button
            type="button"
            className="cb-greeting-step-btn"
            data-testid="btn-greeting-preview-prev"
            disabled={disabled}
            aria-label="上一条开场白"
            onClick={() => step(-1)}
          >
            <Icon name="prev" size={16} />
          </button>
          <div className="cb-greeting-dots">
            {options.map((opt) => (
              <button
                key={opt.index}
                type="button"
                aria-label={opt.title}
                className={`cb-greeting-dot ${opt.index === safeIndex ? 'is-active' : ''}`}
                onClick={() => {
                  if (opt.index !== safeIndex) {
                    tactile.select();
                    onSelectIndex(opt.index);
                  }
                }}
              />
            ))}
          </div>
          <button
            type="button"
            className="cb-greeting-step-btn"
            data-testid="btn-greeting-preview-next"
            disabled={disabled}
            aria-label="下一条开场白"
            onClick={() => step(1)}
          >
            <Icon name="next" size={16} />
          </button>
        </div>
      )}
    </div>
  );
};
