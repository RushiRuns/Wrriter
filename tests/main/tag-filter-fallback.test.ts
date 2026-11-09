import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteService } from '../../src/main/services/note-service';
import { ok } from '../../src/shared/result';

/**
 * Regression test for "Selecting a parent tag lists every note in the vault" (disk fallback).
 *
 * When the index returned nothing for a tag, the note list fell back to scanning the disk, and
 * that scan ignored the tag filter, so every note in the vault was listed.
 */

describe('The disk fallback respects the tag filter', () => {
  let vault: string;

  beforeEach(async () => {
    vault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-tagfilter-'));
    const write = (rel: string, text: string) => fs.promises.writeFile(path.join(vault, rel), text, 'utf8');
    await write('child.md', '---\ntags: [project/x]\n---\n# Child\nbody');
    await write('exact.md', '---\ntags: [project]\n---\n# Exact\nbody');
    await write('other.md', '---\ntags: [personal]\n---\n# Other\nbody');
    await write('lookalike.md', '---\ntags: [projectile]\n---\n# Lookalike\nbody');
    await write('untagged.md', '# Untagged\nbody');
  });

  afterEach(async () => {
    await fs.promises.rm(vault, { recursive: true, force: true }).catch(() => {});
  });

  const emptyIndex = { getNotes: async () => ok([]) } as any;
  const titles = (res: any) => (res.ok ? res.value.map((n: any) => n.title).sort() : res);

  it('lists only notes tagged with the parent tag or its children, not the whole vault', async () => {
    const service = new NoteService({ indexClient: emptyIndex });

    const res = await service.listNotes(vault, { tag: 'project' });

    expect(titles(res)).toEqual(['child', 'exact']);
  });

  it('matches a child tag exactly and ignores capital letters', async () => {
    const service = new NoteService({ indexClient: emptyIndex });

    expect(titles(await service.listNotes(vault, { tag: 'project/x' }))).toEqual(['child']);
    expect(titles(await service.listNotes(vault, { tag: 'PROJECT' }))).toEqual(['child', 'exact']);
  });

  it('returns nothing for a tag that no note has, instead of every note', async () => {
    const service = new NoteService({ indexClient: emptyIndex });

    expect(titles(await service.listNotes(vault, { tag: 'nothing-here' }))).toEqual([]);
  });

  it('also filters when there is no index at all', async () => {
    const service = new NoteService({});

    expect(titles(await service.listNotes(vault, { tag: 'project' }))).toEqual(['child', 'exact']);
  });

  it('still lists every note when no tag is chosen', async () => {
    const service = new NoteService({ indexClient: emptyIndex });

    const res = await service.listNotes(vault, {});

    expect(titles(res)).toEqual(['child', 'exact', 'lookalike', 'other', 'untagged']);
  });
});
