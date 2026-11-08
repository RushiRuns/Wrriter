import { describe, it, expect, vi } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { TaskItemNode, TaskListNode } from '../../src/renderer/editor/extensions/nodes';
import { toggleTaskItemTransaction } from '../../src/renderer/editor/EditorHost';
import { tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

describe('TaskItem Enter Key and Split Regression (Checked State Reset)', () => {
  it('declares keepOnSplit: false on both checked and stateChar attributes', () => {
    expect(typeof TaskItemNode.config.addAttributes).toBe('function');
    const attrs = (TaskItemNode.config.addAttributes as any).call({});

    expect(attrs.checked).toBeDefined();
    expect(attrs.checked.default).toBe(false);
    expect(attrs.checked.keepOnSplit).toBe(false);

    expect(attrs.stateChar).toBeDefined();
    expect(attrs.stateChar.default).toBe(' ');
    expect(attrs.stateChar.keepOnSplit).toBe(false);
  });

  it('declares Enter keyboard shortcut that splits listItem with checked: false and stateChar: " "', () => {
    expect(typeof TaskItemNode.config.addKeyboardShortcuts).toBe('function');
    const mockSplitListItem = vi.fn();
    const shortcuts = (TaskItemNode.config.addKeyboardShortcuts as any).call({
      name: 'taskItem',
      editor: {
        commands: {
          splitListItem: mockSplitListItem
        }
      }
    });

    expect(typeof shortcuts.Enter).toBe('function');
    shortcuts.Enter();

    expect(mockSplitListItem).toHaveBeenCalledWith('taskItem', {
      checked: false,
      stateChar: ' '
    });
  });

  it('synchronizes stateChar and checked when toggling via toggleTaskItemTransaction', () => {
    const testSchema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'inline*' },
        taskList: { group: 'block', content: 'taskItem+' },
        taskItem: {
          group: 'block',
          content: 'paragraph+',
          attrs: {
            checked: { default: false },
            stateChar: { default: ' ' }
          }
        },
        text: { group: 'inline' }
      }
    });

    const doc = testSchema.node('doc', null, [
      testSchema.node('taskList', null, [
        testSchema.node('taskItem', { checked: false, stateChar: ' ' }, [
          testSchema.node('paragraph', null, [testSchema.text('Incomplete task')])
        ])
      ])
    ]);

    let state = EditorState.create({ doc, schema: testSchema });
    const taskItemPos = 1;

    // 1. Toggle from unchecked to checked
    const toggleToChecked = toggleTaskItemTransaction(state.tr, taskItemPos, state.doc.nodeAt(taskItemPos)!.attrs);
    state = state.apply(toggleToChecked);

    const checkedNode = state.doc.nodeAt(taskItemPos);
    expect(checkedNode?.attrs['checked']).toBe(true);
    expect(checkedNode?.attrs['stateChar']).toBe('x');

    // 2. Toggle from checked to unchecked
    const toggleToUnchecked = toggleTaskItemTransaction(state.tr, taskItemPos, checkedNode!.attrs);
    state = state.apply(toggleToUnchecked);

    const uncheckedNode = state.doc.nodeAt(taskItemPos);
    expect(uncheckedNode?.attrs['checked']).toBe(false);
    expect(uncheckedNode?.attrs['stateChar']).toBe(' ');
  });

  it('serializes split item as unchecked markdown (- [ ]) when pressing Enter after a completed item', () => {
    // TipTap Doc JSON with a completed task and an Enter-split task
    const docWithCompletedAndSplit = {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true, stateChar: 'x' },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Completed task' }]
                }
              ]
            },
            {
              type: 'taskItem',
              attrs: { checked: false, stateChar: ' ' },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'New split task' }]
                }
              ]
            }
          ]
        }
      ]
    };

    const markdown = tipTapDocToMarkdown(docWithCompletedAndSplit as any);
    expect(markdown).toContain('- [x] Completed task');
    expect(markdown).toContain('- [ ] New split task');
    expect(markdown).not.toContain('- [x] New split task');
  });
});

