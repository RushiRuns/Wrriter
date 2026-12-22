import { Node, mergeAttributes } from '@tiptap/core';
import { formatFileSize, getFileTypeBadge } from '../../../shared/domain/attachments';
import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/**
 * The attributes of a chip for a file that was just saved by a drop: the size as text and the type
 * badge of the file, so the chip is complete from the start and does not wait for a tab reload.
 */
export function fileChipAttrsFor(saved: { fileName: string; relativePath: string; size: number }): {
  name: string;
  path: string;
  size: string;
  fileType: string;
  missing: boolean;
} {
  return {
    name: saved.fileName,
    path: saved.relativePath,
    size: formatFileSize(saved.size),
    fileType: getFileTypeBadge(saved.fileName),
    missing: false
  };
}

export const FileChipNode = Node.create({
  name: 'fileChip',
  group: 'block cellBlock',
  selectable: true,
  draggable: true,
  inline: false,

  addAttributes() {
    return {
      name: {
        default: 'Attachment',
        parseHTML: (element: HTMLElement) => element.getAttribute('name')
      },
      path: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('path')
      },
      // The quoted title after the address, as it was written, so it is saved again
      title: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-title'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes['title'] ? { 'data-title': attributes['title'] } : {}
      },
      size: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('size')
      },
      fileType: {
        default: 'FILE',
        parseHTML: (element: HTMLElement) => element.getAttribute('fileType')
      },
      missing: {
        default: false
      }
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div.fchip',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          const name = el.querySelector('.fname')?.textContent || 'Attachment';
          const size = el.querySelector('.fsize')?.textContent || '';
          const fileType = el.querySelector('.ftype')?.textContent || 'FILE';
          const missing = el.classList.contains('miss');
          const path = el.getAttribute('data-path') || '';
          return { name, path, size, fileType, missing };
        }
      }
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    // Only text can be drawn: ProseMirror throws on anything else, such as a number. A number is a
    // size in bytes, shown in readable units; any other odd value is left out.
    const text = (value: unknown, fallback: string): string => (typeof value === 'string' && value ? value : fallback);
    const rawSize = node.attrs['size'];
    const name = text(node.attrs['name'], 'Attachment');
    const path = text(node.attrs['path'], '');
    const size = typeof rawSize === 'number' ? formatFileSize(rawSize) : text(rawSize, '');
    const fileType = text(node.attrs['fileType'], 'FILE').toUpperCase();
    const missing = Boolean(node.attrs['missing']);

    const typeColor =
      fileType === 'PDF'
        ? 'var(--hc)'
        : fileType === 'XLS' || fileType === 'SHEET' || fileType === 'CSV'
        ? 'var(--vault-w)'
        : 'var(--vault-p)';

    if (missing) {
      return [
        'div',
        mergeAttributes(HTMLAttributes, {
          class: 'fchip miss',
          'data-path': path,
          contenteditable: 'false'
        }),
        ['span', { class: 'fname' }, `File not found: ${name}`]
      ];
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        class: 'fchip',
        'data-path': path,
        contenteditable: 'false'
      }),
      ['div', { class: 'ftype', style: `--fc: ${typeColor};` }, fileType],
      [
        'div',
        { class: 'fmeta' },
        ['span', { class: 'fname' }, name],
        size ? ['span', { class: 'fsize' }, size] : ['span', { class: 'fsize' }, 'Attachment']
      ]
    ];
  }
});

/** A file chip as the editor acts on it (open, show in File Explorer, copy, remove) */
export interface FileChipTarget {
  readonly nodePos: number;
  readonly nodeSize: number;
  readonly name: string;
  readonly path: string;
  readonly missing: boolean;
}

/**
 * The file chip a click landed on, from the chip's element. A chip is a leaf node: nothing is inside it, so
 * it is never an ancestor of a position, and it is found as the node at the position of its element (the
 * position of a leaf's element is the position before it), not by walking up from the position.
 */
export function fileChipFromElement(view: EditorView, element: HTMLElement): FileChipTarget | null {
  const chipEl = element.closest('.fchip');
  if (!chipEl) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(chipEl, 0);
  } catch {
    return null;
  }
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'fileChip') return null;
  return {
    nodePos: pos,
    nodeSize: node.nodeSize,
    name: (node.attrs['name'] as string) || 'Attachment',
    path: (node.attrs['path'] as string) || '',
    missing: Boolean(node.attrs['missing'])
  };
}

/** The file chip that is selected in the note, if one is: what the palette's file chip commands act on */
export function fileChipAtSelection(state: EditorState): FileChipTarget | null {
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'fileChip') return null;
  const attrs = selection.node.attrs;
  return {
    nodePos: selection.from,
    nodeSize: selection.node.nodeSize,
    name: (attrs['name'] as string) || 'Attachment',
    path: (attrs['path'] as string) || '',
    missing: Boolean(attrs['missing'])
  };
}
