import type { Editor } from '@tiptap/core';
import type { ResolvedPos } from '@tiptap/pm/model';
import { encodeAttachmentPath } from '../../../shared/domain/attachments';

export interface SlashMenuItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly group: 'Text' | 'Lists' | 'Blocks' | 'Media';
  readonly shortcut: string;
  readonly keywords: readonly string[];
  readonly iconName: string;
  readonly paletteCommand: string;
  readonly action: (editor: Editor) => void;
}

/** What the slash menu extension keeps for the item actions (see SlashMenuExtension) */
interface SlashMenuStorage {
  getActiveNotePath?: () => string;
  onNotice?: (message: string) => void;
}

const slashMenuStorage = (editor: Editor): SlashMenuStorage =>
  (editor.storage as unknown as { slashMenu?: SlashMenuStorage }).slashMenu ?? {};

/**
 * Saves the picked picture as an attachment of the note, the way paste and drop do, and puts its
 * path in the note. The picture itself is never put in the note, only the short path to it.
 */
async function insertPickedImage(
  editor: Editor,
  file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }
): Promise<void> {
  const { getActiveNotePath, onNotice } = slashMenuStorage(editor);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = await window.wrriter?.attachment?.save?.({
      notePath: getActiveNotePath?.() ?? '',
      fileName: file.name,
      bytes
    });
    if (res?.ok && res.value) {
      editor.chain().focus().insertContent([
        {
          type: 'image',
          attrs: { src: encodeAttachmentPath(res.value.relativePath), alt: res.value.fileName, alignment: 'center' }
        },
        { type: 'paragraph' }
      ]).run();
      return;
    }
  } catch {
    // Falls through to the notice below
  }
  onNotice?.(`Could not add ${file.name}. The image was not inserted.`);
}

/** Headings 3 to 5. Headings 1 and 2 are the items "Heading" and "Subheading" */
const smallerHeading = (level: 3 | 4 | 5, description: string): SlashMenuItem => ({
  id: `heading-${level}`,
  title: `Heading ${level}`,
  description,
  group: 'Text',
  shortcut: '#'.repeat(level),
  keywords: ['heading', `h${level}`, 'header', '#'.repeat(level)],
  iconName: `SlashHeading${level}Icon`,
  paletteCommand: `wrriter:insert-heading-${level}`,
  action: (editor) => {
    editor.chain().focus().setHeading({ level }).run();
  }
});

export const SLASH_MENU_ITEMS: readonly SlashMenuItem[] = [
  // Group 1: Text
  {
    id: 'heading',
    title: 'Heading',
    description: 'Large section heading',
    group: 'Text',
    shortcut: '#',
    keywords: ['heading', 'h1', 'title', 'header', 'large', '#'],
    iconName: 'SlashHeadingIcon',
    paletteCommand: 'wrriter:insert-heading',
    action: (editor) => {
      editor.chain().focus().setHeading({ level: 1 }).run();
    }
  },
  {
    id: 'subheading',
    title: 'Subheading',
    description: 'Medium section heading',
    group: 'Text',
    shortcut: '##',
    keywords: ['subheading', 'h2', 'subtitle', 'medium', 'header', '##'],
    iconName: 'SlashSubheadingIcon',
    paletteCommand: 'wrriter:insert-subheading',
    action: (editor) => {
      editor.chain().focus().setHeading({ level: 2 }).run();
    }
  },
  smallerHeading(3, 'Small section heading'),
  smallerHeading(4, 'Smaller section heading'),
  smallerHeading(5, 'Smallest section heading'),
  {
    id: 'quote',
    title: 'Quote',
    description: 'Indented quote block',
    group: 'Text',
    shortcut: '>',
    keywords: ['quote', 'blockquote', 'pullquote', 'citation', '>'],
    iconName: 'SlashQuoteIcon',
    paletteCommand: 'wrriter:insert-quote',
    action: (editor) => {
      const chain = editor.chain().focus();
      // The first line of a list point has to stay a plain line, so the point leaves its list, as it
      // does for Heading
      if (!editor.can().toggleBlockquote()) chain.clearNodes();
      chain.toggleBlockquote().run();
    }
  },

  // Group 2: Lists
  {
    id: 'bullet-list',
    title: 'Bullet list',
    description: 'Simple bulleted list',
    group: 'Lists',
    shortcut: '-',
    keywords: ['bullet list', 'bullet', 'unordered', 'list', 'points', '-'],
    iconName: 'BulletListIcon',
    paletteCommand: 'wrriter:insert-bullet-list',
    action: (editor) => {
      editor.chain().focus().toggleBulletList().run();
    }
  },
  {
    id: 'numbered-list',
    title: 'Numbered list',
    description: 'Numbered sequence list',
    group: 'Lists',
    shortcut: '1.',
    keywords: ['numbered list', 'number', 'ordered', 'sequence', '1.'],
    iconName: 'SlashNumberedListIcon',
    paletteCommand: 'wrriter:insert-numbered-list',
    action: (editor) => {
      editor.chain().focus().toggleOrderedList().run();
    }
  },
  {
    id: 'task-list',
    title: 'Task list',
    description: 'To-do list with checkboxes',
    group: 'Lists',
    shortcut: '[]',
    keywords: ['task list', 'task', 'todo', 'to-do', 'check', 'checkbox', 'done', '[]'],
    iconName: 'SlashTaskListIcon',
    paletteCommand: 'wrriter:insert-task-list',
    action: (editor) => {
      editor.chain().focus().toggleTaskList().run();
    }
  },

  // Group 3: Blocks
  {
    id: 'table',
    title: 'Table',
    description: 'Table with columns and rows',
    group: 'Blocks',
    shortcut: '',
    keywords: ['table', 'grid', 'columns', 'rows', 'tabular', 'data'],
    iconName: 'SlashTableIcon',
    paletteCommand: 'wrriter:insert-table',
    action: (editor) => {
      // Create 3x3 table with headers
      const schema = editor.schema;
      if (!schema.nodes['table'] || !schema.nodes['tableRow'] || !schema.nodes['tableHeader'] || !schema.nodes['tableCell'] || !schema.nodes['paragraph']) {
        return;
      }
      // An empty table, like every block the menu inserts. The header cells say "Column" in grey
      // (the placeholder extension draws it).
      const pNode = schema.nodes['paragraph'];
      const headerCell = () => schema.nodes['tableHeader']!.create(null, pNode.create());
      const bodyCell = () => schema.nodes['tableCell']!.create(null, pNode.create());
      const headerRow = schema.nodes['tableRow'].create(null, [headerCell(), headerCell(), headerCell()]);
      const dataRow1 = schema.nodes['tableRow'].create(null, [bodyCell(), bodyCell(), bodyCell()]);
      const dataRow2 = schema.nodes['tableRow'].create(null, [bodyCell(), bodyCell(), bodyCell()]);
      const tableNode = schema.nodes['table'].create(null, [headerRow, dataRow1, dataRow2]);
      editor.chain().focus().insertContent([tableNode.toJSON(), { type: 'paragraph' }]).run();
    }
  },
  {
    id: 'code-block',
    title: 'Code block',
    description: 'Code with syntax highlighting',
    group: 'Blocks',
    shortcut: '```',
    keywords: ['code block', 'code', 'snippet', 'syntax', 'programming', 'script', '```'],
    iconName: 'SlashCodeIcon',
    paletteCommand: 'wrriter:insert-code-block',
    action: (editor) => {
      editor.chain().focus().toggleCodeBlock().run();
    }
  },
  {
    id: 'callout',
    title: 'Callout',
    description: 'Highlighted information callout',
    group: 'Blocks',
    shortcut: '',
    keywords: ['callout', 'info', 'note', 'box', 'highlight', 'callout:info'],
    iconName: 'SlashCalloutIcon',
    paletteCommand: 'wrriter:insert-callout',
    action: (editor) => {
      const schema = editor.schema;
      if (schema.nodes['callout']) {
        editor.chain().focus().insertContent({
          type: 'callout',
          attrs: { type: 'info', title: 'Info' },
          content: [{ type: 'paragraph' }]
        }).run();
      }
    }
  },
  {
    id: 'warning',
    title: 'Warning',
    description: 'Warning callout block',
    group: 'Blocks',
    shortcut: '',
    keywords: ['warning', 'warn', 'danger', 'alert', 'caution', 'callout:warn'],
    iconName: 'CalloutWarnIcon',
    paletteCommand: 'wrriter:insert-warning',
    action: (editor) => {
      const schema = editor.schema;
      if (schema.nodes['callout']) {
        editor.chain().focus().insertContent({
          type: 'callout',
          attrs: { type: 'warn', title: 'Warning' },
          content: [{ type: 'paragraph' }]
        }).run();
      }
    }
  },
  {
    id: 'divider',
    title: 'Divider',
    description: 'Five-dot horizontal separator',
    group: 'Blocks',
    shortcut: '---',
    keywords: ['divider', 'horizontal rule', 'hr', 'line', 'separator', 'rule', '---'],
    iconName: 'SlashDividerIcon',
    paletteCommand: 'wrriter:insert-divider',
    action: (editor) => {
      editor.chain().focus().setHorizontalRule().run();
    }
  },

  // Group 4: Media
  {
    id: 'image',
    title: 'Image',
    description: 'Upload or insert image',
    group: 'Media',
    shortcut: '',
    keywords: ['image', 'picture', 'photo', 'img', 'media', 'upload'],
    iconName: 'SlashImageIcon',
    paletteCommand: 'wrriter:insert-image',
    action: (editor) => {
      if (typeof document === 'undefined') return;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.style.display = 'none';
      input.onchange = () => {
        const file = input.files?.[0];
        input.remove();
        if (file) void insertPickedImage(editor, file);
      };
      // Closing the picker without a choice must not leave the hidden input in the page
      input.oncancel = () => input.remove();
      document.body.appendChild(input);
      input.click();
    }
  }
];

/**
 * A table cell is one line of the note's file and holds text and pictures only. The other items
 * cannot work there, so they are not offered.
 */
const CELL_ITEMS: readonly SlashMenuItem[] = SLASH_MENU_ITEMS.filter((item) => item.id === 'image');

/** The items that can work at a place in the note */
export function slashItemsAt($pos: ResolvedPos): readonly SlashMenuItem[] {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const name = $pos.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') return CELL_ITEMS;
  }
  return SLASH_MENU_ITEMS;
}

export interface FilterResult {
  readonly items: readonly SlashMenuItem[];
  readonly activeGroups: readonly ('Text' | 'Lists' | 'Blocks' | 'Media')[];
  readonly hasMatches: boolean;
}

/**
 * Pure search/filtering function for the slash menu.
 * Matches by name and related words.
 * Hides groups that have 0 matches.
 */
export function filterSlashItems(
  items: readonly SlashMenuItem[],
  query: string
): FilterResult {
  const cleanQuery = query.trim().toLowerCase();

  if (!cleanQuery) {
    return {
      items,
      activeGroups: Array.from(new Set(items.map((i) => i.group))),
      hasMatches: items.length > 0
    };
  }

  const matched = items.filter((item) => {
    if (item.title.toLowerCase().includes(cleanQuery)) return true;
    if (item.shortcut.toLowerCase() === cleanQuery) return true;
    return item.keywords.some((k) => k.toLowerCase().includes(cleanQuery));
  });

  const activeGroups = Array.from(new Set(matched.map((i) => i.group)));

  return {
    items: matched,
    activeGroups,
    hasMatches: matched.length > 0
  };
}
