import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  toggleTaskItemTransaction,
  toggleCalloutFoldTransaction
} from '../../src/renderer/editor/EditorHost';

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    taskList: { group: 'block', content: 'taskItem+' },
    taskItem: {
      group: 'block',
      content: 'paragraph+',
      attrs: {
        checked: { default: false }
      }
    },
    callout: {
      group: 'block',
      content: 'paragraph+',
      attrs: {
        type: { default: 'info' },
        title: { default: '' },
        folded: { default: false }
      }
    },
    text: { group: 'inline' }
  }
});

describe('Undo / Ctrl+Z History Regression for Task Checkbox and Callout Fold', () => {
  it('does not waste Ctrl+Z undo when toggling a task item checkbox after typing', () => {
    // 1. Initialize document with a task item and history plugin
    const initialDoc = testSchema.node('doc', null, [
      testSchema.node('taskList', null, [
        testSchema.node('taskItem', { checked: false }, [
          testSchema.node('paragraph', null, [
            testSchema.text('Initial task')
          ])
        ])
      ])
    ]);

    let state = EditorState.create({
      schema: testSchema,
      doc: initialDoc,
      plugins: [history()]
    });

    // 2. Simulate typing words: insert " typed words" at the end of the text
    const textInsertPos = initialDoc.nodeSize - 4; // inside paragraph
    const typingTr = state.tr.insertText(' - new words', textInsertPos);
    state = state.apply(typingTr);
    expect(state.doc.textContent).toContain('new words');

    // 3. Toggle task item checkbox to checked: true
    // Locate taskItem node position (pos 1 inside doc)
    const taskItemPos = 1;
    const taskNode = state.doc.nodeAt(taskItemPos);
    expect(taskNode?.type.name).toBe('taskItem');
    expect(taskNode?.attrs['checked']).toBe(false);

    const toggleTr = toggleTaskItemTransaction(state.tr, taskItemPos, taskNode!.attrs);
    state = state.apply(toggleTr);

    // Verify task is now checked
    const updatedTaskNode = state.doc.nodeAt(taskItemPos);
    expect(updatedTaskNode?.attrs['checked']).toBe(true);

    // 4. Press Ctrl+Z (Undo)
    let undoneState = state;
    const undoSuccess = undo(undoneState, (tr) => {
      undoneState = undoneState.apply(tr);
    });

    expect(undoSuccess).toBe(true);

    // The typing edit should be undone immediately (words removed), NOT the checkbox toggle!
    expect(undoneState.doc.textContent).not.toContain('new words');
    expect(undoneState.doc.textContent).toContain('Initial task');

    // Checkbox must remain checked
    const finalTaskNode = undoneState.doc.nodeAt(taskItemPos);
    expect(finalTaskNode?.attrs['checked']).toBe(true);
  });

  it('does not waste Ctrl+Z undo when folding a callout after typing', () => {
    // 1. Initialize document with a callout and history plugin
    const initialDoc = testSchema.node('doc', null, [
      testSchema.node('callout', { type: 'info', title: 'Note', folded: false }, [
        testSchema.node('paragraph', null, [
          testSchema.text('Callout body text')
        ])
      ])
    ]);

    let state = EditorState.create({
      schema: testSchema,
      doc: initialDoc,
      plugins: [history()]
    });

    // 2. Simulate typing words: insert text into callout paragraph
    const textInsertPos = initialDoc.nodeSize - 3;
    const typingTr = state.tr.insertText(' and more words', textInsertPos);
    state = state.apply(typingTr);
    expect(state.doc.textContent).toContain('and more words');

    // 3. Fold the callout
    const calloutPos = 0;
    const calloutNode = state.doc.nodeAt(calloutPos);
    expect(calloutNode?.type.name).toBe('callout');
    expect(calloutNode?.attrs['folded']).toBe(false);

    const foldTr = toggleCalloutFoldTransaction(state.tr, calloutPos, calloutNode!.attrs);
    state = state.apply(foldTr);

    // Verify callout is now folded
    const updatedCalloutNode = state.doc.nodeAt(calloutPos);
    expect(updatedCalloutNode?.attrs['folded']).toBe(true);

    // 4. Press Ctrl+Z (Undo)
    let undoneState = state;
    const undoSuccess = undo(undoneState, (tr) => {
      undoneState = undoneState.apply(tr);
    });

    expect(undoSuccess).toBe(true);

    // The typing edit should be undone immediately (words removed), NOT the fold toggle!
    expect(undoneState.doc.textContent).not.toContain('and more words');
    expect(undoneState.doc.textContent).toContain('Callout body text');

    // Callout must remain folded
    const finalCalloutNode = undoneState.doc.nodeAt(calloutPos);
    expect(finalCalloutNode?.attrs['folded']).toBe(true);
  });

  it('verifies EditorHost handleClick sets addToHistory: false on both checkbox and callout fold transactions', () => {
    const editorHostPath = join(__dirname, '../../src/renderer/editor/EditorHost.tsx');
    const source = readFileSync(editorHostPath, 'utf-8');

    // Check taskItem section in handleClick
    const taskItemMatch = source.match(/chkBtn[\s\S]*?if\s*\(node\.type\.name === 'taskItem'\)[\s\S]*?view\.dispatch\(tr\);/);
    expect(taskItemMatch).toBeTruthy();
    expect(taskItemMatch![0]).toContain("addToHistory");

    // Check callout fold section in handleClick
    const calloutMatch = source.match(/foldBtn[\s\S]*?if\s*\(node\.type\.name === 'callout'\)[\s\S]*?view\.dispatch\(tr\);/);
    expect(calloutMatch).toBeTruthy();
    expect(calloutMatch![0]).toContain("addToHistory");
  });
});

