import { Node, mergeAttributes } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { flipGlide } from '../../motion';

export interface ImageAttributes {
  src: string;
  alt: string;
  width: number | null;
  alignment: 'left' | 'center' | 'right';
}

type Alignment = ImageAttributes['alignment'];
type Corner = 'tl' | 'tr' | 'bl' | 'br';

/** The smallest an image can be dragged down to, in pixels */
export const MIN_IMAGE_WIDTH = 48;

/** True for the stand-in shown while an image is still being saved */
function isPlaceholderSrc(src: string): boolean {
  return !src || src === 'attachments/image.png' || src === '__wr_placeholder__' || src.startsWith('__placeholder__');
}

/** Turns the path written in the note into the address the editor loads the picture from */
function toDisplaySrc(src: string): string {
  if (
    !src ||
    src.startsWith('http://') ||
    src.startsWith('https://') ||
    src.startsWith('data:') ||
    src.startsWith('file://') ||
    src.startsWith('wrriter-vault://')
  ) {
    return src;
  }
  try {
    const decoded = decodeURIComponent(src);
    const norm = decoded.replace(/^(\.\.\/)+/, '').replace(/^\/+/, '');
    return `wrriter-vault:///${encodeURI(norm)}`;
  } catch {
    return `wrriter-vault:///${src.replace(/^(\.\.\/)+/, '').replace(/^\/+/, '')}`;
  }
}

/**
 * The shape of every picture seen so far in this session. The note only stores a width, so a
 * picture's height is unknown until it has loaded; once it has, the next time it is drawn (a tab
 * switch, an edit elsewhere) its space is reserved at once and the page does not jump.
 */
const knownImageSizes = new Map<string, { width: number; height: number }>();

/**
 * The new width of an image while a corner handle is dragged.
 * Right-hand corners grow the picture when dragged right, left-hand corners when dragged left.
 * A centred picture grows on both sides, so it changes twice as fast.
 */
export function resizedImageWidth(options: {
  startWidth: number;
  deltaX: number;
  corner: Corner;
  alignment: Alignment;
  maxWidth: number;
}): number {
  const direction = options.corner === 'tr' || options.corner === 'br' ? 1 : -1;
  const factor = options.alignment === 'center' ? 2 : 1;
  const raw = options.startWidth + direction * options.deltaX * factor;
  const upper = Math.max(MIN_IMAGE_WIDTH, options.maxWidth);
  return Math.round(Math.min(upper, Math.max(MIN_IMAGE_WIDTH, raw)));
}

function isInside(container: any, target: any): boolean {
  for (let el = target; el; el = el.parentNode) {
    if (el === container) return true;
  }
  return false;
}

export interface ImageNodeViewOptions {
  node: PMNode;
  getPos: () => number | undefined;
  view: EditorView;
  /** The document to build the picture in (the page's own unless a test gives another) */
  doc?: Document;
}

/**
 * The picture as it appears in the editor: the selection ring, the four corner handles that
 * resize it, and the Left / Centre / Right / Remove bar. Everything the CSS draws under `.phw.on`
 * is built here and switched on when the picture is selected.
 */
export function createImageNodeView(options: ImageNodeViewOptions): NodeView {
  const { view, getPos } = options;
  const doc: Document = options.doc ?? document;
  let node = options.node;
  let selected = false;
  let renderedSrc: string | null = null;
  let renderedAlt: string | null = null;

  const make = (tag: string, className?: string): any => {
    const el: any = doc.createElement(tag);
    if (className) el.className = className;
    return el;
  };

  const dom: any = make('div');
  dom.setAttribute('data-image-block', 'true');
  const frame: any = make('div', 'ph');
  dom.appendChild(frame);

  // Corner handles. The CSS gives them pointer-events: none (they were only drawn); here they work.
  const handles: any[] = (['tl', 'tr', 'bl', 'br'] as Corner[]).map((corner) => {
    const handle = make('div', `phh ${corner}`);
    handle.style.setProperty('pointer-events', 'auto');
    handle.style.setProperty('cursor', corner === 'tl' || corner === 'br' ? 'nwse-resize' : 'nesw-resize');
    handle.setAttribute('data-corner', corner);
    dom.appendChild(handle);
    return handle;
  });

  const bar: any = make('div', 'phbar');
  bar.setAttribute('contenteditable', 'false');
  dom.appendChild(bar);

  const makeButton = (label: string, attrs: Record<string, string>): any => {
    const button = make('button', 'fb');
    button.setAttribute('type', 'button');
    for (const [key, value] of Object.entries(attrs)) button.setAttribute(key, value);
    button.textContent = label;
    bar.appendChild(button);
    return button;
  };
  const alignButtons: Record<Alignment, any> = {
    left: makeButton('Left', { 'data-align': 'left' }),
    center: makeButton('Center', { 'data-align': 'center' }),
    right: makeButton('Right', { 'data-align': 'right' })
  };
  const removeButton = makeButton('Remove', { 'data-action': 'remove' });
  removeButton.style.setProperty('color', 'var(--dgr)');

  const updateAttrs = (attrs: Partial<ImageAttributes>): void => {
    const pos = getPos();
    if (pos === undefined) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
  };

  // The bar: the editor must not take the click or move the selection away from the picture
  bar.addEventListener('mousedown', (event: Event) => event.preventDefault());
  (Object.keys(alignButtons) as Alignment[]).forEach((alignment) => {
    alignButtons[alignment].addEventListener('click', (event: Event) => {
      event.preventDefault();
      updateAttrs({ alignment });
    });
  });
  removeButton.addEventListener('click', (event: Event) => {
    event.preventDefault();
    const pos = getPos();
    if (pos === undefined) return;
    view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
  });

  // Double-click the picture: back to its natural size
  frame.addEventListener('dblclick', (event: any) => {
    if (event.target?.tagName === 'IMG') {
      event.preventDefault();
      updateAttrs({ width: null });
    }
  });

  // Resizing: drag a corner. The width follows the pointer live and is saved once, on release,
  // so one drag is one undo step.
  handles.forEach((handle) => {
    const corner = handle.getAttribute('data-corner') as Corner;
    // Stop the browser starting to drag the whole (draggable) picture instead
    handle.addEventListener('mousedown', (event: Event) => event.preventDefault());
    handle.addEventListener('pointerdown', (event: any) => {
      event.preventDefault();
      event.stopPropagation();

      const startX: number = event.clientX;
      const startWidth: number = dom.offsetWidth || (node.attrs['width'] as number | null) || 0;
      if (!startWidth) return;
      const maxWidth: number = dom.parentElement?.clientWidth || Number.POSITIVE_INFINITY;
      const alignment = ((node.attrs['alignment'] as Alignment) || 'left') as Alignment;
      let current = startWidth;

      const onMove = (move: any): void => {
        current = resizedImageWidth({ startWidth, deltaX: move.clientX - startX, corner, alignment, maxWidth });
        dom.style.setProperty('--pw', `${current}px`);
      };
      const onEnd = (): void => {
        doc.removeEventListener('pointermove', onMove as EventListener);
        doc.removeEventListener('pointerup', onEnd);
        doc.removeEventListener('pointercancel', onEnd);
        if (current !== startWidth) updateAttrs({ width: current });
      };
      doc.addEventListener('pointermove', onMove as EventListener);
      doc.addEventListener('pointerup', onEnd);
      doc.addEventListener('pointercancel', onEnd);
    });
  });

  /** Builds what is inside the frame: the picture, the saving stand-in, or the "can't open" notice */
  const renderFrame = (): void => {
    const src = (node.attrs['src'] as string) || '';
    const alt = (node.attrs['alt'] as string) || '';
    frame.textContent = '';
    frame.style.aspectRatio = '';

    const errorBox = make('div', 'ph-placeholder ph-error');
    errorBox.setAttribute('contenteditable', 'false');
    errorBox.style.display = 'none';
    errorBox.appendChild(Object.assign(make('span', 'ph-label'), { textContent: "Can't open this image" }));

    if (isPlaceholderSrc(src)) {
      const box = make('div', 'ph-placeholder');
      box.setAttribute('contenteditable', 'false');
      const label = make('span', 'ph-label');
      label.textContent = alt || 'Saving image...';
      box.appendChild(label);
      frame.appendChild(box);
    } else {
      const displaySrc = toDisplaySrc(src);
      const img = make('img');
      img.setAttribute('src', displaySrc);
      img.setAttribute('alt', alt);
      img.setAttribute('loading', 'lazy');
      img.setAttribute('decoding', 'async');
      img.addEventListener('load', () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          knownImageSizes.set(displaySrc, { width: img.naturalWidth, height: img.naturalHeight });
        }
      });
      img.addEventListener('error', () => {
        img.style.display = 'none';
        errorBox.style.display = 'flex';
      });
      frame.appendChild(img);

      // Reserve the picture's shape if it has been seen before, so the page does not jump
      const known = knownImageSizes.get(displaySrc);
      if (known) frame.style.aspectRatio = `${known.width} / ${known.height}`;
    }
    frame.appendChild(errorBox);
  };

  const render = (): void => {
    const alignment = ((node.attrs['alignment'] as Alignment) || 'left') as Alignment;
    const width = node.attrs['width'] as number | null;
    const src = (node.attrs['src'] as string) || '';
    const alt = (node.attrs['alt'] as string) || '';

    dom.className = `phw ${alignment === 'right' ? 'r' : alignment === 'center' ? 'c' : 'l'}${selected ? ' on' : ''}`;
    if (width) dom.style.setProperty('--pw', `${width}px`);
    else dom.style.removeProperty('--pw');

    (Object.keys(alignButtons) as Alignment[]).forEach((key) => {
      alignButtons[key].setAttribute('aria-pressed', key === alignment ? 'true' : 'false');
    });

    if (src !== renderedSrc || alt !== renderedAlt) {
      renderedSrc = src;
      renderedAlt = alt;
      renderFrame();
    }
    const img = frame.children?.find?.((child: any) => child.tagName === 'IMG');
    if (img) {
      if (width) img.setAttribute('width', String(width));
      else img.removeAttribute('width');
    }
  };

  render();

  return {
    dom,
    update(updated: PMNode): boolean {
      if (updated.type !== node.type) return false;
      // Left, centre or right: the picture glides from where it was to where it is now
      const alignmentChanged = updated.attrs['alignment'] !== node.attrs['alignment'];
      const firstRect =
        alignmentChanged && typeof (frame as any).getBoundingClientRect === 'function'
          ? (frame as any).getBoundingClientRect()
          : null;
      node = updated;
      render();
      if (firstRect) flipGlide(frame as unknown as HTMLElement, firstRect);
      return true;
    },
    selectNode(): void {
      selected = true;
      dom.classList.add('on');
    },
    deselectNode(): void {
      selected = false;
      dom.classList.remove('on');
    },
    stopEvent(event: Event): boolean {
      const target: any = event.target;
      if (!target) return false;
      if (isInside(bar, target) || handles.some((h) => isInside(h, target))) return true;
      if (event.type === 'dblclick' && target.tagName === 'IMG') return true;
      return false;
    }
  };
}

export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  inline: false,

  addAttributes() {
    return {
      src: {
        default: null
      },
      alt: {
        default: ''
      },
      width: {
        default: null
      },
      // SCHEMA.md: left is the plain form; centre and right are written as |center and |right
      alignment: {
        default: 'left'
      }
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div.phw',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const el = element as HTMLElement;
          const img = el.querySelector('img');
          if (!img) return false;

          let alignment: 'left' | 'center' | 'right' = 'left';
          if (el.classList.contains('r')) alignment = 'right';
          else if (el.classList.contains('c')) alignment = 'center';

          const widthAttr = el.style.getPropertyValue('--pw') || img.getAttribute('width');
          const width = widthAttr ? parseInt(widthAttr, 10) : null;

          return {
            src: img.getAttribute('src'),
            alt: img.getAttribute('alt') || '',
            width: isNaN(width as any) ? null : width,
            alignment
          };
        }
      },
      {
        tag: 'img[src]',
        getAttrs: (element) => {
          if (typeof element === 'string') return null;
          const img = element as HTMLElement;
          const widthAttr = img.getAttribute('width');
          const width = widthAttr ? parseInt(widthAttr, 10) : null;
          return {
            src: img.getAttribute('src'),
            alt: img.getAttribute('alt') || '',
            width: isNaN(width as any) ? null : width,
            alignment: 'center'
          };
        }
      }
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) =>
      createImageNodeView({
        node,
        getPos: getPos as () => number | undefined,
        view: editor.view
      });
  },

  renderHTML({ node, HTMLAttributes }) {
    const alignment = (node.attrs['alignment'] as string) || 'left';
    const width = node.attrs['width'] as number | null;
    const alt = (node.attrs['alt'] as string) || '';
    const src = (node.attrs['src'] as string) || '';

    const alignClass = alignment === 'right' ? 'r' : alignment === 'center' ? 'c' : 'l';
    const isPlaceholder = isPlaceholderSrc(src);
    const displaySrc = toDisplaySrc(src);

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        class: `phw ${alignClass}`,
        style: width ? `--pw: ${width}px;` : undefined,
        'data-image-block': 'true'
      }),
      [
        'div',
        { class: 'ph' },
        isPlaceholder
          ? [
              'div',
              { class: 'ph-placeholder', contenteditable: 'false' },
              [
                'svg',
                { class: 'ic xl', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' },
                ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', ry: '2' }],
                ['circle', { cx: '8.5', cy: '8.5', r: '1.5' }],
                ['polyline', { points: '21 15 16 10 5 21' }]
              ],
              ['span', { class: 'ph-label' }, alt || 'Saving image...']
            ]
          : [
              'img',
              {
                src: displaySrc,
                alt,
                loading: 'lazy',
                decoding: 'async',
                width: width ? String(width) : undefined
              }
            ]
      ]
    ];
  }
});
