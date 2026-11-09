import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const hooks = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  ref: { current: null as any }
}));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useEffect: (fn: () => void | (() => void)) => {
      hooks.effects.push(fn);
    },
    useRef: (initial: unknown) => ({ current: initial })
  };
});

import {
  openMenu,
  closeAllMenus,
  onMenusClosed,
  resetMenuManager
} from '../../src/renderer/components/menu/menu-manager';
import { useMenuBehaviour } from '../../src/renderer/components/menu/useMenuBehaviour';

/**
 * The menu manager: one menu open at a time, replacing the window event that nine files sent and
 * answered (checklist: Menu, "one open at a time, closed by a click outside or a choice").
 */

beforeEach(() => resetMenuManager());

describe('Only one menu is open at a time', () => {
  it('opening a menu closes the one that was open', () => {
    const closeVault = vi.fn();
    const closeEditor = vi.fn();
    openMenu('vault-menu', closeVault);

    openMenu('editor-menu', closeEditor);

    expect(closeVault).toHaveBeenCalledTimes(1);
    expect(closeEditor).not.toHaveBeenCalled();
  });

  it.each([
    ['vault-menu', 'editor-menu'],
    ['editor-menu', 'notes-pane-menu'],
    ['notes-pane-menu', 'context-menu'],
    ['context-menu', 'vault-menu']
  ])('%s is closed when %s opens', (first, second) => {
    const closeFirst = vi.fn();
    openMenu(first, closeFirst);
    openMenu(second, vi.fn());
    expect(closeFirst).toHaveBeenCalledTimes(1);
  });

  it('a menu that was unregistered is not closed again', () => {
    const close = vi.fn();
    const unregister = openMenu('vault-menu', close);
    unregister();
    openMenu('editor-menu', vi.fn());
    expect(close).not.toHaveBeenCalled();
  });

  it('closeAllMenus closes every menu, or every one except the named one', () => {
    const a = vi.fn();
    const b = vi.fn();
    openMenu('a', a);
    // b registers without closing a: set up by two separate registrations
    resetMenuManager();
    openMenu('a', a);
    closeAllMenus('a');
    expect(a).not.toHaveBeenCalled();
    closeAllMenus();
    expect(a).toHaveBeenCalledTimes(1);
    openMenu('b', b);
    closeAllMenus('other');
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('tells listeners that menus were closed, with the menu that stays open', () => {
    const listener = vi.fn();
    const stop = onMenusClosed(listener);

    closeAllMenus('editor-menu');
    expect(listener).toHaveBeenCalledWith('editor-menu');

    stop();
    closeAllMenus();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('A menu opened from inside another menu keeps its parent open', () => {
  it('the vault menu stays open when the right-click menu of a vault opens', () => {
    const closeVault = vi.fn();
    const closeEditor = vi.fn();
    openMenu('vault-menu', closeVault);
    openMenu('editor-menu', closeEditor); // closes the vault menu
    expect(closeVault).toHaveBeenCalledTimes(1);

    const closeVault2 = vi.fn();
    openMenu('vault-menu', closeVault2);
    const closeChild = vi.fn();

    openMenu('vault-context-menu', closeChild, 'vault-menu');

    expect(closeVault2).not.toHaveBeenCalled();
    expect(closeChild).not.toHaveBeenCalled();
  });

  it('still closes the other menus, and the child closes when something else opens', () => {
    const closeNote = vi.fn();
    const closeChild = vi.fn();
    openMenu('note-context-menu', closeNote);
    openMenu('vault-menu', vi.fn());
    openMenu('vault-context-menu', closeChild, 'vault-menu');
    expect(closeNote).toHaveBeenCalledTimes(1);

    openMenu('editor-menu', vi.fn());
    expect(closeChild).toHaveBeenCalledTimes(1);
  });

  it('tells listeners the parent is the menu that stays open', () => {
    const listener = vi.fn();
    onMenusClosed(listener);
    openMenu('vault-context-menu', vi.fn(), 'vault-menu');
    expect(listener).toHaveBeenCalledWith('vault-menu');
  });
});

describe('useMenuBehaviour', () => {
  let listeners: Record<string, Array<(e: any) => void>> = {};
  beforeEach(() => {
    hooks.effects.length = 0;
    listeners = {};
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: any) => {
        listeners[type] = [...(listeners[type] ?? []), fn];
      },
      removeEventListener: (type: string, fn: any) => {
        listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
      },
      dispatchEvent: vi.fn(() => true)
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const run = (isOpen: boolean, onClose = vi.fn(), closeOnContextMenu = false) => {
    hooks.effects.length = 0;
    const inside = {};
    const menuRef = { current: { contains: (n: unknown) => n === inside } as any };
    useMenuBehaviour({ isOpen, onClose, menuId: 'test-menu', menuRef, closeOnContextMenu });
    const cleanup = hooks.effects[0]?.();
    return { onClose, inside, cleanup: cleanup as (() => void) | undefined };
  };
  const fire = (type: string, event: unknown) => (listeners[type] ?? []).forEach((fn) => fn(event));

  it('does nothing while closed', () => {
    const { cleanup } = run(false);
    vi.advanceTimersByTime(10);
    expect(cleanup).toBeUndefined();
    expect(listeners['click'] ?? []).toHaveLength(0);
  });

  it('closes on a click outside, not inside', () => {
    const { onClose, inside } = run(true);
    vi.advanceTimersByTime(1);

    fire('click', { target: inside });
    expect(onClose).not.toHaveBeenCalled();
    fire('click', { target: {} });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close on the click that opened it', () => {
    const { onClose } = run(true);
    fire('click', { target: {} }); // same tick as the opening click: listeners are not on yet
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape, and only Escape', () => {
    const { onClose } = run(true);
    vi.advanceTimersByTime(1);
    fire('keydown', { key: 'a' });
    expect(onClose).not.toHaveBeenCalled();
    fire('keydown', { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a right-click elsewhere closes a right-click menu only', () => {
    const plain = run(true);
    vi.advanceTimersByTime(1);
    fire('contextmenu', { target: {} });
    expect(plain.onClose).not.toHaveBeenCalled();
    plain.cleanup?.();

    const ctx = run(true, vi.fn(), true);
    vi.advanceTimersByTime(1);
    fire('contextmenu', { target: {} });
    expect(ctx.onClose).toHaveBeenCalledTimes(1);
  });

  it('opening another menu closes it', () => {
    const { onClose } = run(true);
    openMenu('other-menu', vi.fn());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('removes its listeners and unregisters when it closes', () => {
    const { onClose, cleanup } = run(true);
    vi.advanceTimersByTime(1);
    cleanup?.();

    expect(listeners['click'] ?? []).toHaveLength(0);
    expect(listeners['keydown'] ?? []).toHaveLength(0);
    openMenu('other-menu', vi.fn());
    expect(onClose).not.toHaveBeenCalled();
  });
});
