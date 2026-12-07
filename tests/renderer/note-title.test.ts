import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { extractTitleFromDoc } from '../../src/renderer/editor/note-title';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    heading: { group: 'block', content: 'text*', toDOM: () => ['h1', 0] },
    codeBlock: { group: 'block', content: 'text*', code: true, toDOM: () => ['pre', 0] },
    bulletList: { group: 'block', content: 'listItem+', toDOM: () => ['ul', 0] },
    listItem: { content: 'paragraph block*', toDOM: () => ['li', 0] },
    horizontalRule: { group: 'block', toDOM: () => ['hr'] },
    text: { group: 'inline' }
  }
});

const p = (t: string) => schema.node('paragraph', null, t ? [schema.text(t)] : []);
const doc = (...blocks: ReturnType<typeof p>[]) => schema.node('doc', null, blocks);

describe('extractTitleFromDoc', () => {
  it('takes the text of the first paragraph', () => {
    expect(extractTitleFromDoc(doc(p('Hello'), p('Second')))).toBe('Hello');
  });

  it('drops heading marks typed in the line', () => {
    expect(extractTitleFromDoc(doc(p('## Plan')))).toBe('Plan');
  });

  it('uses the first list item, not all items run together (bug 31)', () => {
    const list = schema.node('bulletList', null, [
      schema.node('listItem', null, [p('milk')]),
      schema.node('listItem', null, [p('eggs')])
    ]);
    expect(extractTitleFromDoc(schema.node('doc', null, [list]))).toBe('milk');
  });

  it('passes over empty lines, dividers and separator text', () => {
    const hr = schema.node('horizontalRule');
    expect(extractTitleFromDoc(schema.node('doc', null, [p(''), hr, p('***'), p('Real title')]))).toBe(
      'Real title'
    );
  });

  it('takes the first line of code in a code block', () => {
    const code = schema.node('codeBlock', null, [schema.text('\nconst a = 1;\nb')]);
    expect(extractTitleFromDoc(schema.node('doc', null, [code]))).toBe('const a = 1;');
  });

  it('is empty when there is no text', () => {
    expect(extractTitleFromDoc(doc(p('')))).toBe('');
  });
});
