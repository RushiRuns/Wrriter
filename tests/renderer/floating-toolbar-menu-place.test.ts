import { describe, it, expect } from 'vitest';
import { opensAbove } from '../../src/renderer/components/FloatingToolbar';

describe('where a menu of the floating toolbar opens', () => {
  it('opens below while there is room', () => {
    expect(opensAbove(200, { top: 100, bottom: 130 }, 800)).toBe(false);
  });

  it('opens above when it would leave the window', () => {
    expect(opensAbove(300, { top: 600, bottom: 630 }, 800)).toBe(true);
  });

  it('stays below when there is no room above either', () => {
    expect(opensAbove(500, { top: 300, bottom: 330 }, 600)).toBe(false);
  });
});
