/**
 * The first page of the note list is saved, and drawn at the next start before the whole list is read.
 * It belongs to one list: a folder or a tag, and a sort order. It is shown only when that list opens.
 */
export interface FirstPageView {
  readonly folder: string | null;
  readonly tag: string | null;
  readonly sortBy: 'manual' | 'modified' | 'created' | 'title';
}

export const FIRST_PAGE_LENGTH = 50;

export function firstPageViewOf(args: {
  readonly folder?: string | null | undefined;
  readonly tag?: string | null | undefined;
  readonly sortBy?: FirstPageView['sortBy'] | undefined;
}): FirstPageView {
  return { folder: args.folder || null, tag: args.tag || null, sortBy: args.sortBy ?? 'manual' };
}

export function isSameFirstPageView(saved: FirstPageView | undefined, opening: FirstPageView): boolean {
  return saved !== undefined && saved.folder === opening.folder && saved.tag === opening.tag && saved.sortBy === opening.sortBy;
}
