import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getNextActiveTabAfterClose } from '../../src/renderer/editor/EditorHost';

describe('Tab Close Adjacent Selection Regression Test', () => {
  const tabs = ['tab1.md', 'tab2.md', 'tab3.md', 'tab4.md', 'tab5.md'];

  it('switches to the adjacent tab to the right when closing a middle tab (tab #2 -> tab #3, not tab #5)', () => {
    const closedIndex = 1; // tab2.md
    const remaining = tabs.filter((t) => t !== 'tab2.md'); // ['tab1.md', 'tab3.md', 'tab4.md', 'tab5.md']

    const nextActive = getNextActiveTabAfterClose(closedIndex, remaining);

    // Chrome / VS Code standard: tab3.md slides into index 1 and becomes active
    expect(nextActive).toBe('tab3.md');
    expect(nextActive).not.toBe('tab5.md');
  });

  it('switches to the adjacent tab to the right when closing the first tab (tab #1 -> tab #2)', () => {
    const closedIndex = 0; // tab1.md
    const remaining = tabs.filter((t) => t !== 'tab1.md'); // ['tab2.md', 'tab3.md', 'tab4.md', 'tab5.md']

    const nextActive = getNextActiveTabAfterClose(closedIndex, remaining);

    expect(nextActive).toBe('tab2.md');
  });

  it('switches to the adjacent tab to the left when closing the last tab (tab #5 -> tab #4)', () => {
    const closedIndex = 4; // tab5.md
    const remaining = tabs.filter((t) => t !== 'tab5.md'); // ['tab1.md', 'tab2.md', 'tab3.md', 'tab4.md']

    const nextActive = getNextActiveTabAfterClose(closedIndex, remaining);

    expect(nextActive).toBe('tab4.md');
  });

  it('returns null when the only open tab is closed', () => {
    const closedIndex = 0;
    const remaining: string[] = [];

    const nextActive = getNextActiveTabAfterClose(closedIndex, remaining);

    expect(nextActive).toBeNull();
  });

  it('verifies EditorHost.tsx handleCloseTab determines adjacent tab using closedIndex instead of hardcoded far-right tab', () => {
    const editorHostPath = join(__dirname, '../../src/renderer/editor/EditorHost.tsx');
    const source = readFileSync(editorHostPath, 'utf-8');

    // handleCloseTab must not unconditionally pick remaining[remaining.length - 1]
    const closeTabSection = source.match(/const handleCloseTab =[\s\S]*?notifyTabs\(\);/);
    expect(closeTabSection).toBeTruthy();
    expect(closeTabSection![0]).not.toContain('const next = remaining[remaining.length - 1]');
    expect(closeTabSection![0]).toContain('getNextActiveTabAfterClose');
  });
});

