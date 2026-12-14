import { describe, expect, it } from 'vitest';
import { firstPageViewOf, isSameFirstPageView } from '../../src/shared/domain/first-page';

describe('the saved first page is shown only for the list it was saved for', () => {
  const saved = firstPageViewOf({ sortBy: 'modified' });

  it('opens again for the same folder, tag and order', () => {
    expect(isSameFirstPageView(saved, firstPageViewOf({ folder: null, tag: null, sortBy: 'modified' }))).toBe(true);
    expect(isSameFirstPageView(saved, firstPageViewOf({ folder: '', sortBy: 'modified' }))).toBe(true);
  });

  it('does not open for another folder, tag or order, or when the file does not say which list it was', () => {
    expect(isSameFirstPageView(saved, firstPageViewOf({ folder: 'Inbox', sortBy: 'modified' }))).toBe(false);
    expect(isSameFirstPageView(saved, firstPageViewOf({ tag: 'work', sortBy: 'modified' }))).toBe(false);
    expect(isSameFirstPageView(saved, firstPageViewOf({ sortBy: 'title' }))).toBe(false);
    expect(isSameFirstPageView(undefined, saved)).toBe(false);
  });
});
