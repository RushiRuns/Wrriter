import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExternalNotes } from '../../src/main/services/external-notes';
import { isExternalNotePath } from '../../src/shared/domain/external-note';

/** A markdown file outside every vault, opened with Wrriter: shown as a temporary tab and saved back to where it is */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-external-'));
const file = path.join(root, 'loose.md');
const picture = path.join(root, 'picture.png');

beforeAll(() => {
  fs.writeFileSync(file, '# loose\n\nfirst\n');
  fs.writeFileSync(picture, 'not markdown');
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('ExternalNotes', () => {
  it('gives a stand-in path that is never the path of a note in a vault, the same one each time', async () => {
    const external = new ExternalNotes();
    const first = await external.register(file);
    const again = await external.register(file.toUpperCase().replace(/LOOSE\.MD$/, 'loose.md'));
    expect(first.ok && again.ok).toBe(true);
    if (!first.ok || !again.ok) return;
    expect(isExternalNotePath(first.value)).toBe(true);
    expect(first.value.endsWith('/loose.md')).toBe(true);
    // The window is never given the file's real path
    expect(first.value).not.toContain(root);
    if (process.platform === 'win32') expect(again.value).toBe(first.value);
  });

  it('reads the file and saves what is typed back to the same file', async () => {
    const external = new ExternalNotes();
    const standIn = await external.register(file);
    if (!standIn.ok) throw new Error('not registered');
    const read = await external.read(standIn.value);
    expect(read.ok && read.value.text).toBe('# loose\n\nfirst\n');

    const saved = await external.save(standIn.value, '# loose\n\nsecond\n', '# loose\n\nfirst\n');
    expect(saved.ok).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('# loose\n\nsecond\n');
    // No temporary file is left beside it, and nothing else is made
    expect(fs.readdirSync(root).sort()).toEqual(['loose.md', 'picture.png']);
  });

  it('does not overwrite a file another program changed since it was read', async () => {
    const external = new ExternalNotes();
    const standIn = await external.register(file);
    if (!standIn.ok) throw new Error('not registered');
    fs.writeFileSync(file, '# loose\n\nchanged elsewhere\n');
    const saved = await external.save(standIn.value, '# loose\n\nmine\n', '# loose\n\nsecond\n');
    expect(saved.ok && saved.value.outsideText).toBe('# loose\n\nchanged elsewhere\n');
    expect(fs.readFileSync(file, 'utf8')).toBe('# loose\n\nchanged elsewhere\n');
  });

  it('refuses a file that is not markdown, a missing file, and any path it was not given', async () => {
    const external = new ExternalNotes();
    expect((await external.register(picture)).ok).toBe(false);
    expect((await external.register(path.join(root, 'gone.md'))).ok).toBe(false);
    // The window cannot ask for a file it was not handed
    expect((await external.read('external:99/loose.md')).ok).toBe(false);
    expect((await external.save('external:99/loose.md', 'x')).ok).toBe(false);
    expect((await external.read(file)).ok).toBe(false);
    expect(external.has('external:99/loose.md')).toBe(false);
  });
});
