/**
 * TheaterFloatingBookmarkOrb (Stage 6C) — Magnetic Edge-Docked Bookmark Orb.
 *
 * Ported from YueJing's `StoryTheaterFloatingHub.swift`:
 * - Rests tucked flush against the right (or left) screen edge as a luminous half-pill
 *   bookmark ear that never blocks reading prose while keeping a generous 44×48 touch target.
 * - Supports free 2D finger/mouse dragging with 60fps GPU translate3d tracking, magnetic spring
 *   snap to nearest edge on release, and persistent side/height preference.
 * - Tapping pops open a refined YuePaper glass popover menu granting one-tap access to:
 *   3D Causal Fate Dice, 3D Flipping Character Deck, Session Variables, Branch Tree,
 *   Cast & Cinema Studio, and Stage Visual Settings — decluttering the top brow.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  clampOrbCenter,
  computeOrbMenuPlacement,
  DEFAULT_FLOATING_ORB_STATE,
  FLOATING_ORB_STORAGE_KEY,
  parseFloatingOrbState,
  projectOrbSnapResult,
  resolveOrbDockCenter,
  serializeFloatingOrbState,
  type FloatingOrbDockState,
} from '@core/theater/floatingOrbLogic.js';
import type { TavernActiveButton } from '@core/tavern/tavernHostRuntime.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';

export interface TheaterFloatingBookmarkOrbProps {
  /** Ref to the `.st-reading` bounding stage container. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  isBusy?: boolean;
  castCount: number;
  pendingPeopleCount: number;
  continuityConflictCount?: number;
  variableCount: number;
  hasQueuedFate?: boolean;
  onOpenCodex?: () => void;
  onOpenCardBook?: () => void;
  onOpenSeclusion?: () => void;
  seclusionLabel?: string;
  onOpenContinuity?: () => void;
  onOpenCanonTimeline?: () => void;
  onOpenTemplates?: () => void;
  onOpenVariables: () => void;
  onOpenMoreTools?: () => void;
  scriptButtons?: TavernActiveButton[];
  onTriggerScriptButton?: (btn: TavernActiveButton) => void;
}

function loadSavedOrbState(): FloatingOrbDockState {
  if (typeof window === 'undefined') return { ...DEFAULT_FLOATING_ORB_STATE };
  try {
    return parseFloatingOrbState(window.localStorage.getItem(FLOATING_ORB_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_FLOATING_ORB_STATE };
  }
}

function persistOrbState(state: FloatingOrbDockState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FLOATING_ORB_STORAGE_KEY, serializeFloatingOrbState(state));
  } catch {
    // Ignore storage quota errors
  }
}

export const TheaterFloatingBookmarkOrb: React.FC<TheaterFloatingBookmarkOrbProps> = ({
  containerRef,
  disabled = false,
  isBusy = false,
  castCount,
  pendingPeopleCount,
  continuityConflictCount = 0,
  variableCount,
  hasQueuedFate = false,
  onOpenCodex,
  onOpenCardBook,
  onOpenSeclusion,
  seclusionLabel = '潜修闭关',
  onOpenContinuity,
  onOpenCanonTimeline,
  onOpenTemplates,
  onOpenVariables,
  onOpenMoreTools,
  scriptButtons = [],
  onTriggerScriptButton,
}) => {
  const [dockState, setDockState] = useState<FloatingOrbDockState>(loadSavedOrbState);
  const [expanded, setExpanded] = useState(false);
  const [bounds, setBounds] = useState({ width: 390, height: 640 });
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const dragMetaRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startOrbX: number;
    startOrbY: number;
    lastClientX: number;
    lastTime: number;
    velocityX: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  // Track stage reading box dimensions responsively
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(180, Math.round(rect.width || el.clientWidth || 390));
      const h = Math.max(200, Math.round(rect.height || el.clientHeight || 640));
      setBounds((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    sync();
    window.addEventListener('resize', sync);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      return () => {
        ro.disconnect();
        window.removeEventListener('resize', sync);
      };
    }
    return () => window.removeEventListener('resize', sync);
  }, [containerRef]);

  // Collapse floating menu automatically while streaming or pressing Escape
  useEffect(() => {
    if (isBusy || disabled) setExpanded(false);
  }, [disabled, isBusy]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const orbBounds = useMemo(
    () => ({
      width: bounds.width,
      height: bounds.height,
      topSafe: 54,
      bottomSafe: 24,
    }),
    [bounds.height, bounds.width],
  );

  const settledCenter = useMemo(
    () => resolveOrbDockCenter(dockState, orbBounds, expanded),
    [dockState, expanded, orbBounds],
  );

  const isDragging = dragPos !== null;
  const activeCenter = dragPos ?? settledCenter;
  const isTucked = !expanded && !isDragging;

  const menuPlacement = useMemo(
    () =>
      computeOrbMenuPlacement({
        dockSide: dockState.dockSide,
        orbCenterY: activeCenter.y,
        menuWidth: 224,
        menuHeight: 280,
        bounds: orbBounds,
      }),
    [activeCenter.y, dockState.dockSide, orbBounds],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    suppressClickRef.current = false;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
    dragMetaRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startOrbX: settledCenter.x,
      startOrbY: settledCenter.y,
      lastClientX: e.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const meta = dragMetaRef.current;
    if (!meta || meta.pointerId !== e.pointerId) return;
    const dx = e.clientX - meta.startClientX;
    const dy = e.clientY - meta.startClientY;
    if (!meta.moved && Math.hypot(dx, dy) < 8) return;

    const now = performance.now();
    const dt = Math.max(8, now - meta.lastTime);
    meta.velocityX = ((e.clientX - meta.lastClientX) / dt) * 1000;
    meta.lastClientX = e.clientX;
    meta.lastTime = now;

    if (!meta.moved) {
      meta.moved = true;
      suppressClickRef.current = true;
      setExpanded(false);
      tactile.select();
    }

    const next = clampOrbCenter(meta.startOrbX + dx, meta.startOrbY + dy, orbBounds, 23);
    setDragPos(next);
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const meta = dragMetaRef.current;
    if (!meta || meta.pointerId !== e.pointerId) return;
    dragMetaRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (meta.moved) {
      const dx = e.clientX - meta.startClientX;
      const dy = e.clientY - meta.startClientY;
      const finalCenter = clampOrbCenter(meta.startOrbX + dx, meta.startOrbY + dy, orbBounds, 23);
      if (!cancelled) {
        const snapped = projectOrbSnapResult({
          finalX: finalCenter.x,
          finalY: finalCenter.y,
          velocityX: meta.velocityX,
          bounds: orbBounds,
        });
        setDockState(snapped);
        persistOrbState(snapped);
        tactile.tap();
      }
      setDragPos(null);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 40);
    }
  };

  const toggleMenu = useCallback(() => {
    if (disabled || suppressClickRef.current) return;
    tactile.select();
    setExpanded((prev) => !prev);
  }, [disabled]);

  const runAction = (fn: () => void) => {
    tactile.tap();
    setExpanded(false);
    fn();
  };

  // Position: when tucked/settled use CSS edge anchoring (right:0 / left:0) so viewport resizes
  // or rotation NEVER leave the bookmark ear floating in mid-screen!
  const btnWidth = isTucked ? 34 : 46;
  const btnHeight = 46;
  const ty = Math.round(activeCenter.y - btnHeight / 2);
  const orbPositionStyle: React.CSSProperties = isDragging
    ? {
        left: 0,
        right: 'auto',
        transform: `translate3d(${Math.round(activeCenter.x - btnWidth / 2)}px, ${ty}px, 0)`,
      }
    : dockState.dockSide === 'right'
      ? {
          left: 'auto',
          right: expanded ? 12 : 0,
          transform: `translate3d(0, ${ty}px, 0)`,
        }
      : {
          left: expanded ? 12 : 0,
          right: 'auto',
          transform: `translate3d(0, ${ty}px, 0)`,
        };

  return (
    <div className="st-orb-layer" aria-live="off">
      {expanded && (
        <div
          className="st-orb-backdrop"
          data-testid="theater-floating-orb-backdrop"
          onPointerDown={() => {
            tactile.tap();
            setExpanded(false);
          }}
        />
      )}

      {expanded && (
        <div
          className={`st-orb-menu ub-yue-paper is-from-${menuPlacement.originSide}`}
          role="menu"
          aria-label="剧场快捷书签菜单"
          data-testid="theater-floating-orb-menu"
          style={
            dockState.dockSide === 'right'
              ? { right: '68px', left: 'auto', top: `${menuPlacement.top}px` }
              : { left: '68px', right: 'auto', top: `${menuPlacement.top}px` }
          }
        >
          <div className="st-orb-menu-head">
            <span>剧场书签</span>
            <small>{dockState.dockSide === 'right' ? '可拖至左侧贴边' : '可拖至右侧贴边'}</small>
          </div>

          {onOpenCodex && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row is-accent"
              data-testid="orb-action-codex"
              disabled={isBusy}
              onClick={() => runAction(onOpenCodex)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="codex" size={16} />
              </span>
              <span className="st-orb-row-title">角色志</span>
              <span className="st-orb-row-badge">{castCount > 0 ? `全员 ${castCount + 1}` : '全员'}</span>
            </button>
          )}

          {onOpenCardBook && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row is-accent"
              data-testid="orb-action-cardbook"
              disabled={isBusy}
              onClick={() => runAction(onOpenCardBook)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="cardBook" size={16} />
              </span>
              <span className="st-orb-row-title">主角卡册与成长</span>
              <span className="st-orb-row-badge">{castCount > 0 ? `${castCount} 羁绊` : '卡册'}</span>
            </button>
          )}

          {onOpenSeclusion && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row"
              data-testid="orb-action-seclusion"
              disabled={isBusy}
              onClick={() => runAction(onOpenSeclusion)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="seclusion" size={16} />
              </span>
              <span className="st-orb-row-title">{seclusionLabel}</span>
              <span className="st-orb-row-badge">快进</span>
            </button>
          )}

          {onOpenContinuity && (
            <button
              type="button"
              role="menuitem"
              className={`st-orb-menu-row ${continuityConflictCount > 0 ? 'is-accent' : ''}`}
              data-testid="orb-action-continuity"
              disabled={isBusy}
              onClick={() => runAction(onOpenContinuity)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="continuity" size={16} />
              </span>
              <span className="st-orb-row-title">连续性账本</span>
              <span className="st-orb-row-badge">
                {continuityConflictCount > 0 ? `${continuityConflictCount} 冲突` : '防吃书'}
              </span>
            </button>
          )}

          {onOpenCanonTimeline && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row"
              data-testid="orb-action-canon-timeline"
              disabled={isBusy}
              onClick={() => runAction(onOpenCanonTimeline)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="canonTimeline" size={16} />
              </span>
              <span className="st-orb-row-title">原著时间线</span>
              <span className="st-orb-row-badge">沙盒</span>
            </button>
          )}

          {onOpenTemplates && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row"
              data-testid="orb-action-templates"
              disabled={isBusy}
              onClick={() => runAction(onOpenTemplates)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="templates" size={16} />
              </span>
              <span className="st-orb-row-title">快捷行动模板</span>
              <span className="st-orb-row-badge">收藏</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="st-orb-menu-row"
            data-testid="orb-action-vars"
            disabled={isBusy}
            onClick={() => runAction(onOpenVariables)}
          >
            <span className="st-orb-row-icon" aria-hidden="true">
              <Icon name="session" size={16} />
            </span>
            <span className="st-orb-row-title">本局变量</span>
            <span className="st-orb-row-badge">{variableCount > 0 ? `${variableCount} 项` : '空'}</span>
          </button>

          {scriptButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              role="menuitem"
              className="st-orb-menu-row is-accent"
              data-testid="orb-script-button"
              data-script-button-name={btn.name}
              onClick={() => runAction(() => onTriggerScriptButton?.(btn))}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="spark" size={15} />
              </span>
              <span className="st-orb-row-title">{btn.name}</span>
              <span className="st-orb-row-badge">
                {btn.source === 'preset-script' ? '预设' : '全局'}
              </span>
            </button>
          ))}

          {onOpenMoreTools && (
            <button
              type="button"
              role="menuitem"
              className="st-orb-menu-row"
              data-testid="orb-action-more-tools"
              disabled={isBusy}
              onClick={() => runAction(onOpenMoreTools)}
            >
              <span className="st-orb-row-icon" aria-hidden="true">
                <Icon name="more" size={15} />
              </span>
              <span className="st-orb-row-title">更多舞台工具</span>
              <span className="st-orb-row-badge">菜单</span>
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        className={`st-floating-orb ${isTucked ? 'is-tucked' : 'is-ball'} is-dock-${dockState.dockSide} ${isDragging ? 'is-dragging' : ''} ${expanded ? 'is-expanded' : ''}`}
        data-testid="theater-floating-orb"
        data-dock-side={dockState.dockSide}
        data-expanded={expanded ? 'true' : 'false'}
        data-vertical-fraction={dockState.verticalFraction.toFixed(2)}
        disabled={disabled}
        aria-expanded={expanded}
        aria-label={expanded ? '收起剧场快捷书签' : '展开剧场快捷书签（可拖拽贴边）'}
        style={orbPositionStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onClick={toggleMenu}
      >
        <span className="st-floating-orb-shell" aria-hidden="true">
          {expanded ? (
            <Icon name="close" size={16} />
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
              <path
                d="M7 4.5h10a1.5 1.5 0 0 1 1.5 1.5v14.2l-6.5-4.1-6.5 4.1V6A1.5 1.5 0 0 1 7 4.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="9.8" r="1.4" fill="currentColor" />
            </svg>
          )}
          {!expanded && (pendingPeopleCount > 0 || continuityConflictCount > 0 || hasQueuedFate) && (
            <i className="st-orb-pulse-dot" />
          )}
        </span>
      </button>
    </div>
  );
};
