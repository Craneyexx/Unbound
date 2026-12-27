/**
 * CanonDivergenceSvg — Precision 2D editorial vector dual-track ink-river chart
 * visualizing the Canon Trajectory (gilded dashed track) vs the active Branch Trajectory
 * (jade solid track). Zero Three.js meshes, crisp on Retina mobile & desktop, 60fps.
 */

import React, { useId, useMemo, useRef } from 'react';
import type { CanonEventAnchor } from '@core/theater/canonTimeline.js';
import { createCausalFlowScene, type CausalFlowState } from '@ui/sanctuary3d/CausalFlowScene.js';
import { SanctuaryViewport } from '@ui/sanctuary3d/SanctuaryViewport.js';

export interface CanonDivergenceSvgProps {
  level: number;
  chapterTitle: string;
  events: CanonEventAnchor[];
  alteredCausesCount: number;
  offstageCount: number;
  hasCanonBook: boolean;
}

function divergenceMeta(level: number): { label: string; ratio: number } {
  const safe = Number.isFinite(level) ? Math.max(0, level) : 0;
  if (safe === 0) return { label: '贴合原著', ratio: 0 };
  if (safe <= 8) return { label: '轻度偏折', ratio: 0.25 + (safe / 8) * 0.22 };
  if (safe <= 25) return { label: '蝴蝶效应', ratio: 0.47 + ((safe - 8) / 17) * 0.3 };
  return { label: '全新命途', ratio: Math.min(1, 0.77 + Math.min(1, (safe - 25) / 35) * 0.23) };
}

function eventNodeColor(status: CanonEventAnchor['status']): string {
  switch (status) {
    case 'averted':
      return '#bd4738';
    case 'diverged':
      return '#c89b4b';
    case 'unfolded':
      return '#1f6b57';
    default:
      return '#8a8274';
  }
}

export const CanonDivergenceSvg: React.FC<CanonDivergenceSvgProps> = ({
  level,
  chapterTitle,
  events,
  alteredCausesCount,
  offstageCount,
  hasCanonBook,
}) => {
  const uid = useId().replace(/:/g, '');
  const meta = divergenceMeta(level);
  const flowStateRef = useRef<CausalFlowState>({ ratio: meta.ratio, pulseKey: level });
  flowStateRef.current.ratio = meta.ratio;
  flowStateRef.current.pulseKey = level;
  const flowFactory = useMemo(() => createCausalFlowScene(flowStateRef), []);

  const startX = 46;
  const splitX = 166;
  const endX = 594;
  const canonY = 56;
  // Branch separates downward smoothly with divergence ratio
  const branchEndY = Math.round(canonY + 18 + meta.ratio * 66);
  const cp1x = splitX + 100;
  const cp2x = endX - 160;
  const branchPath = `M ${startX} ${canonY} L ${splitX} ${canonY} C ${cp1x} ${canonY}, ${cp2x} ${branchEndY}, ${endX} ${branchEndY}`;
  const fillPath = `${branchPath} L ${endX} ${canonY} Z`;

  const visibleNodes = events.slice(0, 5);

  return (
    <div className="ub-div-card" data-testid="canon-divergence-svg-card">
      <div className="ub-div-card-head">
        <div>
          <span className="ub-div-kicker">
            {hasCanonBook ? '命运分叉图谱' : '支线演变图谱'}
          </span>
          <strong className="ub-div-title">{chapterTitle || '当前卷章'}</strong>
        </div>
        <div className="ub-div-gauge">
          <span className="ub-div-gauge-label">{meta.label}</span>
          <strong className="ub-div-gauge-num">{level}</strong>
        </div>
      </div>

      <div className="ub-div-stage">
        <SanctuaryViewport
          sceneId="canon-causal-flow"
          createScene={flowFactory}
          fallback={null}
          className="ub-div-shader-bg"
          ariaLabel="因果流光墨河背景"
          invalidateKey={level}
        />
        <svg
          className="ub-div-svg"
          viewBox="0 0 640 190"
          role="img"
          aria-label={`原著与支线分叉图，当前偏离度 ${level}（${meta.label}）`}
        >
        <defs>
          <linearGradient id={`ub-div-jade-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#1f6b57" stopOpacity="0.68" />
            <stop offset="100%" stopColor="#2ca181" stopOpacity="1" />
          </linearGradient>
          <linearGradient id={`ub-div-wash-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c89b4b" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#1f6b57" stopOpacity="0.06" />
          </linearGradient>
        </defs>

        {/* Subtle editorial horizon grid ticks */}
        {[166, 273, 380, 487, 594].map((x) => (
          <line
            key={x}
            x1={x}
            y1="32"
            x2={x}
            y2="162"
            stroke="currentColor"
            strokeOpacity="0.08"
            strokeDasharray="2 5"
          />
        ))}

        {/* Shaded divergence field between canon and branch */}
        {meta.ratio > 0 && <path d={fillPath} fill={`url(#ub-div-wash-${uid})`} />}

        {/* Upper track: Canon dashed gilded line */}
        <line
          x1={startX}
          y1={canonY}
          x2={endX}
          y2={canonY}
          stroke="#c89b4b"
          strokeWidth="2.8"
          strokeDasharray="8 7"
          strokeLinecap="round"
        />

        {/* Lower track: Active branch solid jade ink river */}
        <path
          d={branchPath}
          fill="none"
          stroke={`url(#ub-div-jade-${uid})`}
          strokeWidth="3.8"
          strokeLinecap="round"
        />

        {/* Origin anchor & bifurcation diamond */}
        <circle cx={startX} cy={canonY} r="5.5" fill="#c89b4b" />
        <polygon
          points={`${splitX},${canonY - 8.5} ${splitX + 8.5},${canonY} ${splitX},${canonY + 8.5} ${splitX - 8.5},${canonY}`}
          className="ub-div-node-fill"
          stroke="#2c9a7c"
          strokeWidth="2.6"
        />

        {/* Event milestone nodes along the canon track */}
        {visibleNodes.map((ev, idx) => {
          const t = visibleNodes.length === 1 ? 0.55 : (idx + 0.6) / (visibleNodes.length + 0.2);
          const nx = Math.round(splitX + 36 + t * (endX - splitX - 66));
          const color = eventNodeColor(ev.status);
          return (
            <g key={ev.id}>
              <circle cx={nx} cy={canonY} r="7.5" className="ub-div-node-fill" stroke={color} strokeWidth="2.6" />
              {ev.status === 'averted' && (
                <path
                  d={`M ${nx - 3.2} ${canonY - 3.2} L ${nx + 3.2} ${canonY + 3.2} M ${nx + 3.2} ${canonY - 3.2} L ${nx - 3.2} ${canonY + 3.2}`}
                  stroke={color}
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              )}
              <text
                x={nx}
                y={canonY - 17}
                textAnchor="middle"
                fontSize="14.5"
                fontWeight="550"
                fill="currentColor"
                opacity="0.82"
              >
                {ev.summary.slice(0, 6)}
              </text>
            </g>
          );
        })}

        {/* Branch active endpoint pulse marker */}
        <circle
          className="ub-div-pulse-ring"
          cx={endX}
          cy={branchEndY}
          r="11.5"
          fill="#2c9a7c"
          fillOpacity="0.22"
        />
        <circle cx={endX} cy={branchEndY} r="5.8" fill="#2c9a7c" className="ub-div-node-stroke" strokeWidth="2.2" />

        {/* Track labels */}
        <text x={startX} y="29" fontSize="15.5" fontWeight="650" fill="#c89b4b">
          原著轨迹
        </text>
        <text
          x={endX}
          y={Math.min(180, branchEndY + 28)}
          textAnchor="end"
          fontSize="15.5"
          fontWeight="650"
          fill="#2c9a7c"
        >
          当前支线
        </text>
      </svg>
      </div>

      <div className="ub-div-stats">
        <span>
          <b>{alteredCausesCount}</b> 改写因果
        </span>
        <span>
          <b>{events.length}</b> 事件节点
        </span>
        <span>
          <b>{offstageCount}</b> 场外暗线
        </span>
      </div>
    </div>
  );
};
