import { Mark, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bold: {
      setBold: () => ReturnType;
      toggleBold: () => ReturnType;
      unsetBold: () => ReturnType;
    };
    italic: {
      setItalic: () => ReturnType;
      toggleItalic: () => ReturnType;
      unsetItalic: () => ReturnType;
    };
    strike: {
      setStrike: () => ReturnType;
      toggleStrike: () => ReturnType;
      unsetStrike: () => ReturnType;
    };
    code: {
      setCode: () => ReturnType;
      toggleCode: () => ReturnType;
      unsetCode: () => ReturnType;
    };
    highlight: {
      setHighlight: (color?: number) => ReturnType;
      toggleHighlight: (color?: number) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
    textColor: {
      setTextColor: (color?: number) => ReturnType;
      toggleTextColor: (color?: number) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
  }
}

export const BoldMark = Mark.create({
  name: 'bold',
  parseHTML() {
    return [
      { tag: 'strong' },
      // Google Docs wraps what it copies in a <b> that is not bold
      { tag: 'b', getAttrs: (element) => (/^(normal|400)$/.test((element as HTMLElement).style.fontWeight) ? false : null) },
      { style: 'font-weight=bold' },
      // Other apps mark bold with a style on a span
      {
        tag: 'span',
        consuming: false,
        getAttrs: (element) => (/^(bold|[6-9]00)$/.test((element as HTMLElement).style.fontWeight) ? null : false)
      }
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ['strong', mergeAttributes(HTMLAttributes), 0];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-b': () => this.editor.commands.toggleBold()
    };
  },
  addCommands() {
    return {
      setBold:
        () =>
        ({ commands }) => {
          return commands.setMark(this.name);
        },
      toggleBold:
        () =>
        ({ commands }) => {
          return commands.toggleMark(this.name);
        },
      unsetBold:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        }
    };
  }
});

export const ItalicMark = Mark.create({
  name: 'italic',
  parseHTML() {
    return [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['em', mergeAttributes(HTMLAttributes), 0];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-i': () => this.editor.commands.toggleItalic()
    };
  },
  addCommands() {
    return {
      setItalic:
        () =>
        ({ commands }) => {
          return commands.setMark(this.name);
        },
      toggleItalic:
        () =>
        ({ commands }) => {
          return commands.toggleMark(this.name);
        },
      unsetItalic:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        }
    };
  }
});

export const StrikeMark = Mark.create({
  name: 'strike',
  parseHTML() {
    return [
      { tag: 's' },
      { tag: 'del' },
      { tag: 'strike' },
      {
        tag: 'span',
        consuming: false,
        getAttrs: (element) => {
          const style = (element as HTMLElement).style;
          return `${style.textDecoration} ${style.textDecorationLine}`.includes('line-through') ? null : false;
        }
      }
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ['s', mergeAttributes(HTMLAttributes), 0];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-x': () => this.editor.commands.toggleStrike()
    };
  },
  addCommands() {
    return {
      setStrike:
        () =>
        ({ commands }) => {
          return commands.setMark(this.name);
        },
      toggleStrike:
        () =>
        ({ commands }) => {
          return commands.toggleMark(this.name);
        },
      unsetStrike:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        }
    };
  }
});

export const CodeMark = Mark.create({
  name: 'code',
  excludes: '_',
  parseHTML() {
    return [{ tag: 'code' }, { tag: 'span.ic2' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['code', mergeAttributes(HTMLAttributes, { class: 'ic2 mono inline-code' }), 0];
  },
  addCommands() {
    return {
      setCode:
        () =>
        ({ commands }) => {
          return commands.setMark(this.name);
        },
      toggleCode:
        () =>
        ({ commands }) => {
          return commands.toggleMark(this.name);
        },
      unsetCode:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        }
    };
  }
});

/** The five colours of a highlight or of coloured text, numbered 1 to 5 (UI hand-off section 6) */
const COLOUR_COUNT = 5;

const colourAttribute = (cssPrefix: string) => ({
  color: {
    default: 1,
    parseHTML: (element: HTMLElement) => {
      const match = new RegExp(`(?:^|\\s)${cssPrefix}([1-5])(?:\\s|$)`).exec(element.getAttribute('class') ?? '');
      return match ? Number(match[1]) : 1;
    },
    renderHTML: () => ({})
  }
});

const clampColour = (value: unknown): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= COLOUR_COUNT ? n : 1;
};

/**
 * Highlight: a soft block of one of five colours behind the text. Saved as
 * <mark class="wr-m2">text</mark> (decision 1). ==text== is not this mark; it stays plain text.
 * A phrase is either highlighted or coloured, never both, because the coloured inks do not reach
 * 4.5:1 on the fills.
 */
export const HighlightMark = Mark.create({
  name: 'highlight',
  excludes: 'highlight textColor',
  addAttributes() {
    return colourAttribute('m');
  },
  parseHTML() {
    return [{ tag: 'mark' }];
  },
  renderHTML({ mark, HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes, { class: `mk m${clampColour(mark.attrs['color'])}` }), 0];
  },
  addCommands() {
    return {
      setHighlight:
        (color = 1) =>
        ({ commands }) =>
          commands.setMark(this.name, { color: clampColour(color) }),
      toggleHighlight:
        (color = 1) =>
        ({ commands }) =>
          commands.toggleMark(this.name, { color: clampColour(color) }),
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name)
    };
  }
});

/** Coloured text: one of the five tag colours. Saved as <span class="wr-c3">text</span> (decision 1). */
export const TextColorMark = Mark.create({
  name: 'textColor',
  excludes: 'highlight textColor',
  addAttributes() {
    return colourAttribute('fc');
  },
  parseHTML() {
    return [1, 2, 3, 4, 5].map((color) => ({ tag: `span.fc${color}`, attrs: { color } }));
  },
  renderHTML({ mark, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: `fc fc${clampColour(mark.attrs['color'])}` }), 0];
  },
  addCommands() {
    return {
      setTextColor:
        (color = 1) =>
        ({ commands }) =>
          commands.setMark(this.name, { color: clampColour(color) }),
      toggleTextColor:
        (color = 1) =>
        ({ commands }) =>
          commands.toggleMark(this.name, { color: clampColour(color) }),
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name)
    };
  }
});
