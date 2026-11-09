import { describe, it, expect, beforeEach } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import { ImageNode, createImageNodeView, resizedImageWidth } from '../../src/renderer/editor/extensions/image';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

/**
 * Regression tests for "Images cannot be resized, aligned or selected".
 *
 * The selection ring, corner handles and Left/Centre/Right/Remove bar were only CSS: nothing built
 * the handles or set the `on` class, so none of it could be reached. Alignment was also written
 * the wrong way round (|center dropped, |left written) against SCHEMA.md.
 *
 * There is no browser here, so the node view runs against a very small stand-in for the DOM.
 */

// ---------------------------------------------------------------- stand-in DOM

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  attrs: Record<string, string> = {};
  listeners: Record<string, Array<(e: any) => void>> = {};
  className = '';
  offsetWidth = 0;
  clientWidth = 0;
  naturalWidth = 0;
  naturalHeight = 0;
  style: any = {
    props: {} as Record<string, string>,
    setProperty(k: string, v: string) {
      this.props[k] = v;
    },
    removeProperty(k: string) {
      delete this.props[k];
    },
    getPropertyValue(k: string) {
      return this.props[k] ?? '';
    }
  };
  private text = '';

  constructor(public tagName: string) {}

  get parentElement() {
    return this.parentNode;
  }
  get textContent() {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value: string) {
    this.children.forEach((c) => (c.parentNode = null));
    this.children = [];
    this.text = value;
  }
  get classList() {
    const self = this;
    const list = () => self.className.split(/\s+/).filter(Boolean);
    return {
      add: (c: string) => {
        if (!list().includes(c)) self.className = [...list(), c].join(' ');
      },
      remove: (c: string) => {
        self.className = list().filter((x) => x !== c).join(' ');
      },
      contains: (c: string) => list().includes(c),
      toggle: (c: string, force?: boolean) => {
        const on = force ?? !list().includes(c);
        if (on) this.classList.add(c);
        else this.classList.remove(c);
      }
    };
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  hasAttribute(k: string) {
    return k in this.attrs;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  appendChild(child: FakeEl) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type: string, fn: (e: any) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: (e: any) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
  }
  /** Fires the event here and then up through the parents, like a browser */
  fire(type: string, init: Record<string, any> = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() { this.stopped = true; }, stopped: false, ...init };
    let el: FakeEl | null = this;
    while (el && !event.stopped) {
      (el.listeners[type] ?? []).slice().forEach((fn) => fn(event));
      el = el.parentNode;
    }
    return event;
  }
  find(predicate: (el: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (el: FakeEl) => {
      if (predicate(el)) out.push(el);
      el.children.forEach(walk);
    };
    walk(this);
    return out;
  }
  byClass(cls: string) {
    return this.find((el) => el.classList.contains(cls));
  }
}

class FakeDoc {
  listeners: Record<string, Array<(e: any) => void>> = {};
  createElement(tag: string) {
    return new FakeEl(tag.toUpperCase());
  }
  createElementNS(_ns: string, tag: string) {
    return new FakeEl(tag.toUpperCase());
  }
  addEventListener(type: string, fn: (e: any) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: (e: any) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
  }
  fire(type: string, init: Record<string, any> = {}) {
    const event = { type, preventDefault() {}, ...init };
    (this.listeners[type] ?? []).slice().forEach((fn) => fn(event));
  }
}

// ---------------------------------------------------------------- editor stand-in

const schema = getSchema([DocNode, ParagraphNode, TextNode, ImageNode]);

function mount(attrs: Record<string, any> = {}, containerWidth = 600) {
  const imageAttrs = { src: 'attachments/pic.png', alt: 'pic', width: null, alignment: 'left', ...attrs };
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('hi')]),
    schema.node('image', imageAttrs)
  ]);
  const view: any = {
    state: EditorState.create({ schema, doc }),
    dispatch(tr: any) {
      view.state = view.state.apply(tr);
    }
  };
  const fakeDoc = new FakeDoc();
  const nodeView: any = createImageNodeView({
    node: view.state.doc.child(1),
    getPos: () => 4,
    view,
    doc: fakeDoc as any
  });
  const container = new FakeEl('DIV');
  container.clientWidth = containerWidth;
  container.appendChild(nodeView.dom);
  const dom = nodeView.dom as FakeEl;
  return {
    nodeView,
    dom,
    view,
    fakeDoc,
    image: () => view.state.doc.child(1),
    img: () => dom.find((e) => e.tagName === 'IMG')[0],
    handles: () => dom.byClass('phh'),
    handle: (corner: string) => dom.byClass('phh').find((h) => h.classList.contains(corner))!,
    button: (label: string) =>
      dom.byClass('fb').find((b) => b.attrs['data-align'] === label || b.attrs['data-action'] === label)!
  };
}

// ---------------------------------------------------------------- tests

describe('Image node view: selection, handles and the toolbar', () => {
  it('draws the four corner handles and the Left/Centre/Right/Remove bar', () => {
    const m = mount();

    expect(m.dom.classList.contains('phw')).toBe(true);
    expect(m.handles().map((h) => h.className.replace('phh', '').trim()).sort()).toEqual(['bl', 'br', 'tl', 'tr']);
    expect(m.dom.byClass('phbar')).toHaveLength(1);
    expect(['left', 'center', 'right', 'remove'].map((l) => Boolean(m.button(l)))).toEqual([true, true, true, true]);
  });

  it('shows the ring, handles and bar only while the image is selected', () => {
    const m = mount();
    expect(m.dom.classList.contains('on')).toBe(false);

    m.nodeView.selectNode();
    expect(m.dom.classList.contains('on')).toBe(true);

    m.nodeView.deselectNode();
    expect(m.dom.classList.contains('on')).toBe(false);
  });

  it('marks the current alignment on the bar', () => {
    const m = mount({ alignment: 'right' });

    expect(m.button('right').getAttribute('aria-pressed')).toBe('true');
    expect(m.button('left').getAttribute('aria-pressed')).toBe('false');
    expect(m.dom.classList.contains('r')).toBe(true);
  });

  it('clicking Centre or Right changes the alignment in the document', () => {
    const m = mount({ alignment: 'left' });

    m.button('center').fire('click');
    expect(m.image().attrs.alignment).toBe('center');

    m.nodeView.update(m.image());
    expect(m.dom.classList.contains('c')).toBe(true);
    expect(m.button('center').getAttribute('aria-pressed')).toBe('true');

    m.button('right').fire('click');
    expect(m.image().attrs.alignment).toBe('right');
  });

  it('clicking Remove deletes the image', () => {
    const m = mount();

    m.button('remove').fire('click');

    expect(m.view.state.doc.childCount).toBe(1);
    expect(m.view.state.doc.child(0).type.name).toBe('paragraph');
  });

  it('double-clicking the picture goes back to its natural size', () => {
    const m = mount({ width: 300 });

    m.img()!.fire('dblclick');

    expect(m.image().attrs.width).toBeNull();
  });

  it('keeps the editor out of clicks on the bar and handles, but not on the picture', () => {
    const m = mount();

    expect(m.nodeView.stopEvent({ type: 'click', target: m.button('left') })).toBe(true);
    expect(m.nodeView.stopEvent({ type: 'mousedown', target: m.handle('br') })).toBe(true);
    expect(m.nodeView.stopEvent({ type: 'dblclick', target: m.img() })).toBe(true);
    expect(m.nodeView.stopEvent({ type: 'mousedown', target: m.img() })).toBe(false);
  });

  it('is updated in place for new attributes and refuses other kinds of node', () => {
    const m = mount({ width: null });
    const resized = schema.node('image', { ...m.image().attrs, width: 320 });

    expect(m.nodeView.update(resized)).toBe(true);
    expect(m.dom.style.getPropertyValue('--pw')).toBe('320px');
    expect(m.nodeView.update(schema.node('paragraph'))).toBe(false);
  });
});

describe('Image node view: resizing by the corner handles', () => {
  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    m = mount({ width: 300, alignment: 'left' }, 600);
    m.dom.offsetWidth = 300;
  });

  const drag = (corner: string, fromX: number, toX: number) => {
    m.handle(corner).fire('pointerdown', { clientX: fromX, pointerId: 1 });
    m.fakeDoc.fire('pointermove', { clientX: toX });
    const live = m.dom.style.getPropertyValue('--pw');
    m.fakeDoc.fire('pointerup', { clientX: toX });
    return live;
  };

  it('dragging a right-hand corner outwards makes the picture wider, live, and saves the width on release', () => {
    const live = drag('br', 100, 150);

    expect(live).toBe('350px');
    expect(m.image().attrs.width).toBe(350);
  });

  it('dragging a left-hand corner outwards (to the left) makes it wider too', () => {
    drag('tl', 100, 60);

    expect(m.image().attrs.width).toBe(340);
  });

  it('never goes below a small minimum or beyond the width of the note', () => {
    drag('br', 100, -900);
    expect(m.image().attrs.width).toBe(48);

    m.nodeView.update(m.image());
    m.dom.offsetWidth = 48;
    drag('br', 0, 5000);
    expect(m.image().attrs.width).toBe(600);
  });

  it('a centred picture grows on both sides, so it changes twice as fast', () => {
    m = mount({ width: 300, alignment: 'center' }, 600);
    m.dom.offsetWidth = 300;

    drag('br', 100, 150);

    expect(m.image().attrs.width).toBe(400);
  });

  it('saves nothing when the handle is released without moving, and stops listening afterwards', () => {
    const before = m.view.state;
    drag('br', 100, 100);
    expect(m.view.state).toBe(before);

    expect(m.fakeDoc.listeners['pointermove']?.length ?? 0).toBe(0);
    expect(m.fakeDoc.listeners['pointerup']?.length ?? 0).toBe(0);
  });

  it('works out the new width without a browser', () => {
    const base = { startWidth: 300, maxWidth: 600, alignment: 'left' as const };
    expect(resizedImageWidth({ ...base, deltaX: 50, corner: 'br' })).toBe(350);
    expect(resizedImageWidth({ ...base, deltaX: 50, corner: 'tr' })).toBe(350);
    expect(resizedImageWidth({ ...base, deltaX: -50, corner: 'bl' })).toBe(350);
    expect(resizedImageWidth({ ...base, deltaX: 50, corner: 'tl' })).toBe(250);
    expect(resizedImageWidth({ ...base, deltaX: 50, corner: 'br', alignment: 'center' })).toBe(400);
    expect(resizedImageWidth({ ...base, deltaX: 10.4, corner: 'br' })).toBe(310);
  });
});

describe('Image node view: height before the picture is decoded', () => {
  it('remembers the size of a picture once it has loaded and reserves that shape the next time', () => {
    const first = mount({ src: 'attachments/remembered.png' });
    const img = first.img()!;
    img.naturalWidth = 800;
    img.naturalHeight = 400;
    img.fire('load');

    const again = mount({ src: 'attachments/remembered.png' });
    const frame = again.dom.byClass('ph')[0]!;
    expect(frame.style.aspectRatio).toBe('800 / 400');
  });

  it('reserves nothing for a picture it has not seen', () => {
    const m = mount({ src: 'attachments/never-seen.png' });
    expect(m.dom.byClass('ph')[0]!.style.aspectRatio ?? '').toBe('');
  });

  it('swaps the saving placeholder for the picture when the source arrives', () => {
    const m = mount({ src: '__wr_placeholder__', alt: 'Saving image...' });
    expect(m.img()).toBeUndefined();
    expect(m.dom.byClass('ph-label')[0]!.textContent).toBe('Saving image...');

    m.nodeView.update(schema.node('image', { ...m.image().attrs, src: 'attachments/done.png', alt: 'done' }));

    expect(m.img()).toBeDefined();
    expect(m.img()!.getAttribute('alt')).toBe('done');
  });
});

describe('Image alignment is written to the file as SCHEMA.md says', () => {
  const imageMd = (alignment: string, width: number | null, alt = 'a') =>
    tipTapDocToMarkdown({
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'x.png', alt, width, alignment } }]
    } as any).trim();

  it('left writes nothing extra; centre and right are written', () => {
    expect(imageMd('left', null)).toBe('![a](x.png)');
    expect(imageMd('left', 400)).toBe('![a|400](x.png)');
    expect(imageMd('center', 400)).toBe('![a|400|center](x.png)');
    expect(imageMd('center', null)).toBe('![a|center](x.png)');
    expect(imageMd('right', 400)).toBe('![a|400|right](x.png)');
    expect(imageMd('right', null)).toBe('![a|right](x.png)');
  });

  it('an image with no alignment in the file is left aligned', () => {
    const doc = markdownToTipTapDoc('![a|400](x.png)\n');
    expect(doc.content[0]?.attrs?.['alignment']).toBe('left');
  });

  it('every alignment, with and without a width, survives a save and reload', () => {
    for (const alignment of ['left', 'center', 'right']) {
      for (const width of [null, 400]) {
        const md = imageMd(alignment, width, 'pic');
        const reloaded = markdownToTipTapDoc(`${md}\n`);
        expect(reloaded.content[0]?.attrs?.['alignment']).toBe(alignment);
        expect(reloaded.content[0]?.attrs?.['width']).toBe(width);
        expect(reloaded.content[0]?.attrs?.['alt']).toBe('pic');
        expect(tipTapDocToMarkdown(reloaded).trim()).toBe(md);
      }
    }
  });
});
