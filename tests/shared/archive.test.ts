import { describe, it, expect } from 'vitest';
import { archiveFolderName, isArchived } from '../../src/shared/domain/archive';

describe('Archive folder', () => {
  it('keeps the spelling of a folder that is already there', () => {
    expect(archiveFolderName(['Work', 'archive'])).toBe('archive');
    expect(archiveFolderName(['Work'])).toBe('Archive');
    expect(archiveFolderName([])).toBe('Archive');
  });

  it('counts only the top folder as the archive', () => {
    expect(isArchived('Archive/Note.md')).toBe(true);
    expect(isArchived('archive\\Old\\Note.md')).toBe(true);
    expect(isArchived('Work/Archive/Note.md')).toBe(false);
    expect(isArchived('Archive.md')).toBe(false);
    expect(isArchived('Archived/Note.md')).toBe(false);
  });
});
