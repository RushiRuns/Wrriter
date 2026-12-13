/**
 * Tags typed in the text of a note ("#budget"). A note's tags are the ones in its properties block
 * and the ones typed in its text. The Android app reads them the same way (domain/InlineTags.kt).
 *
 * A typed tag starts at the beginning of a line or after a space or "(", and has at least one
 * letter, so "#1", headings and web addresses are not tags. Code, comments, formulas and links are
 * left alone.
 */
import { parseFrontmatter } from './frontmatter';
import { cleanTag, isValidTag, normalizeTag, renameTagInList } from './tags';

export interface InlineTag {
  readonly tag: string;
  /** Where the "#" is and where the tag ends, in the text that was searched */
  readonly start: number;
  readonly end: number;
}

const TYPED_TAG = /(?<![^\s(])#([\p{L}\p{M}\p{N}_/-]*\p{L}[\p{L}\p{M}\p{N}_/-]*)/gu;
const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})/;
/** Parts of a line that may hold a "#" that is not a tag: comments, code, formulas and links */
const NOT_TEXT = [
  /<!--[\s\S]*?-->/g,
  /(`+)[\s\S]*?\1/g,
  /\$\$[\s\S]*?\$\$/g,
  /\[\[[^\]\n]*\]\]/g,
  /\]\([^)\n]*\)/g
];

const blank = (text: string): string => text.replace(/[^\r\n]/g, ' ');

/** The text with everything that cannot hold a tag turned into spaces, so positions stay */
function maskNonText(source: string): string {
  const lines = source.split('\n');
  const bare = (i: number): string => (lines[i] ?? '').replace(/\r$/, '').replace(/^﻿/, '');

  if (bare(0) === '---') {
    const close = lines.findIndex((_, i) => i > 0 && (bare(i) === '---' || bare(i) === '...'));
    for (let i = 0; i <= close; i++) lines[i] = blank(lines[i] ?? '');
  }

  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const marker = FENCE.exec(lines[i] ?? '')?.[1] ?? '';
    if (fence) {
      if (marker.startsWith(fence)) fence = '';
      lines[i] = blank(lines[i] ?? '');
    } else if (marker) {
      fence = marker;
      lines[i] = blank(lines[i] ?? '');
    }
  }

  return NOT_TEXT.reduce((text, pattern) => text.replace(pattern, blank), lines.join('\n'));
}

export function findInlineTags(text: string): InlineTag[] {
  const found: InlineTag[] = [];
  for (const match of maskNonText(text).matchAll(TYPED_TAG)) {
    const name = match[1] ?? '';
    const tag = name.replace(/\/+$/, '');
    if (!isValidTag(tag)) continue;
    found.push({ tag, start: match.index, end: match.index + 1 + tag.length });
  }
  return found;
}

/** Tags without repeats, ignoring capital letters; the first spelling is kept */
export function uniqueTags(tags: Iterable<string>): string[] {
  const byName = new Map<string, string>();
  for (const raw of tags) {
    const tag = cleanTag(raw);
    const name = normalizeTag(tag);
    if (isValidTag(tag) && !byName.has(name)) byName.set(name, tag);
  }
  return [...byName.values()];
}

/** Every tag of a note: those in its properties block, then those typed in its text */
export function noteTags(source: string): string[] {
  const fm = parseFrontmatter(source);
  const listed = fm.hasFrontmatter && !fm.isBroken ? fm.tags : [];
  return uniqueTags([...listed, ...findInlineTags(source).map((found) => found.tag)]);
}

/** Whether `tag` is `root` or one of the tags inside it */
export function isUnderTag(tag: string, root: string): boolean {
  const name = normalizeTag(tag);
  const wanted = normalizeTag(root);
  return name === wanted || name.startsWith(`${wanted}/`);
}

/**
 * Rewrites the typed tags of a text. `change` returns the new name of a tag, the same name to leave
 * it, or null to drop the "#" and keep the word.
 */
export function rewriteInlineTags(text: string, change: (tag: string) => string | null): string {
  let result = text;
  // From the end, so earlier positions stay right
  for (const found of findInlineTags(text).reverse()) {
    const next = change(found.tag);
    if (next === found.tag) continue;
    const written = next === null ? found.tag : `#${next}`;
    result = result.slice(0, found.start) + written + result.slice(found.end);
  }
  return result;
}

/** The new name of `tag` when `oldTag` becomes `newTag`, the tags inside it moving along */
export function renamedTag(tag: string, oldTag: string, newTag: string): string {
  return isUnderTag(tag, oldTag) ? (renameTagInList([tag], oldTag, newTag)[0] ?? tag) : tag;
}
