/**
 * YueSealBadge (Stage 6A) — Dual-layer squircle seal medallion inspired by YueJing's `YueSeal.swift`.
 *
 * Features:
 * - Soft luminous glaze fill + crisp inset inner seal frame (`0.75px` hairline)
 * - Subtle `-4deg` micro-rotation on the inner frame when `selected` (respects reduced motion)
 * - Semantic archival tones (`accent` | `jade` | `azure` | `gilt` | `cinnabar` | `ink` | `seal`)
 * - Zero `color-mix()` for 100% Android 12 WebView 91 & iOS 16.6+ fidelity.
 */

import React from 'react';

export type YueSealTone =
  | 'accent'
  | 'jade'
  | 'azure'
  | 'gilt'
  | 'cinnabar'
  | 'ink'
  | 'seal';

export interface YueSealBadgeProps {
  children: React.ReactNode;
  tone?: YueSealTone;
  selected?: boolean;
  size?: number;
  className?: string;
  testId?: string;
}

export const YueSealBadge: React.FC<YueSealBadgeProps> = ({
  children,
  tone = 'accent',
  selected = false,
  size = 36,
  className = '',
  testId,
}) => {
  const radius = Math.round(size * 0.31);
  const inset = Math.max(2.5, Number((size * 0.088).toFixed(1)));
  const innerRadius = Math.max(4, radius - Math.round(inset));

  return (
    <span
      className={`ub-yue-seal ${selected ? 'is-selected' : ''} ${className}`.trim()}
      data-tone={tone}
      data-selected={selected ? 'true' : 'false'}
      data-testid={testId}
      aria-hidden="true"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: `${radius}px`,
      }}
    >
      <span
        className="ub-yue-seal-inner"
        style={{
          inset: `${inset}px`,
          borderRadius: `${innerRadius}px`,
        }}
      />
      <span className="ub-yue-seal-glyph">{children}</span>
    </span>
  );
};
