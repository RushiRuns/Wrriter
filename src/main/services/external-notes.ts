import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { externalNotePath, isExternalNotePath } from '../../shared/domain/external-note';
import { NoteService } from './note-service';
import type { NoteContent as VaultNoteContent } from './vault-reader';
import type { WriteOutcome } from './safe-writer';

interface ExternalFile {
  readonly dir: string;
  readonly name: string;
}

/**
 * Markdown files outside every vault that the user opened with "Open with Wrriter".
 *
 * Only a file the user chose in File Explorer is ever registered, and only a .md file; the window
 * can read and save those files, by the stand-in path it was given, and nothing else outside a
 * vault. The files are read and saved like a note (the same line endings, the same safe write),
 * but never indexed: they are not part of any vault.
 */
export class ExternalNotes {
  private readonly byFile = new Map<string, string>();
  private readonly byStandIn = new Map<string, ExternalFile>();
  private nextId = 1;

  constructor(private readonly notes: NoteService = new NoteService()) {}

  /** The stand-in path for a file; the same one each time the same file is opened */
  async register(file: string): Promise<Result<string>> {
    const resolved = path.resolve(file);
    if (!/\.md$/i.test(resolved)) {
      return err({ kind: 'validation', field: 'path', reason: 'is not a markdown file' });
    }
    const stat = await fs.promises.stat(resolved).catch(() => null);
    if (!stat) return err({ kind: 'notFound' });
    if (!stat.isFile()) return err({ kind: 'validation', field: 'path', reason: 'is not a file' });

    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const known = this.byFile.get(key);
    if (known) return ok(known);

    const name = path.basename(resolved);
    const standIn = externalNotePath(this.nextId++, name);
    this.byFile.set(key, standIn);
    this.byStandIn.set(standIn, { dir: path.dirname(resolved), name });
    return ok(standIn);
  }

  has(standIn: string): boolean {
    return isExternalNotePath(standIn) && this.byStandIn.has(standIn);
  }

  async read(standIn: string): Promise<Result<VaultNoteContent>> {
    const file = this.byStandIn.get(standIn);
    if (!file) return err({ kind: 'notFound' });
    return this.notes.readNote(file.dir, file.name);
  }

  async save(standIn: string, text: string, expected?: string): Promise<Result<WriteOutcome>> {
    const file = this.byStandIn.get(standIn);
    if (!file) return err({ kind: 'notFound' });
    return this.notes.saveNote(file.dir, file.name, text, expected);
  }
}
