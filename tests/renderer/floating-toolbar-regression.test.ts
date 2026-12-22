import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Plugin } from '@tiptap/pm/state';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import { BoldMark, ItalicMark, StrikeMark } from '../../src/renderer/editor/extensions/marks';
import { WebLinkMark } from '../../src/renderer/editor/extensions/links';
import { ImageNode } from '../../src/renderer/editor/extensions/image';
import { FileChipNode } from '../../src/renderer/editor/extensions/file-chip';
import {
  FloatingToolbarExtension,
  floatingToolbarPluginKey,
  type FloatingToolbarState
} from '../../src/renderer/editor/extensions/floating-toolbar';

/**
 * Regression tests for "The toolbar Link button never shows active and cannot remove a link".
 *
 * The toolbar looked for a mark named `link`, but the editor's link mark is `webLink`, so it never
 * knew the selection was a link. It also placed itself against the window instead of the editor
 * pane, recalculated its place on every editor update (the position it worked out was never kept),
 * and vanished without fading. These tests use the real editor schema and the real plugin.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const schema = getSchema([DocNode, ParagraphNode, TextNode, BoldMark, ItalicMark, StrikeMark, WebLinkMark]);

// "Plain text " (11) + a link "Wrriter site" (12) + " and a long tail of ordinary words to select from."
const LONG_TAIL = ' and a long tail of ordinary words to select from, long enough to move far along the line.';
function makeDoc() {
  const link = schema.marks['webLink']!.create({ href: 'https://wrriter.app' });
  const bold = schema.marks['bold']!.create();
  return schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('Plain text '),
      schema.text('Wrriter site', [link]),
      schema.text(' '),
      schema.text('bold bit', [bold]),
      schema.text(LONG_TAIL)
    ])
  ]);
}
const doc = makeDoc();

function createPlugin(onStateChange: (s: FloatingToolbarState | null) => void): Plugin {
  const plugins = (FloatingToolbarExtension.config.addProseMirrorPlugins as any).call({
    options: { onStateChange }
  }) as Plugin[];
  return plugins[0]!;
}

function stateWithSelection(plugin: Plugin, from: number, to: number) {
  const base = EditorState.create({ doc, schema, plugins: [plugin] });
  return base.apply(base.tr.setSelection(TextSelection.create(base.doc, from, to)));
}

/** The state of the toolbar plugin after the selection is set to from..to */
function toolbarStateFor(from: number, to: number): FloatingToolbarState {
  const plugin = createPlugin(() => {});
  return floatingToolbarPluginKey.getState(stateWithSelection(plugin, from, to))!;
}

// Positions: paragraph starts at 1. "Plain text " is 1..12, the link is 12..24, a space, "bold bit" 25..33
const PLAIN = [2, 8] as const;
const LINK = [13, 20] as const;
const BOLD = [26, 31] as const;

describe('The toolbar knows when the selection is a link', () => {
  it('lights the Link button when the selection is inside a web link', () => {
    expect(toolbarStateFor(...LINK).isLink).toBe(true);
  });

  it('lights it when the selection only partly covers a link', () => {
    expect(toolbarStateFor(8, 16).isLink).toBe(true);
  });

  it('does not light it on plain text', () => {
    expect(toolbarStateFor(...PLAIN).isLink).toBe(false);
  });

  it('still tells bold text from a link', () => {
    const state = toolbarStateFor(...BOLD);
    expect(state.isBold).toBe(true);
    expect(state.isLink).toBe(false);
  });
});

// --- Where the toolbar appears -------------------------------------------------------------

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A stand-in for the editor view: each position is 8 px along a line, and the editor pane is `pane` */
function fakeView(state: EditorState, pane: Rect | null, offsetX = 0, offsetY = 300) {
  return {
    state,
    coordsAtPos: (pos: number) => ({
      left: offsetX + pos * 8,
      right: offsetX + pos * 8 + 1,
      top: offsetY,
      bottom: offsetY + 24
    }),
    dom: {
      closest: (selector: string) =>
        pane && selector.includes('edscroll') ? { getBoundingClientRect: () => pane } : null,
      ownerDocument: { defaultView: { innerWidth: 1400, innerHeight: 900 } }
    }
  } as any;
}

/** Runs the plugin's view update for a change from `prev` to `next` and returns what it reported */
function showToolbar(
  plugin: Plugin,
  seen: Array<FloatingToolbarState | null>,
  prev: EditorState,
  next: EditorState,
  pane: Rect | null,
  offsetX = 0,
  offsetY = 300
) {
  const view = plugin.spec.view!(fakeView(prev, pane, offsetX, offsetY));
  view.update!(fakeView(next, pane, offsetX, offsetY), prev);
  return seen[seen.length - 1];
}

const PANE: Rect = { left: 300, right: 900, top: 120, bottom: 700 };
const TOOLBAR_WIDTH = 320;

describe('The toolbar stays inside the editor pane', () => {
  function reportedCoords(from: number, to: number, pane: Rect | null, offsetX = 0, offsetY = 300) {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));
    const empty = stateWithSelection(plugin, 5, 5);
    const selected = stateWithSelection(plugin, from, to);
    return showToolbar(plugin, seen, empty, selected, pane, offsetX, offsetY)?.coords;
  }

  it('does not go past the left edge of the pane, where the notes list is', () => {
    // Selection starts at x = 330 + 8 * 5, so a centred toolbar would start left of the pane
    const coords = reportedCoords(5, 8, PANE, 290);

    expect(coords).toBeTruthy();
    expect(coords!.left).toBeGreaterThanOrEqual(PANE.left);
  });

  it('does not go past the right edge of the pane', () => {
    const coords = reportedCoords(60, 64, PANE, 400);

    expect(coords).toBeTruthy();
    expect(coords!.left + TOOLBAR_WIDTH).toBeLessThanOrEqual(PANE.right);
  });

  it('does not go above the top of the pane', () => {
    const coords = reportedCoords(20, 24, PANE, 300, PANE.top + 10);

    expect(coords).toBeTruthy();
    expect(coords!.top).toBeGreaterThanOrEqual(PANE.top);
  });

  it('sits centred above the selection when there is room', () => {
    const coords = reportedCoords(40, 48, PANE, 200);
    // Selection runs from x = 520 to 585; its centre is about 552
    expect(coords!.left).toBeCloseTo(552 - TOOLBAR_WIDTH / 2, -1);
  });
});

describe('The toolbar does not follow the selection once shown', () => {
  it('keeps its place while the selection grows or moves far along the line', () => {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));

    // One plugin view lives for the whole time the editor is open
    const none = stateWithSelection(plugin, 5, 5);
    const first = stateWithSelection(plugin, 20, 24);
    const view = plugin.spec.view!(fakeView(none, PANE, 350));
    view.update!(fakeView(first, PANE, 350), none);
    const shownCoords = seen[seen.length - 1]?.coords;

    // The selection is extended far past 10 positions, then moved elsewhere
    const extended = stateWithSelection(plugin, 20, 70);
    view.update!(fakeView(extended, PANE, 350), first);
    const moved = stateWithSelection(plugin, 50, 60);
    view.update!(fakeView(moved, PANE, 350), extended);

    expect(shownCoords).toBeTruthy();
    expect(seen[seen.length - 1]?.coords).toEqual(shownCoords);
  });

  it('keeps its place across ordinary editor updates such as typing', () => {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));

    const none = stateWithSelection(plugin, 5, 5);
    const selected = stateWithSelection(plugin, 20, 24);
    const view = plugin.spec.view!(fakeView(none, PANE, 350));
    view.update!(fakeView(selected, PANE, 350), none);
    const firstCoords = seen[seen.length - 1]?.coords;

    // The page scrolls a little between updates: the selection is at a new height
    for (let i = 0; i < 5; i++) {
      view.update!(fakeView(selected, PANE, 350, 340 + i * 10), selected);
    }

    expect(seen[seen.length - 1]?.coords).toEqual(firstCoords);
  });

  it('is placed again when another part of the text is selected instead', () => {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));

    const none = stateWithSelection(plugin, 5, 5);
    const first = stateWithSelection(plugin, 2, 8);
    const view = plugin.spec.view!(fakeView(none, PANE, 350));
    view.update!(fakeView(first, PANE, 350), none);
    const firstCoords = seen[seen.length - 1]?.coords;

    view.update!(fakeView(stateWithSelection(plugin, 60, 64), PANE, 350), first);
    expect(seen[seen.length - 1]?.coords).not.toEqual(firstCoords);
  });

  it('is placed again, at the new selection, after it has gone away', () => {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));

    const none = stateWithSelection(plugin, 5, 5);
    const first = stateWithSelection(plugin, 20, 24);
    const view = plugin.spec.view!(fakeView(none, PANE, 350));
    view.update!(fakeView(first, PANE, 350), none);
    const firstCoords = seen[seen.length - 1]?.coords;

    view.update!(fakeView(none, PANE, 350), first);
    expect(seen[seen.length - 1]).toBeNull();

    const later = stateWithSelection(plugin, 60, 64);
    view.update!(fakeView(later, PANE, 350), none);
    expect(seen[seen.length - 1]?.coords).toBeTruthy();
    expect(seen[seen.length - 1]?.coords).not.toEqual(firstCoords);
  });
});

describe('A picture or an attached file has no text toolbar', () => {
  const withBlocks = getSchema([DocNode, ParagraphNode, TextNode, ImageNode, FileChipNode]);
  const blocksDoc = withBlocks.node('doc', null, [
    withBlocks.node('paragraph', null, [withBlocks.text('words')]),
    withBlocks.node('image', { src: 'a.png' }),
    withBlocks.node('fileChip')
  ]);
  // The paragraph is 0..7, the picture 7..8, the file 8..9
  it.each([
    ['picture', 7],
    ['file', 8]
  ])('is hidden while a %s is selected, also right after words were', (_name, pos) => {
    const seen: Array<FloatingToolbarState | null> = [];
    const plugin = createPlugin((s) => seen.push(s));
    const base = EditorState.create({ doc: blocksDoc, schema: withBlocks, plugins: [plugin] });
    const words = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 1, 6)));
    const picked = words.apply(words.tr.setSelection(NodeSelection.create(words.doc, pos)));
    expect(floatingToolbarPluginKey.getState(words)!.isVisible).toBe(true);
    expect(floatingToolbarPluginKey.getState(picked)!.isVisible).toBe(false);

    const view = plugin.spec.view!(fakeView(words, PANE, 350));
    view.update!(fakeView(words, PANE, 350), base);
    view.update!(fakeView(picked, PANE, 350), words);
    expect(seen[seen.length - 1]).toBeNull();
  });
});

describe('Bold, Italic and Strikethrough shortcuts work in the editor', () => {
  const shortcutsOf = (mark: any, command: string) => {
    const editor = { commands: { [command]: vi.fn(() => true) } };
    const keys = (mark.config.addKeyboardShortcuts as any).call({ editor }) as Record<string, () => boolean>;
    return { keys, editor };
  };

  it('Ctrl+B toggles bold', () => {
    const { keys, editor } = shortcutsOf(BoldMark, 'toggleBold');

    expect(Object.keys(keys)).toEqual(['Mod-b']);
    expect(keys['Mod-b']!()).toBe(true);
    expect(editor.commands.toggleBold).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+I toggles italic', () => {
    const { keys, editor } = shortcutsOf(ItalicMark, 'toggleItalic');

    expect(Object.keys(keys)).toEqual(['Mod-i']);
    expect(keys['Mod-i']!()).toBe(true);
    expect(editor.commands.toggleItalic).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Shift+X toggles strikethrough', () => {
    const { keys, editor } = shortcutsOf(StrikeMark, 'toggleStrike');

    expect(Object.keys(keys)).toEqual(['Mod-Shift-x']);
    expect(keys['Mod-Shift-x']!()).toBe(true);
    expect(editor.commands.toggleStrike).toHaveBeenCalledTimes(1);
  });
});

describe('The main window and toolbar use them (wiring)', () => {
  // MainWindow and the toolbar cannot be mounted in these tests, so this reads the source
  it('Ctrl+B shows or hides the sidebar only when the cursor is outside the note', () => {
    const source = read('renderer/windows/main/MainWindow.tsx');

    expect(source).toMatch(/matchesShortcut\(e, 'Ctrl\+B'\)\) \{\s*(?:\/\/[^\r\n]*\s*)?if \(isTypingInNote\(e\)\) return;/);
    expect(source).toMatch(/const isTypingInNote[\s\S]{0,200}closest\?\.\('\.wrriter-prosemirror'\)/);
  });

  it('the toolbar fades out when the selection clears, using the leave curve', () => {
    const component = read('renderer/components/FloatingToolbar.tsx');
    const css = read('renderer/styles/components.css');

    expect(component).toContain('leaving');
    expect(css).toMatch(/\.ftb\.leaving\s*\{[^}]*animation:\s*lout var\(--t-fast\) var\(--ease-leave\)/);
    expect(css).toMatch(/@keyframes lout\s*\{/);
  });
});
