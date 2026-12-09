import { describe, it, expect } from 'vitest';
import { deleteOpenNote } from '../../src/renderer/windows/main/delete-note';
import {
  NOTE_DELETE_FAILED_EVENT,
  NOTE_DELETING_EVENT,
  type NoteDeletingDetail
} from '../../src/renderer/editor/path-events';
import { ok, err } from '../../src/shared/result';

/** An editor with the note open: it records what happens, and saves as `saved` says */
function editor(saved: boolean) {
  const target = new EventTarget();
  const events: string[] = [];
  target.addEventListener(NOTE_DELETING_EVENT, (e) => {
    (e as CustomEvent<NoteDeletingDetail>).detail.pending.push(
      new Promise((resolve) =>
        setTimeout(() => {
          events.push('saved');
          resolve(saved);
        }, 5)
      )
    );
  });
  target.addEventListener(NOTE_DELETE_FAILED_EVENT, () => events.push('kept open'));
  return { target, events };
}

describe('Deleting a note that is open in the editor', () => {
  it('12: waits for the editor to save before the note is deleted', async () => {
    const { target, events } = editor(true);

    const outcome = await deleteOpenNote(
      'a.md',
      async () => {
        events.push('deleted');
        return ok(undefined);
      },
      target
    );

    expect(events).toEqual(['saved', 'deleted']);
    expect(outcome).toEqual({ deleted: true, textSaved: true });
  });

  it('13: a delete that fails tells the editor to keep the note open', async () => {
    const { target, events } = editor(false);

    const outcome = await deleteOpenNote('a.md', async () => err({ kind: 'locked', path: 'a.md' }), target);

    expect(outcome).toMatchObject({ deleted: false, error: { kind: 'locked' } });
    expect(events).toEqual(['saved', 'kept open']);
  });

  it('13: the same when the request itself breaks', async () => {
    const { target, events } = editor(true);

    const outcome = await deleteOpenNote('a.md', () => Promise.reject(new Error('gone away')), target);

    expect(outcome).toMatchObject({ deleted: false, error: { message: 'gone away' } });
    expect(events).toContain('kept open');
  });

  it('a note that is already gone counts as deleted, and unsaved text is reported', async () => {
    const { target } = editor(false);

    const outcome = await deleteOpenNote('a.md', async () => err({ kind: 'notFound' }), target);

    expect(outcome).toEqual({ deleted: true, textSaved: false });
  });
});
