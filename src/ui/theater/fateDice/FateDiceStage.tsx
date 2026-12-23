/**
 * Universal 3D Physical Fate Dice Stage (Slice 5C — Signature Physical Artifact).
 *
 * Supports two orchestrated modes:
 * 1. `interactive`: Opened by tapping the theater prism trigger or Stage Preferences preview.
 *    Players can press-drag-flick the 3D beveled dodecahedron across the tabletop OR tap to toss.
 *    Supports locking a hand-rolled causal outcome for the next theater turn (0 extra API calls).
 * 2. `auto`: Non-blocking floating stage triggered synchronously when a theater turn rolls
 *    inline fate outcome — runs in parallel with AI streaming, never blocks controls, supports
 *    instant tap-to-skip, reveals floating Noto Serif SC verdict, and collapses smoothly into
 *    the top-bar causal badge while releasing 100% of WebGL GPU resources on unmount.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '@app/ThemeProvider.js';
import { useFeedback, tactile } from '@ui/feedback/tactileFeedback.js';
import type { FateRollOutcome } from '@core/theater/fateDice.js';
import {
  computeFlickImpulse,
  createIdleDiceState,
  createPresetThrowImpulse,
  launchDice,
  snapDiceToSettled,
  stepDicePhysics,
  type DiceArenaBounds,
  type DiceLaunchImpulse,
  type DicePhysicsState,
} from '@core/theater/fateDicePhysics.js';
import {
  formatRollDelta,
  mapOutcomeToD12FaceIndex,
  resolveCausalGlow,
  resolveDiceMaterialPalette,
} from '@core/theater/fateDiceVisual.js';
import type { FateDiceRendererHandle } from './fateDiceRenderer.js';
import { FateDiceFallback2D } from './FateDiceFallback2D.js';
import './fateDice.css';

export interface FateDiceStageProps {
  /** 'interactive' shows full tabletop drag-flick controls; 'auto' tosses non-blocking on turn send. */
  mode: 'interactive' | 'auto';
  /** Existing outcome to animate (required in 'auto' mode; optional initial display in 'interactive'). */
  outcome: FateRollOutcome | null;
  /** Called in interactive mode to roll a fresh FateRollOutcome from the real causal engine. */
  onRollRequest?: () => FateRollOutcome;
  /** Optional: lock the settled interactive roll for the next theater turn. */
  onCommitOutcome?: (outcome: FateRollOutcome) => void;
  /** Whether this interactive stage is just a preview/test roll (from preferences). */
  previewOnly?: boolean;
  /** Called when the stage finishes collapsing or is dismissed. */
  onClose: () => void;
  /** Optional selector/ref for collapse target (top-bar causal badge). */
  collapseTargetSelector?: string;
}

interface DragChargeState {
  pointerId: number;
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  startTime: number;
  /** Recent pointer samples for responsive release flick velocity. */
  samples: Array<{ x: number; y: number; t: number }>;
}

function getArenaBounds(width: number, height: number): DiceArenaBounds {
  const aspect = width / Math.max(1, height);
  return {
    halfX: Math.max(1.85, Math.min(2.75, 2.15 * aspect)),
    halfZ: 1.9,
  };
}

function isWebGLForcedOff(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { __ubForceDice2DFallback?: boolean }).__ubForceDice2DFallback,
  );
}

export const FateDiceStage: React.FC<FateDiceStageProps> = ({
  mode,
  outcome: propOutcome,
  onRollRequest,
  onCommitOutcome,
  previewOnly = false,
  onClose,
  collapseTargetSelector = '[data-testid="fate-outcome-badge"], [data-testid="btn-open-fate-dice"]',
}) => {
  const { tokens } = useTheme();
  const { isReducedMotion } = useFeedback();
  const isDark = tokens.colorScheme === 'dark';
  const palette = useMemo(() => resolveDiceMaterialPalette(tokens.id), [tokens.id]);

  const [activeOutcome, setActiveOutcome] = useState<FateRollOutcome | null>(propOutcome);
  const [phase, setPhase] = useState<'idle' | 'charging' | 'rolling' | 'settling' | 'settled'>(
    mode === 'auto' && propOutcome ? 'rolling' : 'idle',
  );
  const [fallback2D, setFallback2D] = useState<boolean>(() => isReducedMotion || isWebGLForcedOff());
  const [collapsing, setCollapsing] = useState(false);
  const [collapseOffset, setCollapseOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: -220 });
  const [dragVisual, setDragVisual] = useState<{
    sx: number;
    sy: number;
    cx: number;
    cy: number;
  } | null>(null);

  const stageCardRef = useRef<HTMLDivElement>(null);
  const arenaRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<FateDiceRendererHandle | null>(null);
  const physicsRef = useRef<DicePhysicsState>(
    createIdleDiceState(propOutcome ? mapOutcomeToD12FaceIndex(propOutcome) : 11),
  );
  const activeOutcomeRef = useRef<FateRollOutcome | null>(activeOutcome);
  activeOutcomeRef.current = activeOutcome;
  const initialAutoOutcomeRef = useRef<FateRollOutcome | null>(propOutcome);
  const paletteRef = useRef(palette);
  paletteRef.current = palette;

  const dragRef = useRef<DragChargeState | null>(null);
  const glowStartRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);
  const autoDismissTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const closedRef = useRef(false);
  const committedAutoRef = useRef(false);

  const causalGlow = useMemo(
    () => (activeOutcome ? resolveCausalGlow(activeOutcome.quadrant, isDark) : null),
    [activeOutcome, isDark],
  );
  const causalGlowRef = useRef(causalGlow);
  causalGlowRef.current = causalGlow;

  const targetFaceNumber = useMemo(
    () => (activeOutcome ? mapOutcomeToD12FaceIndex(activeOutcome) + 1 : 12),
    [activeOutcome],
  );

  // Sync reduced-motion changes live
  useEffect(() => {
    if (isReducedMotion || isWebGLForcedOff()) {
      setFallback2D(true);
    }
  }, [isReducedMotion]);

  const clearTimers = useCallback(() => {
    if (autoDismissTimerRef.current !== null) {
      window.clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const triggerCollapseAndClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    clearTimers();

    if (isReducedMotion) {
      onClose();
      return;
    }

    // Compute exact vector from stage card center toward top-bar causal badge for graceful glide
    const cardRect = stageCardRef.current?.getBoundingClientRect();
    const badgeEl = document.querySelector<HTMLElement>(collapseTargetSelector);
    const badgeRect = badgeEl?.getBoundingClientRect();
    if (cardRect && badgeRect && badgeRect.width > 0) {
      setCollapseOffset({
        dx: Math.round(badgeRect.left + badgeRect.width / 2 - (cardRect.left + cardRect.width / 2)),
        dy: Math.round(badgeRect.top + badgeRect.height / 2 - (cardRect.top + cardRect.height / 2)),
      });
    } else {
      setCollapseOffset({ dx: 0, dy: -220 });
    }

    setCollapsing(true);
    collapseTimerRef.current = window.setTimeout(() => {
      onClose();
    }, 240);
  }, [clearTimers, collapseTargetSelector, isReducedMotion, onClose]);

  const handleSettleFeedback = useCallback(
    (outcome: FateRollOutcome | null) => {
      glowStartRef.current = performance.now();
      setPhase('settled');
      if (outcome?.quadrant === 'smooth' || outcome?.wonderOffered) {
        tactile.confirm();
      } else if (outcome?.quadrant === 'setback') {
        tactile.warning();
      } else {
        tactile.impact(0.32);
      }

      if (mode === 'auto' && !committedAutoRef.current) {
        committedAutoRef.current = true;
        autoDismissTimerRef.current = window.setTimeout(() => {
          triggerCollapseAndClose();
        }, isReducedMotion ? 720 : 1080);
      }
    },
    [isReducedMotion, mode, triggerCollapseAndClose],
  );

  const performLaunch = useCallback(
    (outcomeToRoll: FateRollOutcome, customImpulse?: DiceLaunchImpulse) => {
      clearTimers();
      setActiveOutcome(outcomeToRoll);
      activeOutcomeRef.current = outcomeToRoll;
      const faceIdx = mapOutcomeToD12FaceIndex(outcomeToRoll);
      const arenaEl = arenaRef.current;
      const arena = getArenaBounds(arenaEl?.clientWidth || 340, arenaEl?.clientHeight || 300);

      if (fallback2D || isReducedMotion) {
        physicsRef.current = snapDiceToSettled(
          { ...physicsRef.current, arena },
          faceIdx,
        );
        if (isReducedMotion) {
          handleSettleFeedback(outcomeToRoll);
        } else {
          setPhase('rolling');
          tactile.impact(0.55);
          fallbackTimerRef.current = window.setTimeout(() => {
            handleSettleFeedback(outcomeToRoll);
          }, 340);
        }
        return;
      }

      const seed = ((outcomeToRoll.timestamp % 997) + 13) / 1010;
      const impulse = customImpulse ?? createPresetThrowImpulse(arena, seed);
      physicsRef.current = launchDice({ ...physicsRef.current, arena }, faceIdx, impulse);
      glowStartRef.current = 0;
      setPhase('rolling');
      tactile.triggerHaptic('light');
    },
    [clearTimers, fallback2D, handleSettleFeedback, isReducedMotion],
  );

  const handleTapRoll = useCallback(() => {
    if (phase === 'rolling' || phase === 'settling') {
      // Fast-forward / skip straight to settled target face
      const curOutcome = activeOutcomeRef.current;
      if (curOutcome) {
        physicsRef.current = snapDiceToSettled(
          physicsRef.current,
          mapOutcomeToD12FaceIndex(curOutcome),
        );
        handleSettleFeedback(curOutcome);
      }
      return;
    }
    if (!onRollRequest) return;
    const nextOutcome = onRollRequest();
    performLaunch(nextOutcome);
  }, [handleSettleFeedback, onRollRequest, performLaunch, phase]);

  // Fast-forward on tap in auto mode
  const handleAutoStageTap = useCallback(() => {
    if (phase === 'rolling' || phase === 'settling') {
      const curOutcome = activeOutcomeRef.current;
      if (curOutcome) {
        physicsRef.current = snapDiceToSettled(
          physicsRef.current,
          mapOutcomeToD12FaceIndex(curOutcome),
        );
        handleSettleFeedback(curOutcome);
      }
      return;
    }
    triggerCollapseAndClose();
  }, [handleSettleFeedback, phase, triggerCollapseAndClose]);

  // Escape key closes interactive stage cleanly
  useEffect(() => {
    if (mode !== 'interactive') return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        triggerCollapseAndClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, triggerCollapseAndClose]);

  const handleSettleFeedbackRef = useRef(handleSettleFeedback);
  handleSettleFeedbackRef.current = handleSettleFeedback;

  // Lazy-load Three.js WebGL renderer strictly when NOT in 2D fallback / reduced-motion mode.
  // Creates a fresh <canvas> per effect mount and removes it on cleanup so a lost WebGL context
  // is never reused across React StrictMode or prop updates.
  useEffect(() => {
    if (fallback2D || isReducedMotion) {
      return undefined;
    }
    const arenaEl = arenaRef.current;
    if (!arenaEl) return undefined;

    const canvas = document.createElement('canvas');
    canvas.className = 'ub-dice-canvas';
    canvas.dataset.testid = 'fate-dice-canvas';
    arenaEl.prepend(canvas);

    let cancelled = false;
    let localRenderer: FateDiceRendererHandle | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const startLoop = () => {
      lastFrameRef.current = performance.now();

      const tick = (now: number) => {
        if (cancelled || !localRenderer) return;
        const dtSec = Math.min(1 / 24, Math.max(0.001, (now - lastFrameRef.current) / 1000));
        lastFrameRef.current = now;

        const prevState = physicsRef.current;
        const { state: nextState, impacts } = stepDicePhysics(prevState, dtSec);
        physicsRef.current = nextState;

        for (const imp of impacts) {
          if (imp.kind === 'floor' || imp.kind === 'wall') {
            tactile.impact(imp.intensity);
          }
        }

        if (prevState.phase !== nextState.phase) {
          if (nextState.phase === 'settling') {
            setPhase('settling');
          } else if (nextState.phase === 'settled') {
            handleSettleFeedbackRef.current(activeOutcomeRef.current);
          }
        }

        // Compute smooth restrained glow envelope once settled
        let glowIntensity = 0;
        if (nextState.phase === 'settled' && glowStartRef.current > 0) {
          const glowAge = (now - glowStartRef.current) / 1000;
          // Rise 0 -> 1.15 over 0.28s, then gently breathe down to 0.78
          if (glowAge < 0.28) {
            glowIntensity = (glowAge / 0.28) * 1.15;
          } else {
            glowIntensity = 0.78 + 0.37 * Math.exp(-(glowAge - 0.28) * 3.2);
          }
        }

        const drag = dragRef.current;
        const chargeTilt =
          drag && nextState.phase === 'charging'
            ? {
                x: Math.max(-1, Math.min(1, (drag.currX - drag.startX) / 90)),
                z: Math.max(-1, Math.min(1, (drag.currY - drag.startY) / 90)),
              }
            : undefined;

        localRenderer.renderFrame(nextState, {
          glowIntensity,
          winningFaceIndex: activeOutcomeRef.current
            ? mapOutcomeToD12FaceIndex(activeOutcomeRef.current)
            : nextState.targetFaceIndex,
          causalGlow: causalGlowRef.current,
          chargeTilt,
        });

        // Stop continuous rAF loop once settled glow has stabilized in auto/interactive mode to save GPU!
        const glowSettled =
          nextState.phase === 'settled' &&
          glowStartRef.current > 0 &&
          now - glowStartRef.current > 950;
        if (!glowSettled) {
          rafRef.current = window.requestAnimationFrame(tick);
        } else {
          rafRef.current = 0;
        }
      };

      rafRef.current = window.requestAnimationFrame(tick);
    };

    void import('./fateDiceRenderer.js')
      .then(({ createFateDiceRenderer }) => {
        if (cancelled) return;
        try {
          localRenderer = createFateDiceRenderer(canvas, paletteRef.current, () => {
            if (!cancelled) {
              (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason =
                'webglcontextlost';
              setFallback2D(true);
            }
          });
          rendererRef.current = localRenderer;

          const syncSize = () => {
            if (!localRenderer || !arenaEl) return;
            const w = arenaEl.clientWidth || 340;
            const h = arenaEl.clientHeight || 300;
            localRenderer.resize(w, h);
            physicsRef.current = {
              ...physicsRef.current,
              arena: getArenaBounds(w, h),
            };
          };
          syncSize();
          resizeObserver = new ResizeObserver(syncSize);
          resizeObserver.observe(arenaEl);

          // If mounted in auto mode with an outcome, launch immediately once renderer is ready!
          const initialAuto = initialAutoOutcomeRef.current;
          if (mode === 'auto' && initialAuto) {
            const arena = getArenaBounds(arenaEl.clientWidth || 340, arenaEl.clientHeight || 300);
            const faceIdx = mapOutcomeToD12FaceIndex(initialAuto);
            const seed = ((initialAuto.timestamp % 997) + 13) / 1010;
            physicsRef.current = launchDice(
              { ...physicsRef.current, arena },
              faceIdx,
              createPresetThrowImpulse(arena, seed),
            );
            setPhase('rolling');
            tactile.triggerHaptic('light');
          }

          startLoop();
        } catch (err) {
          if (!cancelled) {
            (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason =
              err instanceof Error ? err.message : String(err);
            setFallback2D(true);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason =
            'import:' + (err instanceof Error ? err.message : String(err));
          setFallback2D(true);
        }
      });

    return () => {
      cancelled = true;
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      resizeObserver?.disconnect();
      if (localRenderer) {
        localRenderer.dispose();
        if (rendererRef.current === localRenderer) {
          rendererRef.current = null;
        }
      }
      canvas.remove();
    };
  }, [fallback2D, isReducedMotion, mode, palette.themeId]);

  // Kick rAF back on whenever user starts a fresh roll/charge after previous roll stabilized
  const ensureAnimationRunning = useCallback(() => {
    if (fallback2D || isReducedMotion || !rendererRef.current || rafRef.current !== 0) return;
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const r = rendererRef.current;
      if (!r) {
        rafRef.current = 0;
        return;
      }
      const dtSec = Math.min(1 / 24, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;
      const prevState = physicsRef.current;
      const { state: nextState, impacts } = stepDicePhysics(prevState, dtSec);
      physicsRef.current = nextState;

      for (const imp of impacts) {
        if (imp.kind === 'floor' || imp.kind === 'wall') {
          tactile.impact(imp.intensity);
        }
      }
      if (prevState.phase !== nextState.phase) {
        if (nextState.phase === 'settling') setPhase('settling');
        else if (nextState.phase === 'settled') handleSettleFeedback(activeOutcomeRef.current);
      }

      let glowIntensity = 0;
      if (nextState.phase === 'settled' && glowStartRef.current > 0) {
        const glowAge = (now - glowStartRef.current) / 1000;
        glowIntensity =
          glowAge < 0.28
            ? (glowAge / 0.28) * 1.15
            : 0.78 + 0.37 * Math.exp(-(glowAge - 0.28) * 3.2);
      }

      const drag = dragRef.current;
      const chargeTilt =
        drag && nextState.phase === 'charging'
          ? {
              x: Math.max(-1, Math.min(1, (drag.currX - drag.startX) / 90)),
              z: Math.max(-1, Math.min(1, (drag.currY - drag.startY) / 90)),
            }
          : undefined;

      r.renderFrame(nextState, {
        glowIntensity,
        winningFaceIndex: activeOutcomeRef.current
          ? mapOutcomeToD12FaceIndex(activeOutcomeRef.current)
          : nextState.targetFaceIndex,
        causalGlow: causalGlowRef.current,
        chargeTilt,
      });

      const glowSettled =
        nextState.phase === 'settled' &&
        glowStartRef.current > 0 &&
        now - glowStartRef.current > 950;
      if (!glowSettled) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, [fallback2D, handleSettleFeedback, isReducedMotion]);

  // Auto-roll launch when already in 2D / reduced-motion fallback
  useEffect(() => {
    if (mode === 'auto' && propOutcome && (fallback2D || isReducedMotion)) {
      performLaunch(propOutcome);
    }
  }, [fallback2D, isReducedMotion, mode, performLaunch, propOutcome]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // Pointer drag-charge-flick gesture handlers for interactive tabletop
  const handleArenaPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'interactive' || fallback2D || isReducedMotion) return;
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;

    // Tapping during roll fast-forwards immediately
    if (phase === 'rolling' || phase === 'settling') {
      handleTapRoll();
      return;
    }

    const rect = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const now = performance.now();

    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }

    dragRef.current = {
      pointerId: ev.pointerId,
      startX: x,
      startY: y,
      currX: x,
      currY: y,
      startTime: now,
      samples: [{ x, y, t: now }],
    };
    physicsRef.current = {
      ...physicsRef.current,
      phase: 'charging',
    };
    setPhase('charging');
    setDragVisual({ sx: x, sy: y, cx: x, cy: y });
    tactile.select();
    ensureAnimationRunning();
  };

  const handleArenaPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const now = performance.now();
    drag.currX = x;
    drag.currY = y;
    drag.samples.push({ x, y, t: now });
    // Retain only recent 120ms samples so the release flick captures crisp wrist velocity
    while (drag.samples.length > 2 && now - drag.samples[0].t > 120) {
      drag.samples.shift();
    }
    setDragVisual({ sx: drag.startX, sy: drag.startY, cx: x, cy: y });
  };

  const finishDragGesture = (ev: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    dragRef.current = null;
    setDragVisual(null);
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }

    if (cancelled || !onRollRequest) {
      physicsRef.current = { ...physicsRef.current, phase: 'idle' };
      setPhase('idle');
      return;
    }

    const totalDist = Math.hypot(drag.currX - drag.startX, drag.currY - drag.startY);
    const nextOutcome = onRollRequest();
    const arenaEl = arenaRef.current;
    const arena = getArenaBounds(arenaEl?.clientWidth || 340, arenaEl?.clientHeight || 300);

    if (totalDist < 16) {
      // Short press = clean one-tap toss
      performLaunch(nextOutcome);
    } else {
      const first = drag.samples[0] ?? { x: drag.startX, y: drag.startY, t: drag.startTime };
      const last = drag.samples[drag.samples.length - 1] ?? {
        x: drag.currX,
        y: drag.currY,
        t: performance.now(),
      };
      const impulse = computeFlickImpulse({
        dragDx: last.x - first.x,
        dragDy: last.y - first.y,
        durationMs: Math.max(40, last.t - first.t),
        arena,
        seed: ((nextOutcome.timestamp % 997) + 7) / 1009,
      });
      performLaunch(nextOutcome, impulse);
    }
    ensureAnimationRunning();
  };

  const settled = phase === 'settled' && Boolean(activeOutcome);
  const rolling = phase === 'rolling' || phase === 'settling';

  const cardStyle = {
    '--ub-dice-bg': palette.cardBg,
    '--ub-dice-border': palette.cardBorder,
    '--ub-dice-glow': causalGlow?.glowHex ?? palette.bevelHex,
    '--ub-dice-glow-soft': causalGlow?.glowSoftRgba ?? 'rgba(200, 160, 96, 0.14)',
    '--ub-dice-glow-text': causalGlow?.textHex ?? tokens.textPrimary,
    '--ub-dice-collapse-x': `${collapseOffset.dx}px`,
    '--ub-dice-collapse-y': `${collapseOffset.dy}px`,
  } as React.CSSProperties;

  const content = (
    <div
      className={`ub-dice-overlay is-${mode} ${collapsing ? 'is-collapsing' : ''}`}
      style={{ '--ub-dice-scrim': palette.scrimRgba } as React.CSSProperties}
      data-testid="fate-dice-stage"
      data-dice-mode={mode}
      data-dice-phase={phase}
      data-dice-renderer={fallback2D ? '2d-fallback' : 'webgl-3d'}
      data-dice-face={settled ? String(targetFaceNumber) : ''}
      role={mode === 'interactive' ? 'dialog' : 'status'}
      aria-modal={mode === 'interactive' ? true : undefined}
      aria-label="无相因果骰"
      onClick={(ev) => {
        if (mode === 'interactive' && ev.target === ev.currentTarget) {
          triggerCollapseAndClose();
        }
      }}
    >
      <div
        ref={stageCardRef}
        className={`ub-dice-card is-${mode} ${settled ? 'is-settled' : ''} ${collapsing ? 'is-collapsing' : ''}`}
        style={cardStyle}
        onClick={mode === 'auto' ? handleAutoStageTap : undefined}
      >
        {/* Top floating Noto Serif SC causal verdict reveal */}
        <div className={`ub-dice-verdict-slot ${settled ? 'is-visible' : ''}`}>
          {settled && activeOutcome && causalGlow ? (
            <div className="ub-dice-verdict" data-testid="fate-dice-verdict">
              <div className="ub-dice-verdict-head">
                <span className="ub-dice-tone-dot" aria-hidden="true" />
                <strong className="ub-dice-verdict-title">{causalGlow.title}</strong>
                <span className="ub-dice-verdict-delta" data-testid="fate-dice-delta">
                  {targetFaceNumber} 面 · 偏折 {formatRollDelta(activeOutcome.rollDelta)}
                </span>
                {activeOutcome.wonderOffered && (
                  <span className="ub-dice-wonder-tag">稀缺机缘</span>
                )}
              </div>
              <p className="ub-dice-verdict-copy">{causalGlow.verdict}</p>
            </div>
          ) : (
            <div className="ub-dice-header-quiet">
              <span className="ub-dice-header-title">无相因果骰</span>
              <span className="ub-dice-header-mat">{palette.materialLabel}</span>
            </div>
          )}
        </div>

        {/* 3D WebGL tabletop OR 2D geometric seal fallback */}
        <div
          ref={arenaRef}
          className={`ub-dice-arena ${phase === 'charging' ? 'is-charging' : ''}`}
          data-testid="fate-dice-arena"
          onPointerDown={handleArenaPointerDown}
          onPointerMove={handleArenaPointerMove}
          onPointerUp={(ev) => finishDragGesture(ev, false)}
          onPointerCancel={(ev) => finishDragGesture(ev, true)}
        >
          {fallback2D && (
            <FateDiceFallback2D
              palette={palette}
              faceNumber={targetFaceNumber}
              settled={settled}
              rolling={rolling}
              causalGlow={causalGlow}
              onTapRoll={mode === 'interactive' ? handleTapRoll : undefined}
            />
          )}

          {/* Subtle drag-to-flick trajectory guide while charging */}
          {dragVisual && phase === 'charging' && (
            <svg className="ub-dice-flick-guide" aria-hidden="true">
              <circle cx={dragVisual.sx} cy={dragVisual.sy} r="14" className="ub-dice-flick-ring" />
              <line
                x1={dragVisual.sx}
                y1={dragVisual.sy}
                x2={dragVisual.cx}
                y2={dragVisual.cy}
                className="ub-dice-flick-line"
              />
              <circle cx={dragVisual.cx} cy={dragVisual.cy} r="4.5" className="ub-dice-flick-dot" />
            </svg>
          )}
        </div>

        {/* Footer controls */}
        {mode === 'interactive' ? (
          <div className="ub-dice-actions">
            <p className="ub-dice-hint">
              {phase === 'charging'
                ? '松手轻甩，掷定此幕因果'
                : rolling
                  ? '棱晶落定中 · 轻触可即刻停稳'
                  : settled
                    ? previewOnly
                      ? '可再次轻甩试掷，或收起返回设置'
                      : '可封存此果用于下一幕，或再试一掷'
                    : fallback2D
                      ? '减少动态已开启 · 轻点即刻落定因果'
                      : '按住棱晶拖拽轻甩，或轻点一键掷出'}
            </p>
            <div className="ub-dice-btn-row">
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-dice-close"
                onClick={triggerCollapseAndClose}
              >
                收起
              </button>
              {settled && activeOutcome && onCommitOutcome && !previewOnly ? (
                <>
                  <button
                    type="button"
                    className="ub-btn"
                    data-testid="btn-dice-roll"
                    onClick={() => {
                      handleTapRoll();
                      ensureAnimationRunning();
                    }}
                  >
                    重掷
                  </button>
                  <button
                    type="button"
                    className="ub-btn ub-btn-primary"
                    data-testid="btn-dice-commit"
                    onClick={() => {
                      onCommitOutcome(activeOutcome);
                      triggerCollapseAndClose();
                    }}
                  >
                    用于下一幕
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ub-btn ub-btn-primary"
                  data-testid="btn-dice-roll"
                  onClick={() => {
                    handleTapRoll();
                    ensureAnimationRunning();
                  }}
                >
                  {rolling ? '即刻落定' : settled ? '再试一掷' : '轻掷因果'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="ub-dice-auto-foot">
            <button
              type="button"
              className="ub-dice-skip-btn"
              data-testid="btn-dice-skip"
              onClick={(ev) => {
                ev.stopPropagation();
                handleAutoStageTap();
              }}
            >
              {settled ? '收拢至顶栏' : '轻触快进'}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(content, document.body);
};
