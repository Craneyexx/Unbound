/**
 * TavernWorkbench3DStage (Stage 6D) — Full-3D Miniature Creation Workbench & 2.5D Fallback Stage.
 *
 * - Mounts `createTavernWorkbench3DScene` inside Stage 6A's `SanctuaryViewport` (reusing the
 *   single shared WebGLRenderer with strict demand-driven 0%-GPU idle sleep `data-3d-idle="true"`).
 * - Projects crisp, minimal hairline DOM callout tags above the 5 3D artifacts AND pairs them
 *   with accessible, YuePaper + YueSealBadge tactile module cards underneath so every action is
 *   both museum-grade visually and 100% crisp & touch-friendly on 390x844 mobile portrait.
 * - Provides a rich 2.5D warm-lit tabletop fallback (`data-testid="workshop-25d-fallback"`) when
 *   the user picks `lite` mode, enables `prefers-reduced-motion`, or lacks WebGL.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import {
  WORKBENCH_ARTIFACTS,
  WORKBENCH_ARTIFACT_ORDER,
  getWorkbenchThemeSpec,
  type WorkbenchArtifactId,
} from '@core/tavern/workbench3dLogic.js';
import { YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { WorkbenchCardPreviewInput } from './CharacterCardTextureCache.js';
import {
  SanctuaryViewport,
  type SanctuarySceneFactory,
} from './SanctuaryViewport.js';
import {
  createTavernWorkbench3DScene,
  type ProjectedArtifactAnchor,
  type TavernWorkbench3DSceneController,
} from './TavernWorkbench3DScene.js';

export interface WorkbenchLiveCounts {
  cards: number;
  worldBooks: number;
  bankDocs: number;
  presets: number;
  regexScripts: number;
  quickReplies: number;
  enabledRoutes: number;
  pureTavernDefault: boolean;
}

export interface TavernWorkbench3DStageProps {
  cards: WorkbenchCardPreviewInput[];
  counts: WorkbenchLiveCounts;
  onOpenArtifact: (id: WorkbenchArtifactId) => void;
  onQuickImportFile: (file: File) => Promise<void>;
  importing?: boolean;
  busy?: boolean;
}

function ArtifactGlyph({ id, size = 18 }: { id: WorkbenchArtifactId; size?: number }) {
  switch (id) {
    case 'cards':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="6" y="3" width="12" height="17" rx="2" />
          <path d="M3 7v11a2 2 0 0 0 2 2h1" />
          <circle cx="12" cy="10" r="2.2" />
          <path d="M9 16c.8-1.6 5.2-1.6 6 0" />
        </svg>
      );
    case 'lore':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v17H6.5A2.5 2.5 0 0 0 4 22V5.5z" />
          <path d="M8 7h7M8 11h5" />
          <path d="M14.5 15v6l1.75-1.4L18 21v-6" />
        </svg>
      );
    case 'tuning':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="10" cy="12" r="3" />
          <path d="M10 5v2M10 17v2M3 12h2M15 12h2M5.1 7.1l1.4 1.4M13.5 15.5l1.4 1.4M14.9 7.1l-1.4 1.4M6.5 15.5l-1.4 1.4" />
          <circle cx="18.5" cy="7.5" r="2.2" />
          <circle cx="18" cy="16.5" r="1.8" />
        </svg>
      );
    case 'extensions':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" />
          <path d="M12 2.8v9.2m0 0 8-4.6m-8 4.6-8-4.6m8 4.6v9.2" />
        </svg>
      );
    case 'compass':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
          <circle cx="12" cy="12" r="1.1" fill="currentColor" />
        </svg>
      );
  }
}

function formatArtifactMetric(id: WorkbenchArtifactId, counts: WorkbenchLiveCounts): string {
  switch (id) {
    case 'cards':
      return counts.cards > 0 ? `${counts.cards} 张角色卡` : '待收录角色';
    case 'lore':
      return `${counts.worldBooks} 世界书 · ${counts.bankDocs} 资料`;
    case 'tuning':
      return `${counts.presets} 预设 · ${counts.regexScripts} 正则 · ${counts.quickReplies} 快捷`;
    case 'extensions':
      return counts.pureTavernDefault ? '纯酒馆默认 · 沙盒就绪' : '增强可配 · 沙盒就绪';
    case 'compass':
      return counts.enabledRoutes > 0 ? `${counts.enabledRoutes} 条路线已启用` : '待配置模型路线';
  }
}

export const TavernWorkbench3DStage: React.FC<TavernWorkbench3DStageProps> = ({
  cards,
  counts,
  onOpenArtifact,
  onQuickImportFile,
  importing = false,
  busy = false,
}) => {
  const { presetId } = useTheme();
  const [highlightedId, setHighlightedId] = useState<WorkbenchArtifactId | null>(null);
  const [anchors, setAnchors] = useState<ProjectedArtifactAnchor[]>([]);
  const controllerRef = useRef<TavernWorkbench3DSceneController | null>(null);
  const cardsRef = useRef<WorkbenchCardPreviewInput[]>(cards);
  const onOpenRef = useRef(onOpenArtifact);
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  cardsRef.current = cards;
  onOpenRef.current = onOpenArtifact;

  const themeSpec = useMemo(() => getWorkbenchThemeSpec(presetId), [presetId]);

  useEffect(() => {
    controllerRef.current?.syncCards(cards);
  }, [cards]);

  useEffect(() => {
    controllerRef.current?.setExternalHighlight(highlightedId);
  }, [highlightedId]);

  const handleOpen = useCallback((id: WorkbenchArtifactId) => {
    tactile.select();
    setHighlightedId(id);
    onOpenRef.current(id);
  }, []);

  const createScene = useCallback<SanctuarySceneFactory>(
    ({ materials, themeId, invalidate }) => {
      const ctrl = createTavernWorkbench3DScene({
        materials,
        initialTheme: themeId,
        initialCards: cardsRef.current,
        invalidate,
        onSelectArtifact: (id) => {
          tactile.select();
          setHighlightedId(id);
          onOpenRef.current(id);
        },
        onHoverArtifact: (id) => {
          setHighlightedId(id);
        },
        onAnchorsChange: (nextAnchors) => {
          setAnchors(nextAnchors);
        },
      });
      controllerRef.current = ctrl;
      return {
        ...ctrl,
        dispose: () => {
          if (controllerRef.current === ctrl) {
            controllerRef.current = null;
          }
          ctrl.dispose?.();
        },
      };
    },
    [],
  );

  const cardFingerprint = useMemo(
    () =>
      cards
        .slice(0, 3)
        .map((c) => `${c.id}:${c.avatarDataUrl ? c.avatarDataUrl.length : 0}`)
        .join(','),
    [cards],
  );

  const renderFallback25D = () => (
    <div
      className={`ub-wb-25d is-theme-${presetId}`}
      data-testid="workshop-25d-fallback"
      style={{ background: themeSpec.bgGradientCss }}
      aria-label="酒馆造物案台（轻量 2.5D 高光视图）"
    >
      <div
        className="ub-wb-25d-lamp-glow"
        style={{ background: `radial-gradient(circle, ${themeSpec.lampGlowRgba}, transparent 68%)` }}
        aria-hidden="true"
      />
      <div className="ub-wb-25d-table">
        <span className="ub-wb-25d-brass-frame" aria-hidden="true" />
        <div className="ub-wb-25d-grid">
          {WORKBENCH_ARTIFACT_ORDER.map((id) => {
            const spec = WORKBENCH_ARTIFACTS[id];
            return (
              <button
                key={id}
                type="button"
                className={`ub-wb-25d-artifact is-pos-${id}`}
                data-testid={`workbench-25d-artifact-${id}`}
                onClick={() => handleOpen(id)}
              >
                <YueSealBadge tone={spec.sealTone} size={42} selected={highlightedId === id}>
                  <ArtifactGlyph id={id} size={20} />
                </YueSealBadge>
                <strong className="ub-wb-25d-name">{spec.shortLabel}</strong>
                <small className="ub-wb-25d-count">{formatArtifactMetric(id, counts)}</small>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="ub-wb-stage-wrap" data-testid="workshop-3d-stage">
      <div className="ub-wb-canvas-card">
        <SanctuaryViewport
          sceneId="tavern-workbench-3d"
          testId="workshop-3d-viewport"
          ariaLabel="3D 酒馆微缩造物案台，包含五件可点击器物"
          className="ub-wb-viewport"
          createScene={createScene}
          fallback={renderFallback25D()}
          enableParallax
          invalidateKey={`${presetId}:${cardFingerprint}`}
        >
          {/* Top quiet desk atmosphere pill */}
          <div className="ub-wb-hud-top">
            <span className="ub-wb-desk-pill" data-testid="workshop-desk-mood">
              <i className="ub-wb-desk-dot" aria-hidden="true" />
              {themeSpec.deskTitle}
            </span>
            <span className="ub-wb-desk-hint">轻触器物进入工坊</span>
          </div>

          {/* Crisp minimal DOM hairline callouts anchored over the 5 3D artifacts */}
          {anchors.length === 5 && (
            <div className="ub-wb-callouts" aria-hidden="false">
              {anchors.map((a) => {
                const spec = WORKBENCH_ARTIFACTS[a.id];
                const isActive = highlightedId === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={`ub-wb-callout-pin ${isActive ? 'is-active' : ''}`}
                    data-testid={`workbench-pin-${a.id}`}
                    aria-label={`${spec.name}：进入${spec.moduleTitle}`}
                    style={{
                      left: `${a.leftPct.toFixed(1)}%`,
                      top: `${a.topPct.toFixed(1)}%`,
                    }}
                    onMouseEnter={() => setHighlightedId(a.id)}
                    onMouseLeave={() => setHighlightedId((prev) => (prev === a.id ? null : prev))}
                    onFocus={() => setHighlightedId(a.id)}
                    onBlur={() => setHighlightedId((prev) => (prev === a.id ? null : prev))}
                    onClick={() => handleOpen(a.id)}
                  >
                    <i className="ub-wb-callout-dot" aria-hidden="true" />
                    <span>{spec.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          )}
        </SanctuaryViewport>
      </div>

      {/* Tactile YuePaper + YueSealBadge 5-Artifact Directory & Quick Import Bar */}
      <div className="ub-wb-directory" data-testid="workshop-artifact-directory">
        <div className="ub-wb-directory-head">
          <div className="ub-wb-directory-copy">
            <h3>造物案台 · 五器直达</h3>
            <p className="wk-meta">点选案台器物或下方印章进入对应工坊</p>
          </div>
          <div className="ub-wb-quick-import-wrap">
            <input
              ref={quickInputRef}
              hidden
              type="file"
              accept=".png,.json,.md,.txt,image/png,application/json,text/markdown,text/plain"
              data-testid="input-workbench-quick-import"
              disabled={busy || importing}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!file) return;
                await onQuickImportFile(file);
              }}
            />
            <button
              type="button"
              className="ub-btn ub-btn-pill ub-wb-import-btn"
              data-testid="workshop-quick-import"
              disabled={busy || importing}
              onClick={() => {
                tactile.tap();
                quickInputRef.current?.click();
              }}
            >
              <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 16V3M7 8l5-5 5 5M4 14v6h16v-6" />
              </svg>
              <span>{importing ? '识别导入中…' : '快速导入'}</span>
            </button>
          </div>
        </div>

        <div className="ub-wb-card-grid">
          {WORKBENCH_ARTIFACT_ORDER.map((id) => {
            const spec = WORKBENCH_ARTIFACTS[id];
            const isActive = highlightedId === id;
            return (
              <button
                key={id}
                type="button"
                className={`ub-wb-artifact-card ub-yue-paper ${isActive ? 'is-highlighted' : ''}`}
                data-testid={`workbench-artifact-${id}`}
                onMouseEnter={() => setHighlightedId(id)}
                onMouseLeave={() => setHighlightedId((prev) => (prev === id ? null : prev))}
                onFocus={() => setHighlightedId(id)}
                onBlur={() => setHighlightedId((prev) => (prev === aFallback(id) ? null : prev))}
                onClick={() => handleOpen(id)}
              >
                <div className="ub-wb-artifact-card-top">
                  <YueSealBadge tone={spec.sealTone} size={38} selected={isActive}>
                    <ArtifactGlyph id={id} size={18} />
                  </YueSealBadge>
                  <div className="ub-wb-artifact-titles">
                    <span className="ub-wb-artifact-kicker">{spec.name}</span>
                    <strong>{spec.moduleTitle}</strong>
                  </div>
                  <span className="ub-wb-artifact-chevron" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  </span>
                </div>
                <p className="ub-wb-artifact-desc">{spec.subtitle}</p>
                <div className="ub-wb-artifact-foot">
                  <span className="ub-wb-artifact-metric">{formatArtifactMetric(id, counts)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

function aFallback(id: WorkbenchArtifactId): WorkbenchArtifactId {
  return id;
}
