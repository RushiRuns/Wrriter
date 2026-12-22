import { describe, it, expect } from 'vitest';
import { getSchema, type Editor } from '@tiptap/core';
import { setBlockType } from '@tiptap/pm/commands';
import { liftListItem } from '@tiptap/pm/schema-list';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import * as N from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import { handleBackspace, handleDelete } from '../../src/renderer/editor/extensions/line-keys';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

/** Backspace at the start of a list point, Delete at the end of a line, and what they must not destroy */

const schema = getSchema([
  N.DocNode, N.ParagraphNode, N.TextNode, N.HeadingNode, N.CodeBlockNode, N.BlockquoteNode, CalloutNode,
  N.BulletListNode, N.OrderedListNode, N.ListItemNode, N.TaskListNode, N.TaskItemNode, N.HorizontalRuleNode
]);

function open(markdown: string) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToTipTapDoc(markdown) as any) });
  const dispatch = (tr: Transaction) => {
    state = state.apply(tr);
  };
  const editor = {
    get state() {
      return state;
    },
    view: { dispatch },
    commands: {
      liftListItem: (name: string) => liftListItem(schema.nodes[name]!)(state, dispatch),
      setParagraph: () => setBlockType(schema.nodes['paragraph']!)(state, dispatch)
    }
  } as unknown as Editor;

  /** Puts the caret at the start or end of the line holding `text`; '' is the first empty line */
  const caret = (text: string, where: 'start' | 'end') => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && (text ? node.textContent.includes(text) : node.content.size === 0)) {
        at = where === 'start' ? pos + 1 : pos + 1 + node.content.size;
      }
      return at < 0;
    });
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, at)));
  };

  return {
    backspace(text: string) {
      caret(text, 'start');
      return handleBackspace(editor);
    },
    del(text: string) {
      caret(text, 'end');
      return handleDelete(editor);
    },
    saved: () => tipTapDocToMarkdown(state.doc.toJSON() as any).trimEnd(),
    caretLine: () => [state.selection.$from.parent.textContent, state.selection.$from.parentOffset] as const
  };
}

describe('Backspace at the start of a list point joins the line above', () => {
  it.each([
    ['a bullet', '- one\n- two\n- three', '- onetwo\n- three'],
    ['a numbered point', '1. one\n2. two\n3. three', '1. onetwo\n2. three'],
    ['a ticked task, keeping the tick of the line it joins', '- [ ] one\n- [x] two', '- [ ] onetwo'],
    ['a sub-point', '- one\n  - two\n- three', '- onetwo\n- three'],
    ['a point under a sub-point', '- one\n  - sub\n- two', '- one\n  - subtwo'],
    ['a point with its own sub-points', '- one\n- two\n  - sub', '- onetwo\n  - sub'],
    ['a sub-point with sub-points', '- one\n  - two\n    - sub', '- onetwo\n  - sub'],
    ['the first point under text', 'intro\n\n- two\n- three', 'introtwo\n\n- three']
  ])('%s', (_name, before, after) => {
    const note = open(before);
    expect(note.backspace('two')).toBe(true);
    expect(note.saved()).toBe(after);
  });

  it('leaves the caret where the two lines met', () => {
    const note = open('- one\n- two');
    note.backspace('two');
    expect(note.caretLine()).toEqual(['onetwo', 3]);
  });

  it('removes an empty point and goes to the end of the point above', () => {
    const note = open('- one\n- \n- three');
    note.backspace('');
    expect(note.saved()).toBe('- one\n- three');
    expect(note.caretLine()).toEqual(['one', 3]);
  });

  it('removes an empty point above and keeps the tick of the point that moves up', () => {
    const note = open('- [ ] one\n- [ ] \n- [x] two');
    note.backspace('two');
    expect(note.saved()).toBe('- [ ] one\n- [x] two');
  });

  it('turns the very first point into ordinary text', () => {
    const note = open('- one\n- two');
    note.backspace('one');
    expect(note.saved()).toBe('one\n\n- two');
  });

  it('turns a point under a code block into text and leaves the code alone', () => {
    const note = open('```\ncode\n```\n\n- two');
    note.backspace('two');
    expect(note.saved()).toBe('```\ncode\n```\n\ntwo');
  });

  it('joins the text under a list onto its last point', () => {
    const note = open('- one\n- two\n\nafter');
    note.backspace('after');
    expect(note.saved()).toBe('- one\n- twoafter');
  });
});

describe('Delete at the end of a line brings the next list point up', () => {
  it.each([
    ['from a point', '- one\n- two\n- three', 'one', '- onetwo\n- three'],
    ['from the text before a list', 'intro\n\n- two', 'intro', 'introtwo'],
    ['from the last point to the text after', '- one\n\nafter', 'one', '- oneafter']
  ])('%s', (_name, before, line, after) => {
    const note = open(before);
    expect(note.del(line)).toBe(true);
    expect(note.saved()).toBe(after);
  });
});

describe('Backspace and Delete destroy nothing around code and callouts', () => {
  const code = 'intro\n\n```\nline1\nline2\n```';

  it('Backspace at the start of a code block keeps the block and moves up', () => {
    const note = open(code);
    expect(note.backspace('line1')).toBe(true);
    expect(note.saved()).toBe(code);
    expect(note.caretLine()).toEqual(['intro', 5]);
  });

  it('Delete before a code block glues nothing', () => {
    const note = open(code);
    expect(note.del('intro')).toBe(true);
    expect(note.saved()).toBe(code);
  });

  it('Backspace under a code block glues nothing', () => {
    const note = open('```\ncode\n```\n\nafter');
    expect(note.backspace('after')).toBe(true);
    expect(note.saved()).toBe('```\ncode\n```\n\nafter');
  });

  it('Backspace at the start of a callout keeps the box and its title', () => {
    const callout = 'before\n\n> [!info] Head\n> body text';
    const note = open(callout);
    expect(note.backspace('body text')).toBe(true);
    expect(note.saved()).toBe(callout);
  });

  it('leaves Delete between two lines of the same callout to the editor', () => {
    const note = open('> [!info] Head\n> first\n>\n> second');
    expect(note.del('first')).toBe(false);
  });

  it('turns a heading on the first line into ordinary text', () => {
    const note = open('# Title\n\nbody');
    note.backspace('Title');
    expect(note.saved()).toBe('Title\n\nbody');
  });
});
