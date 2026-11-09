/**
 * Which notes a link can point at, for the editor and for clicking a link.
 *
 * Links must be checked against every note in the vault, not against the list on screen (one
 * folder, one tag or one search). Checking against the screen list made a link to any other note
 * look "missing", and clicking it created a second note.
 */

import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  resolveLink,
  resolveMarkdownLink,
  type NoteReference,
  type ResolvedLink
} from '../../shared/domain/links';

/** A note a link can point at (the same as NoteReference, with the title always present) */
export interface LinkTarget extends NoteReference {
  readonly title: string;
}

/**
 * Every note in the vault, with what is on screen laid over it: the screen list is the freshest
 * for the notes it shows (a title being typed, a note just created), and the vault list covers
 * the rest.
 */
export function mergeLinkTargets(
  vaultNotes: readonly LinkTarget[],
  visibleNotes: readonly LinkTarget[]
): LinkTarget[] {
  const byPath = new Map<string, LinkTarget>();
  for (const n of vaultNotes) byPath.set(n.path, n);
  for (const n of visibleNotes) byPath.set(n.path, n);
  return Array.from(byPath.values());
}

export interface LinkLookup {
  resolveLink(target: string, sourceNotePath: string, heading?: string): ResolvedLink;
  resolveMarkdownLink(href: string, sourceNotePath: string): ResolvedLink | null;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function baseNameOf(p: string): string {
  const norm = normalizePath(p);
  return norm.slice(norm.lastIndexOf('/') + 1).replace(/\.md$/i, '');
}

/**
 * Builds a lookup by name and by path, once per list of notes. Resolving a link then hands the
 * shared resolver only the few notes that could match, so it gives the same answer as scanning
 * the whole list without reading all of it for every link.
 */
export function createLinkLookup(notes: readonly NoteReference[]): LinkLookup {
  const byName = new Map<string, NoteReference[]>();
  const byPath = new Map<string, NoteReference>();

  const addName = (key: string, n: NoteReference): void => {
    if (!key) return;
    const list = byName.get(key);
    if (!list) byName.set(key, [n]);
    else if (!list.includes(n)) list.push(n);
  };

  for (const n of notes) {
    byPath.set(normalizePath(n.path).toLowerCase(), n);
    addName(baseNameOf(n.path).toLowerCase(), n);
    if (n.title) addName(n.title.toLowerCase(), n);
  }

  return {
    resolveLink(target, sourceNotePath, heading) {
      const normTarget = normalizePath(target.trim()).replace(/\.md$/i, '').toLowerCase();
      let candidates: readonly NoteReference[] = [];
      if (normTarget.includes('/')) {
        const exact = byPath.get(`${normTarget}.md`);
        if (exact) candidates = [exact];
      } else {
        candidates = byName.get(normTarget) ?? [];
      }
      return resolveLink(target, sourceNotePath, candidates, heading);
    },

    resolveMarkdownLink(href, sourceNotePath) {
      // With no notes, the shared resolver still works out which path the href points at
      const probe = resolveMarkdownLink(href, sourceNotePath, []);
      if (!probe) return null;
      const match = probe.path ? byPath.get(normalizePath(probe.path).toLowerCase()) : undefined;
      return match ? resolveMarkdownLink(href, sourceNotePath, [match]) : probe;
    }
  };
}

/**
 * Marks links that point at no note. The result is kept while the document, the notes and the
 * note's path are the same, so moving the cursor or typing elsewhere does not look at every
 * link again. Notes are indexed once per list, not once per link.
 */
export function createMissingLinkDecorator(): (
  state: EditorState,
  activePath: string,
  notes: readonly NoteReference[]
) => DecorationSet {
  let lastDoc: ProseMirrorNode | null = null;
  let lastNotes: readonly NoteReference[] | null = null;
  let lastPath: string | null = null;
  let lastResult: DecorationSet = DecorationSet.empty;
  let lookup: LinkLookup | null = null;
  let lookupNotes: readonly NoteReference[] | null = null;

  return (state, activePath, notes) => {
    if (state.doc === lastDoc && notes === lastNotes && activePath === lastPath) {
      return lastResult;
    }

    if (!notes || notes.length === 0) {
      lastDoc = state.doc;
      lastNotes = notes;
      lastPath = activePath;
      lastResult = DecorationSet.empty;
      return lastResult;
    }

    if (!lookup || lookupNotes !== notes) {
      lookup = createLinkLookup(notes);
      lookupNotes = notes;
    }

    const decos: Decoration[] = [];
    state.doc.descendants((node, pos) => {
      if (!node.isText || !node.marks) return;
      for (const mark of node.marks) {
        if (mark.type.name === 'wikilink') {
          const target = (mark.attrs['target'] as string) || node.text || '';
          if (lookup!.resolveLink(target, activePath).isMissing) {
            decos.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'missing unresolved' }));
          }
        } else if (mark.type.name === 'webLink') {
          const href = (mark.attrs['href'] as string) || '';
          const res = lookup!.resolveMarkdownLink(href, activePath);
          if (res && res.isMissing) {
            decos.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'missing unresolved' }));
          }
        }
      }
    });

    lastDoc = state.doc;
    lastNotes = notes;
    lastPath = activePath;
    lastResult = DecorationSet.create(state.doc, decos);
    return lastResult;
  };
}
