import { updateFrontmatter } from '../../shared/domain/frontmatter';
import { planSave, type OriginalNoteDescriptor, type SavePlan } from '../../shared/markdown/save';
import { canonicalizeMarkdownBlock, tipTapDocToMarkdown, type TipTapDocJSON } from './markdown-converter';

export interface EditorSaveInput {
  /** The note as it is on disk. */
  readonly original: Uint8Array | string | OriginalNoteDescriptor;
  /** The text the note was last read or saved as; decides the line ending of the frontmatter. */
  readonly lastSavedText: string;
  readonly doc: TipTapDocJSON;
  readonly tags?: readonly string[] | undefined;
  readonly status?: string | null | undefined;
  readonly created?: string | null | undefined;
  /** The frontmatter block as it is on disk ('' when the note has none). */
  readonly frontmatterRaw?: string | undefined;
}

/**
 * The markdown the editor wants on disk: the serialized document with the frontmatter
 * (Properties line) put back in front of it.
 */
export function buildEditorMarkdown(input: EditorSaveInput): string {
  const body = tipTapDocToMarkdown(input.doc);
  const hasProperties =
    (input.tags && input.tags.length > 0) || Boolean(input.status) || Boolean(input.created);

  if (!hasProperties && !input.frontmatterRaw) return body;

  const updatedFm = updateFrontmatter(input.frontmatterRaw || '', {
    tags: input.tags,
    status: input.status,
    created: input.created
  });
  const eol = input.lastSavedText.includes('\r\n') ? '\r\n' : '\n';
  return updatedFm.trimEnd() + eol + body;
}

/**
 * Plans what the editor writes for a note. This is the one save path the app uses, so the
 * round-trip check runs notes through exactly this function.
 */
export function planEditorSave(input: EditorSaveInput): SavePlan {
  return planSave(input.original, buildEditorMarkdown(input), { canonicalize: canonicalizeMarkdownBlock });
}
