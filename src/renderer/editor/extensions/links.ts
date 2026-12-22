import { Mark, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    webLink: {
      setLink: (attributes: { href: string; title?: string | null }) => ReturnType;
      toggleLink: (attributes: { href: string; title?: string | null }) => ReturnType;
      unsetLink: () => ReturnType;
    };
  }
}

/**
 * A link covers the text it was made from and nothing written afterwards: typing at its end, or on
 * the line below after Enter, is ordinary text. Typing inside it still changes its text.
 */
const LINK_EDGES = { inclusive: false, keepOnSplit: false };

export const WikilinkMark = Mark.create({
  name: 'wikilink',
  ...LINK_EDGES,

  addAttributes() {
    return {
      // Read from the data- attributes by the parse rule below, so a note called "2024" stays text
      target: {
        default: '',
        parseHTML: () => null
      },
      alias: {
        default: '',
        parseHTML: () => null
      },
      heading: {
        default: '',
        parseHTML: () => null
      }
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span.wl:not(.web)',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          return {
            target: el.getAttribute('data-target') || el.textContent || '',
            alias: el.getAttribute('data-alias') || '',
            heading: el.getAttribute('data-heading') || ''
          };
        }
      }
    ];
  },

  renderHTML({ mark, HTMLAttributes }) {
    const target = (mark.attrs['target'] as string) || '';
    const alias = (mark.attrs['alias'] as string) || '';
    const heading = (mark.attrs['heading'] as string) || '';

    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'wl',
        'data-target': target,
        'data-alias': alias,
        'data-heading': heading,
        title: heading ? `Link to: ${target} > ${heading}` : `Link to: ${target}`
      }),
      0
    ];
  }
});

export const WebLinkMark = Mark.create({
  name: 'webLink',
  ...LINK_EDGES,

  addAttributes() {
    return {
      href: {
        default: ''
      },
      // An address written as it is: the file holds only the address
      bare: {
        default: false,
        parseHTML: (element: HTMLElement) => element.hasAttribute('data-bare'),
        renderHTML: (attributes: Record<string, unknown>) => (attributes['bare'] ? { 'data-bare': '' } : {})
      },
      // Only the title written in the note. The element's own title is the hover text, which for a
      // link without one is its address
      title: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-title'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes['title'] ? { 'data-title': attributes['title'] } : {}
      }
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a.wl.web',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          return {
            href: el.getAttribute('href') || '',
            title: el.getAttribute('data-title') || null
          };
        }
      },
      {
        tag: 'a[href]',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          return {
            href: el.getAttribute('href') || '',
            title: el.getAttribute('data-title') || null
          };
        }
      }
    ];
  },

  renderHTML({ mark, HTMLAttributes }) {
    const href = (mark.attrs['href'] as string) || '';
    const title = (mark.attrs['title'] as string) || href;
    const isVaultMd = href.endsWith('.md') && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href);

    if (isVaultMd) {
      return [
        'a',
        mergeAttributes(HTMLAttributes, {
          class: 'wl md-link',
          href,
          title: `Note: ${title}`
        }),
        ['span', { class: 'u' }, 0]
      ];
    }

    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        class: 'wl web',
        href,
        title,
        target: '_blank',
        rel: 'noopener noreferrer'
      }),
      ['span', { class: 'globe-icon', contenteditable: 'false' }],
      ['span', { class: 'u' }, 0]
    ];
  },

  addCommands() {
    return {
      setLink:
        (attributes) =>
        ({ commands }) => {
          return commands.setMark(this.name, attributes);
        },
      toggleLink:
        (attributes) =>
        ({ commands }) => {
          return commands.toggleMark(this.name, attributes);
        },
      unsetLink:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        }
    };
  }
});
