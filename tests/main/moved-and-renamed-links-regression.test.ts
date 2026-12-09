import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { VaultReader } from '../../src/main/services/vault-reader';
import { SafeWriter } from '../../src/main/services/safe-writer';
import {
  planNoteRenameLinks,
  planFolderRenameLinks,
  planNoteMoveLinks
} from '../../src/shared/domain/job-plans';

/**
 * Bug 35: moving a note or a folder broke relative links, and could rewrite a link to another file.
 * Bug 36: renames missed links written with other capitals, %20, a heading, after a stray backtick
 * in a CRLF note, or inside the renamed note itself.
 */

let root: string;
let vault: string;
let links: LinkService;
let jobs: JobService;

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-moved-'));
  vault = path.join(root, 'vault');
  await fs.promises.mkdir(vault, { recursive: true });
  await fs.promises.mkdir(path.join(root, 'appdata'), { recursive: true });
  jobs = new JobService(new JobsStore(path.join(root, 'appdata')));
  links = new LinkService({
    jobService: jobs,
    vaultReader: new VaultReader(),
    safeWriter: new SafeWriter()
  });
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
});

const write = async (rel: string, text: string) => {
  const full = path.join(vault, rel);
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(full, text, 'utf8');
};
const read = (rel: string) => fs.promises.readFile(path.join(vault, rel), 'utf8');
const becomes = (rel: string, text: string) => vi.waitFor(async () => expect(await read(rel)).toBe(text));

describe('Moving keeps relative links (bug 35)', () => {
  it('rebases every link and image of a moved note, and the links to it', async () => {
    await write('attachments/p.png', 'png');
    await write('attachments/a b.pdf', 'pdf');
    await write('Other.md', 'other');
    await write('n.md', '![p](attachments/p.png) [a b](attachments/a%20b.pdf) [o](Other.md#top) [me](n.md)');
    await write('ref.md', '[go](n.md) [web](https://x.test/n.md)');

    await links.moveNoteWithLinks('v1', vault, 'n.md', 'Work/n.md');

    expect(await read('Work/n.md')).toBe(
      '![p](../attachments/p.png) [a b](../attachments/a%20b.pdf) [o](../Other.md#top) [me](n.md)'
    );
    await becomes('ref.md', '[go](Work/n.md) [web](https://x.test/n.md)');
  });

  it('keeps the links of the notes in a folder that is moved deeper, and the links into it', async () => {
    await write('attachments/p.png', 'png');
    await write('A/m.md', 'm');
    await write('A/n.md', '![p](../attachments/p.png "pic") [m](m.md)');
    await write('ref.md', '[n](A/n.md)');
    await write('B/keep.md', 'keep');

    await links.renameFolderWithLinks('v1', vault, 'A', 'B/A');

    await becomes('B/A/n.md', '![p](../../attachments/p.png "pic") [m](m.md)');
    await becomes('ref.md', '[n](B/A/n.md)');
  });

  it('leaves a link to a folder of the same name somewhere else alone', async () => {
    await write('Alpha/N.md', 'root alpha');
    await write('Other/Alpha/N.md', 'other alpha');
    await write('Other/ref.md', '[x](Alpha/N.md) [[Alpha]]');
    await write('ref.md', '[x](Alpha/N.md) [[Alpha/N]]');

    await links.renameFolderWithLinks('v1', vault, 'Alpha', 'Beta');

    await becomes('ref.md', '[x](Beta/N.md) [[Beta/N]]');
    expect(await read('Other/ref.md')).toBe('[x](Alpha/N.md) [[Alpha]]');
  });

  it('still follows a path written from the vault root', async () => {
    await write('Alpha/p.png', 'png');
    await write('Other/ref.md', '![p](Alpha/p.png)');

    await links.renameFolderWithLinks('v1', vault, 'Alpha', 'Beta');

    await becomes('Other/ref.md', '![p](Beta/p.png)');
  });

  it('changes nothing when the same move job runs again', () => {
    const files = new Set(['attachments/p.png', 'Work/n.md']);
    const exists = (p: string) => files.has(p);
    const params = { oldNoteRelPath: 'n.md', newNoteRelPath: 'Work/n.md' };
    const once = planNoteMoveLinks('![p](attachments/p.png)', params, true, 'Work/n.md', exists);
    expect(once.newText).toBe('![p](../attachments/p.png)');
    expect(planNoteMoveLinks(once.newText, params, true, 'Work/n.md', exists).changed).toBe(false);

    const up = { oldNoteRelPath: 'A/B/n.md', newNoteRelPath: 'n.md' };
    const back = planNoteMoveLinks('![p](../../attachments/p.png)', up, true, 'n.md', exists);
    expect(back.newText).toBe('![p](attachments/p.png)');
    expect(planNoteMoveLinks(back.newText, up, true, 'n.md', exists).changed).toBe(false);

    const folder = { oldFolderRelPath: 'A', newFolderRelPath: 'B/A' };
    const deeper = planFolderRenameLinks('![p](../attachments/p.png)', folder, 'B/A/n.md', exists);
    expect(deeper.newText).toBe('![p](../../attachments/p.png)');
    expect(planFolderRenameLinks(deeper.newText, folder, 'B/A/n.md', exists).changed).toBe(false);
  });
});

describe('A rename finds every link (bug 36)', () => {
  it('follows links written with %20, a heading, or other capitals', async () => {
    await write('My Note.md', 'n');
    await write('ref.md', '[a](My%20Note.md) [b](My Note.md#sec) [c](my%20note.md) [d](./My%20Note.md)');

    await links.renameNoteWithLinks('v1', vault, 'My Note.md', 'New Name.md');
    await jobs.whenIdle();

    expect(await read('ref.md')).toBe(
      '[a](New%20Name.md) [b](New%20Name.md#sec) [c](New%20Name.md) [d](./New%20Name.md)'
    );
  });

  it('rewrites the links the renamed note has to itself', async () => {
    await write('Old.md', '[[Old#Part]] and [top](Old.md#top)');

    await links.renameNoteWithLinks('v1', vault, 'Old.md', 'New.md');
    await jobs.whenIdle();

    expect(await read('New.md')).toBe('[[New#Part]] and [top](New.md#top)');
  });

  it('matches a folder written with other capitals', async () => {
    await write('Projects/Doc.md', 'd');
    await write('ref.md', '[[projects/Doc]] [d](projects/Doc.md)');

    await links.renameFolderWithLinks('v1', vault, 'Projects', 'Work');

    await becomes('ref.md', '[[Work/Doc]] [d](Work/Doc.md)');
  });

  it('is not stopped by a stray backtick in an earlier paragraph of a CRLF note', () => {
    const params = { oldTitle: 'Old', newTitle: 'New', oldPath: 'Old', newPath: 'New' };
    const res = planNoteRenameLinks('a ` mark\r\n\r\nsee [[Old]] and `code`\r\n', params, 'ref.md');
    expect(res.newText).toBe('a ` mark\r\n\r\nsee [[New]] and `code`\r\n');
  });

  it('rewrites links that touch, and a link around an image', () => {
    const params = { oldTitle: 'Old', newTitle: 'New', oldPath: 'Old', newPath: 'New' };
    const res = planNoteRenameLinks('[[Old]][[Old]] [![i](i.png)](Old.md)', params, 'ref.md');
    expect(res.newText).toBe('[[New]][[New]] [![i](i.png)](New.md)');
  });
});
