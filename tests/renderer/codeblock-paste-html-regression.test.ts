import { describe, it, expect, beforeEach } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState, NodeSelection, type Transaction } from '@tiptap/pm/state';
import {
  PasteHandlerExtension,
  extractPlainTextFromHtml
} from '../../src/renderer/editor/extensions/paste-handler';

// Schema matching editor nodes & marks
const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    bulletList: { group: 'block', content: 'listItem+' },
    orderedList: { group: 'block', content: 'listItem+' },
    listItem: { content: 'paragraph block*' },
    codeBlock: { group: 'block', content: 'text*', attrs: { language: { default: null } } },
    text: { group: 'inline' }
  },
  marks: {
    bold: {},
    italic: {},
    strike: {},
    code: {}
  }
});

interface MockView {
  state: EditorState;
  dispatch: (tr: Transaction) => void;
}

function createCodeBlockView(initialCode = ''): MockView {
  const codeNode = initialCode
    ? testSchema.node('codeBlock', { language: 'html' }, [testSchema.text(initialCode)])
    : testSchema.node('codeBlock', { language: 'html' }, []);
  const doc = testSchema.node('doc', null, [codeNode]);
  let state = EditorState.create({ doc, schema: testSchema });

  const view: MockView = {
    get state() {
      return state;
    },
    set state(s: EditorState) {
      state = s;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    }
  };
  return view;
}

function simulatePaste(
  plugin: any,
  view: MockView,
  data: { plainText?: string; htmlText?: string },
  shiftKey = false
): boolean {
  if (shiftKey) {
    plugin.props.handleKeyDown?.(view, { shiftKey: true });
  } else {
    plugin.props.handleKeyDown?.(view, { shiftKey: false });
  }

  const clipboardData = {
    getData: (format: string) => {
      if (format === 'text/plain') return data.plainText ?? '';
      if (format === 'text/html') return data.htmlText ?? '';
      return '';
    }
  };

  const event = {
    clipboardData,
    preventDefault: () => {}
  };

  return Boolean(plugin.props.handlePaste?.(view, event));
}

describe('Pasting HTML into Code Block Regression Test', () => {
  let plugin: any;
  let mockEditor: any;

  beforeEach(() => {
    mockEditor = {
      commands: {}
    };
    const plugins = (PasteHandlerExtension as any).config.addProseMirrorPlugins.call({
      editor: mockEditor
    });
    plugin = plugins[0];
  });

  it('extractPlainTextFromHtml extracts clean text without markdown asterisks', () => {
    const htmlWithBold = '<p><b>code</b> and <strong>bold</strong></p>';
    const result = extractPlainTextFromHtml(htmlWithBold);

    expect(result).not.toContain('**');
    expect(result).toContain('code and bold');
  });

  it('pastes HTML with bold tags into code block as plain text without asterisks (**code**)', () => {
    const view = createCodeBlockView();
    // Cursor is inside codeBlock at pos 1
    const tr = view.state.tr.setSelection(
      (view.state.selection.constructor as any).near(view.state.doc.resolve(1))
    );
    view.dispatch(tr);

    // Paste HTML containing bold tags into code block (simulating web copy with HTML payload)
    const handled = simulatePaste(plugin, view, {
      htmlText: '<b>code</b>'
    });

    expect(handled).toBe(true);

    const doc = view.state.doc;
    expect(doc.firstChild?.type.name).toBe('codeBlock');

    // Regression check: Code block text must NOT be corrupted with markdown asterisks
    expect(doc.textContent).not.toContain('**code**');
    expect(doc.textContent).toContain('code');
  });

  it('pastes syntax-highlighted HTML into code block without converting tags to markdown symbols', () => {
    const view = createCodeBlockView();
    const tr = view.state.tr.setSelection(
      (view.state.selection.constructor as any).near(view.state.doc.resolve(1))
    );
    view.dispatch(tr);

    const htmlCode = '<pre><code><b>function</b> test() { <b>return</b> 42; }</code></pre>';
    const handled = simulatePaste(plugin, view, {
      htmlText: htmlCode
    });

    expect(handled).toBe(true);

    const doc = view.state.doc;
    expect(doc.firstChild?.type.name).toBe('codeBlock');
    expect(doc.textContent).not.toContain('**function**');
    expect(doc.textContent).not.toContain('**return**');
    expect(doc.textContent).toContain('function test() { return 42; }');
  });

  it('preserves code block when pasting HTML onto a selected codeBlock node', () => {
    const view = createCodeBlockView('old code');
    // Select the codeBlock as a NodeSelection
    const nodeSelection = NodeSelection.create(view.state.doc, 0);
    view.dispatch(view.state.tr.setSelection(nodeSelection));

    const handled = simulatePaste(plugin, view, {
      htmlText: '<b>new code</b>'
    });

    expect(handled).toBe(true);

    const doc = view.state.doc;
    // Node must remain a codeBlock, not replaced by a markdown paragraph
    expect(doc.firstChild?.type.name).toBe('codeBlock');
    expect(doc.textContent).not.toContain('**new code**');
    expect(doc.textContent).toContain('new code');
  });
});

