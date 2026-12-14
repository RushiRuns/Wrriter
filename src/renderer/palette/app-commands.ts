import { SHORTCUTS } from '../../shared/shortcuts';
import type { Command } from './command-registry';

/**
 * Palette commands for the keyboard shortcuts and right-click actions.
 *
 * The shortcut text beside a command is read from SHORTCUTS (the one list of shortcuts), never typed
 * next to the command. The right-click actions are commands too: each fires a window event, and the
 * part of the app that owns the menu listens for it and runs the same code as its menu item, on what
 * is selected (the open note, the selected folder or tag, the active vault, the selected file chip).
 */

/** Which shortcut (by its id in SHORTCUTS) belongs to which palette command */
export const COMMAND_SHORTCUT_IDS: Readonly<Record<string, string>> = {
  'wrriter:new-note': 'file:new-note',
  'wrriter:close-tab': 'file:close-tab',
  'wrriter:rename-note': 'file:rename',
  'wrriter:pin-note': 'file:pin-note',
  'wrriter:next-tab': 'nav:next-tab',
  'wrriter:prev-tab': 'nav:prev-tab',
  'wrriter:go-back': 'nav:go-back',
  'wrriter:go-forward': 'nav:go-forward',
  'wrriter:quick-switcher': 'nav:quick-switcher',
  'wrriter:move-note-up': 'nav:move-note-up',
  'wrriter:move-note-down': 'nav:move-note-down',
  'wrriter:toggle-both-panes': 'view:toggle-both-panes',
  'wrriter:toggle-sidebar': 'view:toggle-sidebar',
  'wrriter:find-in-note': 'search:find-in-note',
  'wrriter:replace-in-note': 'search:replace-in-note',
  'wrriter:search-in-vault': 'search:search-notes',
  'wrriter:undo': 'edit:undo',
  'wrriter:redo': 'edit:redo',
  'wrriter:move-block-up': 'edit:move-block-up',
  'wrriter:move-block-down': 'edit:move-block-down',
  'wrriter:format-bold': 'format:bold',
  'wrriter:format-italic': 'format:italic',
  'wrriter:format-strikethrough': 'format:strike',
  'wrriter:format-link': 'format:link',
  'wrriter:paste-plain': 'format:paste-plain',
  'settings:open': 'settings:open'
};

/** Shortcuts that are not palette commands, and why */
export const SHORTCUTS_WITHOUT_COMMAND: Readonly<Record<string, string>> = {
  'file:drag-note-out': 'a mouse action, not a command',
  'nav:command-palette': 'opens the palette itself',
  'search:find-next': 'only means something while the find bar is open, where F3 works',
  'search:find-prev': 'only means something while the find bar is open, where Shift+F3 works',
  'settings:quick-capture': 'a global shortcut that works outside Wrriter'
};

/** The text of the shortcut of a command, as written in SHORTCUTS */
export function shortcutTextFor(commandId: string): string | undefined {
  const shortcutId = COMMAND_SHORTCUT_IDS[commandId];
  if (!shortcutId) return undefined;
  return SHORTCUTS.find((s) => s.id === shortcutId)?.key;
}

/** Puts the shortcut text on every command that has a shortcut */
export function applyShortcuts(commands: readonly Command[]): Command[] {
  return commands.map((command) => {
    const shortcut = shortcutTextFor(command.id);
    return shortcut ? { ...command, shortcut } : command;
  });
}

/** What a command needs to act on */
type Needs = 'note' | 'folder' | 'tag' | 'none';

interface AppEventCommandSpec {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly keywords: readonly string[];
  /** The window event the part of the app that owns the action listens for */
  readonly event: string;
  readonly needs: Needs;
}

/** The keyboard and right-click actions that have no other palette command */
export const APP_EVENT_COMMANDS: readonly AppEventCommandSpec[] = [
  // Note
  { id: 'wrriter:rename-note', title: 'Rename note', category: 'File', keywords: ['rename', 'title', 'name'], event: 'wrriter:rename-note', needs: 'note' },
  // Editing
  { id: 'wrriter:undo', title: 'Undo', category: 'Edit', keywords: ['revert', 'back'], event: 'wrriter:edit-undo', needs: 'note' },
  { id: 'wrriter:redo', title: 'Redo', category: 'Edit', keywords: ['repeat', 'forward'], event: 'wrriter:edit-redo', needs: 'note' },
  { id: 'wrriter:move-block-up', title: 'Move block up', category: 'Edit', keywords: ['paragraph', 'line', 'reorder'], event: 'wrriter:edit-move-block-up', needs: 'note' },
  { id: 'wrriter:move-block-down', title: 'Move block down', category: 'Edit', keywords: ['paragraph', 'line', 'reorder'], event: 'wrriter:edit-move-block-down', needs: 'note' },
  { id: 'wrriter:paste-plain', title: 'Paste as plain text', category: 'Edit', keywords: ['paste', 'unformatted', 'clipboard', 'text'], event: 'wrriter:edit-paste-plain', needs: 'note' },
  // Folder (the folder selected in the folder tree)
  { id: 'wrriter:rename-folder', title: 'Rename folder', category: 'Folder', keywords: ['folder', 'name'], event: 'wrriter:rename-folder', needs: 'folder' },
  { id: 'wrriter:delete-folder', title: 'Delete folder', category: 'Folder', keywords: ['folder', 'remove', 'trash'], event: 'wrriter:delete-folder', needs: 'folder' },
  { id: 'wrriter:show-folder-in-explorer', title: 'Show folder in File Explorer', category: 'Folder', keywords: ['folder', 'explorer', 'reveal'], event: 'wrriter:show-folder-in-explorer', needs: 'folder' },
  // Vault (the active vault)
  { id: 'wrriter:rename-vault', title: 'Rename vault', category: 'Vault', keywords: ['vault', 'display name'], event: 'wrriter:rename-vault', needs: 'none' },
  { id: 'wrriter:remove-vault', title: 'Remove vault from Wrriter', category: 'Vault', keywords: ['vault', 'forget', 'remove from list'], event: 'wrriter:remove-vault', needs: 'none' },
  { id: 'wrriter:locate-vault', title: 'Locate vault...', category: 'Vault', keywords: ['vault', 'missing', 'moved', 'find folder'], event: 'wrriter:locate-vault', needs: 'none' },
  // Tag (the tag selected in the tag list)
  { id: 'wrriter:rename-tag', title: 'Rename tag', category: 'Tag', keywords: ['tag', 'name'], event: 'wrriter:rename-tag', needs: 'tag' },
  { id: 'wrriter:merge-tag', title: 'Merge tag into...', category: 'Tag', keywords: ['tag', 'combine', 'join'], event: 'wrriter:merge-tag', needs: 'tag' },
  // File chip (the file chip selected in the note)
  { id: 'wrriter:file-chip-open', title: 'Open file', category: 'File chip', keywords: ['attachment', 'file', 'chip'], event: 'wrriter:file-chip-open', needs: 'note' },
  { id: 'wrriter:file-chip-show', title: 'Show file in File Explorer', category: 'File chip', keywords: ['attachment', 'file', 'chip', 'reveal'], event: 'wrriter:file-chip-show', needs: 'note' },
  { id: 'wrriter:file-chip-copy', title: 'Copy file', category: 'File chip', keywords: ['attachment', 'file', 'chip', 'clipboard'], event: 'wrriter:file-chip-copy', needs: 'note' },
  { id: 'wrriter:file-chip-remove', title: 'Remove file from note', category: 'File chip', keywords: ['attachment', 'file', 'chip', 'delete'], event: 'wrriter:file-chip-remove', needs: 'note' }
];

export interface AppEventCommandOptions {
  /** Fires a command's event. Defaults to a window event of that name. */
  readonly dispatch?: (event: string) => void;
  readonly hasNote: () => boolean;
  readonly hasFolder: () => boolean;
  readonly hasTag: () => boolean;
}

export function buildAppEventCommands(options: AppEventCommandOptions): Command[] {
  const dispatch = options.dispatch ?? ((event: string) => window.dispatchEvent(new CustomEvent(event)));
  const available: Record<Needs, () => boolean> = {
    note: options.hasNote,
    folder: options.hasFolder,
    tag: options.hasTag,
    none: () => true
  };

  return APP_EVENT_COMMANDS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    category: spec.category,
    keywords: spec.keywords,
    run: () => dispatch(spec.event),
    isEnabled: available[spec.needs]
  }));
}
