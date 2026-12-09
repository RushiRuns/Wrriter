export type MarkdownBlockType =
  | 'frontmatter'
  | 'heading'
  | 'paragraph'
  | 'blockquote'
  | 'code_block'
  | 'list'
  | 'table'
  | 'thematic_break'
  | 'html_block'
  | 'math_block'
  | 'comment_block'
  | 'blank_lines';

export interface MarkdownBlock {
  readonly id: string;
  readonly type: MarkdownBlockType;
  readonly raw: string;
  readonly startLine: number;
  readonly endLine: number;
}

interface LineInfo {
  readonly text: string;
  readonly eol: string;
  readonly full: string;
  readonly lineNum: number;
}

/**
 * Splits text into lines preserving exact line endings (\r\n, \n, or none on final line).
 */
function splitIntoLines(source: string): LineInfo[] {
  if (source.length === 0) return [];

  const lines: LineInfo[] = [];
  let start = 0;
  let lineNum = 1;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\r') {
      if (i + 1 < source.length && source[i + 1] === '\n') {
        const full = source.slice(start, i + 2);
        const text = source.slice(start, i);
        lines.push({ text, eol: '\r\n', full, lineNum: lineNum++ });
        start = i + 2;
        i++;
      } else {
        const full = source.slice(start, i + 1);
        const text = source.slice(start, i);
        lines.push({ text, eol: '\r', full, lineNum: lineNum++ });
        start = i + 1;
      }
    } else if (ch === '\n') {
      const full = source.slice(start, i + 1);
      const text = source.slice(start, i);
      lines.push({ text, eol: '\n', full, lineNum: lineNum++ });
      start = i + 1;
    }
  }

  if (start < source.length) {
    const full = source.slice(start);
    lines.push({ text: full, eol: '', full, lineNum });
  }

  return lines;
}

const ATX_HEADING_REGEX = /^[ ]{0,3}#{1,6}(?:[ \t]+.*)?$/;
const FENCE_START_REGEX = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const THEMATIC_BREAK_REGEX = /^[ ]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_ITEM_REGEX = /^[ ]{0,3}(?:[-*+]|\d+[.)])[ \t]+/;
const HTML_BLOCK_OPEN_REGEX = /^[ ]{0,3}<(?:div|p|script|table|pre|blockquote|form|section|article|header|footer|aside|nav)[ >]/i;
/** Four columns of indentation: a line of an indented code block */
export const INDENTED_CODE_REGEX = /^(?: {4}| {0,3}\t)/;
const TABLE_DELIMITER_REGEX = /^[ ]{0,3}\|[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/**
 * The line above a table that holds the widths its columns were dragged to, in pixels:
 * `<!-- wr-cols: 140 220 180 -->`. It is an HTML comment, so other markdown apps do not show it.
 */
const WR_COLS_COMMENT_REGEX = /^[ ]{0,3}<!--[ \t]*wr-cols:[ \t]*(\d+(?:[ \t]+\d+)*)[ \t]*-->[ \t]*$/;

/** The column widths in a wr-cols comment line, or null when the line is not one */
export function parseColWidthsComment(text: string): number[] | null {
  const match = text.match(WR_COLS_COMMENT_REGEX);
  if (!match?.[1]) return null;
  const widths = match[1].split(/[ \t]+/).map((n) => parseInt(n, 10));
  return widths.every((w) => w > 0) ? widths : null;
}

/** The wr-cols comment line for these widths */
export function colWidthsComment(widths: readonly number[]): string {
  return `<!-- wr-cols: ${widths.map((w) => Math.round(w)).join(' ')} -->`;
}

/** The fence a line opens (``` or ~~~, any length from three), without its indentation; else null */
export function fenceOpenedBy(text: string): string | null {
  const match = text.trim().match(/^(?:(`{3,})[^`]*|(~{3,}).*)$/);
  return match?.[1] ?? match?.[2] ?? null;
}

/** Whether a line closes the code block that the given fence opened */
export function closesFence(text: string, fence: string): boolean {
  const match = text.trim().match(/^(`{3,}|~{3,})$/);
  return match?.[1] !== undefined && match[1][0] === fence[0] && match[1].length >= fence.length;
}

/** The fence opened by a line of a list, which may stand right after the item's marker */
function fenceOpenedInList(text: string): string | null {
  return fenceOpenedBy(text.replace(/^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/, ''));
}

function isBlankLine(line: LineInfo): boolean {
  return /^[ \t]*$/.test(line.text);
}

/**
 * Splits markdown note content into top-level blocks with exact source slices.
 * Invariant: blocks.map(b => b.raw).join('') === source
 */
export function blockSplitter(source: string): MarkdownBlock[] {
  if (source.length === 0) return [];

  const lines = splitIntoLines(source);
  if (lines.length === 0) return [];

  const blocks: MarkdownBlock[] = [];
  let idx = 0;
  let blockCounter = 0;

  // 1. Frontmatter check (must start on line 1)
  const firstLine = lines[0];
  if (firstLine && firstLine.text === '---') {
    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line && (line.text === '---' || line.text === '...')) {
        endIdx = i;
        break;
      }
    }
    if (endIdx !== -1) {
      const slice = lines.slice(0, endIdx + 1);
      const raw = slice.map((l) => l.full).join('');
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'frontmatter',
        raw,
        startLine: 1,
        endLine: endIdx + 1
      });
      idx = endIdx + 1;
    }
  }

  // 2. Iterate through remaining lines
  while (idx < lines.length) {
    const line = lines[idx];
    if (!line) break;

    // Blank line(s)
    if (isBlankLine(line)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      while (idx < lines.length) {
        const next = lines[idx];
        if (next && isBlankLine(next)) {
          idx++;
        } else {
          break;
        }
      }
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'blank_lines',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = line.text.match(FENCE_START_REGEX);
    if (fenceMatch) {
      const fenceStr = fenceMatch[1] ?? '```';
      const fenceChar = fenceStr[0];
      const fenceLen = fenceStr.length;
      const startLine = line.lineNum;
      const startIdx = idx;
      idx++;

      while (idx < lines.length) {
        const curr = lines[idx];
        if (curr) {
          const closeMatch = curr.text.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
          if (closeMatch && closeMatch[1] && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
            idx++;
            break;
          }
        }
        idx++;
      }

      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'code_block',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Math block ($$ ... $$)
    if (/^[ ]{0,3}\$\$/.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      if (line.text.slice(2).includes('$$') && line.text.trim() !== '$$') {
        // Single-line math block
        idx++;
      } else {
        idx++;
        while (idx < lines.length) {
          const curr = lines[idx];
          if (curr && /^[ ]{0,3}\$\$/.test(curr.text)) {
            idx++;
            break;
          }
          idx++;
        }
      }
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'math_block',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Comment block (%% ... %%)
    if (/^[ ]{0,3}%%/.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      if (line.text.slice(2).includes('%%') && line.text.trim() !== '%%') {
        idx++;
      } else {
        idx++;
        while (idx < lines.length) {
          const curr = lines[idx];
          if (curr && /%%/.test(curr.text)) {
            idx++;
            break;
          }
          idx++;
        }
      }
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'comment_block',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // ATX Heading
    if (ATX_HEADING_REGEX.test(line.text)) {
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'heading',
        raw: line.full,
        startLine: line.lineNum,
        endLine: line.lineNum
      });
      idx++;
      continue;
    }

    // Thematic break (hr)
    if (THEMATIC_BREAK_REGEX.test(line.text)) {
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'thematic_break',
        raw: line.full,
        startLine: line.lineNum,
        endLine: line.lineNum
      });
      idx++;
      continue;
    }

    // Blockquote / Callout (> ...)
    if (/^[ ]{0,3}>/.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      idx++;
      while (idx < lines.length) {
        const curr = lines[idx];
        if (!curr) break;
        if (/^[ ]{0,3}>/.test(curr.text)) {
          idx++;
        } else if (isBlankLine(curr)) {
          // Empty line might separate quotes
          break;
        } else if (
          ATX_HEADING_REGEX.test(curr.text) ||
          FENCE_START_REGEX.test(curr.text) ||
          THEMATIC_BREAK_REGEX.test(curr.text)
        ) {
          break;
        } else {
          // Lazy continuation line
          idx++;
        }
      }
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'blockquote',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Table (| col | col | followed by delimiter line), maybe with its wr-cols comment line above
    const headIdx = WR_COLS_COMMENT_REGEX.test(line.text) ? idx + 1 : idx;
    const headLine = lines[headIdx];
    if (headLine && /^[ ]{0,3}\|/.test(headLine.text) && headIdx + 1 < lines.length) {
      const nextLine = lines[headIdx + 1];
      if (nextLine && TABLE_DELIMITER_REGEX.test(nextLine.text)) {
        const startLine = line.lineNum;
        const startIdx = idx;
        idx = headIdx + 2;
        while (idx < lines.length) {
          const curr = lines[idx];
          if (curr && /^[ ]{0,3}\|/.test(curr.text)) {
            idx++;
          } else {
            break;
          }
        }
        const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
        const endLine = lines[idx - 1]?.lineNum ?? startLine;
        blocks.push({
          id: `block-${blockCounter++}`,
          type: 'table',
          raw,
          startLine,
          endLine
        });
        continue;
      }
    }

    // List item (- , * , + , 1. , 1) , - [ ] , etc.)
    if (LIST_ITEM_REGEX.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      idx++;
      // A code block inside an item keeps all its lines, blank ones too, in the list
      let fence = fenceOpenedInList(line.text);

      while (idx < lines.length) {
        const curr = lines[idx];
        if (!curr) break;
        const isIndented = /^[ ]{2,}|\t/.test(curr.text);

        if (fence) {
          if (isBlankLine(curr) || isIndented) {
            if (closesFence(curr.text, fence)) fence = null;
            idx++;
            continue;
          }
          fence = null; // The item ended without closing its code block
        }

        if (LIST_ITEM_REGEX.test(curr.text) || isIndented) {
          fence = fenceOpenedInList(curr.text);
          idx++;
        } else if (isBlankLine(curr)) {
          // The list goes on after blank lines when indented content or, after one, an item follows
          let next = idx + 1;
          while (next < lines.length && isBlankLine(lines[next]!)) next++;
          const after = lines[next];
          if (after && (/^[ ]{2,}|^\t/.test(after.text) || (next === idx + 1 && LIST_ITEM_REGEX.test(after.text)))) {
            idx = next;
            continue;
          }
          break;
        } else {
          break;
        }
      }
      while (idx - 1 > startIdx && isBlankLine(lines[idx - 1]!)) idx--;

      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'list',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // HTML Block
    if (HTML_BLOCK_OPEN_REGEX.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      idx++;
      while (idx < lines.length) {
        const curr = lines[idx];
        if (!curr || isBlankLine(curr)) break;
        idx++;
      }
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'html_block',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Indented code block (it cannot interrupt a paragraph, which is why it is checked here)
    if (INDENTED_CODE_REGEX.test(line.text)) {
      const startLine = line.lineNum;
      const startIdx = idx;
      idx++;
      while (idx < lines.length) {
        const curr = lines[idx];
        if (!curr || !(INDENTED_CODE_REGEX.test(curr.text) || isBlankLine(curr))) break;
        idx++;
      }
      // Blank lines after the code are not part of it
      while (idx - 1 > startIdx && isBlankLine(lines[idx - 1]!)) idx--;
      const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
      const endLine = lines[idx - 1]?.lineNum ?? startLine;
      blocks.push({
        id: `block-${blockCounter++}`,
        type: 'code_block',
        raw,
        startLine,
        endLine
      });
      continue;
    }

    // Paragraph (default)
    const startLine = line.lineNum;
    const startIdx = idx;
    idx++;

    while (idx < lines.length) {
      const curr = lines[idx];
      if (!curr) break;

      if (isBlankLine(curr)) break;

      // Check if line starts a new block
      if (
        ATX_HEADING_REGEX.test(curr.text) ||
        FENCE_START_REGEX.test(curr.text) ||
        THEMATIC_BREAK_REGEX.test(curr.text) ||
        /^[ ]{0,3}>/.test(curr.text) ||
        /^[ ]{0,3}\$\$/.test(curr.text) ||
        /^[ ]{0,3}%%/.test(curr.text) ||
        LIST_ITEM_REGEX.test(curr.text) ||
        HTML_BLOCK_OPEN_REGEX.test(curr.text)
      ) {
        break;
      }

      idx++;
    }

    const raw = lines.slice(startIdx, idx).map((l) => l.full).join('');
    const endLine = lines[idx - 1]?.lineNum ?? startLine;
    blocks.push({
      id: `block-${blockCounter++}`,
      type: 'paragraph',
      raw,
      startLine,
      endLine
    });
  }

  return blocks;
}
