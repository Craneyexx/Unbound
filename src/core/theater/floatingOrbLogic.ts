/**
 * Pure-TS Magnetic Edge-Docked Bookmark Orb Logic (Stage 6C).
 * Ported & refined from YueJing's `StoryTheaterFloatingHub.swift`.
 *
 * - Zero React/DOM/Capacitor imports.
 * - Remembers dock side ('right' | 'left') and vertical fraction clamped safely away from
 *   the floating header brow and bottom writing island.
 * - Computes inertial snap side on pointer release & collision-free popover menu placement.
 */

export type OrbDockSide = 'left' | 'right';

export interface FloatingOrbDockState {
  dockSide: OrbDockSide;
  /** Vertical position as fraction of container height, clamped within [0.16, 0.82]. */
  verticalFraction: number;
}

export interface OrbViewportBounds {
  width: number;
  height: number;
  topSafe?: number;
  bottomSafe?: number;
}

export const DEFAULT_FLOATING_ORB_STATE: FloatingOrbDockState = {
  dockSide: 'right',
  verticalFraction: 0.42,
};

export const FLOATING_ORB_STORAGE_KEY = 'unbound.theater.floatingOrb.v1';

export function clampOrbVerticalFraction(fraction: number): number {
  if (!Number.isFinite(fraction)) return DEFAULT_FLOATING_ORB_STATE.verticalFraction;
  return Math.max(0.16, Math.min(0.82, fraction));
}

export function normalizeFloatingOrbState(
  raw: Partial<FloatingOrbDockState> | null | undefined,
): FloatingOrbDockState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FLOATING_ORB_STATE };
  const dockSide: OrbDockSide = raw.dockSide === 'left' ? 'left' : 'right';
  const verticalFraction = clampOrbVerticalFraction(
    typeof raw.verticalFraction === 'number'
      ? raw.verticalFraction
      : DEFAULT_FLOATING_ORB_STATE.verticalFraction,
  );
  return { dockSide, verticalFraction };
}

export function parseFloatingOrbState(rawJson: string | null | undefined): FloatingOrbDockState {
  if (!rawJson) return { ...DEFAULT_FLOATING_ORB_STATE };
  try {
    const parsed = JSON.parse(rawJson) as Partial<FloatingOrbDockState>;
    return normalizeFloatingOrbState(parsed);
  } catch {
    return { ...DEFAULT_FLOATING_ORB_STATE };
  }
}

export function serializeFloatingOrbState(state: FloatingOrbDockState): string {
  const normalized = normalizeFloatingOrbState(state);
  return JSON.stringify(normalized);
}

/**
 * Clamps a live dragged orb center inside the usable stage canvas.
 */
export function clampOrbCenter(
  x: number,
  y: number,
  bounds: OrbViewportBounds,
  orbRadius = 23,
): { x: number; y: number } {
  const w = Math.max(120, bounds.width);
  const h = Math.max(160, bounds.height);
  const topMin = Math.max(orbRadius + 8, (bounds.topSafe ?? 56) + orbRadius);
  const bottomMax = Math.max(topMin, h - Math.max(orbRadius + 8, (bounds.bottomSafe ?? 86) + orbRadius));
  const minX = orbRadius;
  const maxX = Math.max(minX, w - orbRadius);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(topMin, Math.min(bottomMax, y)),
  };
}

/**
 * Computes the settled docked center coordinate (either tucked as an edge bookmark ear
 * or popped slightly inward while expanded).
 */
export function resolveOrbDockCenter(
  state: FloatingOrbDockState,
  bounds: OrbViewportBounds,
  expanded: boolean,
): { x: number; y: number } {
  const w = Math.max(120, bounds.width);
  const h = Math.max(160, bounds.height);
  const tuckedInset = 14;
  const expandedInset = 35;
  const inset = expanded ? expandedInset : tuckedInset;
  const rawX = state.dockSide === 'right' ? w - inset : inset;
  const rawY = h * clampOrbVerticalFraction(state.verticalFraction);
  const clamped = clampOrbCenter(rawX, rawY, bounds, expanded ? 24 : 14);
  return {
    x: state.dockSide === 'right' ? w - inset : inset,
    y: clamped.y,
  };
}

/**
 * Determines which edge the orb magnetically snaps to after a finger/mouse drag release,
 * blending final center X with release velocity (matching YueJing's predicted end gesture).
 */
export function projectOrbSnapResult(args: {
  finalX: number;
  finalY: number;
  velocityX: number;
  bounds: OrbViewportBounds;
}): FloatingOrbDockState {
  const w = Math.max(120, args.bounds.width);
  const h = Math.max(160, args.bounds.height);
  const projectedX = args.finalX + args.velocityX * 0.16;
  const dockSide: OrbDockSide = projectedX >= w / 2 ? 'right' : 'left';
  const clamped = clampOrbCenter(args.finalX, args.finalY, args.bounds, 23);
  const verticalFraction = clampOrbVerticalFraction(clamped.y / h);
  return { dockSide, verticalFraction };
}

/**
 * Computes safe screen coordinates for the expanded glass floating menu next to the orb,
 * keeping it strictly inside the stage without colliding with top brow or bottom composer.
 */
export function computeOrbMenuPlacement(args: {
  dockSide: OrbDockSide;
  orbCenterY: number;
  menuWidth: number;
  menuHeight: number;
  bounds: OrbViewportBounds;
}): { left: number; top: number; originSide: OrbDockSide } {
  const w = Math.max(220, args.bounds.width);
  const h = Math.max(220, args.bounds.height);
  const pad = 12;
  const orbClearance = 66;
  const topMin = Math.max(pad, (args.bounds.topSafe ?? 56) + 4);
  const bottomMax = Math.max(topMin + 40, h - (args.bounds.bottomSafe ?? 82) - 8);

  const left =
    args.dockSide === 'right'
      ? Math.max(pad, w - orbClearance - args.menuWidth)
      : Math.min(w - args.menuWidth - pad, orbClearance);

  const idealTop = args.orbCenterY - args.menuHeight / 2;
  const maxTop = Math.max(topMin, bottomMax - args.menuHeight);
  const top = Math.max(topMin, Math.min(maxTop, idealTop));

  return {
    left: Math.round(left),
    top: Math.round(top),
    originSide: args.dockSide,
  };
}
