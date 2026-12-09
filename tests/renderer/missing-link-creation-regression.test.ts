import { describe, it, expect } from 'vitest';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';
import { resolveLink } from '../../src/shared/domain/links';
import { createNoteForLink, missingNoteFor } from '../../src/renderer/windows/main/follow-link';
import { err, ok } from '../../src/shared/result';

describe('Missing Link Note Creation Regression Test', () => {
  it('rejects saveNote IPC payload when using content property instead of text', () => {
    // Demonstrating the bug: passing 'content' fails IPC validation
    const buggyPayload = {
      path: 'New Page.md',
      content: '# New Page\n\n'
    };

    const validationResult = IPC_VALIDATORS['note.save'](buggyPayload);
    expect(validationResult.ok).toBe(false);
    if (!validationResult.ok) {
      expect(validationResult.error.kind).toBe('validation');
      expect((validationResult.error as any).field).toBe('text');
    }
  });

  it('accepts saveNote IPC payload when using text property', () => {
    // Demonstrating the fix: passing 'text' passes IPC validation
    const fixedPayload = {
      path: 'New Page.md',
      text: '# New Page\n\n'
    };

    const validationResult = IPC_VALIDATORS['note.save'](fixedPayload);
    expect(validationResult.ok).toBe(true);
    if (validationResult.ok) {
      expect(validationResult.value.path).toBe('New Page.md');
      expect(validationResult.value.text).toBe('# New Page\n\n');
    }
  });

  it('creates the note with a request the main process accepts, with the heading as its title', async () => {
    const resolved = resolveLink('New Page', 'Notes/Current.md', []);
    expect(resolved.isMissing).toBe(true);
    let sent: unknown;

    const { folder, title } = missingNoteFor(resolved.targetName, 'Notes/Current.md');
    const made = await createNoteForLink(folder, title, {
      read: async () => err({ kind: 'notFound' }),
      save: async (path, text, expected) => {
        sent = { path, text, expected };
        return ok({});
      }
    });

    expect(made).toEqual({ ok: true, path: 'Notes/New Page.md' });
    const accepted = IPC_VALIDATORS['note.save'](sent);
    expect(accepted.ok && accepted.value).toEqual({ path: 'Notes/New Page.md', text: '# New Page\n\n', expected: '' });
  });
});
