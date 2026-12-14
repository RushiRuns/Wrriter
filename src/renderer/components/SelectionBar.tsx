import React from 'react';

export interface SelectionBarProps {
  count: number;
  /** True while the chosen action runs */
  busy: boolean;
  onMove: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onDone: () => void;
}

/** Stands in for the list's header while notes are being selected */
export const SelectionBar: React.FC<SelectionBarProps> = ({ count, busy, onMove, onArchive, onDelete, onDone }) => {
  const none = count === 0 || busy;
  return (
    <div className="selbar" role="toolbar" aria-label="Selected notes">
      <span className="selbar-count" aria-live="polite">
        {count} selected
      </span>
      <button type="button" className="fb" onClick={onDone} disabled={busy}>
        Done
      </button>
      <span className="selbar-break" />
      <button type="button" className="fb" onClick={onMove} disabled={none}>
        Move
      </button>
      <button type="button" className="fb" onClick={onArchive} disabled={none}>
        Archive
      </button>
      <button type="button" className="fb" onClick={onDelete} disabled={none}>
        Delete
      </button>
    </div>
  );
};
