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
    full = updateFrontmatter(fm.raw, {}).trimEnd() + eol + body;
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
    expect(added.text).toBe('One\n\nNew\n\nTwo\n\n***\n');

    const removed = saveAfterEdit(original, (doc) => {
      doc.content.splice(1, 1);
    });
    expect(removed.text).toBe('One\n\n***\n');
  });

  it('is stable: planning the planned text again changes nothing', () => {
    const original = '---\ntags: [a]\n---\n\nEdit me\n\n\n* a\n+ b\n\n|a|b|\n|---|:-:|\n|1|2|\n\n***\n';
    const first = saveAfterEdit(original, edit('Edit me', 'Edited'));
    const second = planSave(first.bytes, first.text);
    expect(second.unchanged).toBe(true);
  });
});
