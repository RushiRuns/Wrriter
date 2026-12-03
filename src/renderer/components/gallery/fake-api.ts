import type { WrriterApi } from '../../../shared/ipc';
import {
  FAKE_BACKLINKS,
  FAKE_NOTES,
  FAKE_SEARCH,
  FAKE_SETTINGS,
  FAKE_TAGS,
  FAKE_TITLES,
  FAKE_VAULT,
  FAKE_VAULTS,
  SAMPLE_NOTE
} from './fake-data';

/**
 * A stand-in for window.wrriter, so the real components can run in a plain browser with made-up data.
 * Anything not listed here answers "done, nothing" and subscriptions do nothing. It never touches a file.
 */

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value });

function area(known: Record<string, unknown>): unknown {
  return new Proxy(known, {
    get(target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in target) return target[property];
      // onChanged, onProgress and the like give back a function that stops listening
      if (/^on[A-Z]/.test(property)) return () => () => {};
      return () => ok(undefined);
    }
  });
}

export function createFakeApi(): WrriterApi {
  const areas: Record<string, unknown> = {
    window: area({}),
    vault: area({
      list: () => ok(FAKE_VAULTS),
      getActive: () => ok(FAKE_VAULT),
      switch: () => ok(FAKE_VAULT),
      open: () => ok(FAKE_VAULT),
      create: () => ok(FAKE_VAULT)
    }),
    note: area({
      read: ({ path }: { path: string }) => ok({ path, text: SAMPLE_NOTE, modified: Date.now() }),
      save: () => ok({ written: true, modified: Date.now() }),
      list: () => ok(FAKE_NOTES)
    }),
    folder: area({ list: () => ok([]) }),
    app: area({
      getSettings: () => ok(FAKE_SETTINGS),
      saveSettings: (patch: object) => ok({ ...FAKE_SETTINGS, ...patch }),
      getHotkeyStatus: () => ok({ registered: true, accelerator: 'Ctrl+Alt+N' })
    }),
    index: area({
      getTitleList: () => ok(FAKE_TITLES),
      search: () => ok(FAKE_SEARCH),
      snippets: ({ paths }: { paths: readonly string[] }) =>
        ok(paths.map((path) => ({ path, snippet: 'a made-up <mark>match</mark> in this note' }))),
      getTags: () => ok(FAKE_TAGS.map((t) => t.tag)),
      getTagCounts: () => ok(FAKE_TAGS),
      getStatuses: () => ok(['draft', 'done']),
      getBacklinks: () => ok(FAKE_BACKLINKS)
    }),
    tag: area({ countNotes: () => ok({ count: 3 }), rename: () => ok({ affectedCount: 3 }) }),
    attachment: area({
      getInfo: () => ok({ exists: true, size: 245760, formattedSize: '240 KB', fileName: 'report.pdf', fileType: 'PDF', absolutePath: '' })
    }),
    job: area({}),
    capture: area({}),
    import: area({})
  };

  return new Proxy(areas, {
    get(target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in target) return target[property];
      if (property === 'getPathForFile') return () => '';
      return () => ok(undefined);
    }
  }) as unknown as WrriterApi;
}
