import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHORTCUTS } from '../../src/shared/shortcuts';
import { CommandRegistry, type Command } from '../../src/renderer/palette/command-registry';
import { buildEditorPaletteCommands } from '../../src/renderer/palette/editor-commands';
import {
  APP_EVENT_COMMANDS,
  COMMAND_SHORTCUT_IDS,
  SHORTCUTS_WITHOUT_COMMAND,
  applyShortcuts,
  buildAppEventCommands,
  shortcutTextFor
} from '../../src/renderer/palette/app-commands';
import { afterFirstPaint, createLatestCommands, registerDelegatingCommands } from '../../src/renderer/palette/latest-commands';

const motionMock = vi.hoisted(() => ({ crossFade: vi.fn(async (fn: () => void) => fn()), broadcast: vi.fn() }));

vi.mock('../../src/renderer/motion', () => ({
  crossFadeTransition: motionMock.crossFade,
  broadcastThemeChange: motionMock.broadcast
}));

import { applyThemeChoice } from '../../src/renderer/theme-change';

/**
 * Regression tests for "Command palette: many shortcuts and right-click actions have no command".
 * Commands were typed in by hand for a subset, with their shortcut text typed too; the theme toggle
 * set the theme on the page only; and every command was registered again on each change of the note
 * list, before anyone could open the palette.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('The shortcut text comes from SHORTCUTS', () => {
  it('reads the text of a command from the shortcut list', () => {
    expect(shortcutTextFor('wrriter:rename-note')).toBe('F2');
    expect(shortcutTextFor('wrriter:undo')).toBe('Ctrl+Z');
    expect(shortcutTextFor('wrriter:toggle-both-panes')).toBe(SHORTCUTS.find((s) => s.id === 'view:toggle-both-panes')!.key);
    expect(shortcutTextFor('wrriter:open-log-folder')).toBeUndefined();
  });

  it('points only at shortcuts that exist', () => {
    const ids = new Set(SHORTCUTS.map((s) => s.id));
    for (const [commandId, shortcutId] of Object.entries(COMMAND_SHORTCUT_IDS)) {
      expect(ids.has(shortcutId), `${commandId} -> ${shortcutId}`).toBe(true);
    }
  });

  it('puts the text on the commands that have a shortcut, and leaves the others alone', () => {
    const run = () => {};
    const out = applyShortcuts([
      { id: 'wrriter:new-note', title: 'New note', category: 'File', run },
      { id: 'wrriter:open-log-folder', title: 'Open log folder', category: 'Help', run }
    ]);

    expect(out[0]!.shortcut).toBe('Ctrl+N');
    expect(out[1]!.shortcut).toBeUndefined();
  });

  it('gives the bold, italic and strikethrough commands their shortcuts', () => {
    const out = applyShortcuts(buildEditorPaletteCommands({ dispatch: () => {} }));
    const shortcutOf = (id: string) => out.find((c) => c.id === id)?.shortcut;

    expect(shortcutOf('wrriter:format-bold')).toBe('Ctrl+B');
    expect(shortcutOf('wrriter:format-italic')).toBe('Ctrl+I');
    expect(shortcutOf('wrriter:format-strikethrough')).toBe('Ctrl+Shift+X');
  });

  it('every shortcut has a palette command, or a reason why not', () => {
    const mapped = new Set(Object.values(COMMAND_SHORTCUT_IDS));
    for (const s of SHORTCUTS) {
      const covered = mapped.has(s.id) || typeof SHORTCUTS_WITHOUT_COMMAND[s.id] === 'string';
      expect(covered, `${s.id} (${s.key}) has no palette command and no reason`).toBe(true);
    }
  });

  it('every command that has a shortcut exists (wiring)', () => {
    const mainWindow = read('renderer/windows/main/MainWindow.tsx');
    const known = new Set<string>([
      ...APP_EVENT_COMMANDS.map((c) => c.id),
      ...buildEditorPaletteCommands({ dispatch: () => {} }).map((c) => c.id),
      ...Array.from(mainWindow.matchAll(/id:\s*'([^']+)'/g), (m) => m[1]!)
    ]);
    for (const commandId of Object.keys(COMMAND_SHORTCUT_IDS)) {
      expect(known.has(commandId), commandId).toBe(true);
    }
  });

  it('no command in the main window types its shortcut by hand (wiring)', () => {
    const mainWindow = read('renderer/windows/main/MainWindow.tsx');

    expect(mainWindow).not.toMatch(/\n\s+shortcut:\s*'/);
  });
});

describe('The right-click and keyboard actions are commands', () => {
  const titles = APP_EVENT_COMMANDS.map((c) => c.title);

  it.each([
    'Rename note',
    'Undo',
    'Redo',
    'Move block up',
    'Move block down',
    'Paste as plain text',
    'Rename folder',
    'Delete folder',
    'Show folder in File Explorer',
    'Rename vault',
    'Remove vault from Wrriter',
    'Locate vault...',
    'Rename tag',
    'Merge tag into...',
    'Open file',
    'Show file in File Explorer',
    'Copy file',
    'Remove file from note'
  ])('has "%s"', (title) => {
    expect(titles).toContain(title);
  });

  it('copies a wikilink from the palette like the note menu does (wiring)', () => {
    const mainWindow = read('renderer/windows/main/MainWindow.tsx');

    expect(mainWindow).toContain("id: 'wrriter:copy-wikilink'");
  });

  it('fires its event when it is run', () => {
    const dispatch = vi.fn();
    const commands = buildAppEventCommands({ dispatch, hasNote: () => true, hasFolder: () => true, hasTag: () => true });

    for (const spec of APP_EVENT_COMMANDS) {
      commands.find((c) => c.id === spec.id)!.run();
      expect(dispatch).toHaveBeenLastCalledWith(spec.event);
    }
  });

  it('is offered only when it has something to act on', () => {
    const commands = buildAppEventCommands({ dispatch: () => {}, hasNote: () => false, hasFolder: () => false, hasTag: () => false });
    const enabled = (title: string) => commands.find((c) => c.title === title)!.isEnabled?.() ?? true;

    expect(enabled('Undo')).toBe(false);
    expect(enabled('Rename folder')).toBe(false);
    expect(enabled('Rename tag')).toBe(false);
    // A vault is always there to rename
    expect(enabled('Rename vault')).toBe(true);

    const withTargets = buildAppEventCommands({ dispatch: () => {}, hasNote: () => true, hasFolder: () => true, hasTag: () => true });
    expect(withTargets.find((c) => c.title === 'Undo')!.isEnabled?.()).toBe(true);
    expect(withTargets.find((c) => c.title === 'Rename folder')!.isEnabled?.()).toBe(true);
  });

  // The window that listens for each event
  const listeners: Record<string, string> = {
    'wrriter:rename-note': 'renderer/components/WindowShell.tsx',
    'wrriter:edit-undo': 'renderer/editor/EditorHost.tsx',
    'wrriter:edit-redo': 'renderer/editor/EditorHost.tsx',
    'wrriter:edit-move-block-up': 'renderer/editor/EditorHost.tsx',
    'wrriter:edit-move-block-down': 'renderer/editor/EditorHost.tsx',
    'wrriter:edit-paste-plain': 'renderer/editor/EditorHost.tsx',
    'wrriter:file-chip-open': 'renderer/editor/EditorHost.tsx',
    'wrriter:file-chip-show': 'renderer/editor/EditorHost.tsx',
    'wrriter:file-chip-copy': 'renderer/editor/EditorHost.tsx',
    'wrriter:file-chip-remove': 'renderer/editor/EditorHost.tsx',
    'wrriter:rename-folder': 'renderer/components/FolderTree.tsx',
    'wrriter:delete-folder': 'renderer/components/FolderTree.tsx',
    'wrriter:show-folder-in-explorer': 'renderer/components/FolderTree.tsx',
    'wrriter:rename-vault': 'renderer/components/VaultMenu.tsx',
    'wrriter:remove-vault': 'renderer/components/VaultMenu.tsx',
    'wrriter:locate-vault': 'renderer/components/VaultMenu.tsx',
    'wrriter:rename-tag': 'renderer/components/TagTree.tsx',
    'wrriter:merge-tag': 'renderer/components/TagTree.tsx'
  };

  it('every event is listened for by the window that does the work (wiring)', () => {
    for (const spec of APP_EVENT_COMMANDS) {
      const file = listeners[spec.event];
      expect(file, `no listener listed for ${spec.event}`).toBeDefined();
      expect(read(file!), `${spec.event} in ${file}`).toContain(`'${spec.event}'`);
    }
    expect(Object.keys(listeners).sort()).toEqual(APP_EVENT_COMMANDS.map((c) => c.event).sort());
  });
});

describe('The theme toggle goes through the settings path', () => {
  beforeEach(() => {
    motionMock.crossFade.mockClear();
    motionMock.broadcast.mockClear();
  });

  it('cross-fades, tells the other windows and saves the setting', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const attr = vi.fn();
    (globalThis as any).document = { documentElement: { setAttribute: attr } };
    try {
      await applyThemeChoice('dark', save);

      expect(motionMock.crossFade).toHaveBeenCalledTimes(1);
      expect(attr).toHaveBeenCalledWith('data-theme', 'dark');
      expect(motionMock.broadcast).toHaveBeenCalledWith('theme', 'dark');
      expect(save).toHaveBeenCalledWith({ theme: 'dark' });
    } finally {
      delete (globalThis as any).document;
    }
  });

  it('the palette command and the Settings window use it (wiring)', () => {
    const mainWindow = read('renderer/windows/main/MainWindow.tsx');
    const settings = read('renderer/components/SettingsWindow.tsx');
    const start = mainWindow.indexOf("id: 'wrriter:toggle-theme'");
    const block = mainWindow.slice(start, start + 700);

    expect(block).toContain('applyThemeChoice(');
    expect(block).not.toContain("setAttribute('data-theme'");
    expect(settings).toContain('applyThemeChoice(');
  });
});

describe('The commands are registered once, after the first paint', () => {
  const make = (id: string, tag: string, enabled = true): Command => ({
    id,
    title: id,
    category: 'Test',
    run: () => runs.push(`${id}:${tag}`),
    isEnabled: () => enabled
  });
  let runs: string[];
  beforeEach(() => {
    runs = [];
  });

  it('registers each command one time, however often the state changes', () => {
    const registry = new CommandRegistry();
    const registerSpy = vi.spyOn(registry, 'register');
    const latest = createLatestCommands();
    latest.setBuilder(() => [make('a', 'v1'), make('b', 'v1')]);

    registerDelegatingCommands(registry, latest);
    // The note list changes ten times: the builder is replaced, nothing is registered again
    for (let i = 2; i <= 11; i++) latest.setBuilder(() => [make('a', `v${i}`), make('b', `v${i}`)]);

    expect(registerSpy).toHaveBeenCalledTimes(2);
  });

  it('runs the latest version of a command, not the one from when it was registered', () => {
    const registry = new CommandRegistry();
    const latest = createLatestCommands();
    latest.setBuilder(() => [make('a', 'old')]);
    registerDelegatingCommands(registry, latest);

    latest.setBuilder(() => [make('a', 'new')]);
    registry.getById('a')!.run();

    expect(runs).toEqual(['a:new']);
  });

  it('follows the latest answer to "is it offered"', () => {
    const registry = new CommandRegistry();
    const latest = createLatestCommands();
    latest.setBuilder(() => [make('a', 'x', false)]);
    registerDelegatingCommands(registry, latest);
    expect(registry.search('a')).toHaveLength(0);

    latest.setBuilder(() => [make('a', 'x', true)]);

    expect(registry.search('a')).toHaveLength(1);
  });

  it('builds the commands once for a search, not once for each command', () => {
    const registry = new CommandRegistry();
    const build = vi.fn(() => [make('a', 'x'), make('b', 'x'), make('c', 'x')]);
    const latest = createLatestCommands();
    latest.setBuilder(build);
    registerDelegatingCommands(registry, latest);
    // The app renders again: the builder is replaced, and a search then builds once
    latest.setBuilder(build);
    build.mockClear();

    registry.search('');

    expect(build).toHaveBeenCalledTimes(1);
  });

  it('waits for the first paint and then for the browser to be idle', () => {
    const frames: Array<() => void> = [];
    const idles: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idles.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('cancelIdleCallback', () => {});
    try {
      const done = vi.fn();
      afterFirstPaint(done);
      expect(done).not.toHaveBeenCalled();

      frames.shift()!();
      expect(done).not.toHaveBeenCalled();

      idles.shift()!();
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does nothing if the window is closed before that', () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => cb());
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('cancelIdleCallback', () => {});
    try {
      const done = vi.fn();
      const cancel = afterFirstPaint(done);
      cancel();
      frames.shift()!();

      expect(done).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the main window registers through it, in an effect that runs once (wiring)', () => {
    const mainWindow = read('renderer/windows/main/MainWindow.tsx');

    expect(mainWindow).toContain('registerDelegatingCommands(commandRegistry');
    expect(mainWindow).toContain('afterFirstPaint(');
    expect(mainWindow).not.toContain('commandRegistry.registerBatch(');
  });
});
