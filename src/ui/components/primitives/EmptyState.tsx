import React from 'react';

export type EmptyGlyphKind = 'folio' | 'search' | 'stage' | 'archive';

export interface EmptyStateProps {
  glyph?: EmptyGlyphKind;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
  testId?: string;
}

const EmptyGlyph: React.FC<{ kind: EmptyGlyphKind }> = ({ kind }) => {
  switch (kind) {
    case 'search':
      return (
        <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
          <circle cx="19.5" cy="19.5" r="10.5" stroke="currentColor" strokeWidth="1.4" />
          <line x1="27.5" y1="27.5" x2="36" y2="36" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="15.5" y1="19.5" x2="23.5" y2="19.5" stroke="var(--ub-seal-accent)" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'stage':
      return (
        <svg width="48" height="44" viewBox="0 0 48 44" fill="none" aria-hidden="true">
          <path d="M8 34 C14 32 19 32 24 35 C29 32 34 32 40 34 V11 C34 9 29 9 24 12 C19 9 14 9 8 11 Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
          <line x1="24" y1="12" x2="24" y2="35" stroke="currentColor" strokeWidth="1.2" />
          <path d="M31 7 H35 V16 L33 14.3 L31 16 Z" fill="var(--ub-seal-accent)" />
        </svg>
      );
    case 'archive':
      return (
        <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
          <rect x="7" y="10" width="30" height="7" rx="2" stroke="currentColor" strokeWidth="1.35" />
          <path d="M10 17 V34 C10 35.1 10.9 36 12 36 H32 C33.1 36 34 35.1 34 34 V17" stroke="currentColor" strokeWidth="1.35" />
          <line x1="18" y1="24" x2="26" y2="24" stroke="var(--ub-seal-accent)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'folio':
    default:
      return (
        <svg width="52" height="46" viewBox="0 0 52 46" fill="none" aria-hidden="true">
          {/* Minimalist monochrome ink-line open book with single cinnabar bookmark */}
          <path
            d="M8 13 C14 11.2 20.5 11.6 26 15 C31.5 11.6 38 11.2 44 13 V36 C38 34.4 31.5 34.8 26 38 C20.5 34.8 14 34.4 8 36 Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <line x1="26" y1="15" x2="26" y2="38" stroke="currentColor" strokeWidth="1.2" />
          <line x1="13" y1="20" x2="21.5" y2="20.8" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
          <line x1="13" y1="25.5" x2="21.5" y2="26.3" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
          <line x1="30.5" y1="20.8" x2="39" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
          <line x1="30.5" y1="26.3" x2="37" y2="25.7" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
          <path d="M33 8 H37 V18.5 L35 16.7 L33 18.5 Z" fill="var(--ub-seal-accent)" />
        </svg>
      );
  }
};

/**
 * Unified editorial empty state: crisp monochrome ink-line illustration,
 * serif heading, generous breathing room, zero emojis or template blobs.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  glyph = 'folio',
  title,
  description,
  actions,
  className = '',
  testId,
}) => {
  return (
    <div className={`ub-empty-state ${className}`.trim()} data-testid={testId}>
      <div className="ub-empty-glyph">
        <EmptyGlyph kind={glyph} />
      </div>
      <h3 className="ub-empty-state-title">{title}</h3>
      {description && <p className="ub-empty-state-desc">{description}</p>}
      {actions && <div className="ub-empty-state-actions">{actions}</div>}
    </div>
  );
};
