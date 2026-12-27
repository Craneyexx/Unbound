/**
 * SanctuaryViewport (Stage 6A) — Reusable React Mount Container for 3D Sanctuary Scenes.
 *
 * - Connects any 3D scene factory to the single shared `SanctuaryEngine` WebGL context.
 * - Handles touch/mouse micro-parallax, Raycasting tap picking (`pickTargets`), and
 *   observable idle attribute (`data-3d-idle="true" | "false"`) + render mode (`data-3d-mode`).
 * - Respects `sanctuary3dMode: 'full' | 'lite'`, `prefers-reduced-motion`, and missing WebGL,
 *   seamlessly rendering `fallback` (2.5D luminous craft view) with zero errors or blank screens.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { Camera, Intersection, Object3D, Scene } from 'three';
import { useTheme } from '@app/ThemeProvider.js';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import {
  resolveSanctuaryRenderMode,
  stepParallax,
  type ParallaxState,
} from '@core/theme/sanctuary3dLogic.js';
import { useFeedback } from '@ui/feedback/tactileFeedback.js';
import {
  detectSanctuaryWebGLSupport,
  disposeSharedSanctuaryEngine,
  getSharedSanctuaryEngine,
  type SanctuaryEngine,
  type SanctuaryFrameContext,
} from './SanctuaryEngine.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';

export interface SanctuaryViewportSceneHandle {
  scene: Scene;
  camera: Camera;
  /** Optional list of pickable 3D objects for pointer raycasting. */
  getPickTargets?: () => Object3D[];
  /**
   * Called each active demand-driven frame. Return `true` to keep animating,
   * or `false` when visual state is settled so the engine enters 0%-GPU idle sleep.
   */
  update: (
    ctx: SanctuaryFrameContext & {
      parallaxX: number;
      parallaxY: number;
    },
  ) => boolean;
  onResize?: (width: number, height: number) => void;
  onThemeChange?: (themeId: BuiltinThemeId) => void;
  onPick?: (hit: Intersection | null) => void;
  onLongPressPick?: (hit: Intersection | null) => void;
  onDragDelta?: (dx: number, dy: number) => void;
  /** Optional horizontal swipe preview (in px) while preserving vertical page scroll (`pan-y`). */
  onSwipePreview?: (totalDx: number) => void;
  /** Called on pointer release/cancel after a horizontal swipe gesture. */
  onSwipeEnd?: (totalDx: number, cancelled: boolean) => void;
  onHover?: (hit: Intersection | null) => void;
  dispose?: () => void;
}

export type SanctuarySceneFactory = (args: {
  engine: SanctuaryEngine;
  materials: SanctuaryMaterialLibrary;
  themeId: BuiltinThemeId;
  invalidate: () => void;
}) => SanctuaryViewportSceneHandle;

export interface SanctuaryViewportProps {
  sceneId: string;
  createScene: SanctuarySceneFactory;
  fallback: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  testId?: string;
  /** Enables subtle touch/pointer parallax when interacting. Defaults to true. */
  enableParallax?: boolean;
  /** When true, horizontal pointer drags route to `scene.onDragDelta` (e.g. rotating an inspected 3D book). */
  captureDrag?: boolean;
  /** Optional external signal key to wake the scene (e.g. selection change). */
  invalidateKey?: string | number;
  children?: React.ReactNode;
}

export const SanctuaryViewport: React.FC<SanctuaryViewportProps> = ({
  sceneId,
  createScene,
  fallback,
  className = '',
  style,
  ariaLabel,
  testId,
  enableParallax = true,
  captureDrag = false,
  invalidateKey,
  children,
}) => {
  const { presetId } = useTheme();
  const { prefs, isReducedMotion } = useFeedback();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sceneHandleRef = useRef<SanctuaryViewportSceneHandle | null>(null);
  const parallaxRef = useRef<ParallaxState>({
    currentX: 0,
    currentY: 0,
    targetX: 0,
    targetY: 0,
  });
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    active: boolean;
    longPressFired: boolean;
    horizontalSwiping: boolean;
    pointerId: number;
  }>({
    x: 0,
    y: 0,
    lastX: 0,
    lastY: 0,
    active: false,
    longPressFired: false,
    horizontalSwiping: false,
    pointerId: -1,
  });
  const longPressTimerRef = useRef<number | null>(null);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const [webglFailed, setWebglFailed] = useState(false);

  const webglSupported = !webglFailed && detectSanctuaryWebGLSupport();
  const resolvedMode = resolveSanctuaryRenderMode({
    mode: prefs.sanctuary3dMode,
    reducedMotion: isReducedMotion,
    webglSupported,
  });
  const [isIdle, setIsIdle] = useState(() => resolvedMode !== 'webgl');

  // If user explicitly chooses `lite` mode, release the shared WebGL context to guarantee 0 GPU usage
  useEffect(() => {
    if (prefs.sanctuary3dMode === 'lite') {
      disposeSharedSanctuaryEngine();
    }
  }, [prefs.sanctuary3dMode]);

  useEffect(() => {
    if (resolvedMode !== 'webgl') {
      setIsIdle(true);
      return;
    }

    setIsIdle(false);
    const host = hostRef.current;
    if (!host) return;

    let handle: SanctuaryViewportSceneHandle | null = null;
    const engine = getSharedSanctuaryEngine();

    try {
      handle = createScene({
        engine,
        materials: engine.getMaterials(),
        themeId: presetId,
        invalidate: () => engine.invalidate(),
      });
      sceneHandleRef.current = handle;

      engine.mount(
        host,
        {
          id: sceneId,
          scene: handle.scene,
          camera: handle.camera,
          onFrame: (ctx) => {
            const pStep = stepParallax(parallaxRef.current, ctx.dtSeconds, 9.5, 0.0012);
            parallaxRef.current = pStep.next;
            const sceneWantsMore = handle!.update({
              ...ctx,
              parallaxX: pStep.next.currentX,
              parallaxY: pStep.next.currentY,
            });
            return sceneWantsMore || !pStep.settled;
          },
          onResize: (w, h) => handle?.onResize?.(w, h),
          onThemeChange: (nextTheme) => handle?.onThemeChange?.(nextTheme),
          onContextLost: () => setWebglFailed(true),
          onContextRestored: () => setWebglFailed(false),
          onIdleChange: (idle) => setIsIdle(idle),
        },
        presetId,
        viewportRef.current,
      );
    } catch {
      setWebglFailed(true);
    }

    return () => {
      engine.unmount(sceneId);
      handle?.dispose?.();
      if (sceneHandleRef.current === handle) {
        sceneHandleRef.current = null;
      }
    };
    // Theme updates are routed via engine.setTheme below without rebuilding the scene
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedMode, sceneId, createScene]);

  useEffect(() => {
    if (resolvedMode !== 'webgl') return;
    const engine = getSharedSanctuaryEngine();
    engine.setTheme(presetId);
  }, [presetId, resolvedMode]);

  useEffect(() => {
    if (resolvedMode !== 'webgl' || invalidateKey === undefined) return;
    getSharedSanctuaryEngine().invalidate();
  }, [invalidateKey, resolvedMode]);

  const updateParallaxFromPointer = (clientX: number, clientY: number) => {
    if (!enableParallax || resolvedMode !== 'webgl') return;
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    parallaxRef.current.targetX = Math.max(-1, Math.min(1, nx));
    parallaxRef.current.targetY = Math.max(-1, Math.min(1, ny));
    getSharedSanctuaryEngine().invalidate();
  };

  const resetParallax = () => {
    if (!enableParallax || resolvedMode !== 'webgl') return;
    if (parallaxRef.current.targetX === 0 && parallaxRef.current.targetY === 0) return;
    parallaxRef.current.targetX = 0;
    parallaxRef.current.targetY = 0;
    getSharedSanctuaryEngine().invalidate();
  };

  useEffect(() => {
    return () => {
      clearLongPressTimer();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resolvedMode !== 'webgl') return;
    // Ignore clicks originating from overlaid interactive DOM controls
    if ((e.target as HTMLElement | null)?.closest('.ub-sanctuary-overlay button, .ub-sanctuary-overlay input')) {
      return;
    }
    clearLongPressTimer();
    pointerDownRef.current = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      active: true,
      longPressFired: false,
      horizontalSwiping: false,
      pointerId: e.pointerId,
    };
    if (captureDrag && e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
    }
    if (!captureDrag) {
      updateParallaxFromPointer(e.clientX, e.clientY);
    }

    const handle = sceneHandleRef.current;
    if (handle?.onLongPressPick && handle.getPickTargets) {
      const startX = e.clientX;
      const startY = e.clientY;
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        if (!pointerDownRef.current.active) return;
        const currentHandle = sceneHandleRef.current;
        if (!currentHandle?.onLongPressPick || !currentHandle.getPickTargets) return;
        const hits = getSharedSanctuaryEngine().pickAtClientPoint(
          startX,
          startY,
          currentHandle.getPickTargets(),
        );
        if (hits[0]) {
          pointerDownRef.current.longPressFired = true;
          currentHandle.onLongPressPick(hits[0]);
          getSharedSanctuaryEngine().invalidate();
        }
      }, 420);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resolvedMode !== 'webgl') return;
    const down = pointerDownRef.current;
    if (down.active) {
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved > 10) {
        clearLongPressTimer();
      }
      if (captureDrag && sceneHandleRef.current?.onDragDelta) {
        const dx = e.clientX - down.lastX;
        const dy = e.clientY - down.lastY;
        down.lastX = e.clientX;
        down.lastY = e.clientY;
        if (dx !== 0 || dy !== 0) {
          sceneHandleRef.current.onDragDelta(dx, dy);
          getSharedSanctuaryEngine().invalidate();
        }
        return;
      }
      if (!captureDrag && sceneHandleRef.current?.onSwipePreview) {
        const totalDx = e.clientX - down.x;
        const totalDy = e.clientY - down.y;
        if (
          !down.horizontalSwiping &&
          Math.abs(totalDx) > 9 &&
          Math.abs(totalDx) > Math.abs(totalDy) * 1.1
        ) {
          down.horizontalSwiping = true;
          if (e.currentTarget.setPointerCapture) {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore unsupported pointer capture
            }
          }
        }
        if (down.horizontalSwiping) {
          down.lastX = e.clientX;
          down.lastY = e.clientY;
          sceneHandleRef.current.onSwipePreview(totalDx);
          getSharedSanctuaryEngine().invalidate();
          return;
        }
      }
      down.lastX = e.clientX;
      down.lastY = e.clientY;
    }

    if (!captureDrag && (e.pointerType === 'mouse' || down.active)) {
      updateParallaxFromPointer(e.clientX, e.clientY);
    }
    const handle = sceneHandleRef.current;
    if (e.pointerType === 'mouse' && handle?.onHover && handle.getPickTargets) {
      const hits = getSharedSanctuaryEngine().pickAtClientPoint(
        e.clientX,
        e.clientY,
        handle.getPickTargets(),
      );
      handle.onHover(hits[0] ?? null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resolvedMode !== 'webgl') return;
    clearLongPressTimer();
    const down = pointerDownRef.current;
    const wasActive = down.active;
    const longPressFired = down.longPressFired;
    const wasHorizontalSwipe = down.horizontalSwiping;
    down.active = false;
    down.longPressFired = false;
    down.horizontalSwiping = false;

    if ((captureDrag || wasHorizontalSwipe) && e.currentTarget.releasePointerCapture) {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }

    if (wasActive && wasHorizontalSwipe) {
      const totalDx = e.clientX - down.x;
      sceneHandleRef.current?.onSwipeEnd?.(totalDx, false);
      getSharedSanctuaryEngine().invalidate();
      if (e.pointerType !== 'mouse') resetParallax();
      return;
    }

    if (!wasActive || longPressFired) {
      if (e.pointerType !== 'mouse') resetParallax();
      return;
    }

    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const handle = sceneHandleRef.current;
    if (moved <= 12 && handle?.onPick && handle.getPickTargets) {
      const hits = getSharedSanctuaryEngine().pickAtClientPoint(
        e.clientX,
        e.clientY,
        handle.getPickTargets(),
      );
      handle.onPick(hits[0] ?? null);
      getSharedSanctuaryEngine().invalidate();
    }
    if (e.pointerType !== 'mouse') {
      resetParallax();
    }
  };

  return (
    <div
      ref={viewportRef}
      className={`ub-sanctuary-viewport ${captureDrag ? 'is-capturing-drag' : ''} ${className}`.trim()}
      style={style}
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
      data-testid={testId}
      data-3d-mode={resolvedMode}
      data-3d-idle={isIdle ? 'true' : 'false'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        clearLongPressTimer();
        const wasSwiping = pointerDownRef.current.horizontalSwiping;
        pointerDownRef.current.active = false;
        pointerDownRef.current.horizontalSwiping = false;
        if (wasSwiping) {
          sceneHandleRef.current?.onSwipeEnd?.(0, true);
          getSharedSanctuaryEngine().invalidate();
        }
        resetParallax();
      }}
      onPointerLeave={() => {
        clearLongPressTimer();
        if (!captureDrag) {
          pointerDownRef.current.active = false;
          resetParallax();
        }
        sceneHandleRef.current?.onHover?.(null);
      }}
    >
      {resolvedMode === 'webgl' ? (
        <div ref={hostRef} className="ub-sanctuary-canvas-host" data-3d-idle={isIdle ? 'true' : 'false'} />
      ) : (
        <div className="ub-sanctuary-fallback" data-testid={testId ? `${testId}-fallback` : undefined}>
          {fallback}
        </div>
      )}
      {children && <div className="ub-sanctuary-overlay">{children}</div>}
    </div>
  );
};
