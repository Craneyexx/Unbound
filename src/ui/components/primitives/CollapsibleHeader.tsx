/**
 * CollapsibleHeader (Stage 6A) — Native Large-Title Scroll-Collapsing Top Bar.
 *
 * Eliminates mobile "text-against-top-edge" crowding while delivering flagship iOS/native feel:
 * - At rest (`scrollTop < threshold`): generous top breathing space around the Noto Serif large title
 *   and baseline-aligned actions.
 * - While scrolling down (`scrollTop >= threshold`): a lightweight frosted-glass eyebrow glides
 *   into view at the top of `<main>` with a `0.5px` luminous bottom hairline and compact title
 *   (tap to scroll smoothly back to top).
 * - Zero layout-height changes during scroll (prevents scroll-jitter feedback loops);
 *   pure GPU `transform` + `opacity` transitions; full `prefers-reduced-motion` support.
 */

import React, { useEffect, useRef, useState } from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface CollapsibleHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  /** Compact metadata badge shown on the right side of the collapsed sticky eyebrow. */
  collapsedTrailing?: React.ReactNode;
  /** When true, only activates the floating sticky eyebrow on mobile (< 900px) so desktop split layouts stay uncluttered. */
  mobileOnlySticky?: boolean;
  headingLevel?: 1 | 2;
  className?: string;
  collapseThresholdPx?: number;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  testId?: string;
}

export const CollapsibleHeader: React.FC<CollapsibleHeaderProps> = ({
  title,
  subtitle,
  leading,
  actions,
  collapsedTrailing,
  mobileOnlySticky = false,
  headingLevel = 1,
  className = '',
  collapseThresholdPx = 30,
  scrollContainerRef,
  testId,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const scroller = scrollContainerRef?.current ?? node.closest('main');
    if (!scroller) return;

    let rafPending = false;
    const update = () => {
      rafPending = false;
      const next = scroller.scrollTop >= collapseThresholdPx;
      setCollapsed((prev) => (prev === next ? prev : next));
    };

    const onScroll = () => {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(update);
    };

    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [collapseThresholdPx, scrollContainerRef]);

  const scrollToTop = () => {
    const scroller = scrollContainerRef?.current ?? rootRef.current?.closest('main');
    if (!scroller) return;
    tactile.tap();
    scroller.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const HeadingTag = headingLevel === 2 ? 'h2' : 'h1';

  return (
    <div
      ref={rootRef}
      className={`ub-collapsible-wrap ${collapsed ? 'is-collapsed' : ''} ${mobileOnlySticky ? 'is-mobile-only-sticky' : ''} ${className}`.trim()}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-testid={testId}
    >
      {/* Floating frosted eyebrow bar: zero flow-height impact, glides in on scroll */}
      <div
        className="ub-collapsible-sticky"
        aria-hidden={!collapsed}
        data-testid={testId ? `${testId}-sticky` : undefined}
      >
        <div className="ub-collapsible-sticky-inner">
          <button
            type="button"
            className="ub-collapsible-sticky-title"
            tabIndex={collapsed ? 0 : -1}
            onClick={scrollToTop}
            title="回到顶部"
          >
            <span>{title}</span>
          </button>
          {collapsedTrailing && (
            <div className="ub-collapsible-sticky-trailing">{collapsedTrailing}</div>
          )}
        </div>
      </div>

      {/* Resting large editorial title row with generous breathing top space */}
      <header className="ub-collapsible-large">
        <div className="ub-collapsible-large-lead">
          {leading}
          <div className="ub-collapsible-title-stack">
            <HeadingTag className="ub-editorial-heading ub-collapsible-heading">{title}</HeadingTag>
            {subtitle && <div className="ub-collapsible-subtitle">{subtitle}</div>}
          </div>
        </div>
        {actions && <div className="ub-collapsible-actions">{actions}</div>}
      </header>
    </div>
  );
};
