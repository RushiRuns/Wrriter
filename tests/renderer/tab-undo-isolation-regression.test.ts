import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFreshNoteState } from '../../src/renderer/editor/EditorHost';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' }
  }
});

const docJson = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
});

describe('A newly opened tab does not inherit the previous tab undo history', () => {
  it('starts a note opened for the first time with an empty undo history', () => {
    // Note A is open and has been typed in
    let noteA = EditorState.create({
      schema,
      doc: schema.nodeFromJSON(docJson('Note A')),
      plugins: [history()]
    });
    noteA = noteA.apply(noteA.tr.insertText(' typed text', noteA.doc.content.size - 1));
    expect(undoDepth(noteA)).toBeGreaterThan(0);

    // Note B opens in a new tab
    const noteB = createFreshNoteState(noteA, docJson('Note B'));

    expect(noteB.doc.textContent).toBe('Note B');
    expect(undoDepth(noteB)).toBe(0);

    // Ctrl+Z in note B has nothing to undo, so note A text can never come back
    let after = noteB;
    const undone = undo(noteB, (tr) => {
      after = after.apply(tr);
    });
    expect(undone).toBe(false);
    expect(after.doc.textContent).toBe('Note B');
  });

  it('leaves note A with its own history untouched', () => {
    let noteA = EditorState.create({
      schema,
      doc: schema.nodeFromJSON(docJson('Note A')),
      plugins: [history()]
    });
    noteA = noteA.apply(noteA.tr.insertText(' typed text', noteA.doc.content.size - 1));
    const depthBefore = undoDepth(noteA);

    createFreshNoteState(noteA, docJson('Note B'));

    expect(undoDepth(noteA)).toBe(depthBefore);
    expect(noteA.doc.textContent).toBe('Note A typed text');
  });

  it('EditorHost loads notes through a fresh state, not setContent', () => {
    const source = readFileSync(join(__dirname, '../../src/renderer/editor/EditorHost.tsx'), 'utf-8');
    const switchStart = source.indexOf('const switchNote = async');
    const switchEnd = source.indexOf('void switchNote();');
    expect(switchStart).toBeGreaterThan(-1);
    const switchBody = source.slice(switchStart, switchEnd);
    expect(switchBody).not.toContain('setContent(');
    expect(switchBody).toContain('createFreshNoteState');
  });
});
