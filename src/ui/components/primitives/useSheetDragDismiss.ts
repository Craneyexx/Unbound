import { useCallback, useRef, useState } from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface SheetDragDismissOptions {
  onDismiss: () => void;
  disabled?: boolean;
  /** Threshold in px to trigger dismiss on release (default 88px). */
  distanceThreshold?: number;
  /** Downward flick velocity threshold in px/ms (default 0.52). */
  velocityThreshold?: number;
  /** Optional scroll container ref: only allow drag when scrollTop <= 0. */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
}

export interface SheetDragDismissResult {
  /** Current Y translation in px (>= 0 downward, subtle rubber-band negative upward). */
  offsetY: number;
  /** True while user is actively dragging the handle/header. */
  isDragging: boolean;
  /** Suggested backdrop opacity multiplier (0.25..1). */
  backdropOpacity: number;
  /** Inline style to apply to the sheet element (transform only). */
  sheetStyle: React.CSSProperties;
  /** Pointer handlers to attach to the sheet drag handle / header. */
  dragHandlers: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  };
}

/**
 * Native-grade downward drag-to-dismiss hook with upward rubber-band damping.
 * Strictly animates GPU `transform: translate3d()` and never hijacks interactive buttons/inputs.
 */
export function useSheetDragDismiss({
  onDismiss,
  disabled = false,
  distanceThreshold = 88,
  velocityThreshold = 0.52,
  scrollContainerRef,
}: SheetDragDismissOptions): SheetDragDismissResult {
  const [offsetY, setOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const stateRef = useRef<{
    active: boolean;
    pointerId: number;
    startY: number;
    startTime: number;
    lastY: number;
    lastTime: number;
    velocity: number;
  }>({
    active: false,
    pointerId: -1,
    startY: 0,
    startTime: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });

  const finishDrag = useCallback(
    (finalDy: number, velocity: number) => {
      stateRef.current.active = false;
      setIsDragging(false);
      if (finalDy >= distanceThreshold || (finalDy > 28 && velocity >= velocityThreshold)) {
        setOffsetY(0);
        tactile.sheetClose();
        onDismiss();
      } else {
        setOffsetY(0);
      }
    },
    [distanceThreshold, onDismiss, velocityThreshold],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      // Never hijack clicks on buttons, links, or form controls inside the header
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea, [role="button"]')) return;
      const scroller = scrollContainerRef?.current;
      if (scroller && scroller.scrollTop > 2) return;

      const now = performance.now();
      stateRef.current = {
        active: true,
        pointerId: e.pointerId,
        startY: e.clientY,
        startTime: now,
        lastY: e.clientY,
        lastTime: now,
        velocity: 0,
      };
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore on synthetic events
      }
    },
    [disabled, scrollContainerRef],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const st = stateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;

    const now = performance.now();
    const rawDy = e.clientY - st.startY;
    const dt = Math.max(1, now - st.lastTime);
    st.velocity = (e.clientY - st.lastY) / dt;
    st.lastY = e.clientY;
    st.lastTime = now;

    // 1:1 follow downward; gentle rubber-band resistance upward
    const damped = rawDy >= 0 ? rawDy : -Math.min(18, Math.pow(-rawDy, 0.62));
    setOffsetY(damped);
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const st = stateRef.current;
      if (!st.active || st.pointerId !== e.pointerId) return;
      const rawDy = e.clientY - st.startY;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      finishDrag(rawDy, st.velocity);
    },
    [finishDrag],
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const st = stateRef.current;
      if (!st.active || st.pointerId !== e.pointerId) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      stateRef.current.active = false;
      setIsDragging(false);
      setOffsetY(0);
    },
    [],
  );

  const backdropOpacity = offsetY > 0 ? Math.max(0.22, 1 - offsetY / 360) : 1;

  const sheetStyle: React.CSSProperties =
    offsetY !== 0 || isDragging
      ? {
          transform: `translate3d(0, ${offsetY.toFixed(1)}px, 0)`,
          transition: isDragging ? 'none' : 'transform 240ms var(--ub-ease-spring)',
        }
      : {
          transition: 'transform 240ms var(--ub-ease-spring)',
        };

  return {
    offsetY,
    isDragging,
    backdropOpacity,
    sheetStyle,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
