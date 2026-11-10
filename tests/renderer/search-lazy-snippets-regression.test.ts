import { describe, it, expect, vi } from 'vitest';
import { loadSnippetsForRange, type SnippetsApi } from '../../src/renderer/components/SearchView';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';
import { TagService } from '../../src/main/services/tag-service';
import { ok, err } from '../../src/shared/result';
import type { IndexSearchResultItem } from '../../src/shared/ipc/contracts';

/**
 * Regression tests for "Search snippets are built by SQL for all returned rows, not only for rows on
 * screen" (the window side), the new request, and the tag list reading every note from disk when the
 * index has no tags.
 */

const row = (n: number, snippet = ''): IndexSearchResultItem => ({
  path: `N${n}.md`,
  title: `N${n}`,
  folder: '',
  mtime_ms: n,
  preview: 'p',
  snippet,
  rank: 0
});
const rows = (count: number) => Array.from({ length: count }, (_, i) => row(i));

describe('The window asks for snippets of the rows on screen', () => {
  const answer = (paths: string[]) => paths.map((path) => ({ path, snippet: `<mark>${path}</mark>` }));

  it('asks for the rows in range, and only those', async () => {
    const api = vi.fn<SnippetsApi>(async ({ paths }) => ({ ok: true, value: answer(paths) }));
    const arrived = await loadSnippetsForRange({
      query: 'moon',
      results: rows(100),
      start: 10,
      end: 25,
      alreadyAsked: new Set(),
      api,
      isCurrent: () => true
    });

    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]![0].paths).toEqual(Array.from({ length: 15 }, (_, i) => `N${10 + i}.md`));
    expect(arrived.size).toBe(15);
    expect(arrived.get('N12.md')).toContain('N12.md');
  });

  it('asks for a row once, also when it scrolls out of view and back', async () => {
    const api = vi.fn<SnippetsApi>(async ({ paths }) => ({ ok: true, value: answer(paths) }));
    const asked = new Set<string>();
    const base = { query: 'moon', results: rows(100), alreadyAsked: asked, api, isCurrent: () => true };

    await loadSnippetsForRange({ ...base, start: 0, end: 10 });
    await loadSnippetsForRange({ ...base, start: 5, end: 15 }); // 5 to 9 were asked for
    await loadSnippetsForRange({ ...base, start: 0, end: 10 });

    expect(api.mock.calls.map((c) => c[0].paths.length)).toEqual([10, 5]);
  });

  it('skips rows that already have a snippet, and asks for nothing when no row needs one', async () => {
    const api = vi.fn<SnippetsApi>(async ({ paths }) => ({ ok: true, value: answer(paths) }));
    const results = [row(0, 'has one'), row(1, 'has one too')];
    const arrived = await loadSnippetsForRange({
      query: 'moon', results, start: 0, end: 2, alreadyAsked: new Set(), api, isCurrent: () => true
    });
    expect(api).not.toHaveBeenCalled();
    expect(arrived.size).toBe(0);
  });

  it('throws the answer away when the search changed meanwhile', async () => {
    const api: SnippetsApi = async ({ paths }) => ({ ok: true, value: answer(paths) });
    const arrived = await loadSnippetsForRange({
      query: 'moon', results: rows(5), start: 0, end: 5, alreadyAsked: new Set(), api, isCurrent: () => false
    });
    expect(arrived.size).toBe(0);
  });

  it('asks for nothing when the query has no words, and survives a failed request', async () => {
    const api = vi.fn<SnippetsApi>(async () => {
      throw new Error('worker gone');
    });
    const none = await loadSnippetsForRange({
      query: '  ', results: rows(5), start: 0, end: 5, alreadyAsked: new Set(), api, isCurrent: () => true
    });
    expect(none.size).toBe(0);
    expect(api).not.toHaveBeenCalled();

    const failed = await loadSnippetsForRange({
      query: 'moon', results: rows(5), start: 0, end: 5, alreadyAsked: new Set(), api, isCurrent: () => true
    });
    expect(failed.size).toBe(0);
  });

  it('the list reports which rows are drawn', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const source = readFileSync(join(__dirname, '../../src/renderer/components/VirtualList.tsx'), 'utf-8');
    expect(source).toContain('onVisibleRangeChange');
    const view = readFileSync(join(__dirname, '../../src/renderer/components/SearchView.tsx'), 'utf-8');
    expect(view).toContain('onVisibleRangeChange={handleVisibleRangeChange}');
  });
});

describe('The snippets request', () => {
  const validate = IPC_VALIDATORS['index.snippets'];

  it('accepts a query and up to 200 paths', () => {
    const res = validate({ query: 'moon', paths: ['A.md', 'B/C.md'] });
    expect(res.ok).toBe(true);
    expect(validate({ query: 'moon', paths: Array.from({ length: 200 }, (_, i) => `${i}.md`) }).ok).toBe(true);
  });

  it('refuses anything else', () => {
    expect(validate({ query: 'moon', paths: Array.from({ length: 201 }, (_, i) => `${i}.md`) }).ok).toBe(false);
    expect(validate({ query: 'moon', paths: [1, 2] }).ok).toBe(false);
    expect(validate({ query: 'moon' }).ok).toBe(false);
    expect(validate({ paths: [] }).ok).toBe(false);
    expect(validate('x').ok).toBe(false);
  });
});

describe('The Tags list does not read every note from disk when the index has an answer', () => {
  const makeService = (indexAnswer: unknown) => {
    const listNotes = vi.fn(async () => ok([{ path: 'A.md', modified: 1 }]));
    const read = vi.fn(async () => ok({ text: '---\ntags: [work, work/a]\n---\n# A\n' }));
    const service = new TagService({
      jobService: { registerHandler: vi.fn() } as any,
      indexClient: { getTagCounts: vi.fn(async () => indexAnswer) } as any,
      vaultReader: { listNotes, read } as any
    });
    return { service, listNotes, read };
  };

  it('an index with no tags gives no tags, without a scan of the vault', async () => {
    const { service, listNotes, read } = makeService(ok([]));
    const res = await service.getTagsWithCounts('C:/vault');
    expect(res).toEqual(ok([]));
    expect(listNotes).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('an index with tags is used as it is', async () => {
    const answer = ok([{ tag: 'work', count: 1, total: 2 }]);
    const { service, listNotes } = makeService(answer);
    expect(await service.getTagsWithCounts('C:/vault')).toBe(answer);
    expect(listNotes).not.toHaveBeenCalled();
  });

  it('reads the notes only when the index cannot answer, and counts the same way', async () => {
    const { service, listNotes } = makeService(err({ kind: 'unexpected', message: 'no index' }));
    const res = await service.getTagsWithCounts('C:/vault');
    expect(listNotes).toHaveBeenCalledTimes(1);
    expect(res.ok && res.value).toEqual([
      { tag: 'work', count: 1, total: 1 },
      { tag: 'work/a', count: 1, total: 1 }
    ]);
  });
});
