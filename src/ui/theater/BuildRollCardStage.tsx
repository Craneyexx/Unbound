import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KEEPSAKE_TIER_META,
  TRAIT_TIER_META,
  type CharacterKeepsake,
  type CharacterTrait,
} from '@core/theater/characterBuild.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export type BlindBoxRevealItem =
  | { kind: 'trait'; item: CharacterTrait; chargedTickets: number; rollNonce: number }
  | { kind: 'keepsake'; item: CharacterKeepsake; chargedTickets: number; rollNonce: number };

export interface BuildRollCardStageProps {
  reveal: BlindBoxRevealItem;
  canRollAgain: boolean;
  rollChargeLabel: string;
  onAccept: () => void;
  onRollAgain: () => void;
  onDiscard: () => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (document.documentElement.dataset.reducedMotion === 'true') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const BuildRollCardStage: React.FC<BuildRollCardStageProps> = ({
  reveal,
  canRollAgain,
  rollChargeLabel,
  onAccept,
  onRollAgain,
  onDiscard,
}) => {
  const reduced = prefersReducedMotion();
  const [flipped, setFlipped] = useState(reduced);
  const [settled, setSettled] = useState(reduced);
  const sceneRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setFlipped(true);
      setSettled(true);
      return;
    }
    setFlipped(false);
    setSettled(false);
    let settleTimer: number | null = null;
    const raf = window.requestAnimationFrame(() => {
      setFlipped(true);
      tactile.cardFlip();
      settleTimer = window.setTimeout(() => {
        setSettled(true);
        if (reveal.kind === 'trait' && reveal.item.tier === 'flaw') {
          tactile.warning();
        } else if (
          (reveal.kind === 'trait' && (reveal.item.tier === 'rare' || reveal.item.tier === 'legendary')) ||
          (reveal.kind === 'keepsake' && reveal.item.tier === 'relic')
        ) {
          tactile.jadeChime();
        }
      }, 540);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [reveal.rollNonce, reveal.kind, reveal.item.tier]);

  const handleSkipFlip = () => {
    if (!settled) {
      tactile.tap();
      setFlipped(true);
      setSettled(true);
    }
  };

  // GPU-composited pointer tilt + holographic sheen spot (transform & CSS vars only, disabled under reducedMotion)
  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion() || !sceneRef.current) return;
    const rect = sceneRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
    sceneRef.current.style.setProperty('--tilt-x', `${(-ny * 6.5).toFixed(2)}deg`);
    sceneRef.current.style.setProperty('--tilt-y', `${(nx * 8.5).toFixed(2)}deg`);
    sceneRef.current.style.setProperty('--foil-x', `${(50 + nx * 42).toFixed(1)}%`);
    sceneRef.current.style.setProperty('--foil-y', `${(50 + ny * 42).toFixed(1)}%`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    if (!sceneRef.current) return;
    sceneRef.current.style.setProperty('--tilt-x', '0deg');
    sceneRef.current.style.setProperty('--tilt-y', '0deg');
    sceneRef.current.style.setProperty('--foil-x', '50%');
    sceneRef.current.style.setProperty('--foil-y', '50%');
  }, []);

  const tierKey = reveal.item.tier;
  const tierTitle =
    reveal.kind === 'trait'
      ? TRAIT_TIER_META[reveal.item.tier].title
      : KEEPSAKE_TIER_META[reveal.item.tier].title;
  const isFlaw = reveal.kind === 'trait' && reveal.item.tier === 'flaw';
  const summaryText =
    reveal.kind === 'trait' ? reveal.item.summary : reveal.item.description;
  const categoryText =
    reveal.kind === 'trait' ? reveal.item.category : '随身奇物';

  return (
    <div
      className={`wiz-blindbox-stage tier-${tierKey} ${settled ? 'is-settled' : ''}`}
      data-testid={reveal.kind === 'trait' ? 'blindbox-trait-stage' : 'blindbox-keepsake-stage'}
      data-flip-state={settled ? 'revealed' : flipped ? 'flipping' : 'back'}
      data-tier={tierKey}
    >
      <div
        ref={sceneRef}
        className={`wiz-flip-card-scene tier-${tierKey}`}
        onClick={handleSkipFlip}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        role="button"
        tabIndex={0}
        aria-label={settled ? `${tierTitle} ${reveal.item.name}` : '点击跳过翻牌动画'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleSkipFlip();
          }
        }}
      >
        <div className="wiz-flip-tilt">
          <div className={`wiz-flip-card-inner ${flipped ? 'is-flipped' : ''}`}>
            {/* Back face: sealed foil blind box */}
            <div className="wiz-flip-face wiz-flip-back" aria-hidden={flipped}>
              <div className="wiz-flip-back-frame">
                <span className="wiz-flip-seal">未完</span>
                <small>轻点跳过翻牌</small>
              </div>
            </div>

            {/* Front face: revealed holographic physical tier card */}
            <div className={`wiz-flip-face wiz-flip-front ub-yue-paper tier-${tierKey}`}>
              <div className="wiz-flip-holo" aria-hidden="true" />
              <div className="wiz-flip-sheen" aria-hidden="true" />
              <div className="wiz-flip-front-head">
                <span className={`wiz-tier-pill tier-${tierKey}`}>{tierTitle}</span>
                <strong className="wiz-flip-name">{reveal.item.name}</strong>
                <span className="wiz-flip-cat">{categoryText}</span>
              </div>

              <p className="wiz-flip-summary">{summaryText}</p>
              {reveal.item.promptRule && (
                <p className="wiz-flip-rule">规则锚点：{reveal.item.promptRule}</p>
              )}

              {isFlaw && (
                <div className="wiz-misfortune-banner" data-testid="blindbox-misfortune-banner">
                  <strong>
                    厄运补偿 +{reveal.chargedTickets > 0 ? 1 : 0} 点
                  </strong>
                  <span>
                    {reveal.chargedTickets > 0
                      ? `收下短板将退还 ${reveal.chargedTickets} 点门票并额外返还短板点数与 +1 点补偿`
                      : '收下短板将计入角色档案'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className={`wiz-flip-actions ${settled ? 'is-visible' : ''}`}>
        <button
          type="button"
          className={`ub-btn ub-btn-primary wiz-flip-accept tier-${tierKey}`}
          data-testid={reveal.kind === 'trait' ? 'btn-accept-rolled-trait' : 'btn-accept-rolled-keepsake'}
          onClick={() => {
            tactile.confirm();
            onAccept();
          }}
        >
          收下加入
        </button>
        <button
          type="button"
          className="ub-btn ub-btn-ghost"
          data-testid={reveal.kind === 'trait' ? 'btn-reroll-trait' : 'btn-reroll-keepsake'}
          disabled={!canRollAgain}
          onClick={() => {
            tactile.tap();
            onRollAgain();
          }}
        >
          再抽一次（{rollChargeLabel}）
        </button>
        <button
          type="button"
          className="ub-btn ub-btn-ghost"
          data-testid={reveal.kind === 'trait' ? 'btn-discard-rolled-trait' : 'btn-discard-rolled-keepsake'}
          onClick={() => {
            tactile.tap();
            onDiscard();
          }}
        >
          放弃
        </button>
      </div>
    </div>
  );
};
