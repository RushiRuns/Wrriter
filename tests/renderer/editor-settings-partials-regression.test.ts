import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crossFadeTransition, applyMotionSetting } from '../../src/renderer/motion';
import { installTitleTooltips } from '../../src/renderer/tooltips';

/**
 * Regression tests for "Other editor and settings partials" (the parts fixed here):
 * - the theme cross-fade ignored the Motion setting (its view-transition pseudo-elements sit on the
 *   page root, outside the .wr rules that reduce motion),
 * - the find match pulse scaled an inline span, which has no effect,
 * - the 67 title attributes used the native OS tooltip instead of the app's own.
 */

const css = readFileSync(join(__dirname, '../../src/renderer/styles/components.css'), 'utf-8').replace(/\r\n/g, '\n');
const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

// ---------------------------------------------------------------------------------------------
// Theme cross-fade and reduced motion
// ---------------------------------------------------------------------------------------------

describe('The theme cross-fade follows the Motion setting', () => {
  afterEach(() => {
    applyMotionSetting('follow-windows', null);
    vi.unstubAllGlobals();
  });

  it('with Reduced motion the change is made at once, with no view transition', async () => {
    applyMotionSetting('reduced', null);
    const startViewTransition = vi.fn();
    vi.stubGlobal('document', { startViewTransition, documentElement: { classList: { add: vi.fn(), remove: vi.fn() } } });
    const update = vi.fn();

    await crossFadeTransition(update);

    expect(update).toHaveBeenCalledTimes(1);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('with Full motion it still uses the view transition', async () => {
    applyMotionSetting('full', null);
    const transition = {
      finished: Promise.resolve(),
      ready: Promise.resolve(),
      updateCallbackDone: Promise.resolve()
    };
    const startViewTransition = vi.fn((cb: () => void) => {
      void cb();
      return transition;
    });
    vi.stubGlobal('document', { startViewTransition });

    await crossFadeTransition(vi.fn());

    expect(startViewTransition).toHaveBeenCalledTimes(1);
  });

  it('the view transition pseudo-elements are instant when motion is reduced', () => {
    // Windows "Animation effects" off, unless the setting is Full
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*:root:not\(\[data-reduced-motion="false"\]\)::view-transition-group\(\*\)/
    );
    // The setting Reduced
    expect(css).toMatch(/:root\[data-reduced-motion="true"\]::view-transition-old\(\*\)/);
    expect(css).toMatch(/:root\[data-reduced-motion="true"\][^{]*::view-transition-new\(\*\)[^{]*\{[^}]*animation-duration:\s*var\(--t-instant\)/);
  });
});

describe('The active find match pulse', () => {
  const keyframes = css.slice(css.indexOf('@keyframes wr-find-match-pulse'));
  const block = keyframes.slice(0, keyframes.indexOf('\n}\n') + 3);

  it('does not rely on transform, which an inline span ignores', () => {
    expect(block).toContain('@keyframes wr-find-match-pulse');
    expect(block).not.toMatch(/transform\s*:/);
  });

  it('still pulses with a ring', () => {
    expect(block).toMatch(/box-shadow/);
  });
});

// ---------------------------------------------------------------------------------------------
// Tooltips for title attributes
// ---------------------------------------------------------------------------------------------

function fakeEl(attrs: Record<string, string> = {}, text = '') {
  const e: any = {
    attrs: { ...attrs },
    children: [] as any[],
    style: {} as Record<string, string>,
    className: '',
    textContent: text,
    removed: false,
    getAttribute(k: string) {
      return k in this.attrs ? this.attrs[k] : null;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = String(v);
    },
    removeAttribute(k: string) {
      delete this.attrs[k];
    },
    closest(sel: string) {
      const wanted = sel.split(',').map((s) => s.trim());
      return wanted.some((w) => w.startsWith('[') && w.slice(1, -1) in this.attrs) ? this : null;
    },
    contains(n: any) {
      return n === this;
    },
    remove() {
      this.removed = true;
    },
    getBoundingClientRect: () => ({ left: 100, top: 200, width: 40, height: 20, bottom: 220, right: 140 })
  };
  return e;
}

function fakeDoc() {
  const listeners = new Map<string, Array<(e: any) => void>>();
  const appended: any[] = [];
  const doc: any = {
    addEventListener: vi.fn((type: string, fn: (e: any) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    }),
    removeEventListener: vi.fn((type: string, fn: (e: any) => void) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    }),
    createElement: () => fakeEl(),
    body: { appendChild: (el: any) => appended.push(el) }
  };
  const fire = (type: string, event: any) => (listeners.get(type) ?? []).forEach((fn) => fn(event));
  return { doc, appended, fire, listeners };
}

describe('A title attribute shows the app tooltip, not the native one', () => {
  const viewport = () => ({ width: 1000, height: 800 });
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    vi.useFakeTimers();
    const d = fakeDoc();
    const cleanup = installTitleTooltips(d.doc, { viewport });
    return { ...d, cleanup };
  };

  it('shows after half a second, with the words of the title', () => {
    const { fire, appended } = setup();
    const button = fakeEl({ title: 'New note' });

    fire('mouseover', { target: button });
    vi.advanceTimersByTime(499);
    expect(appended).toHaveLength(0);
    vi.advanceTimersByTime(2);

    expect(appended).toHaveLength(1);
    expect(appended[0].className).toBe('wr-tooltip');
    expect(appended[0].textContent).toBe('New note');
    expect(appended[0].attrs.role).toBe('tooltip');
  });

  it('takes the title off the element, so the OS tooltip never appears', () => {
    const { fire } = setup();
    const button = fakeEl({ title: 'New note' });

    fire('mouseover', { target: button });

    expect(button.getAttribute('title')).toBeNull();
    expect(button.getAttribute('data-tip')).toBe('New note');
  });

  it('keeps an icon-only button named for screen readers', () => {
    const { fire } = setup();
    const icon = fakeEl({ title: 'Close' }, '');
    const labelled = fakeEl({ title: 'Back (Alt+Left)' }, 'Back');

    fire('mouseover', { target: icon });
    fire('mouseover', { target: labelled });

    expect(icon.getAttribute('aria-label')).toBe('Close');
    expect(labelled.getAttribute('aria-label')).toBeNull();
  });

  it('shows again when the title changes', () => {
    const { fire, appended } = setup();
    const button = fakeEl({ title: 'Hide sidebar' });
    fire('mouseover', { target: button });
    vi.advanceTimersByTime(600);
    fire('mouseout', { target: button, relatedTarget: null });

    button.setAttribute('title', 'Show sidebar'); // what React does when the label changes
    fire('mouseover', { target: button });
    vi.advanceTimersByTime(600);

    expect(appended.map((a) => a.textContent)).toEqual(['Hide sidebar', 'Show sidebar']);
  });

  it('shows nothing if the pointer leaves first', () => {
    const { fire, appended } = setup();
    const button = fakeEl({ title: 'Settings (Ctrl+,)' });

    fire('mouseover', { target: button });
    vi.advanceTimersByTime(300);
    fire('mouseout', { target: button, relatedTarget: null });
    vi.advanceTimersByTime(1000);

    expect(appended).toHaveLength(0);
  });

  it('goes away on a press and when the pointer leaves', () => {
    const { fire, appended } = setup();
    const button = fakeEl({ title: 'New note' });
    fire('mouseover', { target: button });
    vi.advanceTimersByTime(600);
    expect(appended[0].removed).toBe(false);

    fire('mousedown', { target: button });
    expect(appended[0].removed).toBe(true);
  });

  it('goes below an element at the top of the window and above one lower down', () => {
    const { fire, appended } = setup();
    const top = fakeEl({ title: 'Minimise' });
    top.getBoundingClientRect = () => ({ left: 900, top: 4, width: 40, height: 28, bottom: 32, right: 940 });
    const low = fakeEl({ title: 'New tab' });

    fire('mouseover', { target: top });
    vi.advanceTimersByTime(600);
    fire('mouseout', { target: top, relatedTarget: null });
    fire('mouseover', { target: low });
    vi.advanceTimersByTime(600);

    expect(appended[0].style.top).toBe('38px'); // 32 + 6, below
    expect(appended[1].style.top).toBe('194px'); // 200 - 6, above
  });

  it('ignores elements with no title and an empty title', () => {
    const { fire, appended } = setup();
    fire('mouseover', { target: fakeEl({}) });
    fire('mouseover', { target: fakeEl({ title: '' }) });
    vi.advanceTimersByTime(1000);
    expect(appended).toHaveLength(0);
  });

  it('removes its listeners when it is turned off', () => {
    const { cleanup, listeners } = setup();
    cleanup();
    for (const fns of listeners.values()) expect(fns).toHaveLength(0);
  });

  it('is started in the main window and the capture window', () => {
    expect(read('renderer/windows/main/index.tsx')).toMatch(/installTitleTooltips\(\)/);
    expect(read('renderer/windows/capture/index.tsx')).toMatch(/installTitleTooltips\(\)/);
  });
});
