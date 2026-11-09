import React from 'react';

export interface BackgroundProgressProps {
  /** "Indexing 12,400 of 50,000" or "Updating links 120 of 3,400"; nothing is drawn when null */
  message: string | null;
}

/**
 * The small pill in the bottom right corner that shows the progress of indexing and of
 * background jobs. It has no Cancel button: these cannot be cancelled. It sits under the pop-up
 * notice and the import box, which use the same corner.
 */
export const BackgroundProgress: React.FC<BackgroundProgressProps> = ({ message }) => {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: 'calc(var(--tabs-h) + var(--s-4))',
        right: 'var(--s-4)',
        zIndex: 85,
        padding: 'var(--s-2) var(--s-4)',
        borderRadius: 'var(--r-s)',
        background: 'var(--pop)',
        color: 'var(--tx2)',
        fontSize: 'var(--fs-small)',
        lineHeight: 'var(--lh-small)',
        boxShadow: '0 0 0 1px var(--line), var(--shadow)',
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
        pointerEvents: 'none'
      }}
    >
      {message}
    </div>
  );
};
