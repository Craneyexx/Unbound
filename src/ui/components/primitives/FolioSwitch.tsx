import React from 'react';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface FolioSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Tactile spring-bead switch with >= 44px touch target, GPU-composited thumb
 * travel, and integrated haptic/foley detent feedback.
 */
export const FolioSwitch: React.FC<FolioSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  testId,
  className = '',
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      className={`ub-folio-switch ${className}`.trim()}
      onClick={() => {
        if (disabled) return;
        const next = !checked;
        tactile.toggle(next);
        onChange(next);
      }}
    >
      <span className="ub-folio-switch-copy">
        <strong className="ub-folio-switch-label">{label}</strong>
        {description && <small className="ub-folio-switch-desc">{description}</small>}
      </span>
      <span className="ub-folio-switch-track" aria-hidden="true">
        <span className="ub-folio-switch-thumb" />
      </span>
    </button>
  );
};
