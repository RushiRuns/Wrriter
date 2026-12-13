import { describe, it, expect } from 'vitest';
import {
  canonicalizeMarkdownBlock,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapDocJSON,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import { parseFrontmatter, updateFrontmatter } from '../../src/shared/domain/frontmatter';
import { planSave } from '../../src/shared/markdown/save';
import { blockSplitter } from '../../src/shared/markdown/blocks';
import { planEditorSave } from '../../src/renderer/editor/note-save';

/**
 * Mirrors EditorHost.saveTabSession: the whole document is serialized, the frontmatter is
 * put back in front, and planSave decides what is written.
 */
function saveAfterEdit(original: string, edit: (doc: TipTapDocJSON) => void) {
  const doc = markdownToTipTapDoc(original);
  edit(doc);
  const body = tipTapDocToMarkdown(doc);
  const fm = parseFrontmatter(original);
  let full = body;
  if (fm.hasFrontmatter) {
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    full = updateFrontmatter(fm.raw, {}).trimEnd() + eol + (/^\r?\n/.test(body) ? eol : '') + body;
  }
  return planSave(original, full, { canonicalize: canonicalizeMarkdownBlock });
}

function editParagraph(doc: TipTapDocJSON, from: string, to: string): void {
  const walk = (nodes: TipTapNodeJSON[]): boolean => {
    for (const node of nodes) {
      if (node.type === 'paragraph' && node.content?.length === 1 && node.content[0]?.text === from) {
        node.content[0] = { type: 'text', text: to };
        return true;
      }
      if (node.content && walk(node.content)) return true;
    }
    return false;
  };
  if (!walk(doc.content)) throw new Error(`paragraph not found: ${from}`);
}

describe('editing one paragraph leaves other blocks byte-for-byte', () => {
  const edit = (from: string, to: string) => (doc: TipTapDocJSON) => editParagraph(doc, from, to);

  it('opening and saving without any edit is a no-op', () => {
    const original = '---\ntags: [a]\n---\n\n\n\n# T\n\n* one\n* two\n\n***\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n';
    const plan = saveAfterEdit(original, () => {});
    expect(plan.text).toBe(original);
    expect(plan.unchanged).toBe(true);
  });

  it('keeps table delimiters and alignment', () => {
    const table = '| a | b | c |\n|:---|:-:|---:|\n| 1 | 2 | 3 |\n';
    const original = `Edit me\n\n${table}`;
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe(`Edited\n\n${table}`);
    expect(plan.changedBlockCount).toBe(1);
  });

  it('keeps runs of blank lines and the blank line after frontmatter', () => {
    const original = '---\nstatus: open\n---\n\nEdit me\n\n\n\nAfter gap\n\n\nEnd\n';
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe('---\nstatus: open\n---\n\nEdited\n\n\n\nAfter gap\n\n\nEnd\n');
  });

  it('keeps *, + and ) markers, tab indents and ordered numbering', () => {
    const lists = '* star\n+ plus\n\n3) three\n4) four\n\n- dash\n\t- tabbed\n';
    const original = `Edit me\n\n${lists}`;
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe(`Edited\n\n${lists}`);
  });

  it('keeps *** thematic breaks', () => {
    const original = 'Edit me\n\n***\n\nTail\n';
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe('Edited\n\n***\n\nTail\n');
  });

  it('does not insert a blank line between a paragraph and the list after it', () => {
    const original = 'Edit me\n- a\n- b\n\nTail\n';
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe('Edited\n- a\n- b\n\nTail\n');
  });

  it('keeps the blank-line gap of the edited block itself', () => {
    const original = 'Edit me\n- a\n\n\n\nTail\n';
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe('Edited\n- a\n\n\n\nTail\n');
  });

  it('keeps callout type case and image alignment', () => {
    const rest = '> [!NOTE] Title\n> body\n\n![a|400|center](x.png)\n';
    const original = `Edit me\n\n${rest}`;
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe(`Edited\n\n${rest}`);
  });

  it('treats [-], [?], [!], [>], [<] as task states so the list stays one list', () => {
    const tasks = '- [ ] open\n- [-] cancelled\n- [?] question\n- [!] important\n- [>] forwarded\n- [<] scheduled\n- [x] done\n';
    const doc = markdownToTipTapDoc(tasks);
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]?.type).toBe('taskList');
    expect(tipTapDocToMarkdown(doc)).toBe(tasks);

    const original = `Edit me\n\n${tasks}`;
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe(`Edited\n\n${tasks}`);
  });

  it('keeps CRLF files intact around the edit', () => {
    const original = '# T\r\n\r\nEdit me\r\n\r\n\r\n***\r\n\r\n* a\r\n* b\r\n';
    const plan = saveAfterEdit(original, edit('Edit me', 'Edited'));
    expect(plan.text).toBe('# T\r\n\r\nEdited\r\n\r\n\r\n***\r\n\r\n* a\r\n* b\r\n');
  });

  it('keeps trailing blank lines and a missing final newline', () => {
    const trailing = saveAfterEdit('Edit me\n\n* a\n\n\n', edit('Edit me', 'Edited'));
    expect(trailing.text).toBe('Edited\n\n* a\n\n\n');

    const noFinal = saveAfterEdit('Edit me\n\n* a', edit('Edit me', 'Edited'));
    expect(noFinal.text).toBe('Edited\n\n* a');
  });

  it('still writes new and removed blocks, with the editor gaps around them', () => {
    const original = 'One\n\n\nTwo\n\n***\n';
    const added = saveAfterEdit(original, (doc) => {
      doc.content.splice(1, 0, { type: 'paragraph', content: [{ type: 'text', text: 'New' }] });
    });
    // The empty line that was there stays, below the new block
    expect(added.text).toBe('One\n\nNew\n\n\nTwo\n\n***\n');

    const removed = saveAfterEdit(original, (doc) => {
      doc.content.splice(2, 1);
    });
    expect(removed.text).toBe('One\n\n\n***\n');

    const emptyLineRemoved = saveAfterEdit(original, (doc) => {
      doc.content.splice(1, 1);
    });
    expect(emptyLineRemoved.text).toBe('One\n\nTwo\n\n***\n');
  });

  it('is stable: planning the planned text again changes nothing', () => {
    const original = '---\ntags: [a]\n---\n\nEdit me\n\n\n* a\n+ b\n\n|a|b|\n|---|:-:|\n|1|2|\n\n***\n';
    const first = saveAfterEdit(original, edit('Edit me', 'Edited'));
    const second = planSave(first.bytes, first.text);
    expect(second.unchanged).toBe(true);
  });
});

describe('fenced code blocks', () => {
  const roundTrip = (md: string) => tipTapDocToMarkdown(markdownToTipTapDoc(md));

  it('writes exactly one closing fence for a block in the middle of a note', () => {
    const md = '# T\n\n```js\nconst a = 1;\n```\n\nmore\n';
    expect(roundTrip(md)).toBe(md);
    expect(roundTrip(roundTrip(md))).toBe(md);
  });

  it('keeps code content free of the closing fence', () => {
    const doc = markdownToTipTapDoc('```js\nconst a = 1;\n```\n\nmore\n');
    expect(doc.content[0]?.content?.[0]?.text).toBe('const a = 1;');
  });

  it('keeps dataview and mermaid blocks intact between other blocks', () => {
    const md = 'Intro\n\n```dataview\nLIST FROM #x\n```\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nOutro\n';
    expect(roundTrip(md)).toBe(md);
  });

  it('handles empty, last-line and unterminated blocks and ~~~ fences', () => {
    expect(roundTrip('```\n```\n\nx\n')).toBe('```\n\n```\n\nx\n');
    expect(roundTrip('x\n\n```py\nprint(1)\n```')).toBe('x\n\n```py\nprint(1)\n```\n');
    expect(roundTrip('x\n\n```py\nprint(1)\n')).toBe('x\n\n```py\nprint(1)\n```\n');
    expect(roundTrip('~~~\nabc\n~~~\n\ny\n')).toBe('```\nabc\n```\n\ny\n');
  });

  it('editing a paragraph next to a code block does not alter the block or corrupt the next save', () => {
    const original = '# T\n\n```js\nlet x = 1;\n```\n\nmore\n';
    const plan = saveAfterEdit(original, (doc) => editParagraph(doc, 'more', 'more!'));
    expect(plan.text).toBe('# T\n\n```js\nlet x = 1;\n```\n\nmore!\n');
    expect(blockTypes(plan.text)).toEqual(blockTypes(original));
  });

  it('editing the code itself keeps a single closing fence', () => {
    const original = '# T\n\n```js\nlet x = 1;\n```\n\nmore\n';
    const plan = saveAfterEdit(original, (doc) => {
      const code = doc.content.find((n) => n.type === 'codeBlock');
      if (code) code.content = [{ type: 'text', text: 'let x = 2;' }];
    });
    expect(plan.text).toBe('# T\n\n```js\nlet x = 2;\n```\n\nmore\n');
  });
});

function blockTypes(text: string): string[] {
  return blockSplitter(text).map((b) => b.type);
}

describe('notes with broken frontmatter', () => {
  const broken = '---\ntags: [unclosed\nstatus: a: b\n---\n# Title\n\nBody text\n\n* item\n';

  function saveBroken(original: string, edit: (doc: TipTapDocJSON) => void) {
    const doc = markdownToTipTapDoc(original);
    edit(doc);
    return planEditorSave({
      original,
      lastSavedText: original,
      doc,
      hasBrokenFrontmatter: true
    });
  }

  it('shows the broken frontmatter as one block of text', () => {
    const doc = markdownToTipTapDoc(broken);
    expect(doc.content[0]?.type).toBe('codeBlock');
    expect(doc.content[0]?.content?.[0]?.text).toBe('---\ntags: [unclosed\nstatus: a: b\n---');
  });

  it('opening and saving without edits is a no-op', () => {
    expect(saveBroken(broken, () => {}).unchanged).toBe(true);
  });

  it('writes edits to the body and keeps the broken frontmatter bytes', () => {
    const plan = saveBroken(broken, (doc) => editParagraph(doc, 'Body text', 'Body text, typed'));
    expect(plan.unchanged).toBe(false);
    expect(plan.text).toBe('---\ntags: [unclosed\nstatus: a: b\n---\n# Title\n\nBody text, typed\n\n* item\n');
  });

  it('does not add a created date or any property', () => {
    const plan = saveBroken(broken, (doc) => editParagraph(doc, 'Body text', 'x'));
    expect(plan.text).not.toContain('created');
    expect(plan.text.startsWith('---\ntags: [unclosed\nstatus: a: b\n---\n')).toBe(true);
  });

  it('writes the frontmatter as the user fixed it', () => {
    const plan = saveBroken(broken, (doc) => {
      const first = doc.content[0];
      if (first) first.content = [{ type: 'text', text: '---\ntags: [a]\nstatus: open\n---' }];
    });
    expect(plan.text).toBe('---\ntags: [a]\nstatus: open\n---\n# Title\n\nBody text\n\n* item\n');
  });

  it('keeps CRLF notes', () => {
    const crlf = broken.replace(/\n/g, '\r\n');
    const plan = saveBroken(crlf, (doc) => editParagraph(doc, 'Body text', 'Body text, typed'));
    expect(plan.text).toBe(
      '---\r\ntags: [unclosed\r\nstatus: a: b\r\n---\r\n# Title\r\n\r\nBody text, typed\r\n\r\n* item\r\n'
    );
  });

  it('keeps an unclosed leading --- as body text and saves edits', () => {
    const unclosed = '---\ntags: [oops\n\nBody text\n';
    const plan = saveBroken(unclosed, (doc) => editParagraph(doc, 'Body text', 'Body text, typed'));
    expect(plan.text).toContain('Body text, typed');
    expect(plan.text.startsWith('---\n')).toBe(true);
    expect(saveBroken(unclosed, () => {}).unchanged).toBe(true);
  });
});
