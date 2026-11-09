import { blockSplitter, type MarkdownBlock } from '../../shared/markdown/blocks';
import { parseFrontmatter } from '../../shared/domain/frontmatter';
import { parseWikilinkContent, formatWikilink } from '../../shared/domain/wikilinks';
import { isInlineImageExtension, getFileExtension, getFileTypeBadge } from '../../shared/domain/attachments';

export interface TipTapNodeJSON {
  type: string;
  attrs?: Record<string, unknown> | undefined;
  content?: TipTapNodeJSON[] | undefined;
  text?: string | undefined;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }> | undefined;
}

export interface TipTapDocJSON {
  type: 'doc';
  content: TipTapNodeJSON[];
}

/**
 * Parses inline markdown tokens (bold, italic, strike, code, wikilinks, web links) into TipTap inline text nodes.
 */
/**
 * The part inside ![ ] of an image: alt, then |width, then |alignment (SCHEMA.md).
 * Left is the plain form and writes nothing extra; centre and right are written.
 */
function imageDescriptor(alt: string, width: number | null | undefined, alignment: string): string {
  let descriptor = alt;
  if (width) descriptor += `|${width}`;
  if (alignment === 'center' || alignment === 'right') descriptor += `|${alignment}`;
  return descriptor;
}

export function parseInlineMarkdown(text: string): TipTapNodeJSON[] {
  if (!text) return [];

  // Tokens that are read whole and never contain emphasis delimiters of their own:
  // 1: Wikilink [[target|alias]]
  // 3: Link [text](url) (web url or vault markdown note), its text is read for marks inside it
  // 6: Code `code`
  // 8: Strike ~~text~~, its text is read for marks inside it
  // 10: Highlight <mark class="wr-m2">text</mark>, colour 1 to 5 (decision 1). ==text== stays plain text
  // 13: Coloured text <span class="wr-c3">text</span>, colour 1 to 5
  const ATOM_REGEX =
    /(\[\[([^\]\n]+)\]\])|(\[([^\]]+)\]\(([^\s\)]+)\))|(`([^`]+)`)|(~~([^~]+)~~)|(<mark class="wr-m([1-5])">(.+?)<\/mark>)|(<span class="wr-c([1-5])">(.+?)<\/span>)/g;

  const pieces: InlinePiece[] = [];
  const pushText = (chunk: string, prevIsAtom: boolean, nextIsAtom: boolean) => {
    if (!chunk) return;
    splitEmphasisRuns(chunk, prevIsAtom, nextIsAtom, pieces);
  };

  let lastIndex = 0;
  let prevIsAtom = false;
  let match: RegExpExecArray | null;

  while ((match = ATOM_REGEX.exec(text)) !== null) {
    pushText(text.slice(lastIndex, match.index), prevIsAtom, true);

    let nodes: TipTapNodeJSON[];
    let hasCode = false;
    if (match[1]) {
      // Wikilink [[inner]]
      const inner = match[2] ?? '';
      const parsed = parseWikilinkContent(inner, match[1]);
      if (!parsed) {
        // Unknown form (e.g. [[Note#^id]]) or empty: keep as plain text byte for byte
        nodes = [{ type: 'text', text: match[1] }];
      } else {
        nodes = [
          {
            type: 'text',
            text: parsed.displayText,
            marks: [
              {
                type: 'wikilink',
                attrs: {
                  target: parsed.target,
                  alias: parsed.alias ?? '',
                  heading: parsed.heading ?? ''
                }
              }
            ]
          }
        ];
      }
    } else if (match[3]) {
      // Link [text](url): marks inside the text are kept, and the link goes around them
      const linkText = match[4] ?? '';
      const href = match[5] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(linkText), linkText, {
        type: 'webLink',
        attrs: { href, title: linkText }
      });
    } else if (match[6]) {
      // Code `code`
      nodes = [{ type: 'text', text: match[7] ?? '', marks: [{ type: 'code' }] }];
      hasCode = true;
    } else if (match[10]) {
      // Highlight <mark class="wr-mN">text</mark>: marks inside it are kept
      const markText = match[12] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(markText), markText, {
        type: 'highlight',
        attrs: { color: Number(match[11]) }
      });
    } else if (match[13]) {
      // Coloured text <span class="wr-cN">text</span>: marks inside it are kept
      const colourText = match[15] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(colourText), colourText, {
        type: 'textColor',
        attrs: { color: Number(match[14]) }
      });
    } else {
      // Strike ~~text~~
      const strikeText = match[9] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(strikeText), strikeText, { type: 'strike' });
    }
    pieces.push({ kind: 'atom', nodes, hasCode });

    lastIndex = match.index + match[0].length;
    prevIsAtom = true;
  }

  pushText(text.slice(lastIndex), prevIsAtom, false);

  applyEmphasis(pieces);

  const result = piecesToNodes(pieces);
  return result.length > 0 ? result : [{ type: 'text', text }];
}

type InlineMark = { type: string; attrs?: Record<string, unknown> };

/** One part of a paragraph while bold and italic are being worked out */
type InlinePiece =
  | { kind: 'text'; text: string; marks: InlineMark[] }
  | { kind: 'atom'; nodes: TipTapNodeJSON[]; hasCode: boolean }
  | {
      kind: 'delim';
      char: '*' | '_';
      length: number;
      origLength: number;
      canOpen: boolean;
      canClose: boolean;
      active: boolean;
      marks: InlineMark[];
    };

/**
 * The nodes of a link or strike with its mark added around the marks already inside. The editor
 * does not allow other marks on code, so a text with code in it stays one flat run of text, as
 * it was before marks inside links were read, and nothing is lost when it is saved.
 */
function withMarkAround(inner: TipTapNodeJSON[], flatText: string, mark: InlineMark): TipTapNodeJSON[] {
  if (inner.length === 0 || inner.some((n) => n.marks?.some((m) => m.type === 'code'))) {
    return [{ type: 'text', text: flatText, marks: [mark] }];
  }
  return inner.map((n) => ({ ...n, marks: [...(n.marks ?? []), mark] }));
}

const isWhitespaceChar = (c: string): boolean => /\s/.test(c);
const isPunctuationChar = (c: string): boolean => /[\p{P}\p{S}]/u.test(c);

/**
 * Splits plain text into text and runs of * or _, and works out whether each run can open or close
 * emphasis, by the CommonMark rules: a run opens only when it is followed by a non-space, and
 * closes only when it is preceded by one, so "2 * 3 * 4" is not italic, and an underscore inside
 * a word (snake_case) is not either. A backslash before a delimiter makes it plain text.
 */
function splitEmphasisRuns(
  chunk: string,
  prevIsAtom: boolean,
  nextIsAtom: boolean,
  out: InlinePiece[]
): void {
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ kind: 'text', text: buffer, marks: [] });
    buffer = '';
  };

  let i = 0;
  while (i < chunk.length) {
    const c = chunk[i] as string;
    if (c !== '*' && c !== '_') {
      buffer += c;
      i++;
      continue;
    }

    let backslashes = 0;
    while (i - 1 - backslashes >= 0 && chunk[i - 1 - backslashes] === '\\') backslashes++;
    if (backslashes % 2 === 1) {
      buffer += c;
      i++;
      continue;
    }

    let j = i;
    while (j < chunk.length && chunk[j] === c) j++;
    const length = j - i;

    // What is next to the run. A link, code span or wikilink next to it counts as punctuation, and
    // the ends of the paragraph count as white space.
    const before = i > 0 ? (chunk[i - 1] as string) : prevIsAtom ? '.' : ' ';
    const after = j < chunk.length ? (chunk[j] as string) : nextIsAtom ? '.' : ' ';
    const left = !isWhitespaceChar(after) && (!isPunctuationChar(after) || isWhitespaceChar(before) || isPunctuationChar(before));
    const right = !isWhitespaceChar(before) && (!isPunctuationChar(before) || isWhitespaceChar(after) || isPunctuationChar(after));
    const canOpen = c === '*' ? left : left && (!right || isPunctuationChar(before));
    const canClose = c === '*' ? right : right && (!left || isPunctuationChar(after));

    flush();
    out.push({
      kind: 'delim',
      char: c,
      length,
      origLength: length,
      canOpen,
      canClose,
      active: true,
      marks: []
    });
    i = j;
  }
  flush();
}

/**
 * Pairs the opening and closing runs (CommonMark's emphasis rules) and adds the bold and italic
 * marks to what is between them. The pair nearest to the text is made first, so its mark comes
 * first on the text and an outer pair's mark comes after it: ***both*** is italic around bold.
 * A pair is never made across a code span, because the editor does not allow other marks on code.
 */
function applyEmphasis(pieces: InlinePiece[]): void {
  for (let c = 0; c < pieces.length; c++) {
    const closer = pieces[c];
    if (!closer || closer.kind !== 'delim' || !closer.canClose || !closer.active) continue;

    while (closer.length > 0) {
      let o = -1;
      for (let j = c - 1; j >= 0; j--) {
        const p = pieces[j];
        if (!p) continue;
        if (p.kind === 'atom' && p.hasCode) break;
        if (p.kind !== 'delim' || !p.active || !p.canOpen || p.length === 0 || p.char !== closer.char) continue;
        // The rule of three: runs whose lengths add up to a multiple of three do not pair, unless both are
        const oddMatch = (p.canClose || closer.canOpen) && (p.origLength + closer.origLength) % 3 === 0;
        if (oddMatch && !(p.origLength % 3 === 0 && closer.origLength % 3 === 0)) continue;
        o = j;
        break;
      }
      if (o === -1) break;

      const opener = pieces[o] as Extract<InlinePiece, { kind: 'delim' }>;
      const strong = opener.length >= 2 && closer.length >= 2;
      const mark: InlineMark = { type: strong ? 'bold' : 'italic' };

      for (let k = o + 1; k < c; k++) {
        const between = pieces[k];
        if (!between) continue;
        if (between.kind === 'atom') {
          for (const node of between.nodes) node.marks = [...(node.marks ?? []), mark];
        } else {
          between.marks.push(mark);
          // Runs left between a pair can no longer pair with anything; they stay as text
          if (between.kind === 'delim') between.active = false;
        }
      }

      const used = strong ? 2 : 1;
      opener.length -= used;
      closer.length -= used;
      if (opener.length === 0) opener.active = false;
    }
    if (closer.length === 0) closer.active = false;
  }
}

/** The nodes for the pieces; neighbouring plain text with the same marks becomes one node */
function piecesToNodes(pieces: InlinePiece[]): TipTapNodeJSON[] {
  const out: TipTapNodeJSON[] = [];
  let lastMergeable: TipTapNodeJSON | null = null;
  let lastKey = '';

  for (const p of pieces) {
    if (p.kind === 'atom') {
      out.push(...p.nodes);
      lastMergeable = null;
      continue;
    }
    const text = p.kind === 'text' ? p.text : p.char.repeat(p.length);
    if (!text) continue;
    const key = JSON.stringify(p.marks);
    if (lastMergeable && key === lastKey) {
      lastMergeable.text = (lastMergeable.text ?? '') + text;
      continue;
    }
    const node: TipTapNodeJSON = { type: 'text', text };
    if (p.marks.length > 0) node.marks = p.marks.map((m) => ({ ...m }));
    out.push(node);
    lastMergeable = node;
    lastKey = key;
  }
  return out;
}

/**
 * The marks that wrap text in markdown, outermost first. They are written in this order whatever
 * order the editor lists them in, so the same text always gives the same markdown.
 */
const WRAP_ORDER = ['webLink', 'strike', 'highlight', 'textColor', 'bold', 'italic'];

/** The colour number of a highlight or coloured text mark, 1 to 5 */
const markColour = (m: InlineMark): number => {
  const n = Number(m.attrs?.['color']);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
};

const markKey = (m: InlineMark): string =>
  m.type === 'webLink'
    ? `webLink:${(m.attrs?.['href'] as string) ?? ''}`
    : m.type === 'highlight' || m.type === 'textColor'
      ? `${m.type}:${markColour(m)}`
      : m.type;

const openDelimiter = (m: InlineMark): string => {
  switch (m.type) {
    case 'webLink':
      return '[';
    case 'highlight':
      return `<mark class="wr-m${markColour(m)}">`;
    case 'textColor':
      return `<span class="wr-c${markColour(m)}">`;
    case 'strike':
      return '~~';
    case 'bold':
      return '**';
    default:
      return '*';
  }
};

const closeDelimiter = (m: InlineMark): string => {
  switch (m.type) {
    case 'webLink':
      return `](${(m.attrs?.['href'] as string) ?? ''})`;
    case 'highlight':
      return '</mark>';
    case 'textColor':
      return '</span>';
    default:
      return openDelimiter(m);
  }
};

/**
 * Serializes inline text nodes with marks back to standard markdown.
 *
 * Marks stay open across neighbouring nodes that share them, so **b *i* b** is written as one bold
 * run with italic inside it. White space at the edge of a marked run is written outside the
 * marks, because markdown does not read "**word **" as bold.
 */
export function serializeInlineNodes(nodes: TipTapNodeJSON[] | undefined): string {
  if (!nodes || nodes.length === 0) return '';

  let out = '';
  const active: InlineMark[] = [];

  const closeDownTo = (keep: number) => {
    while (active.length > keep) {
      const m = active.pop() as InlineMark;
      if (m.type === 'webLink') {
        out += closeDelimiter(m);
        continue;
      }
      const trailing = /\s+$/.exec(out)?.[0] ?? '';
      out = out.slice(0, out.length - trailing.length) + closeDelimiter(m) + trailing;
    }
  };

  for (const node of nodes) {
    let t = node.text || '';
    if (!t && node.content) {
      t = serializeInlineNodes(node.content);
    }
    const marks = node.marks ?? [];

    // Code and wikilinks are written whole, and the other marks wrap them
    for (const mark of marks) {
      if (mark.type === 'code') {
        t = `\`${t}\``;
      } else if (mark.type === 'wikilink') {
        const target = (mark.attrs?.['target'] as string) || t;
        const heading = (mark.attrs?.['heading'] as string) || '';
        const alias = (mark.attrs?.['alias'] as string) || '';
        const defaultText = heading ? `${target} > ${heading}` : (target.includes('/') ? target.slice(target.lastIndexOf('/') + 1) : target);
        t = formatWikilink(target, {
          heading: heading || undefined,
          alias: alias || (t !== defaultText && t !== target ? t : undefined)
        });
      }
    }

    // Only white space: it is written as it is and does not open or close any marks
    if (t.trim() === '') {
      out += t;
      continue;
    }

    const wrappers = marks
      .filter((m) => WRAP_ORDER.includes(m.type))
      .sort((a, b) => WRAP_ORDER.indexOf(a.type) - WRAP_ORDER.indexOf(b.type));

    // Keep the marks already open that this text also has, close the rest, open what is new
    let keep = 0;
    while (keep < active.length && wrappers.some((w) => markKey(w) === markKey(active[keep] as InlineMark))) keep++;
    closeDownTo(keep);

    const lead = /^\s*/.exec(t)?.[0] ?? '';
    out += lead;
    for (const w of wrappers) {
      if (active.some((a) => markKey(a) === markKey(w))) continue;
      out += openDelimiter(w);
      active.push(w);
    }
    out += t.slice(lead.length);
  }
  closeDownTo(0);

  return out;
}

/** Language of the code block that shows broken frontmatter at the top of a note. */
export const BROKEN_FRONTMATTER_LANGUAGE = 'yaml';

/**
 * Splits the block that shows broken frontmatter (see markdownToTipTapDoc) off the top of an
 * editor document. `frontmatter` is its text exactly as it should be written ('---' to the
 * closing '---'), or null when the note has no such block (an unclosed '---' is body text).
 */
export function splitBrokenFrontmatter(doc: TipTapDocJSON): {
  frontmatter: string | null;
  rest: TipTapNodeJSON[];
} {
  const first = doc.content[0];
  if (first?.type === 'codeBlock' && first.attrs?.['language'] === BROKEN_FRONTMATTER_LANGUAGE) {
    const text = getNodeRawText(first);
    const lines = text.split('\n');
    const last = lines[lines.length - 1];
    if (lines.length >= 2 && lines[0] === '---' && (last === '---' || last === '...')) {
      return { frontmatter: text, rest: doc.content.slice(1) };
    }
  }
  return { frontmatter: null, rest: doc.content };
}

/**
 * Converts a markdown string into TipTap document JSON.
 */
export function markdownToTipTapDoc(source: string): TipTapDocJSON {
  const blocks = blockSplitter(source);
  const content: TipTapNodeJSON[] = [];

  for (const block of blocks) {
    if (block.type === 'blank_lines') {
      continue;
    }

    if (block.type === 'frontmatter') {
      const fm = parseFrontmatter(source);
      if (fm.isBroken) {
        // Broken frontmatter: shown as it is, in one block, so it can be saved byte for byte
        content.push({
          type: 'codeBlock',
          attrs: { language: BROKEN_FRONTMATTER_LANGUAGE },
          content: [{ type: 'text', text: block.raw.replace(/\r?\n$/, '').replace(/\r\n/g, '\n') }]
        });
      }
      // Valid frontmatter is preserved in raw format and rendered in Properties line under title
      continue;
    }

    if (block.type === 'heading') {
      const match = block.raw.match(/^([ ]{0,3}#{1,6})[ \t]+(.*)$/m);
      const level = match?.[1]?.trim().length ?? 1;
      const text = match?.[2]?.trim() ?? block.raw.trim();
      content.push({
        type: 'heading',
        attrs: { level },
        content: parseInlineMarkdown(text)
      });
      continue;
    }

    if (block.type === 'code_block') {
      // block.raw ends with its line break, so drop it before looking for the closing fence
      const lines = block.raw.replace(/\r?\n$/, '').split(/\r?\n/);
      const firstLine = lines[0] ?? '```';
      const langMatch = firstLine.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
      const language = langMatch?.[2]?.trim() || null;
      // The closing fence is optional: an unterminated block runs to the end of the note
      const openFence = langMatch?.[1] ?? '```';
      const lastLine = lines.length > 1 ? (lines[lines.length - 1] ?? '') : '';
      const closeMatch = lastLine.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
      const hasClosingFence =
        closeMatch?.[1] !== undefined &&
        closeMatch[1][0] === openFence[0] &&
        closeMatch[1].length >= openFence.length;
      const codeLines = lines.slice(1, hasClosingFence ? -1 : undefined);
      const codeText = codeLines.join('\n');
      content.push({
        type: 'codeBlock',
        attrs: { language },
        content: codeText ? [{ type: 'text', text: codeText }] : []
      });
      continue;
    }

    if (block.type === 'thematic_break') {
      content.push({
        type: 'horizontalRule'
      });
      continue;
    }

    if (block.type === 'blockquote') {
      const rawLines = block.raw.split(/\r?\n/);
      const firstLine = rawLines[0] ?? '';

      // Check for Callout syntax: > [!type][+-]? Title
      const calloutMatch = firstLine.match(/^[ ]{0,3}>[ \t]*\[!([a-zA-Z0-9_-]+)\]([+-]?)[ \t]*(.*)$/);

      if (calloutMatch) {
        // The type keeps the name it was written with ([!NOTE], [!My_Type]); colours and icons
        // compare it without regard to case
        const type = calloutMatch[1] || 'info';
        const marker = calloutMatch[2] || null;
        const title = calloutMatch[3]?.trim() || '';
        const isFolded = marker === '-';

        // Extract body lines
        const bodyLines: string[] = [];
        for (let i = 1; i < rawLines.length; i++) {
          const l = rawLines[i];
          if (l === undefined) continue;
          bodyLines.push(l.replace(/^[ ]{0,3}>[ \t]?/, ''));
        }
        const bodyText = bodyLines
          .join('\n')
          .replace(/^(?:[ \t]*\n)+/, '')
          .trimEnd();

        // The body is read as blocks of its own, so lists, nested callouts, code and the rest stay
        // what they are. The leading line break keeps a body that starts with --- from being read
        // as the note's frontmatter.
        const bodyBlocks: TipTapNodeJSON[] = bodyText
          ? markdownToTipTapDoc(`\n${bodyText}`).content
          : [{ type: 'paragraph', content: [] }];

        content.push({
          type: 'callout',
          attrs: {
            type,
            title,
            marker,
            folded: isFolded
          },
          content: bodyBlocks
        });
        continue;
      }

      // Plain blockquote
      const quoteText = rawLines
        .map((l) => l.replace(/^[ ]{0,3}>[ \t]?/, ''))
        .join('\n')
        .trim();

      const paragraphs = quoteText ? quoteText.split(/\n\s*\n/) : [''];

      content.push({
        type: 'blockquote',
        content: paragraphs.map((p) => ({
          type: 'paragraph',
          content: parseInlineMarkdown(p)
        }))
      });
      continue;
    }

    if (block.type === 'table') {
      const tableLines = block.raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (tableLines.length >= 2) {
        const headerLine = tableLines[0] || '';
        const delimiterLine = tableLines[1] || '';
        const dataLines = tableLines.slice(2);

        // Alignments from delimiter line
        const delimiterCells = delimiterLine
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());
        const alignments = delimiterCells.map((c) => {
          if (c.startsWith(':') && c.endsWith(':')) return 'center';
          if (c.endsWith(':')) return 'right';
          if (c.startsWith(':')) return 'left';
          return null;
        });

        // Header row
        const headerCells = headerLine
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());
        const headerNodes: TipTapNodeJSON[] = headerCells.map((cellText, idx) => ({
          type: 'tableHeader',
          attrs: { align: alignments[idx] ?? null },
          content: [
            {
              type: 'paragraph',
              content: parseInlineMarkdown(cellText)
            }
          ]
        }));

        const rowNodes: TipTapNodeJSON[] = [
          {
            type: 'tableRow',
            content: headerNodes
          }
        ];

        // Data rows
        for (const dLine of dataLines) {
          const cells = dLine
            .split('|')
            .slice(1, -1)
            .map((c) => c.trim());
          const cellNodes: TipTapNodeJSON[] = cells.map((cellText, idx) => ({
            type: 'tableCell',
            attrs: { align: alignments[idx] ?? null },
            content: [
              {
                type: 'paragraph',
                content: parseInlineMarkdown(cellText)
              }
            ]
          }));
          rowNodes.push({
            type: 'tableRow',
            content: cellNodes
          });
        }

        content.push({
          type: 'table',
          content: rowNodes
        });
        continue;
      }
    }

    if (block.type === 'list') {
      const lines = block.raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

      interface StackEntry {
        indent: number;
        listType: 'task' | 'ordered' | 'bullet';
        listNode: TipTapNodeJSON;
        currentItem: TipTapNodeJSON | null;
      }

      const stack: StackEntry[] = [];

      for (const line of lines) {
        // Measure leading indentation: tabs count as 4 columns tab-stop
        let indent = 0;
        for (let i = 0; i < line.length; i++) {
          if (line[i] === ' ') indent += 1;
          else if (line[i] === '\t') indent += 4 - (indent % 4);
          else break;
        }

        // Any single character can be a task state ([-], [?], [!], [>], [<] ...), as in Obsidian
        const taskMatch =
          line.match(/^[ \t]*(?:[-*+])[ \t]+\[([ xX/])\][ \t]*(.*)$/) ??
          line.match(/^[ \t]*(?:[-*+])[ \t]+\[([^\s\]])\](?:[ \t]+(.*))?$/);
        const orderedMatch = line.match(/^[ \t]*(\d+)[.)][ \t]+(.*)$/);
        const bulletMatch = line.match(/^[ \t]*(?:[-*+])[ \t]+(.*)$/);

        let listType: 'task' | 'ordered' | 'bullet' | null = null;
        let itemNode: TipTapNodeJSON | null = null;
        let startNum = 1;

        if (taskMatch) {
          listType = 'task';
          const stateChar = taskMatch[1] || ' ';
          const checked = stateChar === 'x' || stateChar === 'X';
          const itemText = taskMatch[2]?.trim() ?? '';
          itemNode = {
            type: 'taskItem',
            attrs: { checked, stateChar },
            content: [
              {
                type: 'paragraph',
                content: parseInlineMarkdown(itemText)
              }
            ]
          };
        } else if (orderedMatch) {
          listType = 'ordered';
          startNum = parseInt(orderedMatch[1] || '1', 10);
          const itemText = orderedMatch[2]?.trim() ?? '';
          itemNode = {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: parseInlineMarkdown(itemText)
              }
            ]
          };
        } else if (bulletMatch) {
          listType = 'bullet';
          const itemText = bulletMatch[1]?.trim() ?? '';
          itemNode = {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: parseInlineMarkdown(itemText)
              }
            ]
          };
        }

        if (!listType || !itemNode) {
          // Continuation line for the most deeply nested active list item
          if (stack.length > 0) {
            const currentItem = stack[stack.length - 1]!.currentItem;
            const lastPara = currentItem?.content?.[0];
            if (lastPara && lastPara.content) {
              const addedNodes = parseInlineMarkdown(' ' + line.trim());
              lastPara.content.push(...addedNodes);
            }
          }
          continue;
        }

        // Pop stack while the current indent is strictly less than the top entry's indent
        while (stack.length > 0 && indent < stack[stack.length - 1]!.indent) {
          stack.pop();
        }

        const top = stack[stack.length - 1];

        if (!top) {
          // Top-level list item
          const listNode: TipTapNodeJSON = {
            type: listType === 'task' ? 'taskList' : listType === 'ordered' ? 'orderedList' : 'bulletList',
            ...(listType === 'ordered' ? { attrs: { start: startNum } } : {}),
            content: [itemNode]
          };
          content.push(listNode);
          stack.push({
            indent,
            listType,
            listNode,
            currentItem: itemNode
          });
        } else if (indent > top.indent) {
          // Deeper indent: create a nested sublist under top.currentItem
          const parentItem = top.currentItem;
          const listNode: TipTapNodeJSON = {
            type: listType === 'task' ? 'taskList' : listType === 'ordered' ? 'orderedList' : 'bulletList',
            ...(listType === 'ordered' ? { attrs: { start: startNum } } : {}),
            content: [itemNode]
          };
          if (parentItem) {
            if (!parentItem.content) {
              parentItem.content = [];
            }
            parentItem.content.push(listNode);
          } else {
            content.push(listNode);
          }
          stack.push({
            indent,
            listType,
            listNode,
            currentItem: itemNode
          });
        } else {
          // Same indent level
          if (top.listType === listType) {
            top.listNode.content!.push(itemNode);
            top.currentItem = itemNode;
          } else {
            // List type changed at this indent level: start a new list container
            stack.pop();
            const parent = stack[stack.length - 1];
            const listNode: TipTapNodeJSON = {
              type: listType === 'task' ? 'taskList' : listType === 'ordered' ? 'orderedList' : 'bulletList',
              ...(listType === 'ordered' ? { attrs: { start: startNum } } : {}),
              content: [itemNode]
            };
            if (parent && parent.currentItem) {
              if (!parent.currentItem.content) {
                parent.currentItem.content = [];
              }
              parent.currentItem.content.push(listNode);
            } else {
              content.push(listNode);
            }
            stack.push({
              indent,
              listType,
              listNode,
              currentItem: itemNode
            });
          }
        }
      }

      continue;
    }

    // Check if block is a standalone Image: ![alt|400|center](url) or ![alt](url)
    const trimmed = block.raw.trim();
    const imageMatch = trimmed.match(/^!\[([^\]|]*)(?:\|(\d+))?(?:\|(left|center|right))?\]\(([^\)]+)\)$/);
    if (imageMatch) {
      const alt = imageMatch[1] || '';
      const width = imageMatch[2] ? parseInt(imageMatch[2], 10) : null;
      // SCHEMA.md: left writes nothing extra, so an image with no alignment is left aligned
      const alignment = (imageMatch[3] as 'left' | 'center' | 'right') || 'left';
      const src = imageMatch[4] || '';

      // Non-inline format (e.g. HEIC, PDF, etc.) written with ![] -> render as fileChip
      if (!isInlineImageExtension(src) && getFileExtension(src)) {
        const name = alt || src.split('/').pop() || 'Attachment';
        content.push({
          type: 'fileChip',
          attrs: {
            name,
            path: src,
            fileType: getFileTypeBadge(name || src),
            size: '',
            missing: false
          }
        });
        continue;
      }

      content.push({
        type: 'image',
        attrs: {
          src,
          alt,
          width,
          alignment
        }
      });
      continue;
    }

    // Check if block is a standalone File Chip: [filename.ext](path)
    const fileChipMatch = trimmed.match(/^\[([^\]]+)\]\(([^\)]+)\)$/);
    if (fileChipMatch) {
      const name = fileChipMatch[1] || 'Attachment';
      const path = fileChipMatch[2] || '';
      const hasExt = Boolean(getFileExtension(name) || getFileExtension(path));
      const isAttPath = path.includes('attachments/');

      if (hasExt || isAttPath) {
        content.push({
          type: 'fileChip',
          attrs: {
            name,
            path,
            fileType: getFileTypeBadge(name || path),
            size: '',
            missing: false
          }
        });
        continue;
      }
    }

    // Paragraph or generic text block
    content.push({
      type: 'paragraph',
      content: parseInlineMarkdown(trimmed)
    });
  }

  if (content.length === 0) {
    content.push({
      type: 'paragraph',
      content: []
    });
  }

  return {
    type: 'doc',
    content
  };
}

/**
 * Converts TipTap document JSON into a serialized Markdown string.
 */
export function tipTapDocToMarkdown(doc: TipTapDocJSON): string {
  if (!doc.content || doc.content.length === 0) return '';

  const blocks: string[] = [];

  for (const node of doc.content) {
    if (node.type === 'heading') {
      const level = (node.attrs?.['level'] as number) || 1;
      const text = serializeInlineNodes(node.content);
      blocks.push(`${'#'.repeat(level)} ${text}`);
      continue;
    }

    if (node.type === 'paragraph') {
      const text = serializeInlineNodes(node.content);
      blocks.push(text);
      continue;
    }

    if (node.type === 'codeBlock') {
      const lang = (node.attrs?.['language'] as string) || '';
      const text = getNodeRawText(node);
      blocks.push(`\`\`\`${lang}\n${text}\n\`\`\``);
      continue;
    }

    if (node.type === 'horizontalRule') {
      blocks.push('---');
      continue;
    }

    if (node.type === 'blockquote') {
      const quoted = serializeBlockquote(node);
      blocks.push(quoted);
      continue;
    }

    if (node.type === 'callout') {
      const quoted = serializeCallout(node);
      blocks.push(quoted);
      continue;
    }

    if (node.type === 'table') {
      const rows = node.content ?? [];
      if (rows.length > 0) {
        const tableLines: string[] = [];
        const headerRow = rows[0];
        const headerCells = headerRow?.content ?? [];
        const headers = headerCells.map((c) => serializeInlineNodes(c.content).trim());
        tableLines.push(`| ${headers.join(' | ')} |`);

        // Delimiter line
        const delimiters = headerCells.map((c) => {
          const align = c.attrs?.['align'];
          if (align === 'center') return ':---:';
          if (align === 'right') return '---:';
          return '---';
        });
        tableLines.push(`| ${delimiters.join(' | ')} |`);

        // Data rows
        for (let r = 1; r < rows.length; r++) {
          const dCells = rows[r]?.content ?? [];
          const values = dCells.map((c) => serializeInlineNodes(c.content).trim());
          tableLines.push(`| ${values.join(' | ')} |`);
        }
        blocks.push(tableLines.join('\n'));
        continue;
      }
    }

    if (node.type === 'image') {
      const src = (node.attrs?.['src'] as string) || '';
      const alt = (node.attrs?.['alt'] as string) || '';
      const width = node.attrs?.['width'] as number | null;
      const alignment = (node.attrs?.['alignment'] as string) || 'left';

      blocks.push(`![${imageDescriptor(alt, width, alignment)}](${src})`);
      continue;
    }

    if (node.type === 'fileChip') {
      const name = (node.attrs?.['name'] as string) || 'Attachment';
      const path = (node.attrs?.['path'] as string) || '';
      blocks.push(`[${name}](${path})`);
      continue;
    }

    if (node.type === 'taskList') {
      blocks.push(serializeTaskList(node));
      continue;
    }

    if (node.type === 'bulletList') {
      blocks.push(serializeBulletList(node));
      continue;
    }

    if (node.type === 'orderedList') {
      blocks.push(serializeOrderedList(node));
      continue;
    }

    // Fallback
    const text = serializeInlineNodes(node.content) || getNodeRawText(node);
    if (text) {
      blocks.push(text);
    }
  }

  return blocks.join('\n\n') + '\n';
}

/**
 * The markdown the editor writes for one block of the original note. planSave compares this
 * with the saved text to find blocks the edit did not touch and keep their original bytes.
 */
export function canonicalizeMarkdownBlock(raw: string): string {
  return tipTapDocToMarkdown(markdownToTipTapDoc(raw));
}

function serializeBlockquote(node: TipTapNodeJSON): string {
  const children = node.content ?? [];
  if (children.length === 0) {
    return '>';
  }

  const hasBlockChildren = children.some((c) =>
    [
      'paragraph',
      'heading',
      'codeBlock',
      'bulletList',
      'orderedList',
      'taskList',
      'blockquote',
      'table',
      'callout',
      'horizontalRule',
      'image',
      'fileChip'
    ].includes(c.type)
  );

  let innerText = '';
  if (hasBlockChildren) {
    const childBlocks = children.map((c) => serializeBlockNode(c));
    innerText = childBlocks.join('\n\n');
  } else {
    innerText = serializeInlineNodes(children);
  }

  return innerText
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');
}

function serializeCallout(node: TipTapNodeJSON): string {
  const type = (node.attrs?.['type'] as string) || 'info';
  // The - and + markers are only the state a callout starts in. Folding or opening it in the
  // editor never changes them, so a callout written without one is saved without one.
  const marker = (node.attrs?.['marker'] as string) || '';
  const title = (node.attrs?.['title'] as string) || '';
  const headerLine = `> [!${type}]${marker}${title ? ` ${title}` : ''}`;

  const children = node.content ?? [];
  if (children.length === 0) {
    return headerLine;
  }

  const hasBlockChildren = children.some((c) =>
    [
      'paragraph',
      'heading',
      'codeBlock',
      'bulletList',
      'orderedList',
      'taskList',
      'blockquote',
      'table',
      'callout',
      'horizontalRule',
      'image',
      'fileChip'
    ].includes(c.type)
  );

  let innerText = '';
  if (hasBlockChildren) {
    const childBlocks = children.map((c) => serializeBlockNode(c));
    innerText = childBlocks.join('\n\n');
  } else {
    innerText = serializeInlineNodes(children);
  }

  if (!innerText.trim()) {
    return headerLine;
  }

  const bodyLines = innerText
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');

  return `${headerLine}\n${bodyLines}`;
}

function serializeBlockNode(node: TipTapNodeJSON): string {
  if (node.type === 'heading') {
    const level = (node.attrs?.['level'] as number) || 1;
    const text = serializeInlineNodes(node.content);
    return `${'#'.repeat(level)} ${text}`;
  }

  if (node.type === 'paragraph') {
    return serializeInlineNodes(node.content);
  }

  if (node.type === 'codeBlock') {
    const lang = (node.attrs?.['language'] as string) || '';
    const text = getNodeRawText(node);
    return `\`\`\`${lang}\n${text}\n\`\`\``;
  }

  if (node.type === 'horizontalRule') {
    return '---';
  }

  if (node.type === 'blockquote') {
    return serializeBlockquote(node);
  }

  if (node.type === 'callout') {
    return serializeCallout(node);
  }

  if (node.type === 'table') {
    const rows = node.content ?? [];
    if (rows.length > 0) {
      const tableLines: string[] = [];
      const headerRow = rows[0];
      const headerCells = headerRow?.content ?? [];
      const headers = headerCells.map((c) => serializeInlineNodes(c.content).trim());
      tableLines.push(`| ${headers.join(' | ')} |`);

      // Delimiter line
      const delimiters = headerCells.map((c) => {
        const align = c.attrs?.['align'];
        if (align === 'center') return ':---:';
        if (align === 'right') return '---:';
        return '---';
      });
      tableLines.push(`| ${delimiters.join(' | ')} |`);

      // Data rows
      for (let r = 1; r < rows.length; r++) {
        const dCells = rows[r]?.content ?? [];
        const values = dCells.map((c) => serializeInlineNodes(c.content).trim());
        tableLines.push(`| ${values.join(' | ')} |`);
      }
      return tableLines.join('\n');
    }
    return '';
  }

  if (node.type === 'image') {
    const src = (node.attrs?.['src'] as string) || '';
    const alt = (node.attrs?.['alt'] as string) || '';
    const width = node.attrs?.['width'] as number | null;
    const alignment = (node.attrs?.['alignment'] as string) || 'left';

    return `![${imageDescriptor(alt, width, alignment)}](${src})`;
  }

  if (node.type === 'fileChip') {
    const name = (node.attrs?.['name'] as string) || 'Attachment';
    const path = (node.attrs?.['path'] as string) || '';
    return `[${name}](${path})`;
  }

  if (node.type === 'taskList') {
    return serializeTaskList(node);
  }

  if (node.type === 'bulletList') {
    return serializeBulletList(node);
  }

  if (node.type === 'orderedList') {
    return serializeOrderedList(node);
  }

  if (node.type === 'text') {
    return serializeInlineNodes([node]);
  }

  // Fallback
  return serializeInlineNodes(node.content) || getNodeRawText(node);
}

function serializeListItem(item: TipTapNodeJSON, prefix: string): string {
  const children = item.content ?? [];
  if (children.length === 0) {
    return prefix.trimEnd();
  }

  const hasBlockChildren = children.some((c) =>
    [
      'paragraph',
      'heading',
      'codeBlock',
      'bulletList',
      'orderedList',
      'taskList',
      'blockquote',
      'table',
      'callout',
      'horizontalRule',
      'image',
      'fileChip'
    ].includes(c.type)
  );

  if (!hasBlockChildren) {
    const text = serializeInlineNodes(children);
    const lines = text.split('\n');
    const resultLines: string[] = [];
    resultLines.push(`${prefix}${lines[0] ?? ''}`);
    for (let i = 1; i < lines.length; i++) {
      resultLines.push(lines[i] ? `  ${lines[i]}` : '');
    }
    return resultLines.join('\n');
  }

  const resultLines: string[] = [];
  const firstChild = children[0]!;
  let firstBlockText = '';
  if (firstChild.type === 'paragraph') {
    firstBlockText = serializeInlineNodes(firstChild.content);
  } else {
    firstBlockText = serializeBlockNode(firstChild);
  }

  const firstLines = firstBlockText.split('\n');
  resultLines.push(`${prefix}${firstLines[0] ?? ''}`);
  for (let i = 1; i < firstLines.length; i++) {
    resultLines.push(firstLines[i] ? `  ${firstLines[i]}` : '');
  }

  for (let cIdx = 1; cIdx < children.length; cIdx++) {
    const child = children[cIdx]!;
    const childText = serializeBlockNode(child);
    if (!childText) continue;
    const childLines = childText.split('\n');
    for (const line of childLines) {
      resultLines.push(line ? `  ${line}` : '');
    }
  }

  return resultLines.join('\n');
}

function serializeTaskList(node: TipTapNodeJSON): string {
  const items: string[] = [];
  for (const item of node.content ?? []) {
    const stateChar = (item.attrs?.['stateChar'] as string) || '';
    const checked = Boolean(item.attrs?.['checked']);
    const mark = stateChar && stateChar !== ' ' ? stateChar : checked ? 'x' : ' ';
    items.push(serializeListItem(item, `- [${mark}] `));
  }
  return items.join('\n');
}

function serializeBulletList(node: TipTapNodeJSON): string {
  const items: string[] = [];
  for (const item of node.content ?? []) {
    items.push(serializeListItem(item, '- '));
  }
  return items.join('\n');
}

function serializeOrderedList(node: TipTapNodeJSON): string {
  const items: string[] = [];
  let idx = (node.attrs?.['start'] as number) || 1;
  for (const item of node.content ?? []) {
    items.push(serializeListItem(item, `${idx++}. `));
  }
  return items.join('\n');
}

function getNodeRawText(node: TipTapNodeJSON): string {
  if (node.text) return node.text;
  if (!node.content) return '';
  return node.content.map(getNodeRawText).join('');
}
