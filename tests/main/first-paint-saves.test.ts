import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AppDataStore } from '../../src/main/store/app-data-store';

/** The note list saves its first page close to when the sidebar saves its place */

describe('saves of the first-paint state', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-first-paint-'));
  });

  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  const state = (folder: string, previews = 1) => ({
    openTabs: [],
    activeTabPath: null,
    // A long older state takes longer to write than the short newer one
    firstPageNotes: Array.from({ length: previews }, (_, i) => ({ path: `${i}.md`, title: `${i}`, preview: 'x'.repeat(2000), modified: i })),
    place: { tile: 'notes' as const, folder, tag: null }
  });

  it('keeps the last one asked for, and reads wait for it', async () => {
    const store = new AppDataStore(dir);
    for (let round = 0; round < 10; round++) {
      void store.saveFirstPaintState('v1', state('Old', 500));
      void store.saveFirstPaintState('v1', state(`New ${round}`));

      expect((await store.getFirstPaintState('v1'))?.place?.folder).toBe(`New ${round}`);
    }
  });
});
