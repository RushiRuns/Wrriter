import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { shouldAnimateReorder } from '../../src/renderer/components/VirtualList';

describe('Smooth Note List Animation Regression (FLIP Glide No-Op & Snapping)', () => {
  it('verifies VirtualList uses useLayoutEffect instead of useEffect for FLIP glide to prevent visual snapping/teleportation before paint', () => {
    const virtualListPath = join(__dirname, '../../src/renderer/components/VirtualList.tsx');
    const content = readFileSync(virtualListPath, 'utf8');

    // FLIP glide must execute synchronously before browser paint via useLayoutEffect or useIsomorphicLayoutEffect
    // Using useEffect causes the browser to paint new DOM positions first (teleport/snap) before flipGlide can invert
    const hasLayoutEffectImport = /import\s*React,\s*\{[^}]*useLayoutEffect[^}]*\}\s*from\s*['"]react['"]/.test(content);
    expect(hasLayoutEffectImport).toBe(true);

    // The glide effect hook must be useLayoutEffect or useIsomorphicLayoutEffect, not plain useEffect
    const hasGlideLayoutEffect =
      /use(?:Isomorphic)?LayoutEffect\s*\(\s*\(\)\s*=>\s*\{[\s\S]*?enableGlideAnimation/.test(content);
    expect(hasGlideLayoutEffect).toBe(true);
  });

  it('verifies MainWindow uses a stable getKey function reference for VirtualList to prevent intermediate render desynchronization', () => {
    const mainWindowPath = join(__dirname, '../../src/renderer/windows/main/MainWindow.tsx');
    const content = readFileSync(mainWindowPath, 'utf8');

    // Inline arrow functions getKey={(n) => n.path} create a new function reference every render,
    // which triggers VirtualList effect prematurely on setSortBy before new notes arrive from IPC.
    // MainWindow must define a stable getKey (e.g. getNoteItemKey or getNotePathKey).
    expect(content).toMatch(/const\s+(?:getNoteItemKey|getNotePathKey)\s*=\s*(?:\([^)]*\)|useCallback)/);
    expect(content).not.toContain('getKey={(n) => n.path}');
  });

  it('verifies shouldAnimateReorder accurately detects key reordering across simulated sort and manual moves', () => {
    const originalKeys = ['path/a.md', 'path/b.md', 'path/c.md'];
    const sortedKeys = ['path/c.md', 'path/b.md', 'path/a.md'];
    const movedKeys = ['path/b.md', 'path/a.md', 'path/c.md'];
    const unchangedKeys = ['path/a.md', 'path/b.md', 'path/c.md'];

    // True reorders must return true
    expect(shouldAnimateReorder(originalKeys, sortedKeys)).toBe(true);
    expect(shouldAnimateReorder(originalKeys, movedKeys)).toBe(true);

    // Unchanged ordering (e.g. intermediate render or selection change) must return false
    expect(shouldAnimateReorder(originalKeys, unchangedKeys)).toBe(false);
  });
});

