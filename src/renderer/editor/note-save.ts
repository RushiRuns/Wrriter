import { updateFrontmatter } from '../../shared/domain/frontmatter';
import { planSave, type OriginalNoteDescriptor, type SavePlan } from '../../shared/markdown/save';
import {
  canonicalizeMarkdownBlock,
  splitBrokenFrontmatter,
  tipTapDocToMarkdown,
  type TipTapDocJSON
} from './markdown-converter';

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
  /** The note's frontmatter could not be read; it is shown as text and never rewritten as properties. */
  readonly hasBrokenFrontmatter?: boolean | undefined;
}

/**
 * The markdown the editor wants on disk: the serialized document with the frontmatter
 * (Properties line) put back in front of it.
 */
export function buildEditorMarkdown(input: EditorSaveInput): string {
  const eol = input.lastSavedText.includes('\r\n') ? '\r\n' : '\n';

  if (input.hasBrokenFrontmatter) {
    // The broken frontmatter is a text block at the top of the document. It is written back
    // as it is (or as the user fixed it), and the Properties line plays no part.
    const { frontmatter, rest } = splitBrokenFrontmatter(input.doc);
    const restBody = rest.length > 0 ? tipTapDocToMarkdown({ type: 'doc', content: rest }) : '';
    return frontmatter === null ? restBody : frontmatter + eol + restBody;
  }

  const body = tipTapDocToMarkdown(input.doc);
  const hasProperties =
    (input.tags && input.tags.length > 0) || Boolean(input.status) || Boolean(input.created);

  if (!hasProperties && !input.frontmatterRaw) return body;

  const updatedFm = updateFrontmatter(input.frontmatterRaw || '', {
    tags: input.tags,
    status: input.status,
    created: input.created
  });
  // Empty lines at the top of the note need the separating blank line before them, or one is lost
  return updatedFm.trimEnd() + eol + (/^\r?\n/.test(body) ? eol : '') + body;
}

/**
 * Plans what the editor writes for a note. This is the one save path the app uses, so the
 * round-trip check runs notes through exactly this function.
 */
export function planEditorSave(input: EditorSaveInput): SavePlan {
  return planSave(input.original, buildEditorMarkdown(input), { canonicalize: canonicalizeMarkdownBlock });
}
