import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyMotionSetting,
  isReducedMotionActive,
  flipGlide,
  broadcastThemeChange,
  subscribeThemeSync
} from '../../src/renderer/motion';

/**
 * Regression tests for "The Motion setting does nothing".
 *
 * The Settings window wrote data-motion="reduced", but the CSS reads data-reduced-motion, so nothing
 * changed. Full could not override the Windows setting, the JavaScript animations ignored the setting,
 * other windows were never told, and the note margin slider did not save keyboard changes.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

/** The page element the CSS looks at (`.wr`, the <html> element) */
function fakeRoot() {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    setAttribute: (k: string, v: string) => {
      attrs[k] = v;
    },
    removeAttribute: (k: string) => {
      delete attrs[k];
    },
    getAttribute: (k: string) => attrs[k] ?? null
  };
}

/** Pretends to be the browser with Windows "Animation effects" on or off */
function stubWindows(windowsReducesMotion: boolean) {
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? windowsReducesMotion : false,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  });
}

describe('The Motion setting reaches the page', () => {
  afterEach(() => {
    applyMotionSetting('follow-windows', fakeRoot() as any);
    vi.unstubAllGlobals();
  });

  it('Reduced, Full and Follow Windows each write the attribute the CSS reads', () => {
    const root = fakeRoot();

    applyMotionSetting('reduced', root as any);
    expect(root.getAttribute('data-reduced-motion')).toBe('true');

    applyMotionSetting('full', root as any);
    expect(root.getAttribute('data-reduced-motion')).toBe('false');

    applyMotionSetting('follow-windows', root as any);
    expect(root.getAttribute('data-reduced-motion')).toBeNull();
  });

  it('no longer uses the old data-motion attribute that nothing read', () => {
    expect(read('components/SettingsWindow.tsx')).not.toContain("'data-motion'");
    expect(read('windows/main/MainWindow.tsx')).not.toContain("'data-motion'");
  });

  it('the CSS lets Full override the Windows setting', () => {
    const css = read('styles/tokens.css');
    const mediaBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    const block = mediaBlock.slice(0, mediaBlock.indexOf('\n}\n') + 3);

    // Every rule under the Windows query steps aside when the setting is Full
    expect(block).toContain('.wr:not([data-reduced-motion="false"]) *');
    expect(block).toContain('.wr:not([data-reduced-motion="false"]) .wr-caret-glider');
    expect(block).not.toMatch(/^\s*\.wr \*/m);
    // and the explicit Reduced rules are still there
    expect(css).toContain('.wr[data-reduced-motion="true"] *');
  });
});

describe('Animations written in JavaScript follow the setting', () => {
  afterEach(() => {
    applyMotionSetting('follow-windows', fakeRoot() as any);
    vi.unstubAllGlobals();
  });

  it('with no argument, isReducedMotionActive uses the chosen setting', () => {
    stubWindows(false);
    applyMotionSetting('reduced', fakeRoot() as any);
    expect(isReducedMotionActive()).toBe(true);

    stubWindows(true);
    applyMotionSetting('full', fakeRoot() as any);
    expect(isReducedMotionActive()).toBe(false); // Full beats the Windows setting

    applyMotionSetting('follow-windows', fakeRoot() as any);
    expect(isReducedMotionActive()).toBe(true); // follows Windows
    stubWindows(false);
    expect(isReducedMotionActive()).toBe(false);
  });

  const movedElement = () => ({
    animate: vi.fn(() => ({ onfinish: null })),
    getBoundingClientRect: () => ({ left: 0, top: 0 })
  });
  const startedAbove = { left: 0, top: 80 } as DOMRect;

  it('flipGlide does not animate when motion is reduced, and still tells the caller it is done', () => {
    stubWindows(false);
    applyMotionSetting('reduced', fakeRoot() as any);
    const el = movedElement();
    const onFinish = vi.fn();

    const result = flipGlide(el as any, startedAbove, { onFinish });

    expect(result).toBeNull();
    expect(el.animate).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('flipGlide does not animate when Windows reduces motion and the setting follows Windows', () => {
    stubWindows(true);
    applyMotionSetting('follow-windows', fakeRoot() as any);
    const el = movedElement();

    expect(flipGlide(el as any, startedAbove)).toBeNull();
    expect(el.animate).not.toHaveBeenCalled();
  });

  it('flipGlide animates when the setting is Full, even if Windows reduces motion', () => {
    stubWindows(true);
    applyMotionSetting('full', fakeRoot() as any);
    const el = movedElement();

    flipGlide(el as any, startedAbove);

    expect(el.animate).toHaveBeenCalledTimes(1);
  });
});

describe('Other windows hear about a Motion change', () => {
  it('a motion change is broadcast like a theme or accent change', async () => {
    const received: Array<{ type: string; value: string }> = [];
    const unsubscribe = subscribeThemeSync((msg) => received.push(msg));

    broadcastThemeChange('motion', 'reduced');
    await new Promise((resolve) => setTimeout(resolve, 50));
    unsubscribe();

    expect(received).toEqual([{ type: 'motion', value: 'reduced' }]);
  });

  it('Settings applies and broadcasts the change, and the windows apply what they hear (wiring)', () => {
    // These components cannot be mounted in these tests, so this reads the source
    const settings = read('components/SettingsWindow.tsx');
    expect(settings).toContain('applyMotionSetting(nextMotion)');
    expect(settings).toContain("broadcastThemeChange('motion', nextMotion)");

    const main = read('windows/main/MainWindow.tsx');
    expect(main).toContain('applyMotionSetting(s.motion)');
    expect(main).toMatch(/msg\.type === 'motion'[\s\S]{0,120}applyMotionSetting\(/);

    const capture = read('windows/capture/CaptureWindow.tsx');
    expect(capture).toMatch(/msg\.type === 'motion'[\s\S]{0,120}applyMotionSetting\(/);
    expect(capture).toContain('isReducedMotionActive()');
  });
});

describe('The note margin slider saves keyboard changes', () => {
  it('saves when a key is released or focus leaves, not only on mouse release', () => {
    const source = read('components/SettingsWindow.tsx');
    const slider = source.slice(source.indexOf('aria-label="Note margin slider"'));
    const sliderTag = slider.slice(0, slider.indexOf('/>'));

    expect(sliderTag).toContain('onKeyUp');
    expect(sliderTag).toContain('onBlur');
    expect(sliderTag).toMatch(/onPointerUp|onMouseUp/);
    expect(sliderTag).toContain('handleMarginChange');
  });
});
