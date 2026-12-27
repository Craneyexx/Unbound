/**
 * TriRealmShowcase (Stage 6E Upgraded) — Crown 3D Tri-Realm Material Orb Turntable Stage.
 *
 * Promoted to the top centerpiece of Settings ("书斋设置"):
 * - Three high-precision PBR material orbs on a sculpted wood & brass turntable:
 *   柔雾（羊脂暖玉 + 细金光环） · 清朗（天青琉璃 + 银白星环） · 墨夜（黑曜石 + 鎏金星轨环）
 * - Supports horizontal finger swipe + direct 3D Raycasting tap + crisp caption buttons below
 * - Active orb glides to front-center, micro-lifts, rotates half a turn, radiates theme aura,
 *   and plays a delicate carved-jade micro-chime + native linear-motor selection haptic
 * - Reuses the single shared `SanctuaryEngine` WebGLRenderer & auto-sleeps (`data-3d-idle="true"`)
 * - Graceful 2.5D centered mineral orb carousel in `lite` / `reducedMotion` / no-WebGL modes
 */

import React, { useCallback, useRef } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import { BUILTIN_THEME_ORDER, BUILTIN_THEMES, type BuiltinThemeId } from '@core/theme/tokens.js';
import {
  getCenteredRealmOrder,
  stepTriRealmBySwipe,
  TRI_REALM_ORBS,
} from '@core/theme/settingsSanctuaryLogic.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import { SanctuaryViewport, type SanctuarySceneFactory } from './SanctuaryViewport.js';
import { createTriRealmSanctuaryScene } from './TriRealmOrbScene.js';

export interface TriRealmShowcaseProps {
  onThemeSelected?: (id: BuiltinThemeId) => void;
  /** Compact density mode when placed in a narrower desktop sidebar column. */
  compact?: boolean;
}

export const TriRealmShowcase: React.FC<TriRealmShowcaseProps> = ({
  onThemeSelected,
  compact = false,
}) => {
  const { presetId, setPresetId, tokens } = useTheme();
  const { prefs, updatePrefs } = useFeedback();
  const fallbackSwipeStartX = useRef<number | null>(null);

  const selectRealm = useCallback(
    (id: BuiltinThemeId) => {
      if (id !== presetId) {
        tactile.jadeChime();
        setPresetId(id);
      } else {
        tactile.tap();
      }
      onThemeSelected?.(id);
    },
    [onThemeSelected, presetId, setPresetId],
  );

  const selectRealmRef = useRef(selectRealm);
  selectRealmRef.current = selectRealm;

  const createScene = useCallback<SanctuarySceneFactory>(
    ({ materials, themeId }) =>
      createTriRealmSanctuaryScene({
        materials,
        initialTheme: themeId,
        onSelectRealm: (id) => selectRealmRef.current(id),
      }),
    [],
  );

  const centeredOrder = getCenteredRealmOrder(presetId);

  const fallbackView = (
    <div
      className="ub-tri-orb-fallback"
      role="group"
      aria-label="三境材质球（轻量静雅）"
      onPointerDown={(e) => {
        fallbackSwipeStartX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (fallbackSwipeStartX.current === null) return;
        const dx = e.clientX - fallbackSwipeStartX.current;
        fallbackSwipeStartX.current = null;
        const next = stepTriRealmBySwipe(presetId, dx, 32);
        if (next !== presetId) {
          selectRealm(next);
        }
      }}
      onPointerCancel={() => {
        fallbackSwipeStartX.current = null;
      }}
    >
      <div className="ub-tri-orb-aura" aria-hidden="true" />
      <div className="ub-tri-orb-plinth" aria-hidden="true" />
      <div className="ub-tri-orb-row">
        {centeredOrder.map((id, posIdx) => {
          const selected = posIdx === 1;
          const orbMeta = TRI_REALM_ORBS[id];
          return (
            <button
              key={id}
              type="button"
              className={`ub-tri-orb-2d is-${id} ${selected ? 'is-selected is-center' : 'is-flank'}`}
              aria-pressed={selected}
              aria-label={`切换至${BUILTIN_THEMES[id].name}（${orbMeta.materialName}）`}
              onClick={() => selectRealm(id)}
            >
              <span className="ub-tri-orb-ring" aria-hidden="true" />
              <span className="ub-tri-orb-sphere" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );

  const activeMeta = TRI_REALM_ORBS[presetId];

  return (
    <section
      className={`ub-tri-sanctuary-card ub-yue-paper ${compact ? 'is-compact' : ''}`.trim()}
      aria-label="三境光影材质展台"
      data-testid="tri-realm-sanctuary-card"
      data-active-realm={presetId}
    >
      <div className="ub-tri-sanctuary-head">
        <div className="ub-tri-sanctuary-title">
          <span className="ub-tri-sanctuary-dot" aria-hidden="true" />
          <strong>
            {tokens.name} · {activeMeta.materialName}
          </strong>
          <small>{activeMeta.ringLabel}</small>
        </div>
        <button
          type="button"
          className="ub-tri-mode-chip"
          data-testid="btn-toggle-3d-mode-quick"
          aria-pressed={prefs.sanctuary3dMode === 'full'}
          onClick={() => {
            const next = prefs.sanctuary3dMode === 'full' ? 'lite' : 'full';
            tactile.toggle(next === 'full');
            updatePrefs({ sanctuary3dMode: next });
          }}
        >
          {prefs.sanctuary3dMode === 'full' ? '精雕 3D' : '轻量静雅'}
        </button>
      </div>

      <SanctuaryViewport
        sceneId="tri-realm-showcase"
        createScene={createScene}
        fallback={fallbackView}
        className="ub-tri-sanctuary-stage"
        ariaLabel="三境材质球 3D 交互展台（支持左右横滑或点按切换）"
        testId="sanctuary-3d-viewport"
        invalidateKey={presetId}
      >
        <span className="ub-tri-swipe-hint" aria-hidden="true">
          左右拨动或点选材质球切换光影
        </span>
      </SanctuaryViewport>

      <div className="ub-tri-sanctuary-captions" role="group" aria-label="快捷拨动三境材质">
        {BUILTIN_THEME_ORDER.map((id) => {
          const selected = presetId === id;
          const meta = TRI_REALM_ORBS[id];
          return (
            <button
              key={id}
              type="button"
              className={`ub-tri-caption-btn ${selected ? 'is-selected' : ''}`}
              aria-pressed={selected}
              data-testid={`tri-orb-select-${id}`}
              onClick={() => selectRealm(id)}
            >
              <strong>{BUILTIN_THEMES[id].name}</strong>
              <small>{meta.materialName}</small>
            </button>
          );
        })}
      </div>
    </section>
  );
};
