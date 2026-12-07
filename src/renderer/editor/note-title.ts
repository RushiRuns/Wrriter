import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { extractTitleFromFirstLine, isSeparatorLine } from '../../shared/domain/titles';

/**
 * The title of the note in the editor: the text of its first line. Blocks without text (images,
 * dividers, file chips) and separator lines are passed over, and in a list or quote it is the
 * text of the first item, not the items run together. This is the same line the index takes
 * from the file (extractTitleFromBody), so the list, the tabs and the file name agree.
 */
export function extractTitleFromDoc(doc: ProseMirrorNode): string {
  let title = '';
  doc.descendants((node) => {
    if (title) return false;
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, '\n', '\n');
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line || isSeparatorLine(line)) continue;
      title = node.type.name === 'codeBlock' ? line : extractTitleFromFirstLine(line);
      break;
    }
    return false;
  });
  return title;
}
