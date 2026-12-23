import React from 'react';

/**
 * Unbound (未完) Hardcover Folio Brand Mark — "未封之卷 · 纸墨装帧".
 * Pure archival linework: an open bound folio beneath an unclosed seal frame,
 * punctuated by a single cinnabar bookmark ribbon. Zero dashed orbits or sticker boxes.
 */
export const UnboundMark: React.FC<{ size?: number; className?: string }> = ({
  size = 36,
  className = '',
}) => {
  const radius = Math.round(size * 0.26);

  return (
    <span
      className={`ub-brand-mark ${className}`.trim()}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
      }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Crisp archival paper frame */}
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="7"
          fill="var(--ub-bg-elevated)"
          stroke="var(--ub-border-strong)"
          strokeWidth="1"
        />

        {/* Unclosed U-folio outer binding (open at upper right = "Unbound") */}
        <path
          d="M7.5 7.5 V18.2 C7.5 19.8 8.8 21 10.4 21 H17.6 C19.2 21 20.5 19.8 20.5 18.2 V12.5"
          stroke="var(--ub-accent-primary)"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Rising unbound page turning out of the binding */}
        <path
          d="M11 17.5 V9.6 C11 8.8 11.7 8.2 12.5 8.4 L19.6 10.1"
          stroke="var(--ub-accent-primary)"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Single signature cinnabar silk bookmark ribbon */}
        <path
          d="M16.2 6.2 H19.2 V13.2 L17.7 11.9 L16.2 13.2 Z"
          fill="var(--ub-seal-accent)"
        />
      </svg>
    </span>
  );
};
