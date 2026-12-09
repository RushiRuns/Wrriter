import { describe, it, expect, vi } from 'vitest';
import { Fragment, Schema, Slice } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { PasteHandlerExtension } from '../../src/renderer/editor/extensions/paste-handler';
import { shouldReadAsHtml } from '../../src/renderer/editor/extensions/clipboard-html';

/**
 * Regression tests for "Copy, cut and paste destroys content" (bug 7): every HTML paste, the app's
 * own included, was turned into a limited markdown first. What the editor can read itself is now
 * left to it. The parse rules need a real page and are checked in tests/e2e/paste.e2e.ts.
 */

describe('Which HTML the editor reads itself', () => {
  const own = '<span class="wl" data-pm-slice="1 1 []" data-target="Plan">the plan</span>';

  it.each([
    ["Wrriter's own copy", own, 'the plan'],
    ['a table', '<table><tr><td>a</td></tr></table>', 'a'],
    ['a list', '<ul><li>a</li></ul>', 'a'],
    ['a link', '<a href="https://example.com">a</a>', 'a'],
    ['bold written as a style', '<p><span style="font-weight:700">a</span></p>', 'a'],
    ['one <div> per line', '<div>one</div><div>two</div>', 'one\ntwo'],
    ['a picture with no text', '<img src="https://example.com/a.png">', '']
  ])('%s', (_name, html, plain) => {
    expect(shouldReadAsHtml(html, plain, ['text/plain', 'text/html'])).toBe(true);
  });

  it('takes the text of a copy from a code editor, however it is styled', () => {
    const html = '<div><span style="font-weight: bold">**a**</span></div>';
    expect(shouldReadAsHtml(html, '**a**', ['text/html', 'vscode-editor-data'])).toBe(false);
  });

  it('reads markdown that came in plain wrappers as markdown', () => {
    expect(shouldReadAsHtml('<div># Title</div><div>- a</div>', '# Title\n- a', [])).toBe(false);
    // The <b> of Google Docs and a stylesheet in the head are not formatting
    const wrapped = '<head><style>p{font-weight:700}</style></head><b style="font-weight:normal"><p>**a**</p></b>';
    expect(shouldReadAsHtml(wrapped, '**a**', [])).toBe(false);
  });

  it('has nothing to read without HTML', () => {
    expect(shouldReadAsHtml('', 'a', [])).toBe(false);
  });
});

describe('The paste handler', () => {
  const schema = new Schema({
    nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*' }, text: { group: 'inline' } }
  });
  const slice = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('x')])]).slice(1, 2);

  function paste(data: Record<string, string>, items: unknown[] = []) {
    const plugin = (PasteHandlerExtension as any).config.addProseMirrorPlugins.call({ options: {} })[0];
    let state = EditorState.create({ schema });
    const view = {
      get state() {
        return state;
      },
      dispatch: (tr: any) => {
        state = state.apply(tr);
      }
    };
    const event = {
      clipboardData: { getData: (type: string) => data[type] ?? '', types: Object.keys(data), items },
      preventDefault: vi.fn()
    };
    const handled = plugin.props.handlePaste(view, event, slice) as boolean;
    return { handled, text: state.doc.textContent };
  }

  it('hands formatted HTML to the editor and writes nothing itself', () => {
    expect(paste({ 'text/plain': 'x', 'text/html': '<p data-pm-slice="1 1 []">x</p>' })).toEqual({
      handled: false,
      text: ''
    });
  });

  it('keeps a list from another app whole, and leaves its own copies as they are', () => {
    const lists = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*' },
        bulletList: { group: 'block', content: 'listItem+' },
        listItem: { content: 'paragraph+' },
        text: {}
      }
    });
    const item = lists.node('listItem', null, [lists.node('paragraph', null, [lists.text('a')])]);
    const open = new Slice(Fragment.from(lists.node('bulletList', null, [item])), 3, 3);
    const plugin = (PasteHandlerExtension as any).config.addProseMirrorPlugins.call({ options: {} })[0];

    plugin.props.transformPastedHTML('<ul><li>a</li></ul>');
    const foreign = plugin.props.transformPasted(open);
    expect([foreign.openStart, foreign.openEnd]).toEqual([0, 0]);

    plugin.props.transformPastedHTML('<ul data-pm-slice="3 3 []"><li>a</li></ul>');
    expect(plugin.props.transformPasted(open)).toBe(open);
  });

  it('does not paste the picture Word and Excel put beside the text', () => {
    const getAsFile = vi.fn(() => ({ arrayBuffer: () => new Promise(() => {}) }));
    const picture = { type: 'image/png', getAsFile };
    paste({ 'text/plain': 'x', 'text/html': '<p>x</p>' }, [picture]);
    expect(getAsFile).not.toHaveBeenCalled();

    expect(paste({}, [picture]).handled).toBe(true);
    expect(getAsFile).toHaveBeenCalledTimes(1);
  });
});
