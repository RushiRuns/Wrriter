import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Plugin } from '@tiptap/pm/state';

// The menu is called as a plain function in these tests: its hooks are replaced so the effects it
// asks for can be collected and run, with no browser. Nothing else of React is changed.
const hooks = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  ref: { current: null as any }
}));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    default: actual,
    useEffect: (fn: () => void | (() => void)) => {
      hooks.effects.push(fn);
    },
    useRef: () => hooks.ref
  };
});

import { SlashMenu } from '../../src/renderer/components/SlashMenu';
import {
  SlashMenuExtension,
  slashMenuPluginKey,
  setSlashMenuSelection,
  shouldFlipAbove,
  estimateSlashMenuHeight,
  SLASH_MENU_MAX_LIST_HEIGHT
} from '../../src/renderer/editor/extensions/slash-menu';
import { SLASH_MENU_ITEMS, filterSlashItems } from '../../src/renderer/editor/extensions/slash-menu-items';
import { collectPlaceholders } from '../../src/renderer/editor/extensions/placeholder';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import { TableNode, TableRowNode, TableHeaderNode, TableCellNode } from '../../src/renderer/editor/extensions/table';
import { ok, err } from '../../src/shared/result';

/**
 * Regression tests for "Slash menu details".
 *
 * - Hovering an item did not move the selection (the handler was an empty comment).
 * - Arrow keys changed the selection but the list (capped at 388 px) never scrolled to it.
 * - The menu flipped above at a fixed 400 px, whatever its real height or the room above the caret.
 * - Image read the file with FileReader into a base64 data URL and put it in the note, instead of
 *   saving it as an attachment like paste and drop do.
 * - The Table item filled its cells with sample text instead of an empty block with a placeholder.
 */

// ---------------------------------------------------------------------------------------------
// A real plugin in a real editor state, with a view that applies what is dispatched to it
// ---------------------------------------------------------------------------------------------

const schema = getSchema([DocNode, ParagraphNode, TextNode]);

function openMenu() {
  const onStateChange = vi.fn();
  const plugin = (SlashMenuExtension.config.addProseMirrorPlugins as any).call({
    options: { onStateChange },
    editor: {}
  })[0] as Plugin;
  const doc = schema.node('doc', null, [schema.node('paragraph')]);
  let state = EditorState.create({ schema, doc, plugins: [plugin] });
  // The menu opens when "/" is typed
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
  state = state.apply(state.tr.insertText('/'));
  const view: any = {
    get state() {
      return state;
    },
    dispatch: vi.fn((tr) => {
      state = state.apply(tr);
    })
  };
  return { plugin, view, onStateChange, getMenu: () => slashMenuPluginKey.getState(state)! };
}

// ---------------------------------------------------------------------------------------------
// Hover
// ---------------------------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, any> };
const findAll = (node: any, pred: (e: El) => boolean, out: El[] = []): El[] => {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((n) => findAll(n, pred, out));
    return out;
  }
  if (node.props) {
    if (pred(node)) out.push(node);
    findAll(node.props.children, pred, out);
  }
  return out;
};
const rows = (tree: any) => findAll(tree, (e) => e.type === 'button' && String(e.props.className).includes('smi'));

beforeEach(() => {
  hooks.effects.length = 0;
  hooks.ref.current = null;
  (globalThis as any).window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
});
afterEach(() => {
  delete (globalThis as any).window;
  delete (globalThis as any).document;
});

function renderMenu(selectedIndex: number, menu = openMenu()) {
  const filterResult = filterSlashItems(SLASH_MENU_ITEMS, '');
  const tree = SlashMenu({
    editor: { view: menu.view } as any,
    menuState: {
      isOpen: true,
      query: '',
      filterResult,
      selectedIndex,
      linePos: 1,
      coords: { top: 100, bottom: 120, left: 80, flipAbove: false }
    },
    onClose: vi.fn()
  });
  return { tree, menu };
}

describe('Hovering an item moves the selection to it', () => {
  it('selects the item under the mouse', () => {
    const { tree, menu } = renderMenu(0);
    const items = rows(tree);
    expect(items).toHaveLength(12);

    items[5]!.props['onMouseMove']();

    expect(menu.getMenu().selectedIndex).toBe(5);
  });

  it('does nothing more when the item is already selected', () => {
    const menu = openMenu();
    setSlashMenuSelection(menu.view, 3);
    menu.view.dispatch.mockClear();

    const { tree } = renderMenu(3, menu);
    rows(tree)[3]!.props['onMouseMove']();

    expect(menu.view.dispatch).not.toHaveBeenCalled();
  });

  it('setSlashMenuSelection ignores an index that does not exist', () => {
    const menu = openMenu();
    setSlashMenuSelection(menu.view, 99);
    setSlashMenuSelection(menu.view, -1);
    expect(menu.view.dispatch).not.toHaveBeenCalled();
    expect(menu.getMenu().selectedIndex).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Scroll into view
// ---------------------------------------------------------------------------------------------

describe('The selected item scrolls into view', () => {
  function runEffectsWithMenu(selectedIndex: number) {
    const selected = { scrollIntoView: vi.fn() };
    const list = { scrollTop: 240 };
    hooks.ref.current = {
      contains: () => true,
      querySelector: (sel: string) => (sel === '.smi.sel' ? selected : sel === '.sml' ? list : null)
    };
    renderMenu(selectedIndex);
    hooks.effects.forEach((fn) => fn());
    return { selected, list };
  }

  it('scrolls a selected item deep in the list into view with the least movement', () => {
    const { selected } = runEffectsWithMenu(9);
    expect(selected.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('shows the first group title again when the first item is selected', () => {
    const { selected, list } = runEffectsWithMenu(0);
    expect(list.scrollTop).toBe(0);
    expect(selected.scrollIntoView).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// Flip above
// ---------------------------------------------------------------------------------------------

describe('The menu flips above only when that gives it more room', () => {
  const full = estimateSlashMenuHeight(12, 4);

  it('the full menu is as tall as the list cap plus its footer', () => {
    expect(full).toBeGreaterThan(SLASH_MENU_MAX_LIST_HEIGHT);
    expect(full).toBeLessThan(SLASH_MENU_MAX_LIST_HEIGHT + 80);
  });

  it('a short menu is shorter than the full one', () => {
    expect(estimateSlashMenuHeight(1, 1)).toBeLessThan(full / 2);
  });

  it('stays below when the menu fits below', () => {
    expect(shouldFlipAbove({ caretTop: 100, caretBottom: 120, viewportHeight: 900, menuHeight: full })).toBe(false);
  });

  it('flips above when it does not fit below but fits above', () => {
    expect(shouldFlipAbove({ caretTop: 700, caretBottom: 720, viewportHeight: 800, menuHeight: full })).toBe(true);
  });

  it('stays below when there is even less room above (the old 400 px rule flipped here)', () => {
    // 380 px below, 60 px above: the old rule moved the menu to the smaller side
    expect(shouldFlipAbove({ caretTop: 40, caretBottom: 60, viewportHeight: 440, menuHeight: full })).toBe(false);
  });

  it('a short menu near the bottom stays below if it fits (the old rule flipped it)', () => {
    const short = estimateSlashMenuHeight(2, 1);
    expect(shouldFlipAbove({ caretTop: 480, caretBottom: 500, viewportHeight: 700, menuHeight: short })).toBe(false);
  });

  function flipFor(caretTop: number, caretBottom: number, innerHeight: number): boolean | undefined {
    const onStateChange = vi.fn();
    const plugin = (SlashMenuExtension.config.addProseMirrorPlugins as any).call({
      options: { onStateChange },
      editor: {}
    })[0] as Plugin;
    const doc = schema.node('doc', null, [schema.node('paragraph')]);
    let state = EditorState.create({ schema, doc, plugins: [plugin] });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
    state = state.apply(state.tr.insertText('/'));
    (globalThis as any).window.innerHeight = innerHeight;
    const view: any = { state, coordsAtPos: () => ({ top: caretTop, bottom: caretBottom, left: 10, right: 10 }) };
    (plugin.spec.view as any)(view).update(view);
    return onStateChange.mock.calls.at(-1)?.[0]?.coords?.flipAbove;
  }

  it('the plugin flips a caret near the bottom of a tall window, and not one with no room above', () => {
    expect(flipFor(700, 720, 800)).toBe(true);
    expect(flipFor(40, 60, 440)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Image goes through the attachment service
// ---------------------------------------------------------------------------------------------

describe('Image is saved as an attachment, not pasted into the note as base64', () => {
  const imageItem = SLASH_MENU_ITEMS.find((i) => i.id === 'image')!;

  function setup(saveResult: unknown) {
    const inserted: any[] = [];
    const editor: any = {
      storage: { slashMenu: { getActiveNotePath: () => 'Notes/Trip.md', onNotice: vi.fn() } },
      chain: () => ({
        focus: () => ({
          insertContent: (c: unknown) => {
            inserted.push(c);
            return { run: () => true };
          }
        })
      })
    };
    const save = vi.fn().mockResolvedValue(saveResult);
    const input: any = {
      type: '',
      accept: '',
      style: {},
      files: [
        { name: 'beach.png', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
      ],
      remove: vi.fn(),
      click() {
        this.onchange?.();
      }
    };
    (globalThis as any).document = { createElement: () => input, body: { appendChild: vi.fn() } };
    (globalThis as any).window.wrriter = { attachment: { save } };
    return { editor, save, inserted, input };
  }

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('sends the picked file to attachment.save with the note path and its own name', async () => {
    const t = setup(
      ok({
        fileName: 'beach.png',
        relativePath: '../attachments/beach.png',
        encodedPath: '../attachments/beach.png',
        isImage: true,
        size: 3,
        markdown: '![beach](../attachments/beach.png)'
      })
    );

    imageItem.action(t.editor);
    await flush();

    expect(t.save).toHaveBeenCalledTimes(1);
    const args = t.save.mock.calls[0]![0];
    expect(args.notePath).toBe('Notes/Trip.md');
    expect(args.fileName).toBe('beach.png');
    expect(Array.from(args.bytes as Uint8Array)).toEqual([1, 2, 3]);
  });

  it('puts the attachment path in the note, never a data URL, then a line for the caret', async () => {
    const t = setup(
      ok({
        fileName: 'beach.png',
        relativePath: '../attachments/beach.png',
        encodedPath: '../attachments/beach.png',
        isImage: true,
        size: 3,
        markdown: ''
      })
    );

    imageItem.action(t.editor);
    await flush();

    expect(t.inserted).toHaveLength(1);
    const [image, after] = t.inserted[0];
    expect(image.type).toBe('image');
    expect(image.attrs.src).toBe('../attachments/beach.png');
    expect(image.attrs.alt).toBe('beach.png');
    expect(JSON.stringify(t.inserted)).not.toContain('data:');
    expect(after).toEqual({ type: 'paragraph' });
  });

  it('inserts nothing and tells the user when the file could not be saved', async () => {
    const t = setup(err({ kind: 'unexpected', message: 'disk full' }));

    imageItem.action(t.editor);
    await flush();

    expect(t.inserted).toHaveLength(0);
    expect(t.editor.storage.slashMenu.onNotice).toHaveBeenCalledTimes(1);
  });

  it('does not read the file as a data URL any more', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const source = readFileSync(
      join(__dirname, '../../src/renderer/editor/extensions/slash-menu-items.ts'),
      'utf-8'
    );
    expect(source).not.toMatch(/readAsDataURL|FileReader/);
  });
});

// ---------------------------------------------------------------------------------------------
// Table placeholder
// ---------------------------------------------------------------------------------------------

describe('The Table item inserts an empty table with a Column placeholder', () => {
  const tableSchema = getSchema([
    DocNode,
    ParagraphNode,
    TextNode,
    TableNode,
    TableRowNode,
    TableHeaderNode,
    TableCellNode
  ]);

  it('has no sample text in any cell and "Column" on each header cell', () => {
    const item = SLASH_MENU_ITEMS.find((i) => i.id === 'table')!;
    let content: any;
    const editor: any = {
      schema: tableSchema,
      chain: () => ({
        focus: () => ({
          insertContent: (c: unknown) => {
            content = c;
            return { run: () => true };
          }
        })
      })
    };

    item.action(editor);

    const doc = tableSchema.nodeFromJSON({ type: 'doc', content });
    expect(doc.textContent).toBe('');
    const texts = collectPlaceholders(doc).map((p) => p.text);
    expect(texts.filter((t) => t === 'Column')).toHaveLength(3);
  });
});
