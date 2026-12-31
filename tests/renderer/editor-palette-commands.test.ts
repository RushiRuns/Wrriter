import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CommandRegistry } from '../../src/renderer/palette/command-registry';
import { SLASH_MENU_ITEMS } from '../../src/renderer/editor/extensions/slash-menu-items';
import { buildEditorPaletteCommands } from '../../src/renderer/palette/editor-commands';

/**
 * Regression tests for "The command palette cannot run slash-menu or toolbar actions".
 *
 * The editor listens for window events such as wrriter:insert-heading, wrriter:format-bold and
 * wrriter:turn-into-heading-1, but nothing registered a palette command that fires them, so the
 * palette could not run Insert heading, Bold, Table or Turn into. Only Insert link existed.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

function registryWithEditorCommands(options: { isEnabled?: () => boolean; dispatch?: (id: string) => void } = {}) {
  const registry = new CommandRegistry();
  registry.registerBatch(buildEditorPaletteCommands({ dispatch: () => {}, ...options }));
  return registry;
}

describe('Every slash menu item is a palette command', () => {
  it('registers a command for each of the 15 slash menu items, under the id the editor listens for', () => {
    const registry = registryWithEditorCommands();

    for (const item of SLASH_MENU_ITEMS) {
      const command = registry.getById(item.paletteCommand);
      expect(command, `${item.paletteCommand} is missing`).toBeDefined();
      expect(command!.category).toBe('Insert');
    }
    expect(SLASH_MENU_ITEMS).toHaveLength(15);
  });

  it('finds Insert heading, Insert table and the rest when searching the palette', () => {
    const registry = registryWithEditorCommands();
    const top = (query: string) => registry.search(query)[0]?.command.id;

    expect(top('insert heading')).toBe('wrriter:insert-heading');
    expect(top('insert table')).toBe('wrriter:insert-table');
    expect(top('insert code block')).toBe('wrriter:insert-code-block');
    expect(top('insert image')).toBe('wrriter:insert-image');
    expect(top('divider')).toBe('wrriter:insert-divider');
  });

  it('running a command fires the event the editor listens for', () => {
    const dispatch = vi.fn();
    const registry = registryWithEditorCommands({ dispatch });

    registry.getById('wrriter:insert-table')!.run();

    expect(dispatch).toHaveBeenCalledWith('wrriter:insert-table');
  });
});

describe('Every toolbar action is a palette command', () => {
  it('has Bold, Italic, Strikethrough, Inline code and Clear formatting', () => {
    const registry = registryWithEditorCommands();

    for (const id of [
      'wrriter:format-bold',
      'wrriter:format-italic',
      'wrriter:format-strikethrough',
      'wrriter:format-code',
      'wrriter:format-clear'
    ]) {
      expect(registry.getById(id), `${id} is missing`).toBeDefined();
      expect(registry.getById(id)!.category).toBe('Format');
    }
    expect(registry.search('bold')[0]?.command.id).toBe('wrriter:format-bold');
  });

  it('has Turn into for text, five heading levels, quote, code block and the three list kinds', () => {
    const registry = registryWithEditorCommands();
    const ids = [
      'wrriter:turn-into-paragraph',
      'wrriter:turn-into-heading-1',
      'wrriter:turn-into-heading-2',
      'wrriter:turn-into-heading-3',
      'wrriter:turn-into-heading-4',
      'wrriter:turn-into-heading-5',
      'wrriter:turn-into-quote',
      'wrriter:turn-into-code-block',
      'wrriter:turn-into-bullet-list',
      'wrriter:turn-into-numbered-list',
      'wrriter:turn-into-task-list'
    ];

    for (const id of ids) {
      expect(registry.getById(id), `${id} is missing`).toBeDefined();
      expect(registry.getById(id)!.category).toBe('Turn into');
    }
    expect(registry.search('turn into heading 2')[0]?.command.id).toBe('wrriter:turn-into-heading-2');
  });

  it('every format and turn-into event the editor listens for has a palette command', () => {
    const registry = registryWithEditorCommands();
    const editorSource = read('editor/EditorHost.tsx');
    const mainWindowSource = read('windows/main/MainWindow.tsx');

    const listened = Array.from(
      new Set(editorSource.match(/'wrriter:(?:format|turn-into)-[a-z0-9-]+'/g) ?? [])
    ).map((s) => s.slice(1, -1));
    expect(listened.length).toBeGreaterThanOrEqual(14);

    for (const id of listened) {
      // Insert link is registered by MainWindow itself, with its Ctrl+K shortcut
      const registered = registry.getById(id) !== undefined || (id === 'wrriter:format-link' && mainWindowSource.includes(`id: '${id}'`));
      expect(registered, `${id} is listened for but has no palette command`).toBe(true);
    }
  });
});

describe('When the commands are offered', () => {
  it('they are hidden while no note is open, and shown when one is', () => {
    let noteOpen = false;
    const registry = registryWithEditorCommands({ isEnabled: () => noteOpen });

    expect(registry.search('bold')).toHaveLength(0);
    expect(registry.search('insert table')).toHaveLength(0);

    noteOpen = true;
    expect(registry.search('bold')[0]?.command.id).toBe('wrriter:format-bold');
    expect(registry.search('insert table')[0]?.command.id).toBe('wrriter:insert-table');
  });

  it('MainWindow registers them in the palette (wiring)', () => {
    // MainWindow cannot be mounted in these tests, so this reads the source
    const source = read('windows/main/MainWindow.tsx');

    expect(source).toContain("from '../../palette/editor-commands'");
    // They are part of the one list of palette commands, which is registered once (see palette-coverage.test.ts)
    expect(source).toMatch(/\.\.\.buildEditorPaletteCommands\(/);
  });
});
