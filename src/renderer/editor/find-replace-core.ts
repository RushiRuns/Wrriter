import { type Node as PMNode, type Mark, type Schema, Slice, Fragment } from '@tiptap/pm/model';
import { ReplaceStep, Transform } from '@tiptap/pm/transform';
import { findPassThroughSpans } from '../../shared/markdown/pass-through';
import { isPullQuoteType } from './extensions/callout';

export interface FindOptions {
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
}

export interface FindMatch {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly isProtected: boolean;
  readonly marks?: readonly Mark[] | undefined;
  /** In a callout's title, which is not text of the note: `from` is where the callout starts */
  readonly inCalloutTitle?: boolean | undefined;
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

/** A letter, mark, digit or underscore of any language */
const WORD_CHAR = '[\\p{L}\\p{M}\\p{N}_]';

/**
 * The search term as a whole word. An end of the term that is not a word character (as in "#tag")
 * needs no boundary there.
 */
function wholeWordSource(term: string): string {
  const word = new RegExp(`^${WORD_CHAR}$`, 'u');
  const chars = [...term];
  const before = word.test(chars[0]!) ? `(?<!${WORD_CHAR})` : '';
  const after = word.test(chars[chars.length - 1]!) ? `(?!${WORD_CHAR})` : '';
  return `${before}${escapeRegex(term)}${after}`;
}

// Additional protected patterns: wikilinks, script/style blocks, raw HTML tags, math blocks/inlines
const WIKILINK_REGEX = /\[\[[\s\S]*?\]\]/g;
const SCRIPT_TAG_REGEX = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_TAG_REGEX = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
// A tag as HTML writes one, so "a<b and c>d" is ordinary text: an attribute has a value, unless
// it is one that is written alone
const LONE_ATTRIBUTE =
  '(?:allowfullscreen|async|autofocus|autoplay|checked|controls|default|defer|disabled|download|' +
  'formnovalidate|hidden|inert|ismap|itemscope|loop|multiple|muted|nomodule|novalidate|nowrap|open|' +
  'playsinline|readonly|required|reversed|selected|data-[\\w-]+|aria-[\\w-]+)';
const VALUED_ATTRIBUTE = '[^\\s"\'<>/=]+\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+)';
const HTML_TAG_REGEX = new RegExp(
  [
    '</[a-zA-Z][\\w-]*\\s*>',
    `<[a-zA-Z][\\w-]*(?:\\s+(?:${VALUED_ATTRIBUTE}|${LONE_ATTRIBUTE}(?![^\\s/>])))*\\s*/?>`,
    // <https://...> and <name@example.com>
    '<[a-zA-Z][\\w+.-]+:[^\\s<>]*>',
    '<[^\\s<>@]+@[^\\s<>]+\\.[^\\s<>]+>'
  ].join('|'),
  'g'
);
// $$...$$, or $...$ with no space just inside and no digit after, so "$5 and $10" is money
const MATH_BLOCK_REGEX = /\$\$[\s\S]*?\$\$|(?<![\\$])\$(?![\s$])(?:[^$\n\r]*?[^\s$\\])?\$(?![\d$])/g;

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

  const regexSource = options.wholeWord ? wholeWordSource(searchTerm) : escapeRegex(searchTerm);
  const regexFlags = `g${options.matchCase ? '' : 'i'}${options.wholeWord ? 'u' : ''}`;

  let regex: RegExp;
  try {
    regex = new RegExp(regexSource, regexFlags);
  } catch {
    return { matches: [], totalMatches: 0, skippedMatches: 0 };
  }

  // Traverse block textblocks to accurately compute protected spans relative to the block
  doc.descendants((node, pos) => {
    // A callout's title is shown above its text. It is found but, like a link, not replaced.
    if (node.type.name === 'callout' && !isPullQuoteType(String(node.attrs['type'] ?? ''))) {
      for (const found of String(node.attrs['title'] ?? '').matchAll(regex)) {
        matches.push({ from: pos, to: pos + 1, text: found[0], isProtected: true, inCalloutTitle: true });
        skippedMatches++;
      }
      return true;
    }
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
      marks: readonly Mark[];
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
      let marks: readonly Mark[];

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

/** The first match at or after a place in the note; the first of all when there is none after it */
export function matchIndexAt(matches: readonly FindMatch[], pos: number): number {
  return Math.max(0, matches.findIndex((m) => m.from >= pos));
}

/** The next match after `index`, going round, that can be replaced; -1 when there is none */
export function nextReplaceable(matches: readonly FindMatch[], index: number): number {
  for (let step = 1; step < matches.length; step++) {
    const next = (index + step) % matches.length;
    if (!matches[next]!.isProtected) return next;
  }
  return -1;
}

/**
 * Replaces a single match in the document.
 * Takes the formatting marks of the first replaced character.
 * Refuses replacement if the match is protected.
 */
export function replaceOneMatch(
  tr: Transform,
  schema: Schema,
  match: FindMatch,
  replacementText: string
): boolean {
  if (match.isProtected) {
    return false;
  }

  const marks = match.marks ?? tr.doc.resolve(match.from).marks();

  if (replacementText) {
    const newNode = schema.text(replacementText, marks);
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
  tr: Transform,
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

  // The replacement text for a match, with the formatting of the first character it replaces
  const defaultSlice = replacementText
    ? new Slice(Fragment.from(schema.text(replacementText)), 0, 0)
    : Slice.empty;
  const sliceCache = new Map<readonly Mark[], Slice>();
  const sliceFor = (match: FindMatch): Slice => {
    if (!replacementText) return Slice.empty;
    const marks = match.marks;
    if (!marks || marks.length === 0) return defaultSlice;
    let cached = sliceCache.get(marks);
    if (!cached) {
      cached = new Slice(Fragment.from(schema.text(replacementText, marks)), 0, 0);
      sliceCache.set(marks, cached);
    }
    return cached;
  };

  // One step for the whole job, not one per match. Thousands of steps are slow for everything that
  // looks at a transaction afterwards (undo history, TipTap's changed ranges map every step through
  // all the others), so only the top-level blocks that hold a match are rebuilt, each on a scratch
  // copy, and the blocks between them are kept as they are (the very same nodes). The note is changed
  // by a single replacement from the first changed block to the last, which is also one undo step.
  const doc: PMNode = tr.doc;
  const blockStarts: number[] = [];
  doc.forEach((_node, pos) => blockStarts.push(pos));
  const blockIndexAt = (pos: number): number => {
    let low = 0;
    let high = blockStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (blockStarts[mid]! <= pos) low = mid;
      else high = mid - 1;
    }
    return low;
  };

  const byBlock = new Map<number, FindMatch[]>();
  for (const match of [...eligible].sort((x, y) => x.from - y.from)) {
    const index = blockIndexAt(match.from);
    const group = byBlock.get(index);
    if (group) group.push(match);
    else byBlock.set(index, [match]);
  }
  const changedBlocks = [...byBlock.keys()].sort((x, y) => x - y);
  const firstBlock = changedBlocks[0]!;
  const lastBlock = changedBlocks[changedBlocks.length - 1]!;

  const rebuilt: PMNode[] = [];
  for (let index = firstBlock; index <= lastBlock; index++) {
    const block = doc.child(index);
    const group = byBlock.get(index);
    if (!group) {
      rebuilt.push(block);
      continue;
    }
    const blockPos = blockStarts[index]!;
    const scratch = new Transform(doc.type.create(null, block));
    // Last match first, so the positions of the earlier ones in the block stay right
    for (let i = group.length - 1; i >= 0; i--) {
      const match = group[i]!;
      scratch.step(new ReplaceStep(match.from - blockPos, match.to - blockPos, sliceFor(match)));
    }
    rebuilt.push(scratch.doc.child(0));
  }

  const rangeFrom = blockStarts[firstBlock]!;
  const rangeTo = blockStarts[lastBlock]! + doc.child(lastBlock).nodeSize;
  tr.step(new ReplaceStep(rangeFrom, rangeTo, new Slice(Fragment.fromArray(rebuilt), 0, 0)));

  return {
    replacedCount: eligible.length,
    skippedCount,
    changed: true
  };
}
