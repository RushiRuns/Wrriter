/**
 * The app's own tooltip for every element with a title attribute.
 *
 * A title attribute makes the operating system draw its own tooltip, in its own look and timing.
 * The <Tooltip> component draws the app's look, after about half a second, but would have to wrap
 * each of the many buttons that use title. This does it for all of them in one place: on hover the
 * title is taken off the element (so the OS tooltip never shows) and shown in the app's tooltip
 * after the same delay. The words stay on the element in data-tip, and an icon-only button keeps
 * its name for screen readers in aria-label.
 */

export interface TitleTooltipOptions {
  delayMs?: number;
  viewport?: () => { width: number; height: number };
}

const DEFAULT_DELAY_MS = 500;
/** Room kept between the tooltip and the element, and between it and the window edge */
const GAP = 6;
const EDGE = 8;
/** An element this close to the top of the window gets its tooltip below it */
const TOP_ROOM = 40;
/** A guess at the width of a character, to keep a tooltip inside the window before it is measured */
const CHAR_WIDTH = 7;

export function installTitleTooltips(
  doc: Document = document,
  options: TitleTooltipOptions = {}
): () => void {
  const delay = options.delayMs ?? DEFAULT_DELAY_MS;
  const viewport = options.viewport ?? (() => ({ width: window.innerWidth, height: window.innerHeight }));

  let target: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tip: HTMLElement | null = null;

  const hide = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    tip?.remove();
    tip = null;
    target = null;
  };

  /** Moves the title into data-tip and returns the words */
  const takeTitle = (el: Element): string => {
    const title = el.getAttribute('title');
    if (title !== null) {
      el.removeAttribute('title');
      if (title.trim()) {
        el.setAttribute('data-tip', title);
        const named = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el.textContent ?? '').trim();
        if (!named) el.setAttribute('aria-label', title);
      }
    }
    return el.getAttribute('data-tip') ?? '';
  };

  const show = (el: Element, text: string) => {
    const rect = el.getBoundingClientRect();
    const view = viewport();
    const below = rect.top < TOP_ROOM;

    const half = (text.length * CHAR_WIDTH) / 2 + EDGE;
    const x = Math.min(Math.max(rect.left + rect.width / 2, half), Math.max(half, view.width - half));

    const node = doc.createElement('div');
    node.className = 'wr-tooltip';
    node.setAttribute('role', 'tooltip');
    node.textContent = text;
    node.style.position = 'fixed';
    node.style.left = `${x}px`;
    node.style.top = `${below ? rect.bottom + GAP : rect.top - GAP}px`;
    node.style.transform = below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)';
    node.style.zIndex = '1000';
    doc.body.appendChild(node);
    tip = node;
  };

  const onOver = (event: Event) => {
    const el = (event.target as Element | null)?.closest?.('[title], [data-tip]') ?? null;
    if (el === target) return;
    hide();
    if (!el) return;
    const text = takeTitle(el);
    if (!text) return;
    target = el;
    timer = setTimeout(() => {
      timer = null;
      show(el, text);
    }, delay);
  };

  const onOut = (event: Event) => {
    if (!target) return;
    const to = (event as MouseEvent).relatedTarget as Node | null;
    if (to && target.contains(to)) return;
    hide();
  };

  doc.addEventListener('mouseover', onOver, true);
  doc.addEventListener('mouseout', onOut, true);
  doc.addEventListener('mousedown', hide, true);
  doc.addEventListener('keydown', hide, true);
  doc.addEventListener('contextmenu', hide, true);
  doc.addEventListener('scroll', hide, true);

  return () => {
    hide();
    doc.removeEventListener('mouseover', onOver, true);
    doc.removeEventListener('mouseout', onOut, true);
    doc.removeEventListener('mousedown', hide, true);
    doc.removeEventListener('keydown', hide, true);
    doc.removeEventListener('contextmenu', hide, true);
    doc.removeEventListener('scroll', hide, true);
  };
}
