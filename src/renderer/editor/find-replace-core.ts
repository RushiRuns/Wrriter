import { type Node as PMNode, type Schema, Slice, Fragment } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import { findPassThroughSpans } from '../../shared/markdown/pass-through';

export interface FindOptions {
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
}

export interface FindMatch {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly isProtected: boolean;
  readonly marks?: readonly any[] | undefined;
}

export interface FindResult {
  readonly matches: readonly FindMatch[];
  readonly totalMatches: number;
  readonly skippedMatches: number;
}

export interface ReplaceAllResult {
  readonly replacedCount: number;
  readonly skippedCount: number;
  readonly changed: boolean;
}

/**
 * Escapes regex special characters.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Additional protected patterns: wikilinks, script/style blocks, raw HTML tags, math blocks/inlines
const WIKILINK_REGEX = /\[\[[\s\S]*?\]\]/g;
const SCRIPT_TAG_REGEX = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_TAG_REGEX = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const HTML_TAG_REGEX = /<[a-zA-Z/][^>]*>/g;
const MATH_BLOCK_REGEX = /\$\$[\s\S]*?\$\$|\$[^\$\n\r]+\$/g;

export interface ProtectedSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Collects all protected spans (wikilinks and pass-through syntax) in a block text.
 */
export function getProtectedSpansInText(text: string): ProtectedSpan[] {
  // Fast path: if text contains none of the trigger characters for protected syntax, return early
  if (!/[[%<=$\^]/.test(text)) {
    return [];
  }

  const spans: ProtectedSpan[] = [];

  // 1. Pass-through spans from SCHEMA.md
  const passThroughs = findPassThroughSpans(text);
  for (const pt of passThroughs) {
    spans.push({ start: pt.start, end: pt.end });
  }

  // 2. Wikilinks [[...]]
  WIKILINK_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_REGEX.exec(text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  // 3. Script and style full blocks
  SCRIPT_TAG_REGEX.lastIndex = 0;
  while ((m = SCRIPT_TAG_REGEX.exec(text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  STYLE_TAG_REGEX.lastIndex = 0;
  while ((m = STYLE_TAG_REGEX.exec(text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  // 4. Raw HTML tags <...>
  HTML_TAG_REGEX.lastIndex = 0;
  while ((m = HTML_TAG_REGEX.exec(text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  // 5. Math blocks / inlines $$...$$ or $...$
  MATH_BLOCK_REGEX.lastIndex = 0;
  while ((m = MATH_BLOCK_REGEX.exec(text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  return spans;
}

/**
 * Checks whether range [start, end] intersects any protected span.
 */
export function isRangeProtected(spans: readonly ProtectedSpan[], start: number, end: number): boolean {
  for (const span of spans) {
    if (start < span.end && end > span.start) {
      return true;
    }
  }
  return false;
}

/**
 * Finds all occurrences of searchTerm in a ProseMirror document.
 * Matches text as shown, searches code blocks, ignores properties,
 * and identifies protected wikilinks and pass-through spans.
 */
export function findMatchesInDoc(
  doc: PMNode,
  searchTerm: string,
  options: FindOptions
): FindResult {
  if (!searchTerm) {
    return { matches: [], totalMatches: 0, skippedMatches: 0 };
  }

  const matches: FindMatch[] = [];
  let skippedMatches = 0;

  let regexSource = escapeRegex(searchTerm);
  if (options.wholeWord) {
    regexSource = `\\b${regexSource}\\b`;
  }
  const regexFlags = options.matchCase ? 'g' : 'gi';

  let regex: RegExp;
  try {
    regex = new RegExp(regexSource, regexFlags);
  } catch {
    return { matches: [], totalMatches: 0, skippedMatches: 0 };
  }

  // Traverse block textblocks to accurately compute protected spans relative to the block
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    const blockText = node.textContent;
    if (!blockText) return true;

    const protectedSpans = getProtectedSpansInText(blockText);

    // In the editor a wikilink is its shown text carrying a `wikilink` mark, with no [[ ]] in
    // the text, so the literal-bracket check above never sees it. Protect marked text too.
    let markOffset = 0;
    node.forEach((child) => {
      const length = child.isText ? (child.text?.length ?? 0) : child.textContent.length;
      if (length > 0 && child.marks.some((m) => m.type.name === 'wikilink')) {
        protectedSpans.push({ start: markOffset, end: markOffset + length });
      }
      markOffset += length;
    });

    // Fast path: single text child with no mark boundaries
    const isSingleTextChild = node.childCount === 1 && Boolean(node.firstChild?.isText);

    // For multi-child blocks (or blocks with mixed marks/nodes), precompute child boundaries
    let childEntries: Array<{
      textStart: number;
      textEnd: number;
      posStart: number;
      marks: readonly any[];
    }> | null = null;

    if (!isSingleTextChild) {
      childEntries = [];
      let currTextOffset = 0;
      let currPosOffset = 0;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        const textLen = child.isText ? (child.text?.length ?? 0) : child.textContent.length;
        childEntries.push({
          textStart: currTextOffset,
          textEnd: currTextOffset + textLen,
          posStart: currPosOffset,
          marks: child.marks
        });
        currTextOffset += textLen;
        currPosOffset += child.nodeSize;
      }
    }

    regex.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(blockText)) !== null) {
      const matchLen = match[0].length;
      if (matchLen === 0) {
        regex.lastIndex++;
        continue;
      }

      const matchStartInBlock = match.index;
      const matchEndInBlock = match.index + matchLen;

      const isProtected = isRangeProtected(protectedSpans, matchStartInBlock, matchEndInBlock);
      if (isProtected) {
        skippedMatches++;
      }

      let absoluteFrom: number;
      let absoluteTo: number;
      let marks: readonly any[];

      if (isSingleTextChild) {
        absoluteFrom = pos + 1 + matchStartInBlock;
        absoluteTo = absoluteFrom + matchLen;
        marks = node.firstChild!.marks;
      } else {
        let startPosInBlock = matchStartInBlock;
        marks = [];
        const entries = childEntries!;

        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry) continue;
          if (
            matchStartInBlock >= entry.textStart &&
            (matchStartInBlock < entry.textEnd || i === entries.length - 1)
          ) {
            startPosInBlock = entry.posStart + (matchStartInBlock - entry.textStart);
            marks = entry.marks;
            break;
          }
        }

        let endPosInBlock = matchEndInBlock;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry) continue;
          if (matchEndInBlock >= entry.textStart && matchEndInBlock <= entry.textEnd) {
            endPosInBlock = entry.posStart + (matchEndInBlock - entry.textStart);
            break;
          }
        }

        absoluteFrom = pos + 1 + startPosInBlock;
        absoluteTo = pos + 1 + endPosInBlock;
      }

      matches.push({
        from: absoluteFrom,
        to: absoluteTo,
        text: match[0],
        isProtected,
        marks
      });
    }

    return false; // Skip traversing children again since block was fully processed
  });

  return {
    matches,
    totalMatches: matches.length,
    skippedMatches
  };
}

/**
 * Replaces a single match in the document.
 * Takes the formatting marks of the first replaced character.
 * Refuses replacement if the match is protected.
 */
export function replaceOneMatch(
  tr: any,
  schema: Schema,
  match: FindMatch,
  replacementText: string
): boolean {
  if (match.isProtected) {
    return false;
  }

  const marks = match.marks ?? tr.doc.resolve(match.from).marks();

  if (replacementText) {
    const newNode = schema.text(replacementText, marks as any);
    tr.replaceWith(match.from, match.to, newNode);
  } else {
    tr.delete(match.from, match.to);
  }

  return true;
}

/**
 * Replaces all non-protected matches in a single ProseMirror transaction.
 * Takes the formatting marks of the first replaced character for each match.
 * If all replacements result in identical text or nothing changes, returns changed: false.
 */
export function replaceAllMatches(
  tr: any,
  schema: Schema,
  matches: readonly FindMatch[],
  replacementText: string
): ReplaceAllResult {
  const eligible = matches.filter((m) => !m.isProtected);
  const skippedCount = matches.length - eligible.length;

  if (eligible.length === 0) {
    return { replacedCount: 0, skippedCount, changed: false };
  }

  // Check if anything would actually change
  const anyDiffers = eligible.some((m) => m.text !== replacementText);
  if (!anyDiffers) {
    return { replacedCount: 0, skippedCount, changed: false };
  }

  // Process in descending order of 'from' so earlier positions are unaffected
  const sorted = [...eligible].sort((a, b) => b.from - a.from);

  const defaultSlice = replacementText
    ? new Slice(Fragment.from(schema.text(replacementText)), 0, 0)
    : Slice.empty;

  const sliceCache = new Map<any, Slice>();
  sliceCache.set(null, defaultSlice);

  for (const match of sorted) {
    if (replacementText) {
      const marks = match.marks;
      if (!marks || marks.length === 0) {
        tr.step(new ReplaceStep(match.from, match.to, defaultSlice));
      } else {
        let cached = sliceCache.get(marks);
        if (!cached) {
          cached = new Slice(Fragment.from(schema.text(replacementText, marks as any)), 0, 0);
          sliceCache.set(marks, cached);
        }
        tr.step(new ReplaceStep(match.from, match.to, cached));
      }
    } else {
      tr.step(new ReplaceStep(match.from, match.to, Slice.empty));
    }
  }


  return {
    replacedCount: eligible.length,
    skippedCount,
    changed: true
  };
}
