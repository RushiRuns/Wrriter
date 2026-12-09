import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { JobService } from './job-service';
import { IndexClient } from './index-client';
import { VaultReader } from './vault-reader';
import { SafeWriter } from './safe-writer';
import { parseFrontmatter, updateFrontmatter } from '../../shared/domain/frontmatter';
import { renameTagInList, rollUpTagCounts, cleanTag, isValidTag, normalizeTag, type TagCountItem } from '../../shared/domain/tags';
import type { IndexTagCount } from '../../shared/ipc/contracts';

export interface TagServiceOptions {
  jobService: JobService;
  indexClient?: IndexClient | undefined;
  vaultReader?: VaultReader | undefined;
  safeWriter?: SafeWriter | undefined;
  /** Called with the notes a tag rename has rewritten, so open windows can read them again */
  onNotesRewritten?: ((files: string[]) => void) | undefined;
}

export class TagService {
  private readonly jobService: JobService;
  private readonly indexClient?: IndexClient | undefined;
  private readonly vaultReader: VaultReader;
  private readonly safeWriter: SafeWriter;
  private readonly onNotesRewritten?: ((files: string[]) => void) | undefined;

  constructor(options: TagServiceOptions) {
    this.jobService = options.jobService;
    this.indexClient = options.indexClient;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.onNotesRewritten = options.onNotesRewritten;

    // Register tag.rename file transformation handler so interrupted jobs resume automatically
    this.jobService.registerHandler('tag.rename', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!fs.existsSync(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const fm = parseFrontmatter(content);
      if (fm.isBroken) return null; // Broken frontmatter: left untouched

      const updatedTags = renameTagInList(fm.tags, params.oldTag, params.newTag);
      // updateFrontmatter modifies ONLY the tags key, keeping every other key, comment, and body byte-for-byte
      const newContent = updateFrontmatter(content, { tags: updatedTags });
      return newContent;
    });
  }

  /**
   * Retrieves every tag, and every parent of a tag, with the notes tagged exactly so (count) and the
   * different notes under it, children included (total).
   * The index is the source. When it answers, its answer is used as it is, also when it is empty (a
   * vault with no tags, or an index still being built, which tells the window when it has more).
   * The notes are read from disk only when there is no index to ask, or it failed.
   */
  async getTagsWithCounts(vaultRoot: string): Promise<Result<readonly IndexTagCount[]>> {
    if (this.indexClient) {
      const res = await this.indexClient.getTagCounts();
      if (res.ok) {
        return res;
      }
    }

    // Disk fallback: oldest notes first, so the first spelling used is the one that is kept
    const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
    if (!scanRes.ok) return scanRes;

    const sortedNotes = scanRes.value.slice().sort((a, b) => a.modified - b.modified);
    const rows: Array<{ note: string; tag: string }> = [];

    for (const note of sortedNotes) {
      const noteRes = await this.vaultReader.read(vaultRoot, note.path);
      if (!noteRes.ok) continue;

      const fm = parseFrontmatter(noteRes.value.text);
      if (!fm.hasFrontmatter || fm.isBroken || fm.tags.length === 0) continue;

      for (const rawTag of fm.tags) rows.push({ note: note.path, tag: rawTag });
    }

    return ok(rollUpTagCounts(rows));
  }

  /**
   * Returns how many notes in the vault have the specified tag (including nested children).
   */
  async getNotesCountForTag(vaultRoot: string, tag: string): Promise<number> {
    if (this.indexClient) {
      const res = await this.indexClient.getTagNotesCount(tag);
      if (res.ok) return res.value.count;
    }

    const paths = await this.getNotePathsWithTag(vaultRoot, tag);
    return paths.length;
  }

  /**
   * Finds all relative note paths that contain a tag (exact or child namespace).
   */
  async getNotePathsWithTag(vaultRoot: string, tag: string): Promise<string[]> {
    if (this.indexClient) {
      const res = await this.indexClient.getNotePathsWithTag(tag);
      if (res.ok && res.value.length > 0) {
        return Array.from(res.value);
      }
    }

    // Disk fallback
    const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
    if (!scanRes.ok) return [];

    const normTarget = normalizeTag(tag);
    const matchedPaths: string[] = [];

    for (const note of scanRes.value) {
      const noteRes = await this.vaultReader.read(vaultRoot, note.path);
      if (!noteRes.ok) continue;

      const fm = parseFrontmatter(noteRes.value.text);
      if (!fm.hasFrontmatter || fm.isBroken) continue;

      const hasTag = fm.tags.some((t) => {
        const norm = normalizeTag(t);
        return norm === normTarget || norm.startsWith(`${normTarget}/`);
      });

      if (hasTag) {
        matchedPaths.push(note.path);
      }
    }

    return matchedPaths;
  }

  /**
   * Renames or merges a tag across all notes in the vault.
   * Runs as a persistent job through JobService (resumable, no cancel button), in the background:
   * the result is returned once the job is saved, with the number of notes it will change.
   * Touches ONLY the tags frontmatter key.
   */
  async renameTag(
    vaultId: string,
    vaultRoot: string,
    oldTag: string,
    newTag: string
  ): Promise<Result<{ jobId: string; affectedCount: number }>> {
    const cleanOld = cleanTag(oldTag);
    const cleanNew = cleanTag(newTag);

    if (!isValidTag(cleanOld) || !isValidTag(cleanNew)) {
      return err({ kind: 'validation', field: 'tag', reason: 'Invalid tag name' });
    }

    const files = await this.getNotePathsWithTag(vaultRoot, cleanOld);
    if (files.length === 0) {
      return ok({ jobId: '', affectedCount: 0 });
    }

    // Submit persistent job (saved to JobsStore before the first file is touched). It runs in the
    // background, so this returns as soon as the job is saved and the window is not left waiting
    // while thousands of notes are rewritten. Progress goes to the windows as job notices.
    const jobRes = await this.jobService.submitJob(
      vaultId,
      vaultRoot,
      'tag.rename',
      files,
      { oldTag: cleanOld, newTag: cleanNew },
      undefined,
      true,
      // The index is told only once the notes are rewritten. Job writes go through SafeWriter,
      // which the file watcher ignores, so nothing else would update it.
      async () => {
        if (this.indexClient) {
          await this.indexClient.notesBatchChanged(files);
        }
        try {
          this.onNotesRewritten?.([...files]);
        } catch (e) {
          console.warn('[tag rename] could not tell the windows about the rewritten notes:', e);
        }
      }
    );

    if (!jobRes.ok) {
      return jobRes;
    }

    return ok({ jobId: jobRes.value.id, affectedCount: files.length });
  }
}
