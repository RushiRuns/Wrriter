import { SLASH_MENU_ITEMS } from '../editor/extensions/slash-menu-items';
import type { Command } from './command-registry';

/**
 * Palette commands for everything in the slash menu and the formatting toolbar.
 *
 * The editor does the work: it listens for a window event named after each command (see the
 * listeners in EditorHost). A palette command only fires that event, so the palette, the slash
 * menu and the toolbar all end up running the same action.
 *
 * The slash menu commands are built from SLASH_MENU_ITEMS itself, so a new slash menu item is a
 * palette command without anything else to add. Insert link is registered by MainWindow, with its
 * Ctrl+K shortcut.
 */

interface EditorCommandSpec {
  readonly id: string;
  readonly title: string;
  readonly keywords: readonly string[];
}

/**
 * The names of the nine highlight fills and nine text colours, in the order of their numbers. The
 * number is what a note's file holds, so a new colour goes at the end.
 */
export const HIGHLIGHT_NAMES = ['yellow', 'green', 'blue', 'pink', 'purple', 'grey', 'orange', 'red', 'teal'] as const;
export const TEXT_COLOUR_NAMES = ['red', 'teal', 'blue', 'purple', 'amber', 'grey', 'green', 'pink', 'orange'] as const;

export const COLOUR_PALETTE_COMMANDS: readonly EditorCommandSpec[] = [
  ...HIGHLIGHT_NAMES.map((name, i) => ({
    id: `wrriter:highlight-${i + 1}`,
    title: `Highlight ${name}`,
    keywords: ['highlight', 'mark', 'colour', 'color', name]
  })),
  { id: 'wrriter:highlight-none', title: 'Remove highlight', keywords: ['highlight', 'mark', 'clear'] },
  ...TEXT_COLOUR_NAMES.map((name, i) => ({
    id: `wrriter:text-colour-${i + 1}`,
    title: `Text colour ${name}`,
    keywords: ['text', 'colour', 'color', 'font', name]
  })),
  { id: 'wrriter:text-colour-none', title: 'Remove text colour', keywords: ['text', 'colour', 'color', 'clear'] }
];

/** The marks on the formatting toolbar, plus clearing them */
export const FORMAT_PALETTE_COMMANDS: readonly EditorCommandSpec[] = [
  { id: 'wrriter:format-bold', title: 'Bold', keywords: ['bold', 'strong', 'format', 'text'] },
  { id: 'wrriter:format-italic', title: 'Italic', keywords: ['italic', 'emphasis', 'format', 'text'] },
  { id: 'wrriter:format-strikethrough', title: 'Strikethrough', keywords: ['strike', 'cross out', 'format', 'text'] },
  { id: 'wrriter:format-code', title: 'Inline code', keywords: ['code', 'monospace', 'format', 'text'] },
  { id: 'wrriter:format-clear', title: 'Clear formatting', keywords: ['clear', 'remove', 'reset', 'plain', 'format'] }
];

/** The block and list types on the toolbar's "Block type" and "List format" menus */
export const TURN_INTO_PALETTE_COMMANDS: readonly EditorCommandSpec[] = [
  { id: 'wrriter:turn-into-paragraph', title: 'Turn into paragraph', keywords: ['text', 'plain', 'normal', 'convert'] },
  { id: 'wrriter:turn-into-heading-1', title: 'Turn into heading 1', keywords: ['h1', 'title', 'large', 'convert'] },
  { id: 'wrriter:turn-into-heading-2', title: 'Turn into heading 2', keywords: ['h2', 'subheading', 'medium', 'convert'] },
  { id: 'wrriter:turn-into-heading-3', title: 'Turn into heading 3', keywords: ['h3', 'small heading', 'convert'] },
  { id: 'wrriter:turn-into-heading-4', title: 'Turn into heading 4', keywords: ['h4', 'small heading', 'convert'] },
  { id: 'wrriter:turn-into-heading-5', title: 'Turn into heading 5', keywords: ['h5', 'small heading', 'convert'] },
  { id: 'wrriter:turn-into-quote', title: 'Turn into quote', keywords: ['blockquote', 'citation', 'convert'] },
  { id: 'wrriter:turn-into-code-block', title: 'Turn into code block', keywords: ['code', 'fenced', 'convert'] },
  { id: 'wrriter:turn-into-bullet-list', title: 'Turn into bullet list', keywords: ['bullets', 'unordered', 'list', 'convert'] },
  { id: 'wrriter:turn-into-numbered-list', title: 'Turn into numbered list', keywords: ['ordered', 'numbers', 'list', 'convert'] },
  { id: 'wrriter:turn-into-task-list', title: 'Turn into task list', keywords: ['todo', 'checklist', 'checkbox', 'list', 'convert'] }
];

export interface EditorPaletteOptions {
  /** Sends a command id to the editor. Defaults to a window event of that name. */
  readonly dispatch?: (id: string) => void;
  /** These commands only apply while a note is open */
  readonly isEnabled?: () => boolean;
}

export function buildEditorPaletteCommands(options: EditorPaletteOptions = {}): Command[] {
  const dispatch =
    options.dispatch ?? ((id: string) => window.dispatchEvent(new CustomEvent(id)));
  const isEnabled = options.isEnabled;

  const make = (id: string, title: string, category: string, keywords: readonly string[]): Command => ({
    id,
    title,
    category,
    keywords,
    run: () => dispatch(id),
    ...(isEnabled ? { isEnabled } : {})
  });

  const insertCommands = SLASH_MENU_ITEMS.map((item) =>
    make(item.paletteCommand, `Insert ${item.title.toLowerCase()}`, 'Insert', [
      ...item.keywords,
      item.description.toLowerCase(),
      'insert',
      'slash'
    ])
  );
  const formatCommands = [...FORMAT_PALETTE_COMMANDS, ...COLOUR_PALETTE_COMMANDS].map((c) => make(c.id, c.title, 'Format', c.keywords));
  const turnIntoCommands = TURN_INTO_PALETTE_COMMANDS.map((c) => make(c.id, c.title, 'Turn into', c.keywords));

  return [...insertCommands, ...formatCommands, ...turnIntoCommands];
}
