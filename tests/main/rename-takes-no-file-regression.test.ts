import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { SafeWriter } from '../../src/main/services/safe-writer';

/** A rename or move never replaces a file, also now that it does not block while it happens */

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function vault(files: Record<string, string>) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-rename-'));
  const data = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-rename-data-'));
  made.push(root, data);
  for (const [name, text] of Object.entries(files)) await fs.promises.writeFile(path.join(root, name), text);
  const safeWriter = new SafeWriter();
  const links = new LinkService({ jobService: new JobService(new JobsStore(data, safeWriter)), safeWriter });
  const read = () =>
    Object.fromEntries(
      fs
        .readdirSync(root)
        .filter((name) => name.endsWith('.md'))
        .map((name) => [name, fs.readFileSync(path.join(root, name), 'utf8')])
    );
  return { root, links, read };
}

describe('Renaming a note', () => {
  it('keeps both notes when two are renamed to one name at once', async () => {
    const v = await vault({ 'a.md': 'first', 'b.md': 'second' });
    const results = await Promise.all([
      v.links.renameNoteWithLinks('v', v.root, 'a.md', 'same.md'),
      v.links.renameNoteWithLinks('v', v.root, 'b.md', 'same.md')
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(Object.keys(v.read()).sort()).toEqual(['same 2.md', 'same.md']);
    expect(Object.values(v.read()).sort()).toEqual(['first', 'second']);
  });

  it('changes only the case of a name', async () => {
    const v = await vault({ 'a.md': 'first' });
    expect((await v.links.renameNoteWithLinks('v', v.root, 'a.md', 'A.md')).ok).toBe(true);
    expect(v.read()).toEqual({ 'A.md': 'first' });
  });
});
