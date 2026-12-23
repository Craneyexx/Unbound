import React, { useLayoutEffect, useRef, useState } from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface IndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
  ready: boolean;
}

/**
 * Measures the active element inside a container and yields a pure GPU-composited
 * `translate3d(x, y, 0)` pill geometry. Updates synchronously on layout and via ResizeObserver.
 */
export function useSlidingIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  activeSelector: string,
  depsKey: string | number,
): IndicatorRect {
  const [rect, setRect] = useState<IndicatorRect>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) {
        setRect((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const next: IndicatorRect = {
        x: target.offsetLeft,
        y: target.offsetTop,
        width: target.offsetWidth,
        height: target.offsetHeight,
        ready: target.offsetWidth > 0 && target.offsetHeight > 0,
      };
      setRect((prev) =>
        prev.ready === next.ready &&
        Math.abs(prev.x - next.x) < 0.5 &&
        Math.abs(prev.y - next.y) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        Math.abs(prev.height - next.height) < 0.5
          ? prev
          : next,
      );
    };

    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(container);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [activeSelector, containerRef, depsKey]);

  return rect;
}

export interface SlidingSegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  testId?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

interface SlidingSegmentedProps<T extends string> {
  label: string;
  options: Array<SlidingSegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  role?: 'group' | 'tablist';
  className?: string;
  pillClassName?: string;
  variant?: 'default' | 'compact' | 'pill';
}

export function SlidingSegmented<T extends string>({
  label,
  options,
  value,
  onChange,
  role = 'group',
  className = '',
  pillClassName = '',
  variant = 'default',
}: SlidingSegmentedProps<T>): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeAttr = role === 'tablist' ? '[aria-selected="true"]' : '[aria-pressed="true"]';
  const indicator = useSlidingIndicator(containerRef, activeAttr, `${value}:${options.length}`);

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={label}
      className={`ub-seg ub-seg-variant-${variant} ${className}`.trim()}
      data-sliding-ready={indicator.ready ? 'true' : 'false'}
    >
      {indicator.ready && (
        <span
          aria-hidden="true"
          className={`ub-seg-pill ${pillClassName}`.trim()}
          style={{
            width: `${indicator.width}px`,
            height: `${indicator.height}px`,
            transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`,
          }}
        />
      )}
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role={role === 'tablist' ? 'tab' : undefined}
            aria-selected={role === 'tablist' ? selected : undefined}
            aria-pressed={role === 'group' ? selected : undefined}
            aria-label={opt.ariaLabel}
            data-testid={opt.testId}
            disabled={opt.disabled}
            className={`ub-seg-item ${selected ? 'is-active' : ''}`}
            onClick={() => {
              if (opt.disabled || selected) return;
              tactile.select();
              onChange(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
