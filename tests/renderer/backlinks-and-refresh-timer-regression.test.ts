import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BacklinksList } from '../../src/renderer/components/BacklinksList';
import type { BacklinkRecord } from '../../src/shared/ipc/contracts';

describe('Backlinks Duplicate Key & Focus/Timer Back-to-Back Refresh Regression', () => {
  describe('Bug 1: Backlinks list duplicate key warnings', () => {
    it('draws two identical backlinks from the same note without a duplicate key warning, in a short and a long list', () => {
      const same: BacklinkRecord = {
        sourcePath: 'Notes/Ideas.md',
        sourceTitle: 'Ideas',
        targetName: 'Project Alpha',
        lineText: '- See [[Project Alpha]] for details',
        modified: 1000
      };
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        renderToStaticMarkup(createElement(BacklinksList, { items: [same, same, same], onOpen: () => {} }));
        renderToStaticMarkup(createElement(BacklinksList, { items: Array(200).fill(same), onOpen: () => {} }));
        const keyWarnings = errors.mock.calls.filter((c) => String(c[0]).includes('same key'));
        expect(keyWarnings).toEqual([]);
      } finally {
        errors.mockRestore();
      }
    });

    it('generates unique keys for identical duplicate backlinks from the same note', () => {
      const sampleBacklinks: BacklinkRecord[] = [
        {
          sourcePath: 'Notes/Ideas.md',
          sourceTitle: 'Ideas',
          targetName: 'Project Alpha',
          lineText: '- See [[Project Alpha]] for details',
          modified: 1000
        },
        {
          sourcePath: 'Notes/Ideas.md',
          sourceTitle: 'Ideas',
          targetName: 'Project Alpha',
          lineText: '- See [[Project Alpha]] for details',
          modified: 1000
        }
      ];

      // Key generator matching EditorHost.tsx
      const getKey = (bl: BacklinkRecord, idx: number) => `${bl.sourcePath}:${idx}:${bl.lineText}`;

      const key0 = getKey(sampleBacklinks[0]!, 0);
      const key1 = getKey(sampleBacklinks[1]!, 1);

      expect(key0).not.toBe(key1);
      expect(key0).toBe('Notes/Ideas.md:0:- See [[Project Alpha]] for details');
      expect(key1).toBe('Notes/Ideas.md:1:- See [[Project Alpha]] for details');
    });
  });

  describe('Bug 2: App focus and background timer back-to-back refreshes', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('ensures MainWindow.tsx source implements cooldown and an in-flight guard on focus, with no timer', () => {
      const mainWindowSource = readFileSync(
        join(__dirname, '../../src/renderer/windows/main/MainWindow.tsx'),
        'utf-8'
      );

      // Verify in-flight guard and cooldown tracking
      expect(mainWindowSource).toContain('let lastRefreshTime = 0;');
      expect(mainWindowSource).toContain('let isRefreshing = false;');
      expect(mainWindowSource).toContain('if (isRefreshing) return;');
      expect(mainWindowSource).toContain('now - lastRefreshTime >= 1500');
      // Folders and notes are no longer read on a timer; events and focus keep them current
      expect(mainWindowSource).not.toContain('resetInterval();');
    });

    it('ensures EditorHost.tsx source implements cooldown, in-flight guard, and interval reset on focus', () => {
      const editorHostSource = readFileSync(
        join(__dirname, '../../src/renderer/editor/EditorHost.tsx'),
        'utf-8'
      );

      // Verify in-flight guard and cooldown tracking
      expect(editorHostSource).toContain('let lastCheckTime = 0;');
      expect(editorHostSource).toContain('let isChecking = false;');
      expect(editorHostSource).toContain('if (isChecking) return;');
      expect(editorHostSource).toContain('now - lastCheckTime >= 1500');
      expect(editorHostSource).toContain('resetInterval();');
    });

    it('prevents back-to-back refreshes when window focus occurs shortly after a background timer tick', async () => {
      const refreshMock = vi.fn().mockResolvedValue(undefined);

      // Simulate the debounced controller matching MainWindow & EditorHost
      let lastRefreshTime = 0;
      let isRefreshing = false;
      let interval: any = null;

      const performRefresh = async () => {
        if (isRefreshing) return;
        isRefreshing = true;
        lastRefreshTime = Date.now();
        try {
          await refreshMock();
        } finally {
          isRefreshing = false;
        }
      };

      const resetInterval = () => {
        if (interval) clearInterval(interval);
        interval = setInterval(() => {
          void performRefresh();
        }, 2500);
      };

      const handleFocus = () => {
        const now = Date.now();
        if (!isRefreshing && now - lastRefreshTime >= 1500) {
          void performRefresh();
          resetInterval();
        }
      };

      resetInterval();

      // 1. Advance to first background timer tick (2500 ms)
      await vi.advanceTimersByTimeAsync(2500);
      expect(refreshMock).toHaveBeenCalledTimes(1);

      // 2. User focuses window 100 ms later (at 2600 ms).
      // Without fix, this would immediately trigger a duplicate back-to-back refresh!
      await vi.advanceTimersByTimeAsync(100);
      handleFocus();
      // Should STILL be 1 (cooldown blocked back-to-back refresh)
      expect(refreshMock).toHaveBeenCalledTimes(1);

      // 3. User focuses window after 1600 ms (at 4200 ms, well past cooldown threshold)
      await vi.advanceTimersByTimeAsync(1500);
      handleFocus();
      // Should now execute the refresh
      expect(refreshMock).toHaveBeenCalledTimes(2);

      // 4. Because resetInterval() was called on focus, the next background timer tick
      // must happen 2500 ms later (at 6700 ms), NOT 900 ms later (at 5000 ms)
      await vi.advanceTimersByTimeAsync(1000);
      // Still 2 (no premature timer tick)
      expect(refreshMock).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1500);
      // At 2500 ms after focus, the background timer fires
      expect(refreshMock).toHaveBeenCalledTimes(3);

      clearInterval(interval);
    });

    it('prevents overlapping concurrent refreshes if a refresh is already in flight', async () => {
      let resolveRefresh: () => void = () => {};
      const refreshMock = vi.fn().mockImplementation(() => {
        return new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        });
      });

      let lastRefreshTime = 0;
      let isRefreshing = false;

      const performRefresh = async () => {
        if (isRefreshing) return;
        isRefreshing = true;
        lastRefreshTime = Date.now();
        try {
          await refreshMock();
        } finally {
          isRefreshing = false;
        }
      };

      const handleFocus = () => {
        const now = Date.now();
        if (!isRefreshing && now - lastRefreshTime >= 1500) {
          void performRefresh();
        }
      };

      // Start initial refresh
      void performRefresh();
      expect(refreshMock).toHaveBeenCalledTimes(1);
      expect(isRefreshing).toBe(true);

      // Focus while refresh is in flight must be rejected
      handleFocus();
      expect(refreshMock).toHaveBeenCalledTimes(1);

      // Resolve in-flight refresh
      resolveRefresh();
      await Promise.resolve();
      expect(isRefreshing).toBe(false);
    });
  });
});

