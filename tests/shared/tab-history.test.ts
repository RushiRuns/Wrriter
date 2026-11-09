import { describe, it, expect } from 'vitest';
import {
  MAX_TAB_HISTORY_ENTRIES,
  sanitizeTabHistories,
  serializeTabHistories
} from '../../src/shared/domain/tab-history';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';

/**
 * Back and forward history is saved with the open tabs so it comes back after a restart.
 * The saved data is only paths and a position, and anything broken in it is dropped quietly.
 */

describe('sanitizeTabHistories', () => {
  const open = ['b.md', 'x.md'];

  it('keeps a good history for an open tab', () => {
    const result = sanitizeTabHistories({ 'b.md': { stack: ['a.md', 'b.md', 'c.md'], index: 1 } }, open);

    expect(result.get('b.md')).toEqual({ stack: ['a.md', 'b.md', 'c.md'], index: 1 });
  });

  it('drops the history of a tab that is not open', () => {
    const result = sanitizeTabHistories({ 'closed.md': { stack: ['closed.md'], index: 0 } }, open);

    expect(result.size).toBe(0);
  });

  it('drops a history whose position is not the note the tab shows', () => {
    const result = sanitizeTabHistories({ 'b.md': { stack: ['a.md', 'b.md'], index: 0 } }, open);

    expect(result.size).toBe(0);
  });

  it('drops broken entries and keeps the good ones next to them', () => {
    const result = sanitizeTabHistories(
      {
        'b.md': { stack: ['b.md', 7], index: 0 },
        'x.md': { stack: ['x.md'], index: 0 }
      },
      open
    );

    expect(Array.from(result.keys())).toEqual(['x.md']);
  });

  it.each([
    ['null', null],
    ['a string', 'text'],
    ['an array', []],
    ['a number', 5],
    ['undefined', undefined]
  ])('gives an empty result for %s', (_name, raw) => {
    expect(sanitizeTabHistories(raw, open).size).toBe(0);
  });

  it.each([
    ['a fractional position', { stack: ['b.md'], index: 0.5 }],
    ['a negative position', { stack: ['b.md'], index: -1 }],
    ['a position past the end', { stack: ['b.md'], index: 3 }],
    ['no stack', { index: 0 }],
    ['an empty stack', { stack: [], index: 0 }]
  ])('drops an entry with %s', (_name, entry) => {
    expect(sanitizeTabHistories({ 'b.md': entry }, open).size).toBe(0);
  });

  it('cuts a long history to the limit, dropping the oldest entries and keeping the position', () => {
    const stack = Array.from({ length: MAX_TAB_HISTORY_ENTRIES + 20 }, (_v, i) => `n${i}.md`);
    const index = stack.length - 1;
    const result = sanitizeTabHistories({ [`n${index}.md`]: { stack, index } }, [`n${index}.md`]);

    const kept = result.get(`n${index}.md`);
    expect(kept?.stack.length).toBe(MAX_TAB_HISTORY_ENTRIES);
    expect(kept?.stack[kept.index]).toBe(`n${index}.md`);
    expect(kept?.stack[0]).toBe('n20.md');
  });

  it('cuts the forward entries when the position is near the start of a long history', () => {
    const stack = Array.from({ length: MAX_TAB_HISTORY_ENTRIES + 20 }, (_v, i) => `n${i}.md`);
    const result = sanitizeTabHistories({ 'n0.md': { stack, index: 0 } }, ['n0.md']);

    const kept = result.get('n0.md');
    expect(kept?.stack.length).toBe(MAX_TAB_HISTORY_ENTRIES);
    expect(kept?.index).toBe(0);
    expect(kept?.stack[0]).toBe('n0.md');
  });
});

describe('serializeTabHistories', () => {
  it('writes only the histories of open tabs, as plain data', () => {
    const histories = new Map([
      ['b.md', { stack: ['a.md', 'b.md'], index: 1 }],
      ['gone.md', { stack: ['gone.md'], index: 0 }]
    ]);

    expect(serializeTabHistories(histories, ['b.md'])).toEqual({
      'b.md': { stack: ['a.md', 'b.md'], index: 1 }
    });
  });

  it('round-trips through sanitize', () => {
    const histories = new Map([
      ['b.md', { stack: ['a.md', 'b.md', 'c.md'], index: 1 }],
      ['x.md', { stack: ['x.md'], index: 0 }]
    ]);
    const open = ['b.md', 'x.md'];

    const saved = JSON.parse(JSON.stringify(serializeTabHistories(histories, open)));

    expect(sanitizeTabHistories(saved, open)).toEqual(histories);
  });
});

describe('window.setOpenTabs validator', () => {
  const validate = IPC_VALIDATORS['window.setOpenTabs'];

  it('accepts and keeps good histories', () => {
    const res = validate({
      openTabs: ['b.md'],
      activeTabPath: 'b.md',
      tabHistories: { 'b.md': { stack: ['a.md', 'b.md'], index: 1 } }
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.tabHistories).toEqual({ 'b.md': { stack: ['a.md', 'b.md'], index: 1 } });
    }
  });

  it('still accepts the old shape with no histories', () => {
    const res = validate({ openTabs: ['b.md'], activeTabPath: 'b.md' });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.tabHistories).toBeUndefined();
  });

  it('drops broken histories instead of failing the request', () => {
    const res = validate({
      openTabs: ['b.md'],
      activeTabPath: 'b.md',
      tabHistories: { 'b.md': { stack: 'nope', index: 'x' }, 'closed.md': { stack: ['closed.md'], index: 0 } }
    });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.tabHistories).toEqual({});
  });
});
