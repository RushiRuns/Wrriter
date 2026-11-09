import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

/** What an empty last line says (UI hand-off section 6, Placeholder) */
export const LAST_LINE_PLACEHOLDER = 'Type / for commands';

export interface PlaceholderSpot {
  /** Position of the empty block in the document */
  pos: number;
  /** Size of the empty block */
  size: number;
  text: string;
}

/**
 * The grey words an empty block shows (UI hand-off section 7, the slash menu): the blocks it
 * inserts are empty, with a placeholder in the third text colour. An empty line in the middle of a
 * note shows nothing; only the last line says "Type / for commands".
 */
function placeholderFor(node: ProseMirrorNode, parent: ProseMirrorNode, isLastTopLevel: boolean): string | null {
  if (node.content.size > 0) return null;
  switch (node.type.name) {
    case 'heading':
      return 'Heading';
    case 'codeBlock':
      return 'Write code';
    case 'paragraph':
      switch (parent.type.name) {
        case 'listItem':
          return 'List item';
        case 'taskItem':
          return 'To-do';
        case 'callout':
          return 'Write a note';
        case 'tableHeader':
          return 'Column';
        case 'doc':
          return isLastTopLevel ? LAST_LINE_PLACEHOLDER : null;
        default:
          return null;
      }
    default:
      return null;
  }
}

/** Every empty block in the document that has a placeholder */
export function collectPlaceholders(doc: ProseMirrorNode): PlaceholderSpot[] {
  const spots: PlaceholderSpot[] = [];
  doc.descendants((node, pos, parent, index) => {
    if (!parent || !node.isTextblock) return true;
    const isLastTopLevel = parent.type.name === 'doc' && index === parent.childCount - 1;
    const text = placeholderFor(node, parent, isLastTopLevel);
    if (text) spots.push({ pos, size: node.nodeSize, text });
    return false;
  });
  return spots;
}

export const placeholderPluginKey = new PluginKey<DecorationSet>('wrriterPlaceholder');

export function placeholderPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: placeholderPluginKey,
    props: {
      decorations(state) {
        const spots = collectPlaceholders(state.doc);
        if (spots.length === 0) return DecorationSet.empty;
        return DecorationSet.create(
          state.doc,
          spots.map((s) =>
            Decoration.node(s.pos, s.pos + s.size, { class: 'is-empty', 'data-placeholder': s.text })
          )
        );
      }
    }
  });
}

export const PlaceholderExtension = Extension.create({
  name: 'wrriterPlaceholder',
  addProseMirrorPlugins() {
    return [placeholderPlugin()];
  }
});
