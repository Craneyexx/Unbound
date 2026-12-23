import React from 'react';
import { useTheme } from '@app/ThemeProvider.js';

interface ArmillaryMoonMarkProps {
  /** Reading progress fraction (0..1). Renders an orthographic lunar phase tier. */
  fraction: number;
  size?: number;
}

/**
 * Computes exact SVG path for an orthographic waxing lunar phase
 * (ported directly from YueJing's LibraryArmillaryMoonView.swift).
 */
function buildWaxingMoonPath(cx: number, cy: number, r: number, illumination: number): string {
  const f = Math.min(Math.max(illumination, 0.04), 0.98);
  const steps = 24;
  const terminatorScaleX = 1 - 2 * f;
  const pts: string[] = [];

  // Eastern (right) outer semicircle: North (-pi/2) -> South (+pi/2)
  for (let i = 0; i <= steps; i += 1) {
    const theta = -Math.PI * 0.5 + (i / steps) * Math.PI;
    const x = cx + r * Math.cos(theta);
    const y = cy + r * Math.sin(theta);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`);
  }

  // Elliptical terminator: South (+pi/2) -> North (-pi/2)
  for (let i = 1; i <= steps; i += 1) {
    const theta = Math.PI * 0.5 - (i / steps) * Math.PI;
    const x = cx + r * terminatorScaleX * Math.cos(theta);
    const y = cy + r * Math.sin(theta);
    pts.push(`L${x.toFixed(2)} ${y.toFixed(2)}`);
  }

  return `${pts.join(' ')} Z`;
}

export const ArmillaryMoonMark: React.FC<ArmillaryMoonMarkProps> = ({ fraction, size = 34 }) => {
  const { tokens } = useTheme();
  const isDark = tokens.colorScheme === 'dark';

  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const tier =
    clamped < 0.34
      ? { illumination: 0.16, label: '初读弯月' }
      : clamped < 0.68
        ? { illumination: 0.5, label: '过半弦月' }
        : { illumination: 0.82, label: '将满盈月' };

  const cx = 18;
  const cy = 18;
  const outerR = 14.4;
  const moonR = 9.2;
  const tickOuter = 16.6;
  const tickInner = 13.6;

  const litColor = isDark ? '#F3D592' : tokens.accentPrimary;
  const darkDiscColor = isDark ? 'rgba(10, 14, 19, 0.82)' : tokens.bgSubtle;
  const ringOpacity = isDark ? 0.42 : 0.36;

  const moonPath = buildWaxingMoonPath(cx, cy, moonR, tier.illumination);
  const beadAngle = ((-90 + tier.illumination * 360) * Math.PI) / 180;
  const bx = cx + outerR * Math.cos(beadAngle);
  const by = cy + outerR * Math.sin(beadAngle);

  return (
    <span
      className="ub-armillary-moon"
      title={`${tier.label} · ${Math.round(clamped * 100)}%`}
      aria-label={`${tier.label}，阅读进度 ${Math.round(clamped * 100)}%`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Dashed equatorial armillary ring */}
        <circle
          cx={cx}
          cy={cy}
          r={outerR}
          stroke={tokens.accentPrimary}
          strokeOpacity={ringOpacity}
          strokeWidth="0.95"
          strokeDasharray="2.3 1.9"
          strokeLinecap="round"
        />

        {/* Four cardinal meridian ticks */}
        <path
          d={`M${cx} ${cy - tickOuter} V${cy - tickInner} M${cx} ${cy + tickInner} V${cy + tickOuter} M${cx - tickOuter} ${cy} H${cx - tickInner} M${cx + tickInner} ${cy} H${cx + tickOuter}`}
          stroke={tokens.accentPrimary}
          strokeOpacity={ringOpacity}
          strokeWidth="1"
          strokeLinecap="round"
        />

        {/* Inclined ecliptic ring (-24 deg) */}
        <ellipse
          cx={cx}
          cy={cy}
          rx="13.2"
          ry="5.2"
          transform={`rotate(-24 ${cx} ${cy})`}
          stroke={tokens.accentPrimary}
          strokeOpacity={ringOpacity * 0.65}
          strokeWidth="0.7"
        />

        {/* Unlit lunar disc base + rim */}
        <circle
          cx={cx}
          cy={cy}
          r={moonR}
          fill={darkDiscColor}
          stroke={tokens.accentPrimary}
          strokeOpacity={ringOpacity}
          strokeWidth="0.85"
        />

        {/* Illuminated orthographic lunar phase */}
        <path d={moonPath} fill={litColor} />

        {/* Vernier bead along outer armillary ring */}
        <circle cx={bx} cy={by} r="1.55" fill={litColor} />
      </svg>
    </span>
  );
};
