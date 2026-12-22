import { Extension, textblockTypeInputRule, wrappingInputRule, InputRule } from '@tiptap/core';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';

/**
 * Turns the line the shortcut was typed on into a checkbox. It can be a plain line or a bullet (the
 * "- " of "- [ ] " has already made one). False when the line is neither.
 */
function makeTask(tr: Transaction, range: { from: number; to: number }, stateChar: string): boolean {
  const { schema } = tr.doc.type;
  const taskList = schema.nodes['taskList']!;
  const taskItem = schema.nodes['taskItem']!;
  const $from = tr.doc.resolve(range.from);
  const line = $from.parent;
  if (line.type.name !== 'paragraph') return false;

  const holder = $from.node($from.depth - 1);
  const isBullet =
    holder.type.name === 'listItem' && $from.node($from.depth - 2).type.name === 'bulletList' && $from.index($from.depth - 1) === 0;
  // Anywhere else that cannot take a list, or a task or numbered point already
  if (!isBullet && (holder.type.name === 'listItem' || holder.type.name === 'taskItem')) return false;
  const index = $from.index($from.depth - 1);
  if (!isBullet && !holder.canReplaceWith(index, index + 1, taskList)) return false;

  const linePos = $from.before();
  tr.delete(range.from, range.to);
  const checked = stateChar === 'x' || stateChar === 'X';

  let at: number;
  if (isBullet) {
    const itemPos = tr.doc.resolve(linePos).before();
    const item = tr.doc.nodeAt(itemPos)!;
    const $item = tr.doc.resolve(itemPos);
    const list = $item.parent;
    const listPos = $item.before();
    const before = list.content.cut(0, itemPos - $item.start());
    const after = list.content.cut(itemPos - $item.start() + item.nodeSize);
    const tasks = taskList.create(null, taskItem.create({ checked, stateChar }, item.content));
    const parts = [
      ...(before.size ? [list.copy(before)] : []),
      tasks,
      ...(after.size ? [list.copy(after)] : [])
    ];
    tr.replaceWith(listPos, listPos + list.nodeSize, parts);
    at = listPos + (before.size ? parts[0]!.nodeSize : 0);
  } else {
    const paragraph = tr.doc.nodeAt(linePos)!;
    tr.replaceWith(linePos, linePos + paragraph.nodeSize, taskList.create(null, taskItem.create({ checked, stateChar }, paragraph)));
    at = linePos;
  }

  // Into the new task's text, past the edges of the list, the item and the line
  tr.setSelection(TextSelection.create(tr.doc, at + 3));
  // One list with a checklist directly above
  if (tr.doc.resolve(at).nodeBefore?.type === taskList && canJoin(tr.doc, at)) tr.join(at);
  return true;
}

export const MarkdownShortcutsExtension = Extension.create({
  name: 'markdownShortcuts',

  addInputRules() {
    return [
      // 1. Heading shortcut: 1 to 6 '#' followed by a space
      textblockTypeInputRule({
        find: /^(#{1,6})\s$/,
        type: this.editor.schema.nodes['heading']!,
        getAttributes: (match) => ({
          level: match[1]?.length ?? 1
        })
      }),

      // 2. Bullet list shortcut: '-' or '*' or '+' followed by a space
      wrappingInputRule({
        find: /^\s*([-*+])\s$/,
        type: this.editor.schema.nodes['bulletList']!
      }),

      // 3. Ordered list shortcut: '1.' followed by a space
      wrappingInputRule({
        find: /^(\d+)\.\s$/,
        type: this.editor.schema.nodes['orderedList']!,
        getAttributes: (match) => ({
          start: parseInt(match[1] || '1', 10)
        })
      }),

      // 4. Task list shortcut: '[ ] ' or '[] ' or '[x] ', on a plain line or in a bullet ("- [ ] ")
      new InputRule({
        find: /^\s*\[([ xX/])?\]\s$/,
        handler: ({ state, range, match }) => {
          // null hands the typed characters back to the editor, which leaves them as text
          return makeTask(state.tr, range, match[1] || ' ') ? undefined : null;
        }
      }),

      // 5. Code block shortcut: three backticks '```' followed by optional language and a space
      textblockTypeInputRule({
        find: /^```([a-z0-9_\-]*)\s$/,
        type: this.editor.schema.nodes['codeBlock']!,
        getAttributes: (match) => ({
          language: match[1] || null
        })
      }),

      // 6. Blockquote shortcut: '>' followed by a space
      wrappingInputRule({
        find: /^\s*>\s$/,
        type: this.editor.schema.nodes['blockquote']!
      }),

      // 7. Divider shortcut: '---' followed by a space or enter
      new InputRule({
        find: /^(?:---|___\s|\*\*\*\s)$/,
        handler: ({ state, range }) => {
          const { tr } = state;
          const hr = this.editor.schema.nodes['horizontalRule'];
          if (hr) {
            tr.replaceWith(range.from, range.to, hr.create());
          }
        }
      }),

      // 8. Wikilink shortcut: [[Note]] or [[Note|alias]]
      new InputRule({
        find: /(?:^|[^!])\[\[([^\]\n]+)\]\]$/,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return;
          const { tr } = state;
          const mark = this.editor.schema.marks['wikilink'];
          if (!mark) return;

          let target = inner.trim();
          let alias = '';
          let heading = '';

          const pipeIdx = target.indexOf('|');
          if (pipeIdx >= 0) {
            alias = target.slice(pipeIdx + 1).trim();
            target = target.slice(0, pipeIdx).trim();
          }
          const hashIdx = target.indexOf('#');
          if (hashIdx >= 0) {
            heading = target.slice(hashIdx + 1).trim();
            target = target.slice(0, hashIdx).trim();
          }

          const displayText = alias || target;
          const textNode = this.editor.schema.text(displayText, [
            mark.create({ target, alias, heading })
          ]);

          const fullMatch = match[0];
          const matchStart = fullMatch.startsWith('[[') ? range.from : range.from + 1;
          tr.replaceWith(matchStart, range.to, textNode);
        }
      })
    ];
  }
});
