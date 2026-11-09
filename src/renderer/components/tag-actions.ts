/**
 * The wording of the tag rename and merge dialog and of the notice after it. The number of notes
 * is the exact number from the index, with each note counted once.
 */

export type TagActionType = 'rename' | 'merge';

const formatCount = (n: number): string => n.toLocaleString('en-US');
const notes = (n: number): string => `${formatCount(n)} ${n === 1 ? 'note' : 'notes'}`;

/**
 * The question in the confirmation dialog. `noteCount` is null while the number is still being
 * worked out, and the question is then asked without it.
 */
export function tagActionQuestion(type: TagActionType, tag: string, noteCount: number | null): string {
  const verb = type === 'rename' ? 'Rename' : 'Merge';
  const across = noteCount === null ? '' : ` across ${notes(noteCount)}`;
  const into = type === 'merge' ? ' into another tag' : '';
  return `${verb} #${tag}${across}${into}? Only the tags key will be updated.`;
}

/**
 * The notice when the job has been started. The notes are rewritten in the background, so this
 * does not say the work is done; the progress pill and the finish notice follow.
 */
export function tagActionStartedNotice(type: TagActionType, tag: string, noteCount: number): string {
  if (noteCount === 0) return `No notes have the tag #${tag}`;
  const verb = type === 'rename' ? 'Renaming' : 'Merging';
  return `${verb} tag #${tag} across ${notes(noteCount)}`;
}
