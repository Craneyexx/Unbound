import React, { useMemo } from 'react';
import {
  ATTRIBUTE_KEYS,
  ATTRIBUTE_MAX_SCORE,
  ATTRIBUTE_META,
  type CharacterAttributes,
} from '@core/theater/characterBuild.js';

export interface AttributeRadarSvgProps {
  attributes: CharacterAttributes;
  isRolling?: boolean;
  size?: number;
  testId?: string;
}

const RINGS = [0.25, 0.5, 0.75, 1];

function polarPoint(cx: number, cy: number, radius: number, index: number, total: number) {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / total;
  return {
    x: cx + Math.cos(angle) * radius,
    y: cy + Math.sin(angle) * radius,
  };
}

export const AttributeRadarSvg: React.FC<AttributeRadarSvgProps> = ({
  attributes,
  isRolling = false,
  size = 216,
  testId = 'wizard-attribute-radar',
}) => {
  const cx = 110;
  const cy = 110;
  const maxR = 72;

  const { ringPolygons, axisEndpoints, dataPoints, dataPolygon, labelPoints } = useMemo(() => {
    const count = ATTRIBUTE_KEYS.length;
    const rings = RINGS.map((ratio) =>
      ATTRIBUTE_KEYS.map((_, i) => {
        const pt = polarPoint(cx, cy, maxR * ratio, i, count);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      }).join(' '),
    );
    const axes = ATTRIBUTE_KEYS.map((_, i) => polarPoint(cx, cy, maxR, i, count));
    const pts = ATTRIBUTE_KEYS.map((key, i) => {
      const score = attributes.scores[key] ?? 5;
      const ratio = Math.max(0.1, Math.min(1, score / ATTRIBUTE_MAX_SCORE));
      return polarPoint(cx, cy, maxR * ratio, i, count);
    });
    const labels = ATTRIBUTE_KEYS.map((key, i) => {
      const pt = polarPoint(cx, cy, maxR + 22, i, count);
      return {
        key,
        title: ATTRIBUTE_META[key].title,
        score: attributes.scores[key] ?? 5,
        x: pt.x,
        y: pt.y,
      };
    });
    return {
      ringPolygons: rings,
      axisEndpoints: axes,
      dataPoints: pts,
      dataPolygon: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
      labelPoints: labels,
    };
  }, [attributes]);

  return (
    <div
      className={`wiz-radar-wrap ${isRolling ? 'is-rolling' : ''} ${attributes.enabled ? '' : 'is-disabled'}`}
      data-testid={testId || undefined}
    >
      <svg
        viewBox="0 0 220 220"
        width={size}
        height={size}
        role="img"
        aria-label={`六维属性雷达图：${ATTRIBUTE_KEYS.map((k) => `${ATTRIBUTE_META[k].title}${attributes.scores[k]}`).join('，')}`}
        className="wiz-radar-svg"
      >
        {/* Concentric editorial rings */}
        {ringPolygons.map((points, idx) => (
          <polygon
            key={idx}
            points={points}
            className={idx === ringPolygons.length - 1 ? 'wiz-radar-ring-outer' : 'wiz-radar-ring'}
          />
        ))}

        {/* Radial spokes */}
        {axisEndpoints.map((pt, idx) => (
          <line
            key={idx}
            x1={cx}
            y1={cy}
            x2={pt.x}
            y2={pt.y}
            className="wiz-radar-axis"
          />
        ))}

        {/* Data polygon */}
        <polygon points={dataPolygon} className="wiz-radar-fill" />

        {/* Data vertices */}
        {dataPoints.map((pt, idx) => (
          <circle
            key={ATTRIBUTE_KEYS[idx]}
            cx={pt.x}
            cy={pt.y}
            r={3.5}
            className="wiz-radar-dot"
          />
        ))}

        {/* Labels */}
        {labelPoints.map((item) => (
          <g key={item.key} transform={`translate(${item.x.toFixed(1)}, ${item.y.toFixed(1)})`}>
            <text
              y={-3}
              textAnchor="middle"
              className="wiz-radar-label-title"
            >
              {item.title}
            </text>
            <text
              y={10}
              textAnchor="middle"
              className={`wiz-radar-label-val ${item.score >= 8 ? 'is-high' : item.score <= 2 ? 'is-low' : ''}`}
            >
              {item.score}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};
