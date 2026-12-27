/**
 * Pure-TS scheduling, DPR clamping, raycasting hit normalization, and parallax math
 * for the Stage 6A Shared 3D Sanctuary Engine.
 * Strictly zero Three.js / React / DOM / Capacitor imports (enforced by AGENTS.md).
 */

import type { Sanctuary3DMode } from './feedbackPrefs.js';

export interface SanctuaryCapabilityInput {
  mode: Sanctuary3DMode;
  reducedMotion: boolean;
  webglSupported: boolean;
}

export type SanctuaryResolvedRenderMode = 'webgl' | 'fallback-2d';

/**
 * Resolves whether a Sanctuary viewport should run live WebGL or cleanly fall back to 2.5D.
 * Honours user `lite` mode, system/in-app `reducedMotion`, and missing WebGL contexts.
 */
export function resolveSanctuaryRenderMode(
  input: SanctuaryCapabilityInput,
): SanctuaryResolvedRenderMode {
  if (input.mode === 'lite' || input.reducedMotion || !input.webglSupported) {
    return 'fallback-2d';
  }
  return 'webgl';
}

/**
 * Clamps device pixel ratio to prevent mobile GPU pixel-fill overload (AGENTS.md / Spec Iron Rule).
 * Always enforces `1 <= dpr <= maxDpr` with default `maxDpr = 2`.
 */
export function clampSanctuaryDpr(rawDpr: number, maxDpr = 2): number {
  const safeMax = Number.isFinite(maxDpr) && maxDpr >= 1 ? maxDpr : 2;
  if (!Number.isFinite(rawDpr) || rawDpr <= 0) return 1;
  return Math.min(safeMax, Math.max(1, rawDpr));
}

export interface ParallaxState {
  currentX: number;
  currentY: number;
  targetX: number;
  targetY: number;
}

export interface ParallaxStepResult {
  next: ParallaxState;
  settled: boolean;
}

/**
 * Damped exponential smoothing for touch/mouse micro-parallax.
 * Snaps cleanly to target once delta falls below `epsilon`, allowing the render loop
 * to stop rAF and sleep at 0% GPU.
 */
export function stepParallax(
  state: ParallaxState,
  dtSeconds: number,
  stiffness = 10,
  epsilon = 0.0015,
): ParallaxStepResult {
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dtSeconds) ? dtSeconds : 0.016));
  const factor = 1 - Math.exp(-stiffness * safeDt);
  let nextX = state.currentX + (state.targetX - state.currentX) * factor;
  let nextY = state.currentY + (state.targetY - state.currentY) * factor;

  const dx = Math.abs(state.targetX - nextX);
  const dy = Math.abs(state.targetY - nextY);
  const settled = dx <= epsilon && dy <= epsilon;

  if (settled) {
    nextX = state.targetX;
    nextY = state.targetY;
  }

  return {
    next: {
      currentX: nextX,
      currentY: nextY,
      targetX: state.targetX,
      targetY: state.targetY,
    },
    settled,
  };
}

/**
 * Converts client pointer coordinates relative to a bounding box into Three.js NDC [-1, 1].
 */
export function clientPointToNdc(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const nx = ((clientX - rect.left) / w) * 2 - 1;
  const ny = -(((clientY - rect.top) / h) * 2 - 1);
  return {
    x: Math.max(-1, Math.min(1, nx)) || 0,
    y: Math.max(-1, Math.min(1, ny)) || 0,
  };
}

export interface DemandRenderDecision {
  shouldContinue: boolean;
  nextIdleFrames: number;
}

/**
 * Pure state machine deciding whether the event-driven render loop keeps requesting rAF
 * or enters 0%-GPU idle sleep after `settleFrames` consecutive quiet frames.
 */
export function evaluateDemandRenderStep(
  sceneNeedsMoreFrames: boolean,
  consecutiveQuietFrames: number,
  settleFrames = 2,
): DemandRenderDecision {
  if (sceneNeedsMoreFrames) {
    return { shouldContinue: true, nextIdleFrames: 0 };
  }
  const nextIdleFrames = consecutiveQuietFrames + 1;
  return {
    shouldContinue: nextIdleFrames < Math.max(1, settleFrames),
    nextIdleFrames,
  };
}
