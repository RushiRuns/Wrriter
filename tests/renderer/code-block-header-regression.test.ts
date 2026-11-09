import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { DocNode, ParagraphNode, TextNode, CodeBlockNode } from '../../src/renderer/editor/extensions/nodes';
import {
  CODE_LANGUAGES,
  languageMenuOptions
} from '../../src/renderer/editor/extensions/code-block-header';
import { tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

/**
 * Regression tests for "Code block Copy button does nothing, and language cannot be changed".
 *
 * The header was drawn by renderHTML with plain spans and nothing listened to them, so the Copy
 * pill did nothing and the language could only be set with the ``` shortcut.
 */

const css = readFileSync(join(__dirname, '../../src/renderer/styles/components.css'), 'utf-8');
const schema = getSchema([DocNode, ParagraphNode, TextNode, CodeBlockNode]);

type Spec = any[];
const render = (language: string | null): Spec =>
  (CodeBlockNode.config.renderHTML as any).call({}, { node: { attrs: { language } }, HTMLAttributes: {} });
const findSpec = (spec: any, pred: (s: Spec) => boolean): Spec | null => {
  if (!Array.isArray(spec)) return null;
  if (pred(spec)) return spec;
  for (const c of spec.slice(1)) {
    const hit = findSpec(c, pred);
    if (hit) return hit;
  }
  return null;
};
const withAction = (spec: Spec, action: string) =>
  findSpec(spec, (s) => (s[1] as any)?.['data-codeb-action'] === action);

// ---------------------------------------------------------------------------------------------
// The header has two controls
// ---------------------------------------------------------------------------------------------

describe('The code block header marks its two controls', () => {
  it('the language label opens the language list', () => {
    const label = withAction(render('js'), 'language')!;
    expect(label).toBeTruthy();
    expect((label[1] as any).class).toBe('clang');
    expect(label[2]).toBe('JS');
    expect((label[1] as any).role).toBe('button');
  });

  it('the Copy pill copies the code', () => {
    const pill = withAction(render(null), 'copy')!;
    expect(pill).toBeTruthy();
    expect(pill[2]).toBe('Copy');
  });

  it('the pill of a Dataview block ("Not run") is only a label', () => {
    expect(withAction(render('dataview'), 'copy')).toBeNull();
    expect(withAction(render('dataview'), 'language')).toBeTruthy();
  });

  it('the stylesheet gives them a pointer and a hover', () => {
    expect(css).toMatch(/\.pill\[data-codeb-action\]\s*\{[^}]*cursor:\s*pointer/);
    expect(css).toMatch(/\.cb-lang-menu\s*\{[^}]*overflow-y:\s*auto/);
  });
});

describe('The language list', () => {
  it('starts with plain text, then the common languages', () => {
    const options = languageMenuOptions(null);
    expect(options[0]).toEqual({ id: null, label: 'Plain text' });
    expect(options.slice(1).map((o) => o.id)).toEqual(CODE_LANGUAGES.map((l) => l.id));
    expect(options.map((o) => o.label)).toEqual(expect.arrayContaining(['JavaScript', 'Python', 'JSON']));
  });

  it('keeps a language the list does not know, so it stays visible', () => {
    const options = languageMenuOptions('mermaid');
    expect(options[1]).toEqual({ id: 'mermaid', label: 'mermaid' });
  });

  it('does not repeat a language it knows', () => {
    expect(languageMenuOptions('python').filter((o) => o.id === 'python')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Clicking them, with the real plugin in a real editor state
// ---------------------------------------------------------------------------------------------

function fakeElement() {
  const e: any = {
    children: [] as any[],
    style: {} as Record<string, string>,
    attrs: {} as Record<string, string>,
    className: '',
    textContent: '',
    removed: false,
    appendChild(c: any) {
      this.children.push(c);
      return c;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = String(v);
    },
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    },
    contains(n: any) {
      return n === this || this.children.includes(n);
    },
    remove() {
      this.removed = true;
    },
    getBoundingClientRect: () => ({ left: 10, bottom: 30, top: 0, right: 40 })
  };
  return e;
}

function setup(language: string | null = null, code = 'let x = 1;') {
  const doc = schema.node('doc', null, [
    schema.node('codeBlock', { language }, code ? [schema.text(code)] : [])
  ]);
  const plugin = (CodeBlockNode.config.addProseMirrorPlugins as any).call({})[0];
  let state = EditorState.create({ schema, doc, plugins: [plugin] });

  const blockEl = {};
  const view: any = {
    get state() {
      return state;
    },
    dispatch: vi.fn((tr) => {
      state = state.apply(tr);
    }),
    nodeDOM: (pos: number) => (pos === 0 ? blockEl : null),
    focus: vi.fn()
  };

  const control = (action: string) => {
    const c: any = fakeElement();
    c.attrs['data-codeb-action'] = action;
    c.textContent = action === 'copy' ? 'Copy' : 'TEXT';
    c.closest = (sel: string) => (sel === '[data-codeb-action]' ? c : sel === '.codeb' ? blockEl : null);
    return c;
  };

  const event = (target: any, key?: string) => ({ target, key, preventDefault: vi.fn() });
  const handlers = plugin.props.handleDOMEvents;
  return {
    view,
    control,
    getState: () => state,
    click: (target: any) => {
      const e = event(target);
      return { handled: handlers.click(view, e), e };
    },
    key: (target: any, key: string) => {
      const e = event(target, key);
      return { handled: handlers.keydown(view, e), e };
    }
  };
}

describe('Clicking Copy copies the code', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('puts the text of the block on the clipboard and says Copied for a moment', async () => {
    const t = setup(null, 'let x = 1;\nlet y = 2;');
    const pill = t.control('copy');

    const { handled, e } = t.click(pill);
    await vi.advanceTimersByTimeAsync(0);

    expect(handled).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith('let x = 1;\nlet y = 2;');
    expect(pill.textContent).toBe('Copied');

    await vi.advanceTimersByTimeAsync(1600);
    expect(pill.textContent).toBe('Copy');
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const t = setup();
    const pill = t.control('copy');

    t.click(pill);
    await vi.advanceTimersByTimeAsync(0);

    expect(pill.textContent).toBe('Copy failed');
    await vi.advanceTimersByTimeAsync(1600);
    expect(pill.textContent).toBe('Copy');
  });

  it('works from the keyboard with Enter and Space', async () => {
    const t = setup(null, 'a');
    expect(t.key(t.control('copy'), 'Enter').handled).toBe(true);
    expect(t.key(t.control('copy'), ' ').handled).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(t.key(t.control('copy'), 'a').handled).toBe(false);
  });

  it('ignores a click anywhere else in the block', () => {
    const t = setup();
    const other: any = { closest: () => null };
    expect(t.click(other).handled).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe('Clicking the language label changes the language', () => {
  const menus: any[] = [];
  beforeEach(() => {
    menus.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('document', {
      createElement: () => fakeElement(),
      querySelector: () => null,
      body: { appendChild: (m: any) => menus.push(m) }
    });
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const rows = () => menus[0].children as any[];
  const row = (label: string) => rows().find((r) => r.textContent === label);

  it('opens a list under the label with the current language checked', () => {
    const t = setup('python');
    t.click(t.control('language'));

    expect(menus).toHaveLength(1);
    expect(menus[0].className).toContain('cb-lang-menu');
    expect(row('Python').attrs['aria-checked']).toBe('true');
    expect(row('JavaScript').attrs['aria-checked']).toBe('false');
  });

  it('choosing a language sets it on the block and the note writes it after the fence', () => {
    const t = setup(null, 'print(1)');
    t.click(t.control('language'));

    row('Python').onclick({ stopPropagation: vi.fn() });

    expect(t.getState().doc.firstChild!.attrs['language']).toBe('python');
    expect(tipTapDocToMarkdown(t.getState().doc.toJSON() as any)).toContain('```python');
    expect(menus[0].removed).toBe(true);
    expect(t.view.focus).toHaveBeenCalled();
  });

  it('plain text removes the language', () => {
    const t = setup('python', 'x');
    t.click(t.control('language'));

    row('Plain text').onclick({ stopPropagation: vi.fn() });

    expect(t.getState().doc.firstChild!.attrs['language']).toBeNull();
    expect(tipTapDocToMarkdown(t.getState().doc.toJSON() as any)).toMatch(/^```\n/);
  });

  it('choosing the language it already has changes nothing', () => {
    const t = setup('python');
    t.click(t.control('language'));
    row('Python').onclick({ stopPropagation: vi.fn() });
    expect(t.view.dispatch).not.toHaveBeenCalled();
  });

  it('keeps the code when the language changes', () => {
    const t = setup(null, 'keep me');
    t.click(t.control('language'));
    row('JSON').onclick({ stopPropagation: vi.fn() });
    expect(t.getState().doc.firstChild!.textContent).toBe('keep me');
  });
});
