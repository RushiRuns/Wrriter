import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  getScrollParent,
  computeVirtualWindow,
  shouldAnimateReorder
} from '../../src/renderer/components/VirtualList';

describe('Note List Scroll Performance & Virtualization Regression', () => {
  it('identifies scroll parent (.notes-scroll) from nested VirtualList element', () => {
    // Construct simulated DOM hierarchy matching MainWindow.tsx
    const scrollParent = {
      className: 'notes-scroll',
      style: { overflowY: 'auto' },
      parentElement: null,
      classList: {
        contains: (cls: string) => cls === 'notes-scroll'
      }
    } as any;

    const virtualListContainer = {
      className: 'rows',
      style: { overflowY: 'auto' },
      parentElement: scrollParent
    } as any;

    const detected = getScrollParent(virtualListContainer);
    expect(detected).toBe(scrollParent);
  });

  it('restricts rendered item window to viewport height instead of rendering all notes into DOM', () => {
    const totalNotes = 1000;
    const itemHeight = 84;
    const viewportHeight = 600; // true notes pane visible height
    const scrollTop = 0;
    const overscan = 5;

    // With 1,000 notes, totalHeight is 84,000 px
    const windowAtTop = computeVirtualWindow(
      totalNotes,
      itemHeight,
      viewportHeight,
      scrollTop,
      overscan
    );

    // Virtualization must be active: totalHeight (84,000) > viewportHeight (600)
    expect(windowAtTop.isVirtual).toBe(true);
    expect(windowAtTop.startIndex).toBe(0);

    // In a 600 px viewport with 84 px items and 5 overscan: ceil(600/84) + 5 = 8 + 5 = 13 items
    const countAtTop = windowAtTop.endIndex - windowAtTop.startIndex;
    expect(countAtTop).toBeLessThanOrEqual(20);
    expect(countAtTop).toBeGreaterThan(0);
    expect(windowAtTop.offsetY).toBe(0);

    // Now scroll down by 2,520 px (30 items deep)
    const scrolledScrollTop = 2520;
    const windowScrolled = computeVirtualWindow(
      totalNotes,
      itemHeight,
      viewportHeight,
      scrolledScrollTop,
      overscan
    );

    expect(windowScrolled.isVirtual).toBe(true);
    // 2520 / 84 = 30; with 5 overscan, startIndex = 25
    expect(windowScrolled.startIndex).toBe(25);
    expect(windowScrolled.offsetY).toBe(25 * 84);

    const countScrolled = windowScrolled.endIndex - windowScrolled.startIndex;
    expect(countScrolled).toBeLessThanOrEqual(20);
    expect(countScrolled).toBeGreaterThan(0);
  });

  it('verifies VirtualList.tsx implements RAF throttling and scroll parent resolution', () => {
    const virtualListPath = join(__dirname, '../../src/renderer/components/VirtualList.tsx');
    const content = readFileSync(virtualListPath, 'utf8');

    // 1. Must export getScrollParent helper
    expect(content).toContain('export function getScrollParent');

    // 2. Must export computeVirtualWindow helper
    expect(content).toContain('export function computeVirtualWindow');

    // 3. Must implement RAF throttling to prevent scroll event flooding
    expect(content).toMatch(/rafIdRef|cancelAnimationFrame/);

    // 4. Must check scrollParent to drive relative scroll position
    expect(content).toContain('scrollParent');
  });
});

