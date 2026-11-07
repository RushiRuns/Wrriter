import { Extension, textblockTypeInputRule, wrappingInputRule, InputRule } from '@tiptap/core';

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

      // 4. Task list shortcut: '[ ] ' or '[] ' or '[x] '
      wrappingInputRule({
        find: /^\s*\[([ xX/])?\]\s$/,
        type: this.editor.schema.nodes['taskList']!,
        getAttributes: (match) => ({
          checked: match[1] === 'x' || match[1] === 'X'
        })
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
