import { describe, it, expect, vi } from 'vitest';

// The rows are called as plain functions here: the menu's context and hooks are replaced so a click
// can be run without a browser. Nothing else of React is changed.
const ctx = vi.hoisted(() => ({ onClose: null as unknown as () => void }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useContext: () => ({ onClose: ctx.onClose }),
    useRef: (initial: unknown) => ({ current: initial }),
    useEffect: () => {},
    useState: (initial: unknown) => [initial, vi.fn()]
  };
});

import { MenuItem } from '../../src/renderer/components/menu/Menu';

/** A choice closes the menu, then runs. A disabled row does neither. A setting keeps the menu open. */

const click = (props: Parameters<typeof MenuItem>[0]) => {
  const li: any = (MenuItem as any)(props);
  li.props.onClick();
};

describe('A choice in a menu', () => {
  it('closes the menu and then runs the choice', () => {
    const order: string[] = [];
    ctx.onClose = () => order.push('close');

    click({ label: 'Duplicate', onSelect: () => order.push('select') });

    expect(order).toEqual(['close', 'select']);
  });

  it('does nothing on a disabled row', () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    ctx.onClose = onClose;

    click({ label: 'Pop out', isDisabled: true, onSelect });

    expect(onClose).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the menu open for a setting that is switched on or off', () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    ctx.onClose = onClose;

    click({ label: 'Show dates', checked: true, keepOpen: true, onSelect });

    expect(onClose).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
