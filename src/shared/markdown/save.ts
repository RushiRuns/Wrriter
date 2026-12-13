import { blockSplitter, type MarkdownBlock } from './blocks';

export interface OriginalNoteDescriptor {
  readonly text: string;
  readonly lineEnding?: '\r\n' | '\n' | undefined;
  readonly hasBom?: boolean | undefined;
  readonly hasFinalNewline?: boolean | undefined;
}

export interface PlanSaveOptions {
  /**
   * Returns the markdown the editor would write for an original block. The editor
   * re-serializes every block (`***` becomes `---`, `*` bullets become `-`, table delimiters
   * are re-spaced ...), so an original block counts as untouched when its canonical form
   * equals the edited block, and then the original bytes are kept.
   */
  readonly canonicalize?: ((raw: string) => string) | undefined;
}

export interface SavePlan {
  readonly unchanged: boolean;
  readonly text: string;
  readonly bytes: Uint8Array;
  readonly changedBlockCount: number;
  readonly lineEnding: '\r\n' | '\n';
  readonly hasBom: boolean;
  readonly hasFinalNewline: boolean;
}

// UTF-8 encode pure implementation to avoid DOM or Node dependencies
export function encodeUtf8(str: string): Uint8Array {
  // In modern JS runtimes (Node 18+, browsers), TextEncoder is global
  const globalObj = globalThis as unknown as { TextEncoder?: new () => { encode(s: string): Uint8Array } };
  if (typeof globalObj.TextEncoder === 'function') {
    return new globalObj.TextEncoder().encode(str);
  }
  // Fallback pure UTF-8 encoder
  const codePoints: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = ((c - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (c < 0x80) {
      codePoints.push(c);
    } else if (c < 0x800) {
      codePoints.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c < 0x10000) {
      codePoints.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      codePoints.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f)
      );
    }
  }
  return new Uint8Array(codePoints);
}

export function decodeUtf8(bytes: Uint8Array): string {
  const globalObj = globalThis as unknown as { TextDecoder?: new () => { decode(b: Uint8Array): string } };
  if (typeof globalObj.TextDecoder === 'function') {
    return new globalObj.TextDecoder().decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++];
    if (b1 === undefined) break;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >> 5 === 0x06) {
      const b2 = bytes[i++];
      if (b2 !== undefined) out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >> 4 === 0x0e) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if (b2 !== undefined && b3 !== undefined) {
        out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
      }
    } else if (b1 >> 3 === 0x1e) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      if (b2 !== undefined && b3 !== undefined && b4 !== undefined) {
        let cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode((cp >> 10) + 0xd800, (cp & 0x3ff) + 0xdc00);
      }
    }
  }
  return out;
}

export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

export function detectLineEnding(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function areUint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Plans a note save operation:
 * 1. Only re-serializes edited blocks, preserving unedited blocks byte-for-byte.
 * 2. Preserves line endings (\r\n vs \n).
 * 3. Preserves presence or absence of final newline.
 * 4. Preserves UTF-8 BOM if original had it.
 * 5. Returns unchanged: true if final bytes match original bytes.
 * 6. Keeps the original blank-line gaps between blocks the edit did not separate.
 */
export function planSave(
  original: Uint8Array | string | OriginalNoteDescriptor,
  edited: string | readonly MarkdownBlock[],
  options: PlanSaveOptions = {}
): SavePlan {
  let origText: string;
  let hasBom = false;
  let lineEnding: '\r\n' | '\n' = '\n';
  let hasFinalNewline = true;
  let origBytes: Uint8Array;

  if (typeof original === 'string') {
    origText = original;
    origBytes = encodeUtf8(original);
    lineEnding = detectLineEnding(original);
    hasFinalNewline = original.endsWith('\n') || original.endsWith('\r\n');
  } else if (original instanceof Uint8Array) {
    origBytes = original;
    hasBom = hasUtf8Bom(original);
    const bodyBytes = hasBom ? original.subarray(3) : original;
    origText = decodeUtf8(bodyBytes);
    lineEnding = detectLineEnding(origText);
    hasFinalNewline = origText.endsWith('\n') || origText.endsWith('\r\n');
  } else {
    origText = original.text;
    hasBom = original.hasBom ?? false;
    lineEnding = original.lineEnding ?? detectLineEnding(origText);
    hasFinalNewline = original.hasFinalNewline ?? (origText.endsWith('\n') || origText.endsWith('\r\n'));
    const bodyBytes = encodeUtf8(origText);
    origBytes = hasBom ? concatUint8Arrays(new Uint8Array([0xef, 0xbb, 0xbf]), bodyBytes) : bodyBytes;
  }

  let finalRawText: string;
  let changedBlockCount = 0;

  if (typeof edited === 'string') {
    // Check if edited string is identical to original string
    if (edited === origText) {
      return {
        unchanged: true,
        text: origText,
        bytes: origBytes,
        changedBlockCount: 0,
        lineEnding,
        hasBom,
        hasFinalNewline
      };
    }

    const merged = mergeEditedText(origText, edited, lineEnding, options.canonicalize);
    finalRawText = merged.text;
    changedBlockCount = merged.changedBlockCount;
  } else {
    // Array of blocks passed directly
    finalRawText = edited.map((b) => b.raw).join('');
    // Compare block by block against original
    const origBlocks = blockSplitter(origText);
    for (let i = 0; i < Math.max(origBlocks.length, edited.length); i++) {
      const ob = origBlocks[i];
      const eb = edited[i];
      if (!ob || !eb || ob.raw !== eb.raw) {
        changedBlockCount++;
      }
    }
  }

  // 1. Harmonize line endings. The string branch already normalized only the text it wrote
  // itself, so original blocks that were kept stay byte-for-byte. Directly supplied blocks
  // are normalized as a whole.
  let normalizedText = finalRawText;
  if (typeof edited !== 'string') {
    normalizedText = normalizeLineEndings(normalizedText, lineEnding);
  }

  // 2. Final newline handling
  if (hasFinalNewline) {
    if (!normalizedText.endsWith('\n') && !normalizedText.endsWith('\r\n')) {
      normalizedText += lineEnding;
    }
  } else {
    // Strip trailing newline if original had none
    if (normalizedText.endsWith('\r\n')) {
      normalizedText = normalizedText.slice(0, -2);
    } else if (normalizedText.endsWith('\n')) {
      normalizedText = normalizedText.slice(0, -1);
    }
  }

  // 3. UTF-8 BOM handling
  const textBytes = encodeUtf8(normalizedText);
  let finalBytes: Uint8Array;
  if (hasBom) {
    finalBytes = concatUint8Arrays(new Uint8Array([0xef, 0xbb, 0xbf]), textBytes);
  } else {
    finalBytes = textBytes;
  }

  // 4. Byte comparison against original
  const unchanged = areUint8ArraysEqual(origBytes, finalBytes);

  return {
    unchanged,
    text: normalizedText,
    bytes: finalBytes,
    changedBlockCount: unchanged ? 0 : Math.max(1, changedBlockCount),
    lineEnding,
    hasBom,
    hasFinalNewline
  };
}

function normalizeLineEndings(text: string, lineEnding: '\r\n' | '\n'): string {
  if (lineEnding === '\r\n') return text.replace(/(?<!\r)\n/g, '\r\n');
  return text.replace(/\r\n/g, '\n');
}

function stripTrailingEol(text: string): string {
  return text.replace(/\r\n|\r|\n/g, '\n').replace(/\n+$/, '');
}

interface SequenceItem {
  readonly block: MarkdownBlock;
  /** Raw text of the blank lines that follow this block ('' when none). */
  readonly gap: string;
}

interface BlockSequence {
  /** Blank lines before the first block. */
  readonly lead: string;
  readonly items: readonly SequenceItem[];
}

function toSequence(blocks: readonly MarkdownBlock[]): BlockSequence {
  let lead = '';
  const items: SequenceItem[] = [];
  for (const block of blocks) {
    if (block.type === 'blank_lines') {
      const last = items[items.length - 1];
      if (last) {
        items[items.length - 1] = { block: last.block, gap: last.gap + block.raw };
      } else {
        lead += block.raw;
      }
    } else {
      items.push({ block, gap: '' });
    }
  }
  return { lead, items };
}

const MAX_LCS_CELLS = 4_000_000;

/**
 * Pairs edited blocks with original blocks. `exact[j]` is true when edited block j is
 * unchanged from original block `pair[j]`; a pair that is not exact is an edited block.
 * -1 means the block is new.
 */
function alignBlocks(
  origKeys: readonly string[],
  editKeys: readonly string[]
): { pair: number[]; exact: boolean[] } {
  const n = origKeys.length;
  const m = editKeys.length;
  const pair: number[] = new Array<number>(m).fill(-1);
  const exact: boolean[] = new Array<boolean>(m).fill(false);

  let prefix = 0;
  while (prefix < n && prefix < m && origKeys[prefix] === editKeys[prefix]) {
    pair[prefix] = prefix;
    exact[prefix] = true;
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    origKeys[n - 1 - suffix] === editKeys[m - 1 - suffix]
  ) {
    pair[m - 1 - suffix] = n - 1 - suffix;
    exact[m - 1 - suffix] = true;
    suffix++;
  }

  const oStart = prefix;
  const oEnd = n - suffix;
  const eStart = prefix;
  const eEnd = m - suffix;
  const on = oEnd - oStart;
  const en = eEnd - eStart;

  // Longest common subsequence of the middle part, when it is small enough to compute
  const anchors: Array<[number, number]> = [];
  if (on > 0 && en > 0 && on * en <= MAX_LCS_CELLS) {
    const width = en + 1;
    const table = new Uint16Array((on + 1) * width);
    for (let i = on - 1; i >= 0; i--) {
      for (let j = en - 1; j >= 0; j--) {
        table[i * width + j] =
          origKeys[oStart + i] === editKeys[eStart + j]
            ? (table[(i + 1) * width + j + 1] ?? 0) + 1
            : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < on && j < en) {
      if (origKeys[oStart + i] === editKeys[eStart + j]) {
        anchors.push([oStart + i, eStart + j]);
        i++;
        j++;
      } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
        i++;
      } else {
        j++;
      }
    }
  }
  for (const [o, e] of anchors) {
    pair[e] = o;
    exact[e] = true;
  }

  // Between anchors, pair what is left by position: those are the edited blocks
  const bounds: Array<[number, number]> = [...anchors, [oEnd, eEnd]];
  let prevO = oStart - 1;
  let prevE = eStart - 1;
  for (const [o, e] of bounds) {
    const count = Math.min(o - prevO - 1, e - prevE - 1);
    for (let k = 1; k <= count; k++) {
      pair[prevE + k] = prevO + k;
    }
    prevO = o;
    prevE = e;
  }

  return { pair, exact };
}

/**
 * Builds the text to write from the original note and the editor's serialization.
 * Blocks the edit did not change keep their original bytes, and so do the blank lines
 * between blocks, so only the edited blocks are rewritten.
 */
function mergeEditedText(
  origText: string,
  edited: string,
  lineEnding: '\r\n' | '\n',
  canonicalize: ((raw: string) => string) | undefined
): { text: string; changedBlockCount: number } {
  const orig = toSequence(blockSplitter(origText));
  const edit = toSequence(blockSplitter(edited));

  const origKeys = orig.items.map((item) => {
    const raw = item.block.type !== 'frontmatter' && canonicalize ? canonicalize(item.block.raw) : item.block.raw;
    return stripTrailingEol(raw);
  });
  const editKeys = edit.items.map((item) => stripTrailingEol(item.block.raw));

  const { pair, exact } = alignBlocks(origKeys, editKeys);

  const pairedOrig = new Set<number>();
  for (const p of pair) {
    if (p >= 0) pairedOrig.add(p);
  }
  // Original blocks that no longer exist count as changes too
  let changedBlockCount = orig.items.length - pairedOrig.size;

  const isDefaultGap = (gap: string, type: MarkdownBlock['type']): boolean => {
    const normalized = gap.replace(/\r\n|\r/g, '\n');
    return type === 'frontmatter' ? normalized === '' : normalized === '\n';
  };

  const blankLines = (gap: string): number => gap.match(/\r\n|\r|\n/g)?.length ?? 0;
  // The editor (which gives canonicalize) shows each extra blank line as an empty line, so a gap
  // that is now smaller was made smaller by the user
  const fromEditor = canonicalize !== undefined;

  let out =
    pair[0] === 0 && (!fromEditor || blankLines(orig.lead) === blankLines(edit.lead))
      ? orig.lead
      : normalizeLineEndings(edit.lead, lineEnding);

  for (let j = 0; j < edit.items.length; j++) {
    const item = edit.items[j];
    if (!item) continue;
    const p = pair[j] ?? -1;
    const origItem = p >= 0 ? orig.items[p] : undefined;
    const isLast = j === edit.items.length - 1;

    let raw: string;
    if (exact[j] && origItem) {
      raw = origItem.block.raw;
    } else {
      raw = normalizeLineEndings(item.block.raw, lineEnding);
      changedBlockCount++;
    }

    let gap: string;
    if (!isLast) {
      // Blocks that were neighbours in the original keep the original gap. The editor
      // writes one blank line between every pair of blocks, so any other gap was typed.
      gap =
        origItem &&
        pair[j + 1] === p + 1 &&
        (blankLines(origItem.gap) === blankLines(item.gap) ||
          (isDefaultGap(item.gap, item.block.type) && (!fromEditor || blankLines(origItem.gap) <= 1)))
          ? origItem.gap
          : normalizeLineEndings(item.gap, lineEnding);
    } else {
      gap =
        origItem &&
        p === orig.items.length - 1 &&
        (blankLines(origItem.gap) === blankLines(item.gap) || (!fromEditor && item.gap === ''))
          ? origItem.gap
          : normalizeLineEndings(item.gap, lineEnding);
    }

    if (!isLast && !/[\r\n]$/.test(raw)) {
      raw += lineEnding;
    }
    out += raw + gap;
  }

  return { text: out, changedBlockCount };
}

function concatUint8Arrays(a: Uint8Array, b: Uint8Array): Uint8Array {
  const result = new Uint8Array(a.length + b.length);
  result.set(a, 0);
  result.set(b, a.length);
  return result;
}
