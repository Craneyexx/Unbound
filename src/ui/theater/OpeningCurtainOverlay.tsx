/**
 * OpeningCurtainOverlay — 1.2s GLSL-inspired soft radial ink-gold reveal
 * shown once on freshly launched stories (tap/click/Esc to skip immediately).
 * Auto-skipped when `reducedMotion` or `lite` performance tier is active.
 */

import React, { useEffect } from 'react';

export interface OpeningCurtainOverlayProps {
  title: string;
  subtitle?: string;
  protagonistName?: string;
  onDone: () => void;
}

export const OpeningCurtainOverlay: React.FC<OpeningCurtainOverlayProps> = ({
  title,
  subtitle,
  protagonistName,
  onDone,
}) => {
  useEffect(() => {
    const timer = window.setTimeout(onDone, 1250);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        onDone();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [onDone]);

  return (
    <div
      className="st-opening-curtain"
      role="presentation"
      data-testid="opening-curtain-overlay"
      onClick={onDone}
    >
      <div className="st-opening-curtain-veil" aria-hidden="true" />
      <div className="st-opening-curtain-card">
        <span className="st-opening-curtain-seal" aria-hidden="true">
          {protagonistName?.trim().slice(0, 1) || '启'}
        </span>
        <span className="st-opening-curtain-kicker">卷首 · 序幕</span>
        <h2 className="st-opening-curtain-title">{title}</h2>
        {subtitle && <p className="st-opening-curtain-sub">{subtitle}</p>}
        <small className="st-opening-curtain-hint">轻点任意处跳过</small>
      </div>
    </div>
  );
};
