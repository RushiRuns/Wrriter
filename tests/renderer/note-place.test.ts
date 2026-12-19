import { describe, it, expect } from 'vitest';
import { placeOfNote } from '../../src/renderer/windows/main/note-place';
import { revealScrollTop } from '../../src/renderer/components/VirtualList';

describe('where the sidebar goes for the note of a chosen tab', () => {
  it('shows the folder the note is in, however deep', () => {
    expect(placeOfNote('Career/interview preparation/Guide.md', 'notes')).toEqual({
      tile: 'notes',
      folder: 'Career/interview preparation'
    });
  });

  it('shows every note for a note at the top of the vault', () => {
    expect(placeOfNote('Root.md', 'tags')).toEqual({ tile: 'notes', folder: null });
  });

  it('leaves the search, tag, inbox and archive views for the folder of the note', () => {
    for (const tile of ['search', 'tags', 'inbox', 'archive'] as const) {
      expect(placeOfNote('Career/Companies.md', tile)).toEqual({ tile: 'notes', folder: 'Career' });
    }
  });

  it('stays on the Inbox tile for an inbox note', () => {
    expect(placeOfNote('Inbox/Call.md', 'inbox')).toEqual({ tile: 'inbox', folder: 'Inbox' });
    expect(placeOfNote('Inbox/Call.md', 'notes')).toEqual({ tile: 'notes', folder: 'Inbox' });
  });

  it('uses the Archive tile for a note in the archive folder itself', () => {
    expect(placeOfNote('Archive/Old.md', 'notes')).toEqual({ tile: 'archive', folder: 'Archive' });
    expect(placeOfNote('Archive/2025/Old.md', 'notes')).toEqual({ tile: 'notes', folder: 'Archive/2025' });
  });
});

describe('scrolling the list to the note of a chosen tab', () => {
  it('leaves a row that is already seen where it is', () => {
    expect(revealScrollTop(100, 84, 0, 600)).toBeNull();
  });

  it('puts a row out of view in the middle', () => {
    expect(revealScrollTop(2000, 84, 0, 600)).toBe(1742);
    expect(revealScrollTop(0, 84, 500, 600)).toBe(0);
  });
});
