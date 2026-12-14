import { Node, mergeAttributes } from '@tiptap/core';
import type { DOMOutputSpec } from '@tiptap/pm/model';

export interface CalloutAttributes {
  type: string;
  title: string;
  folded: boolean;
  marker: string | null;
}

export type CalloutColour = 'info' | 'tip' | 'warn' | 'danger';

/**
 * The colour class for a callout type, or null for the grey look (UI hand-off section 6).
 * The type is compared without regard to case, and "warning" (the standard name, and the one
 * the type dropdown sets) is the same as "warn".
 */
export function calloutColourClass(type: string): CalloutColour | null {
  switch (type.trim().toLowerCase()) {
    case 'info':
      return 'info';
    case 'tip':
      return 'tip';
    case 'warning':
    case 'warn':
      return 'warn';
    case 'danger':
      return 'danger';
    default:
      return null;
  }
}

/** A callout written > [!quote] is the pull quote, not a callout box. The name is compared without regard to case. */
export function isPullQuoteType(type: string): boolean {
  return type.trim().toLowerCase() === 'quote';
}

const SVG_NS = 'http://www.w3.org/2000/svg';

type IconShape = [tag: 'path' | 'circle', attrs: Record<string, string>];

/** Info, also used for a note, a quote and any type without its own drawing (UI reference, icon 50) */
const INFO_ICON: IconShape[] = [
  ['circle', { cx: '12', cy: '12', r: '9' }],
  ['path', { d: 'M12 11v5' }],
  ['path', { d: 'M12 8h.01' }]
];

/** The drawings from the UI reference: tip is icon 35, warning 36 and danger 37 */
const CALLOUT_ICONS: Record<CalloutColour, IconShape[]> = {
  info: INFO_ICON,
  tip: [
    ['path', { d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5' }],
    ['path', { d: 'M9 18h6' }],
    ['path', { d: 'M10 22h4' }]
  ],
  warn: [
    ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
    ['path', { d: 'M12 9v4' }],
    ['path', { d: 'M12 17h.01' }]
  ],
  danger: [
    ['path', { d: 'M12 16h.01' }],
    ['path', { d: 'M12 8v4' }],
    [
      'path',
      {
        d: 'M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z'
      }
    ]
  ]
};

/**
 * The icon in the callout header. The span is the area a click opens the type dropdown from and a
 * press-and-drag starts a drag from, so it must hold a drawing to have a size.
 */
function calloutIconSpec(colour: CalloutColour | null): DOMOutputSpec {
  const shapes = CALLOUT_ICONS[colour ?? 'info'];
  return [
    'span',
    { class: 'ch-icon', 'data-type': colour ?? 'note' },
    [
      `${SVG_NS} svg`,
      { class: 'ic m', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      ...shapes.map(([tag, attrs]) => [tag, attrs])
    ]
  ];
}

export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'info',
        parseHTML: (element) => {
          const typeClass = Array.from(element.classList).find(
            (c) => c !== 'co' && c !== 'shut'
          );
          return element.getAttribute('data-callout-type') || typeClass || 'info';
        },
        renderHTML: (attributes) => ({
          'data-callout-type': attributes['type']
        })
      },
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-callout-title') || '',
        renderHTML: (attributes) => ({
          'data-callout-title': attributes['title']
        })
      },
      folded: {
        default: false,
        parseHTML: (element) => element.classList.contains('shut') || element.getAttribute('data-folded') === 'true',
        renderHTML: (attributes) => ({
          'data-folded': attributes['folded'] ? 'true' : 'false'
        })
      },
      marker: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-marker') || null,
        renderHTML: (attributes) => (attributes['marker'] ? { 'data-marker': attributes['marker'] } : {})
      }
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div.co',
        // The text is in the body; the header above it only shows the title
        contentElement: (element) => (element as HTMLElement).querySelector('.cb') ?? (element as HTMLElement),
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          const type = el.getAttribute('data-callout-type') || 'info';
          const title = el.getAttribute('data-callout-title') || '';
          const folded = el.classList.contains('shut');
          const marker = el.getAttribute('data-marker') || null;
          return { type, title, folded, marker };
        }
      },
      // A pull quote is drawn as its own kind of block
      {
        tag: 'div.quote',
        contentElement: (element) => (element as HTMLElement).querySelector('.qb') ?? (element as HTMLElement),
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          return {
            type: el.getAttribute('data-callout-type') || 'quote',
            title: el.getAttribute('data-callout-title') || '',
            folded: el.getAttribute('data-folded') === 'true',
            marker: el.getAttribute('data-marker') || null
          };
        }
      }
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const type = (node.attrs['type'] as string) || 'info';

    // A callout of type quote is the pull quote (decision 2): a rule above, a large quote mark in
    // its own column and the text beside it. It has no header, so there is nothing to fold or
    // to open a type dropdown from, and the content is always shown.
    if (isPullQuoteType(type)) {
      return [
        'div',
        mergeAttributes(HTMLAttributes, { class: 'quote' }),
        ['span', { class: 'qm', contenteditable: 'false', 'aria-hidden': 'true' }, '“'],
        ['div', { class: 'qb' }, 0]
      ];
    }

    const title = (node.attrs['title'] as string) || (type.charAt(0).toUpperCase() + type.slice(1));
    const isFolded = Boolean(node.attrs['folded']);

    // Only the types Wrriter knows get a colour class. A note, a quote and any other name keep
    // the grey look, and a name can never become a class such as "shut" that changes behaviour.
    const colourClass = calloutColourClass(type);
    const classNames = ['co', colourClass ?? '', isFolded ? 'shut' : ''].filter(Boolean).join(' ');

    return [
      'div',
      mergeAttributes(HTMLAttributes, { class: classNames }),
      [
        'div',
        { class: 'ch', contenteditable: 'false' },
        calloutIconSpec(colourClass),
        ['span', { class: 'ch-title' }, title],
        [
          'button',
          {
            type: 'button',
            class: 'fold',
            'aria-expanded': isFolded ? 'false' : 'true',
            'data-callout-fold': 'true'
          },
          ['span', { class: 'fold-arrow' }]
        ]
      ],
      ['div', { class: 'cb', style: isFolded ? 'display: none;' : undefined }, 0]
    ];
  }
});
