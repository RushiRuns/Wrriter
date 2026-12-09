import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteService } from '../../src/main/services/note-service';
import { VaultReader } from '../../src/main/services/vault-reader';
import {
  createNoteForLink,
  missingNoteFor,
  openOrCreateLinkedFile,
  type LinkNoteFiles
} from '../../src/renderer/windows/main/follow-link';
import { resolveLink, resolveMarkdownLink } from '../../src/shared/domain/links';
import { wikilinkTargetFor, parseWikilinkContent } from '../../src/shared/domain/wikilinks';

// Against the real note service and a real folder, so "never written over" means on disk
describe('4: making the note for a link never writes over a note', () => {
  let vault: string;
  let files: LinkNoteFiles;
  const abs = (rel: string) => path.join(vault, rel);
  const read = (rel: string) => fs.readFileSync(abs(rel), 'utf8');
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), text);
  };
  const click = (target: string, source = 'Home.md') => {
    const { folder, title } = missingNoteFor(target, source);
    return createNoteForLink(folder, title, files);
  };

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-follow-'));
    const notes = new NoteService();
    const reader = new VaultReader();
    files = {
      read: (rel) => reader.read(vault, rel),
      save: (rel, text, expected) => notes.saveNote(vault, rel, text, expected)
    };
  });

  afterEach(() => {
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('a name that loses characters gets a number beside the note already there', async () => {
    write('Meeting.md', 'minutes\n');

    const made = await click('Meeting?');

    expect(made).toEqual({ ok: true, path: 'Meeting 2.md' });
    expect(read('Meeting.md')).toBe('minutes\n');
    expect(read('Meeting 2.md')).toBe('# Meeting?\n\n');
    // The link now finds it, and a second click makes nothing more
    expect(resolveLink('Meeting?', 'Home.md', [{ path: 'Meeting 2.md', title: 'Meeting?', modified: 1 }]).path).toBe('Meeting 2.md');
    expect(await click('Meeting?')).toEqual({ ok: true, path: 'Meeting 2.md' });
    expect(fs.readdirSync(vault).sort()).toEqual(['Meeting 2.md', 'Meeting.md']);
  });

  it('a [[Folder/Note]] link makes the note in that folder, and a second click only opens it', async () => {
    const first = await click('Work/Plan', 'Deep/Down/Source.md');
    expect(first).toEqual({ ok: true, path: 'Work/Plan.md' });
    expect(read('Work/Plan.md')).toBe('# Plan\n\n');
    expect(resolveLink('Work/Plan', 'Home.md', [{ path: 'Work/Plan.md', modified: 1 }]).resolved).toBe(true);

    write('Work/Plan.md', '# Plan\n\ntyped since\n');
    expect(await click('Work/Plan')).toEqual(first);
    expect(read('Work/Plan.md')).toBe('# Plan\n\ntyped since\n');
  });

  it('a file the list does not know about yet is opened, not replaced', async () => {
    write('Notes/Idea.md', 'already written\n');

    expect(await click('idea', 'Notes/Source.md')).toEqual({ ok: true, path: 'Notes/idea.md' });
    expect(await openOrCreateLinkedFile('Notes/Idea.md', 'Idea', files)).toEqual({ ok: true, path: 'Notes/Idea.md' });
    expect(read('Notes/Idea.md')).toBe('already written\n');
  });

  it('a markdown link makes its own file, once', async () => {
    const made = await openOrCreateLinkedFile('Work/New.md', 'New', files);

    expect(made).toEqual({ ok: true, path: 'Work/New.md' });
    expect(read('Work/New.md')).toBe('# New\n\n');
  });

  it('a file that cannot be read is left alone', async () => {
    const made = await openOrCreateLinkedFile('Held.md', 'Held', {
      read: async () => ({ ok: false, error: { kind: 'locked', path: 'Held.md' } }),
      save: () => {
        throw new Error('must not write');
      }
    });

    expect(made).toMatchObject({ ok: false, error: { kind: 'locked' } });
  });
});

describe('Copy wikilink names the file, so the link finds the note', () => {
  it('uses the file name, and the folder when the name is not the only one', () => {
    expect(wikilinkTargetFor('Work/Plan.md', ['Work/Plan.md', 'Other.md'])).toBe('Plan');
    expect(wikilinkTargetFor('Work/Plan.md', ['Work/Plan.md', 'Home/plan.md'])).toBe('Work/Plan');
  });

  it('gives no link for a name a link would read as something else', () => {
    expect(parseWikilinkContent('C# tips')?.target).toBe('C');
    expect(wikilinkTargetFor('C# tips.md', ['C# tips.md'])).toBeNull();
    expect(wikilinkTargetFor('List [old].md', [])).toBeNull();
  });
});

describe('26: why a backlink is opened by its path', () => {
  it('its vault path read as a link from a note in that folder points somewhere else', () => {
    const asLink = resolveMarkdownLink('Work/Ref.md', 'Work/Target.md', [{ path: 'Work/Ref.md', modified: 1 }]);

    expect(asLink).toMatchObject({ resolved: false, path: 'Work/Work/Ref.md' });
  });
});
