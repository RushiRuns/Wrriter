import { Node, mergeAttributes } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { flipGlide } from '../../motion';
import { vaultAssetPath } from '../../../shared/domain/attachments';
import { pictureSources, vaultAddress } from '../asset-vault';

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
  return vaultAddress(vaultAssetPath(src));
}

/** The note each editor shows: a picture's path is written from that note's folder */
const noteOfView = new WeakMap<EditorView, string>();
/** The pictures drawn in each editor, to draw again when its note changes */
const picturesOfView = new WeakMap<EditorView, Set<() => void>>();

/** The note was moved or renamed, or got its name, while the editor shows it */
export function setPictureNote(view: EditorView, notePath: string): void {
  noteOfView.set(view, notePath);
  picturesOfView.get(view)?.forEach((draw) => draw());
}

/**
 * Puts a note's state in the editor. The note's path is set first, for the pictures drawn from the
 * state; one kept from the note before, being written the same way, is then drawn again.
 */
export function showNoteState(view: EditorView, state: EditorState, notePath: string): void {
  noteOfView.set(view, notePath);
  view.updateState(state);
  setPictureNote(view, notePath);
}

/** The reference to write in the note for a picture element, which may show it from another address */
function writtenSrc(img: Element): string | null {
  return img.getAttribute('data-wr-src') ?? img.getAttribute('src');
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

function isInside(container: globalThis.Node, target: globalThis.Node | null): boolean {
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
  let renderedAddress: string | null = null;
  let renderedAlt: string | null = null;

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    return el;
  };

  const dom = make('div');
  dom.setAttribute('data-image-block', 'true');
  const frame = make('div', 'ph');
  dom.appendChild(frame);

  // Corner handles. The CSS gives them pointer-events: none (they were only drawn); here they work.
  const handles = (['tl', 'tr', 'bl', 'br'] as Corner[]).map((corner) => {
    const handle = make('div', `phh ${corner}`);
    handle.style.setProperty('pointer-events', 'auto');
    handle.style.setProperty('cursor', corner === 'tl' || corner === 'br' ? 'nwse-resize' : 'nesw-resize');
    handle.setAttribute('data-corner', corner);
    dom.appendChild(handle);
    return handle;
  });

  const bar = make('div', 'phbar');
  bar.setAttribute('contenteditable', 'false');
  dom.appendChild(bar);

  const makeButton = (label: string, attrs: Record<string, string>): HTMLButtonElement => {
    const button = make('button', 'fb');
    button.setAttribute('type', 'button');
    for (const [key, value] of Object.entries(attrs)) button.setAttribute(key, value);
    button.textContent = label;
    bar.appendChild(button);
    return button;
  };
  const alignButtons: Record<Alignment, HTMLButtonElement> = {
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
  frame.addEventListener('dblclick', (event) => {
    if ((event.target as Element | null)?.tagName === 'IMG') {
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
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const startX: number = event.clientX;
      const startWidth: number = dom.offsetWidth || (node.attrs['width'] as number | null) || 0;
      if (!startWidth) return;
      const maxWidth: number = dom.parentElement?.clientWidth || Number.POSITIVE_INFINITY;
      const alignment = ((node.attrs['alignment'] as Alignment) || 'left') as Alignment;
      let current = startWidth;

      const onMove = (move: PointerEvent): void => {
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
  const renderFrame = (sources: string[]): void => {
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
      const displaySrc = sources[0] ?? '';
      let tried = 0;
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
        const next = sources[++tried];
        if (next) {
          img.setAttribute('src', next);
          return;
        }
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

    const sources = pictureSources(src, noteOfView.get(view) ?? '');
    const address = sources[0] ?? '';
    if (src !== renderedSrc || address !== renderedAddress || alt !== renderedAlt) {
      renderedSrc = src;
      renderedAddress = address;
      renderedAlt = alt;
      renderFrame(sources);
    }
    // An HTMLCollection has no find of its own, so this is optional all the way
    const children = frame.children as unknown as { find?: (test: (child: Element) => boolean) => Element | undefined };
    const img = children?.find?.((child) => child.tagName === 'IMG');
    if (img) {
      if (width) img.setAttribute('width', String(width));
      else img.removeAttribute('width');
    }
  };

  render();

  const pictures = picturesOfView.get(view) ?? new Set<() => void>();
  picturesOfView.set(view, pictures.add(render));

  return {
    dom,
    destroy(): void {
      pictures.delete(render);
    },
    update(updated: PMNode): boolean {
      if (updated.type !== node.type) return false;
      // Left, centre or right: the picture glides from where it was to where it is now
      const alignmentChanged = updated.attrs['alignment'] !== node.attrs['alignment'];
      const firstRect =
        alignmentChanged && typeof frame.getBoundingClientRect === 'function'
          ? frame.getBoundingClientRect()
          : null;
      node = updated;
      render();
      if (firstRect) flipGlide(frame, firstRect);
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
      const target = event.target as Element | null;
      if (!target) return false;
      if (isInside(bar, target) || handles.some((h) => isInside(h, target))) return true;
      if (event.type === 'dblclick' && target.tagName === 'IMG') return true;
      return false;
    }
  };
}

/** The picture or attached file that is selected, if one is */
function selectedPicture(state: EditorState): NodeSelection | null {
  const { selection } = state;
  return selection instanceof NodeSelection && ['image', 'fileChip'].includes(selection.node.type.name)
    ? selection
    : null;
}

/** Moves the caret to an empty line at `pos`, making the line if there is none there */
function caretOnEmptyLine(view: EditorView, pos: number): void {
  const { state } = view;
  const next = state.doc.resolve(pos).nodeAfter;
  let tr = state.tr;
  if (next?.type.name !== 'paragraph' || next.content.size > 0) {
    tr = tr.insert(pos, state.schema.nodes['paragraph']!.create());
  }
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
}

/**
 * A selected picture or attached file is not written over: what is typed goes on a line under it.
 * Above one at the top of a note there is nothing to click, so an arrow up or left makes a line there.
 */
function pictureKeys(): Plugin {
  const writeBelow = (view: EditorView): void => {
    const picture = selectedPicture(view.state);
    if (picture) caretOnEmptyLine(view, picture.to);
  };
  return new Plugin({
    key: new PluginKey('pictureKeys'),
    props: {
      // A click on the picture that is already selected (as one at the top of a note is when it opens)
      // changes nothing for the editor, so the browser's own caret would win: the selection is put back
      handleClickOn(view, _pos, _node, nodePos, _event, direct) {
        if (!direct || selectedPicture(view.state)?.from !== nodePos) return false;
        view.focus();
        return true;
      },
      handleKeyDown(view, event) {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowLeft') return false;
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
        if (selectedPicture(view.state)?.from !== 0) return false;
        caretOnEmptyLine(view, 0);
        return true;
      },
      // The caret moves first and the key is left alone, so it is typed on the new line as usual
      handleKeyPress(view, event) {
        if (event.charCode && event.charCode !== 13) writeBelow(view);
        return false;
      },
      // Writing with an input method starts without a key press
      handleDOMEvents: {
        compositionstart(view) {
          writeBelow(view);
          return false;
        }
      }
    }
  });
}

export const ImageNode = Node.create({
  name: 'image',
  group: 'block cellBlock',
  atom: true,
  selectable: true,
  draggable: true,
  inline: false,

  addAttributes() {
    return {
      // These are read by the parse rules below. Reading the element's own attributes instead would
      // take a picture's display address for its path, and an alt text of "2024" for a number
      src: {
        default: null,
        parseHTML: () => null
      },
      alt: {
        default: '',
        parseHTML: () => null
      },
      width: {
        default: null,
        parseHTML: () => null
      },
      // The quoted title after the address, as it was written, so it is saved again
      title: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-title'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes['title'] ? { 'data-title': attributes['title'] } : {}
      },
      // SCHEMA.md: left is the plain form; centre and right are written as |center and |right
      alignment: {
        default: 'left',
        parseHTML: () => null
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
            src: writtenSrc(img),
            alt: img.getAttribute('alt') || '',
            width: isNaN(width as number) ? null : width,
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
            src: writtenSrc(img),
            alt: img.getAttribute('alt') || '',
            width: isNaN(width as number) ? null : width,
            alignment: 'center'
          };
        }
      }
    ];
  },

  addProseMirrorPlugins() {
    return [pictureKeys()];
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
                // Copied with the picture, so pasting it writes this and not the address above
                'data-wr-src': displaySrc === src ? undefined : src,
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
