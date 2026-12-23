/**
 * 2D Restrained Geometric Seal fallback for the Universal Fate Dice (Slice 5C).
 *
 * Rendered automatically with zero WebGL / Three.js overhead when:
 * - Reduced Motion is enabled (App switch or OS `prefers-reduced-motion: reduce`), OR
 * - WebGL is unavailable / context creation fails.
 */

import React from 'react';
import type { CausalGlowSpec, DiceMaterialPalette } from '@core/theater/fateDiceVisual.js';

export interface FateDiceFallback2DProps {
  palette: DiceMaterialPalette;
  faceNumber: number;
  settled: boolean;
  rolling: boolean;
  causalGlow: CausalGlowSpec | null;
  onTapRoll?: () => void;
}

export const FateDiceFallback2D: React.FC<FateDiceFallback2DProps> = ({
  palette,
  faceNumber,
  settled,
  rolling,
  causalGlow,
  onTapRoll,
}) => {
  const accentHex = settled && causalGlow ? causalGlow.glowHex : palette.bevelHex;
  const strokeHex = settled && causalGlow ? causalGlow.glowHex : palette.engravingHex;

  return (
    <div
      className={`ub-dice-2d-stage ${settled ? 'is-settled' : ''} ${rolling ? 'is-rolling' : ''}`}
      data-testid="fate-dice-2d-fallback"
      onClick={onTapRoll}
      role={onTapRoll ? 'button' : undefined}
      tabIndex={onTapRoll ? 0 : undefined}
      aria-label={settled ? `因果落定：${faceNumber} 面` : '轻触掷出无相因果骰'}
      onKeyDown={(e) => {
        if (onTapRoll && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onTapRoll();
        }
      }}
    >
      <svg
        className="ub-dice-2d-svg"
        viewBox="0 0 220 220"
        width="184"
        height="184"
        aria-hidden="true"
      >
        {/* Subtle tabletop contact shadow */}
        <ellipse
          cx="110"
          cy="194"
          rx="62"
          ry="11"
          fill={palette.shadowCenterRgba}
          opacity={settled ? 0.8 : 0.55}
        />

        {/* Restrained causal halo when settled */}
        {settled && causalGlow && (
          <circle
            cx="110"
            cy="104"
            r="84"
            fill={causalGlow.glowSoftRgba}
          />
        )}

        {/* Outer decagonal silhouette of a beveled dodecahedron */}
        <polygon
          points="110,18 160,34 191,78 191,130 160,174 110,190 60,174 29,130 29,78 60,34"
          fill={palette.faceHex}
          stroke={accentHex}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />

        {/* Faceted outer bevel spokes */}
        <g stroke={accentHex} strokeWidth="1.25" opacity="0.62">
          <line x1="110" y1="18" x2="110" y2="48" />
          <line x1="191" y1="78" x2="163" y2="87" />
          <line x1="160" y1="174" x2="143" y2="149" />
          <line x1="60" y1="174" x2="77" y2="149" />
          <line x1="29" y1="78" x2="57" y2="87" />
          <line x1="160" y1="34" x2="143" y2="59" opacity="0.35" />
          <line x1="191" y1="130" x2="163" y2="121" opacity="0.35" />
          <line x1="110" y1="190" x2="110" y2="160" opacity="0.35" />
          <line x1="29" y1="130" x2="57" y2="121" opacity="0.35" />
          <line x1="60" y1="34" x2="77" y2="59" opacity="0.35" />
        </g>

        {/* Central flat engraved pentagon face */}
        <polygon
          points="110,48 163,87 143,149 77,149 57,87"
          fill={palette.faceHex}
          stroke={strokeHex}
          strokeWidth={settled ? '2.2' : '1.6'}
          strokeLinejoin="round"
        />
        <polygon
          points="110,58 154,90 137,141 83,141 66,90"
          fill="none"
          stroke={strokeHex}
          strokeWidth="0.9"
          opacity="0.36"
          strokeLinejoin="round"
        />

        {/* Engraved Noto Serif SC numeral */}
        <text
          x="110"
          y="112"
          textAnchor="middle"
          dominantBaseline="central"
          fill={settled && causalGlow ? causalGlow.textHex : palette.engravingHex}
          fontFamily='var(--ub-font-serif)'
          fontSize={faceNumber >= 10 ? '42' : '46'}
          fontWeight="600"
        >
          {faceNumber}
        </text>
      </svg>
    </div>
  );
};
