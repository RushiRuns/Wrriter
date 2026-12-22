/**
 * What the link box (Ctrl+K and the floating toolbar) does to a note: with text selected it links
 * that text, with the cursor in a web link it changes or removes that link, and otherwise it writes
 * the address at the cursor as a link.
 */
import { getMarkAttributes, getMarkRange } from '@tiptap/core';
import type { Mark } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { findBareUrls } from '../../shared/markdown/bare-urls';

/** What is written in the link box, as the address the link points at */
export function linkAddress(input: string): string {
  const url = input.trim();
  // A heading, a note, or an address that already says what it is
  if (!url || url.startsWith('#') || url.endsWith('.md') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return url;
  // name@example.com is an email address; with a path after it, it is a web address
  if (/^[^\s@/\\?#]+@[^\s@/\\?#]+\.[^\s@/\\?#]+$/.test(url)) return `mailto:${url}`;
  return `https://${url}`;
}

/** Whether a link on this text can be written as the address alone, the way a typed address is */
function isAddressAsWritten(text: string, href: string): boolean {
  const [url] = findBareUrls(text);
  return url !== undefined && url.from === 0 && url.to === text.length && url.href === href;
}

/** The web link the cursor is in or beside, with the whole stretch it covers */
export function linkAtCursor(state: EditorState): { from: number; to: number; mark: Mark } | null {
  const type = state.schema.marks['webLink'];
  if (!type || !state.selection.empty) return null;
  const range = getMarkRange(state.selection.$from, type);
  if (!range) return null;
  const mark = state.doc.nodeAt(range.from)?.marks.find((m) => m.type === type);
  return mark ? { from: range.from, to: range.to, mark } : null;
}

/** The address the link box opens with: that of the link at the cursor or in the selection */
export function currentLinkAddress(state: EditorState): string {
  const type = state.schema.marks['webLink'];
  if (!type) return '';
  const href = linkAtCursor(state)?.mark.attrs['href'] ?? getMarkAttributes(state, type)['href'];
  return (href as string | undefined) ?? '';
}

/** Why a link cannot be put where the cursor or selection is, or null when it can */
export function linkRefusal(state: EditorState): string | null {
  const { $from, from, to, empty } = state.selection;
  const { code, wikilink } = state.schema.marks;
  // Strictly inside: with the same mark on both sides of the cursor
  const inside = (name: typeof code): boolean =>
    Boolean(name && name.isInSet($from.nodeBefore?.marks ?? []) && name.isInSet($from.nodeAfter?.marks ?? []));
  const covers = (name: typeof code): boolean =>
    Boolean(name) && (empty ? inside(name) : state.doc.rangeHasMark(from, to, name!));

  if ($from.parent.type.spec.code || covers(code)) return 'A link cannot be added inside code.';
  // A web link over part of a [[link]] would leave neither of them readable in the file
  if (covers(wikilink)) return 'This is a link to a note. Move the cursor outside it to add a web link.';
  return null;
}

/** What confirming the link box does to the note; null when there is nothing to change */
export function linkChange(state: EditorState, input: string): Transaction | null {
  const type = state.schema.marks['webLink'];
  if (!type || linkRefusal(state)) return null;
  const text = input.trim();
  const href = linkAddress(text);
  const { from, to, empty, $from } = state.selection;

  if (!empty) {
    if (!href) return state.doc.rangeHasMark(from, to, type) ? state.tr.removeMark(from, to, type) : null;
    const current = getMarkAttributes(state, type);
    // The same address again changes nothing, so an address written as it is stays that way
    let linked = true;
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isText && !node.marks.some((m) => m.type === type && m.attrs['href'] === href)) linked = false;
    });
    if (linked) return null;
    return state.tr.addMark(from, to, type.create({ href, title: current['title'] ?? null }));
  }

  const at = linkAtCursor(state);
  if (at) {
    if (!href) return state.tr.removeMark(at.from, at.to, type);
    if (href === at.mark.attrs['href']) return null;
    if (at.mark.attrs['bare']) {
      // The link is its address as written, so the new address is written in its place
      const mark = type.create({ href, bare: isAddressAsWritten(text, href) });
      const kept = state.doc.nodeAt(at.from)!.marks.filter((m) => m.type !== type);
      return state.tr.replaceWith(at.from, at.to, state.schema.text(text, mark.addToSet(kept)));
    }
    return state.tr.addMark(at.from, at.to, type.create({ href, title: at.mark.attrs['title'] }));
  }

  if (!href) return null;
  const mark = type.create({ href, bare: isAddressAsWritten(text, href) });
  // The formatting being typed in goes on the address too; the code and links beside it do not
  const around = (state.storedMarks ?? $from.marks()).filter(
    (m) => !['code', 'wikilink', 'webLink'].includes(m.type.name)
  );
  return state.tr.replaceSelectionWith(state.schema.text(text, mark.addToSet(around)), false);
}
