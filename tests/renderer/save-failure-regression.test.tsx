import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import { TabStrip } from '../../src/renderer/components/TabStrip';
import {
  SaveRetryScheduler,
  closeBlockedNotice,
  describeSaveError,
  flushTabs,
  hasUnsavedText,
  pickSaveIndicator,
  retryDelayMs,
  saveFailureNotice,
  type SaveableTab
} from '../../src/renderer/editor/save-coordinator';
import type { AppError } from '../../src/shared/result';

describe('save failure messages', () => {
  it('names the real reason instead of always blaming another program', () => {
    const errors: AppError[] = [
      { kind: 'locked', path: 'a.md' },
      { kind: 'diskFull' },
      { kind: 'vaultUnavailable' },
      { kind: 'notFound' },
      { kind: 'outsideVault' },
      { kind: 'validation', field: 'path', reason: 'is empty' },
      { kind: 'ruleViolation', rule: 'read-only vault' },
      { kind: 'unexpected', message: 'EACCES: permission denied' }
    ];
    const reasons = errors.map(describeSaveError);

    expect(new Set(reasons).size).toBe(errors.length);
    expect(describeSaveError({ kind: 'locked', path: 'a.md' })).toContain('another program');
    expect(describeSaveError({ kind: 'diskFull' })).toContain('disk is full');
    expect(describeSaveError({ kind: 'unexpected', message: 'EACCES: permission denied' })).toBe(
      'EACCES: permission denied'
    );
    for (const reason of reasons.filter((r) => !r.includes('another program'))) {
      expect(reason).not.toContain('another program');
    }
  });

  it('tells the user the text is kept and the save keeps retrying', () => {
    const notice = saveFailureNotice('Weekly plan', 'the disk is full');
    expect(notice).toContain('Weekly plan');
    expect(notice).toContain('the disk is full');
    expect(notice).toContain('keeps retrying');
  });

  it('explains why a tab or the window did not close', () => {
    expect(closeBlockedNotice(['Weekly plan'], 'the disk is full')).toContain('"Weekly plan"');
    expect(closeBlockedNotice(['A', 'B', 'C'], 'the disk is full')).toContain('3 notes');
  });
});

describe('retry timing', () => {
  it('backs off 1 s, 2 s, 4 s ... and caps at 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
});

describe('SaveRetryScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps retrying long after the old limit of 3 attempts', () => {
    const tab = { id: 'a' };
    let attempts = 0;
    const scheduler: SaveRetryScheduler<typeof tab> = new SaveRetryScheduler((key) => {
      attempts++;
      scheduler.failed(key); // the save fails every time
    });

    scheduler.failed(tab);
    vi.advanceTimersByTime(10 * 60 * 1000);

    expect(attempts).toBeGreaterThan(10);
    expect(scheduler.isRetrying(tab)).toBe(true);
  });

  it('stops once a save works', () => {
    const tab = { id: 'a' };
    let attempts = 0;
    const scheduler: SaveRetryScheduler<typeof tab> = new SaveRetryScheduler((key) => {
      attempts++;
      if (attempts < 3) scheduler.failed(key);
      else scheduler.succeeded(key);
    });

    scheduler.failed(tab);
    vi.advanceTimersByTime(60 * 60 * 1000);

    expect(attempts).toBe(3);
    expect(scheduler.isRetrying(tab)).toBe(false);
  });

  it('retries each note on its own and cancel stops only that note', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    const ran: string[] = [];
    const scheduler = new SaveRetryScheduler<typeof a>((key) => {
      ran.push(key.id);
    });

    scheduler.failed(a);
    scheduler.failed(b);
    scheduler.cancel(a);
    vi.advanceTimersByTime(1000);

    expect(ran).toEqual(['b']);
  });

  it('cancelAll stops every pending retry', () => {
    const ran: string[] = [];
    const scheduler = new SaveRetryScheduler<{ id: string }>((key) => ran.push(key.id));
    scheduler.failed({ id: 'a' });
    scheduler.failed({ id: 'b' });
    scheduler.cancelAll();
    vi.advanceTimersByTime(60_000);
    expect(ran).toEqual([]);
  });
});

describe('saved indicator', () => {
  const clean: SaveableTab = { isDirty: false };
  const dirty: SaveableTab = { isDirty: true };
  const failed: SaveableTab = { isDirty: true, saveFailure: 'the disk is full' };

  it('shows "failed" while any note failed to save, even if another note saved fine', () => {
    expect(pickSaveIndicator([clean, failed, clean], false)).toBe('failed');
    expect(pickSaveIndicator([failed], false)).toBe('failed');
  });

  it('shows "saving" while text is unsaved or a save is writing', () => {
    expect(pickSaveIndicator([clean, dirty], false)).toBe('saving');
    expect(pickSaveIndicator([clean], true)).toBe('saving');
  });

  it('shows "saved" only when everything is on disk', () => {
    expect(pickSaveIndicator([clean, { isDirty: false, saveFailure: null }], false)).toBe('saved');
    expect(pickSaveIndicator([], false)).toBe('saved');
  });

  it('treats a note with a failure as unsaved text even if it is not marked dirty', () => {
    expect(hasUnsavedText({ isDirty: false, saveFailure: 'x' })).toBe(true);
    expect(hasUnsavedText({ isDirty: true })).toBe(true);
    expect(hasUnsavedText({ isDirty: false })).toBe(false);
  });

  it('the tab strip says "Not saved" after a failure and never "Saved"', () => {
    const html = renderToStaticMarkup(
      <TabStrip
        tabs={[]}
        activeTabPath={null}
        onSelectTab={() => {}}
        onCloseTab={() => {}}
        onNewTab={() => {}}
        savedState="failed"
      />
    );
    expect(html).toContain('Not saved');
    expect(html).not.toContain('>Saved<');
  });
});

describe('flushTabs (window close, quit, closing several tabs)', () => {
  type Tab = SaveableTab & { name: string };

  it('saves every note with unsaved text and skips clean ones', async () => {
    const tabs: Tab[] = [
      { name: 'clean', isDirty: false },
      { name: 'dirty', isDirty: true }
    ];
    const save = vi.fn(async () => true);
    const result = await flushTabs(tabs, save);

    expect(save).toHaveBeenCalledTimes(1);
    expect(result.saved.map((t) => t.name)).toEqual(['dirty']);
    expect(result.failed).toEqual([]);
  });

  it('reports notes that could not be saved so the close can be refused', async () => {
    const tabs: Tab[] = [
      { name: 'ok', isDirty: true },
      { name: 'bad', isDirty: true, saveFailure: 'the disk is full' },
      { name: 'throws', isDirty: true }
    ];
    const result = await flushTabs(tabs, async (tab) => {
      if (tab.name === 'throws') throw new Error('boom');
      return tab.name === 'ok';
    });

    expect(result.saved.map((t) => t.name)).toEqual(['ok']);
    expect(result.failed.map((t) => t.name)).toEqual(['bad', 'throws']);
  });

  it('keeps saving the other notes when one fails', async () => {
    const tabs: Tab[] = [
      { name: 'bad', isDirty: true },
      { name: 'ok', isDirty: true }
    ];
    const order: string[] = [];
    await flushTabs(tabs, async (tab) => {
      order.push(tab.name);
      return tab.name !== 'bad';
    });
    expect(order).toEqual(['bad', 'ok']);
  });
});

describe('EditorHost wiring', () => {
  // EditorHost needs a live TipTap editor, so the contract is checked on its source
  const source = readFileSync(join(__dirname, '../../src/renderer/editor/EditorHost.tsx'), 'utf8');

  it('no longer blames another program for every failure or gives up after 3 tries', () => {
    expect(source).not.toContain('another program is holding this file');
    expect(source).not.toContain('retryCount < 3');
  });

  it('only marks a note saved through markSaved, which keeps text typed during the save', () => {
    expect(source).toContain('versionSaved');
    expect(source).not.toMatch(/tab\.isDirty = false;\s*setIsSaving\(false\)/);
  });

  it('closing a tab, other tabs or tabs to the right waits for the save and keeps unsaved tabs', () => {
    expect(source).toMatch(/const saved = await saveTabSession\(tab\);\s*if \(!saved\)/);
    expect(source.match(/closeBlockedNotice\(/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('window close is held back until every note is saved', () => {
    expect(source).toMatch(/event\.preventDefault\(\);\s*event\.returnValue = ''/);
    expect(source).toContain('flushOpenTabsRef.current()');
  });

  it('the tab strip gets the failed state', () => {
    expect(source).toContain("saveFailed ? 'failed'");
  });
});
