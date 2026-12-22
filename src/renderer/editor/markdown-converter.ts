import {
  blockSplitter,
  closesFence,
  colWidthsComment,
  fenceOpenedBy,
  INDENTED_CODE_REGEX,
  parseColWidthsComment,
  type MarkdownBlock
} from '../../shared/markdown/blocks';
import { parseFrontmatter } from '../../shared/domain/frontmatter';
import { parseWikilinkContent, formatWikilink } from '../../shared/domain/wikilinks';
import {
  isInlineImageExtension,
  getFileExtension,
  getFileTypeBadge,
  decodeAttachmentPath
} from '../../shared/domain/attachments';
import {
  LINK_DESTINATION,
  LINK_LABEL,
  URL_DESTINATION,
  escapeLinkLabel,
  safeDestination,
  splitDestination,
  unescapeLinkLabel
} from '../../shared/markdown/link-patterns';
import { BARE_URL_SOURCE, bareUrlHref, trimBareUrl } from '../../shared/markdown/bare-urls';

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

/** An image alone in its block: ![alt|400|center](address "title"). The alt text holds no | */
const STANDALONE_IMAGE = new RegExp(
  String.raw`^!\[((?:\\.|\[[^\[\]|\n]*\]|[^\[\]\\|\n])*)(?:\|(\d*))?(?:\|(left|center|right))?\]\((${LINK_DESTINATION})\)$`
);

/** A link alone in its block, which is a file chip when it points at a file */
const STANDALONE_LINK = new RegExp(String.raw`^\[((?!\])${LINK_LABEL})\]\((${LINK_DESTINATION})\)$`);

/** Ends in a file extension: ".pdf", but not the ". Smith" of a name or the ".0)" of an address */
const ENDS_IN_EXTENSION = /\.[a-z0-9]{1,10}$/i;

/** An address outside the vault (https:, mailto:, www.). A drive letter such as C: is not one */
const WEB_ADDRESS = /^(?:[a-z][a-z0-9+.-]+:|\/\/|www\.)/i;

const imageMarkdown = (attrs: Record<string, unknown> | undefined): string => {
  const alt = escapeLinkLabel((attrs?.['alt'] as string) || '');
  const width = attrs?.['width'] as number | null;
  const alignment = (attrs?.['alignment'] as string) || 'left';
  return `![${imageDescriptor(alt, width, alignment)}](${destinationOf(attrs, 'src')})`;
};

const fileChipMarkdown = (attrs: Record<string, unknown> | undefined): string =>
  `[${escapeLinkLabel((attrs?.['name'] as string) || 'Attachment')}](${destinationOf(attrs, 'path')})`;

/** The address of an image or a chip, followed by its title when it has one */
const destinationOf = (attrs: Record<string, unknown> | undefined, key: 'src' | 'path'): string => {
  const title = (attrs?.['title'] as string) || '';
  const address = safeDestination((attrs?.[key] as string) || '');
  return title ? `${address} ${title}` : address;
};

// Tokens that are read whole and never contain emphasis delimiters of their own:
// 1: Wikilink [[target|alias]]
// 3: Link [text](url) (web url or vault markdown note), its text is read for marks inside it
// 6: Code `code`
// 8: Strike ~~text~~, its text is read for marks inside it
// 10: Highlight <mark class="wr-m2">text</mark>, colour 1 to 5 (decision 1). ==text== stays plain text
// 13: Coloured text <span class="wr-c3">text</span>, colour 1 to 5
const ATOM_SOURCE = [
  /(\[\[([^\]\n]+)\]\])/.source,
  String.raw`(\[((?!\])${LINK_LABEL})\]\((${URL_DESTINATION})\))`,
  /(`([^`]+)`)/.source,
  /(~~([^~]+)~~)/.source,
  /(<mark class="wr-m([1-5])">([\s\S]+?)<\/mark>)/.source,
  /(<span class="wr-c([1-5])">([\s\S]+?)<\/span>)/.source,
  // 16: A web address written as it is
  `(${BARE_URL_SOURCE})`
].join('|');

export function parseInlineMarkdown(text: string, inLink = false): TipTapNodeJSON[] {
  if (!text) return [];

  const ATOM_REGEX = new RegExp(ATOM_SOURCE, 'g');

  const pieces: InlinePiece[] = [];
  const pushText = (chunk: string, prevIsAtom: boolean, nextIsAtom: boolean) => {
    if (!chunk) return;
    splitEmphasisRuns(chunk, prevIsAtom, nextIsAtom, pieces);
  };

  let lastIndex = 0;
  let prevIsAtom = false;
  let match: RegExpExecArray | null;

  while ((match = ATOM_REGEX.exec(text)) !== null) {
    // The signs after an address are not part of it. Inside a link's text there is no second link
    const url = match[16] ? trimBareUrl(match[16]) : null;
    if (match[16]) {
      if (!url || inLink) continue;
      ATOM_REGEX.lastIndex = match.index + url.length;
    }

    pushText(text.slice(lastIndex, match.index), prevIsAtom, true);

    let nodes: TipTapNodeJSON[];
    let hasCode = false;
    if (url) {
      nodes = [{ type: 'text', text: url, marks: [{ type: 'webLink', attrs: { href: bareUrlHref(url), bare: true } }] }];
    } else if (match[1]) {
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
      nodes = withMarkAround(parseInlineMarkdown(linkText, true), linkText, {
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
      nodes = withMarkAround(parseInlineMarkdown(markText, inLink), markText, {
        type: 'highlight',
        attrs: { color: Number(match[11]) }
      });
    } else if (match[13]) {
      // Coloured text <span class="wr-cN">text</span>: marks inside it are kept
      const colourText = match[15] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(colourText, inLink), colourText, {
        type: 'textColor',
        attrs: { color: Number(match[14]) }
      });
    } else {
      // Strike ~~text~~
      const strikeText = match[9] ?? '';
      nodes = withMarkAround(parseInlineMarkdown(strikeText, inLink), strikeText, { type: 'strike' });
    }
    pieces.push({ kind: 'atom', nodes, hasCode });

    lastIndex = match.index + (url ?? match[0]).length;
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
    ? `webLink:${m.attrs?.['bare'] ? 'bare:' : ''}${(m.attrs?.['href'] as string) ?? ''}`
    : m.type === 'highlight' || m.type === 'textColor'
      ? `${m.type}:${markColour(m)}`
      : m.type;

const openDelimiter = (m: InlineMark): string => {
  switch (m.type) {
    case 'webLink':
      // A bare address is written as it is
      return m.attrs?.['bare'] ? '' : '[';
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
      return m.attrs?.['bare'] ? '' : `](${safeDestination((m.attrs?.['href'] as string) ?? '')})`;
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
export function markdownToTipTapDoc(source: string, keepEmptyLines = true): TipTapDocJSON {
  const blocks = blockSplitter(source);
  const content: TipTapNodeJSON[] = [];
  // Blank lines not yet shown. One of them only separates two blocks; each one more is an empty line
  let blank = 0;
  let afterFrontmatter = false;
  const addEmptyLines = (count: number) => {
    if (!keepEmptyLines) return;
    for (let i = 0; i < count; i++) content.push({ type: 'paragraph', content: [] });
  };

  for (const block of blocks) {
    if (block.type === 'blank_lines') {
      blank += block.raw.match(/\r\n|\r|\n/g)?.length ?? 1;
      continue;
    }

    if (block.type !== 'frontmatter') {
      addEmptyLines(content.length > 0 || afterFrontmatter ? blank - 1 : blank);
      blank = 0;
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
      afterFrontmatter = true;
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
      const langMatch = firstLine.match(/^([ ]{0,3})(`{3,}|~{3,})(.*)$/);
      if (!langMatch) {
        // An indented code block: four columns off every line
        const code = lines
          .map((l) => (INDENTED_CODE_REGEX.test(l) ? l.replace(INDENTED_CODE_REGEX, '') : l.trimStart()))
          .join('\n');
        content.push({
          type: 'codeBlock',
          attrs: { language: null },
          content: code ? [{ type: 'text', text: code }] : []
        });
        continue;
      }
      const language = langMatch[3]?.trim() || null;
      // The closing fence is optional: an unterminated block runs to the end of the note
      const openFence = langMatch[2] ?? '```';
      const fenceIndent = new RegExp(`^ {0,${langMatch[1]?.length ?? 0}}`);
      const lastLine = lines.length > 1 ? (lines[lines.length - 1] ?? '') : '';
      const closeMatch = lastLine.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
      const hasClosingFence =
        closeMatch?.[1] !== undefined &&
        closeMatch[1][0] === openFence[0] &&
        closeMatch[1].length >= openFence.length;
      const codeLines = lines.slice(1, hasClosingFence ? -1 : undefined);
      const codeText = codeLines.map((l) => l.replace(fenceIndent, '')).join('\n');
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
          ? markdownToTipTapDoc(`\n${bodyText}`, false).content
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
        .replace(/^(?:[ \t]*\n)+/, '')
        .trimEnd();

      // Read as blocks, as a callout's body is: lists, pictures and code in a quote stay what they are
      content.push({
        type: 'blockquote',
        content: quoteText
          ? markdownToTipTapDoc(`\n${quoteText}`, false).content
          : [{ type: 'paragraph', content: [] }]
      });
      continue;
    }

    if (block.type === 'table') {
      let tableLines = block.raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      // The widths the columns were dragged to sit in a comment line above the table
      const savedWidths = tableLines[0] ? parseColWidthsComment(tableLines[0]) : null;
      if (savedWidths) tableLines = tableLines.slice(1);
      if (tableLines.length >= 2) {
        const headerLine = tableLines[0] || '';
        const delimiterLine = tableLines[1] || '';
        const dataLines = tableLines.slice(2);

        // Alignments from delimiter line
        const delimiterCells = splitTableRow(delimiterLine);
        const alignments = delimiterCells.map((c) => {
          if (c.startsWith(':') && c.endsWith(':')) return 'center';
          if (c.endsWith(':')) return 'right';
          if (c.startsWith(':')) return 'left';
          return null;
        });

        // Header row
        const headerCells = splitTableRow(headerLine);
        const headerNodes: TipTapNodeJSON[] = headerCells.map((cellText, idx) => ({
          type: 'tableHeader',
          attrs: { align: alignments[idx] ?? null },
          content: parseTableCell(cellText)
        }));

        const rowNodes: TipTapNodeJSON[] = [
          {
            type: 'tableRow',
            content: headerNodes
          }
        ];

        // Data rows
        for (const dLine of dataLines) {
          const cells = splitTableRow(dLine);
          const cellNodes: TipTapNodeJSON[] = cells.map((cellText, idx) => ({
            type: 'tableCell',
            attrs: { align: alignments[idx] ?? null },
            content: parseTableCell(cellText)
          }));
          rowNodes.push({
            type: 'tableRow',
            content: cellNodes
          });
        }

        content.push({
          type: 'table',
          // Widths that do not match the columns are ignored, so the table lays itself out
          ...(savedWidths && savedWidths.length === headerNodes.length
            ? { attrs: { colWidths: savedWidths } }
            : {}),
          content: rowNodes
        });
        continue;
      }
    }

    if (block.type === 'list') {
      content.push(...readListLines(block.raw.replace(/\r?\n$/, '').split(/\r?\n/), 0));
      continue;
    }

    // Check if block is a standalone Image: ![alt|400|center](url) or ![alt](url)
    const trimmed = block.raw.trim();
    const imageMatch = trimmed.match(STANDALONE_IMAGE);
    if (imageMatch) {
      const alt = unescapeLinkLabel(imageMatch[1] || '');
      const width = imageMatch[2] ? parseInt(imageMatch[2], 10) : null;
      // SCHEMA.md: left writes nothing extra, so an image with no alignment is left aligned
      const alignment = (imageMatch[3] as 'left' | 'center' | 'right') || 'left';
      const { href: src, title } = splitDestination(imageMatch[4] || '');

      // A file in the vault that cannot be shown (HEIC, PDF, etc.) written with ![] -> fileChip.
      // A web address written this way is a picture, whatever it ends in (a.svg?style=flat)
      if (!WEB_ADDRESS.test(src) && !isInlineImageExtension(src) && getFileExtension(src)) {
        const name = alt || decodeAttachmentPath(src.split('/').pop() || '') || 'Attachment';
        content.push({
          type: 'fileChip',
          attrs: {
            name,
            path: src,
            title,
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
          title,
          alt,
          width,
          alignment
        }
      });
      continue;
    }

    // Check if block is a standalone File Chip: [filename.ext](path)
    const fileChipMatch = trimmed.match(STANDALONE_LINK);
    if (fileChipMatch) {
      const name = unescapeLinkLabel(fileChipMatch[1] || '') || 'Attachment';
      const { href: path, title } = splitDestination(fileChipMatch[2] || '');
      const hasExt = ENDS_IN_EXTENSION.test(name) || ENDS_IN_EXTENSION.test(path);
      const isAttPath = path.includes('attachments/');

      // A chip stands for a file in the vault; a web link stays a link, whatever it ends in
      if (!WEB_ADDRESS.test(path) && (hasExt || isAttPath)) {
        content.push({
          type: 'fileChip',
          attrs: {
            name,
            path,
            title,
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

  // Blank lines at the end of the note are all empty lines
  if (content.length > 0) addEmptyLines(blank);
  else addEmptyLines(blank - 1);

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

type ListKind = 'task' | 'ordered' | 'bullet';

interface ListMarker {
  readonly indent: number;
  readonly kind: ListKind;
  /** The number of an ordered item */
  readonly start: number;
  /** What follows the marker on its line */
  readonly text: string;
  /** The column the item's content starts in */
  readonly column: number;
  readonly stateChar: string;
}

const isBlank = (line: string): boolean => line.trim() === '';

/** Leading indentation in columns; a tab moves to the next multiple of four */
function indentOf(line: string): number {
  let columns = 0;
  for (const c of line) {
    if (c === ' ') columns += 1;
    else if (c === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** The line with up to that many columns of indentation taken off */
function dedent(line: string, columns: number): string {
  let removed = 0;
  let i = 0;
  while (i < line.length && removed < columns && (line[i] === ' ' || line[i] === '\t')) {
    removed += line[i] === ' ' ? 1 : 4 - (removed % 4);
    i++;
  }
  return ' '.repeat(Math.max(0, removed - columns)) + line.slice(i);
}

function matchListMarker(line: string): ListMarker | null {
  const indent = indentOf(line);
  // Any single character can be a task state ([-], [?], [!], [>], [<] ...), as in Obsidian
  const task =
    line.match(/^[ \t]*(?:[-*+])[ \t]+\[([ xX/])\][ \t]*(.*)$/) ??
    line.match(/^[ \t]*(?:[-*+])[ \t]+\[([^\s\]])\](?:[ \t]+(.*))?$/);
  if (task) {
    return { indent, kind: 'task', start: 1, text: task[2] ?? '', column: indent + 2, stateChar: task[1] || ' ' };
  }

  const ordered = line.match(/^[ \t]*(\d+)[.)][ \t]+(.*)$/);
  if (ordered) {
    const digits = ordered[1] ?? '1';
    const column = indent + digits.length + 2;
    return { indent, kind: 'ordered', start: parseInt(digits, 10), text: ordered[2] ?? '', column, stateChar: '' };
  }

  const bullet = line.match(/^[ \t]*(?:[-*+])[ \t]+(.*)$/);
  if (bullet) {
    return { indent, kind: 'bullet', start: 1, text: bullet[1] ?? '', column: indent + 2, stateChar: '' };
  }
  return null;
}

/** Whether this line is the start of a block, so it does not run on from the text above it */
function startsBlock(line: string, next: string | undefined): boolean {
  const text = line.trim();
  return (
    fenceOpenedBy(text) !== null ||
    text.startsWith('>') ||
    /^#{1,6}[ \t]/.test(text) ||
    /^(?:-{3,}|\*{3,}|_{3,})$/.test(text) ||
    (text.startsWith('|') && /^\|[ \t]*:?-+/.test(next?.trim() ?? ''))
  );
}

/**
 * Reads lines that hold list items and the blocks around them. `column` is where the content of
 * the item that holds these lines starts (0 at the top level).
 */
function readListLines(lines: readonly string[], column: number): TipTapNodeJSON[] {
  const out: TipTapNodeJSON[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }

    // Four columns past the content, after a blank line, is indented code even if it looks like a list
    const isCode = indentOf(line) >= column + 4 && i > 0 && isBlank(lines[i - 1]!);
    if (!isCode && matchListMarker(line)) {
      i = readList(lines, i, out);
      continue;
    }

    // Other blocks (a second paragraph, code, a quote, a table), up to the next list
    let fence: string | null = null;
    let end = i;
    for (; end < lines.length; end++) {
      const current = lines[end]!;
      if (fence) {
        if (closesFence(current, fence)) fence = null;
        continue;
      }
      if (end > i && matchListMarker(current) && !(isCode && indentOf(current) >= column + 4)) break;
      fence = fenceOpenedBy(current);
    }
    const strip = isCode ? column : indentOf(line);
    const chunk = lines.slice(i, end).map((l) => dedent(l, strip));
    // The leading line break keeps a chunk that starts with --- from being read as frontmatter
    out.push(...markdownToTipTapDoc(`\n${chunk.join('\n')}`, false).content);
    i = end;
  }

  return out;
}

/** Reads the items starting at lines[from] into list nodes; returns the line after the last item */
function readList(lines: readonly string[], from: number, out: TipTapNodeJSON[]): number {
  let kind: ListKind | null = null;
  let list: TipTapNodeJSON | null = null;
  let i = from;

  while (i < lines.length) {
    if (isBlank(lines[i]!)) {
      i++;
      continue;
    }
    const marker = matchListMarker(lines[i]!);
    if (!marker) break;

    // The item's lines: all that is indented past its marker, and text that runs on from it
    let end = i + 1;
    let afterBlank = false;
    for (; end < lines.length; end++) {
      const current = lines[end]!;
      if (isBlank(current)) {
        afterBlank = true;
        continue;
      }
      if (indentOf(current) <= marker.indent && (afterBlank || matchListMarker(current))) break;
      afterBlank = false;
    }

    if (!list || kind !== marker.kind) {
      kind = marker.kind;
      list = {
        type: kind === 'task' ? 'taskList' : kind === 'ordered' ? 'orderedList' : 'bulletList',
        ...(kind === 'ordered' ? { attrs: { start: marker.start } } : {}),
        content: []
      };
      out.push(list);
    }
    list.content!.push(readListItem(marker, lines.slice(i + 1, end)));
    i = end;
  }

  return i;
}

/** An odd number of backslashes at the end: the last one marks a line break, the rest are text */
const ENDS_IN_BREAK = /(?<!\\)(?:\\\\)*\\$/;

function readListItem(marker: ListMarker, body: readonly string[]): TipTapNodeJSON {
  let lines = [...body];
  while (lines.length > 0 && isBlank(lines[lines.length - 1]!)) lines.pop();

  let text = marker.text.trim();
  if (fenceOpenedBy(text) !== null || text.startsWith('>')) {
    // The item starts with a code block or a quote
    lines = [' '.repeat(marker.column) + text, ...lines];
    text = '';
  } else {
    // Lines right under the item's own line, with no blank between, are part of its paragraph
    let k = 0;
    while (
      k < lines.length &&
      !isBlank(lines[k]!) &&
      !matchListMarker(lines[k]!) &&
      !startsBlock(lines[k]!, lines[k + 1])
    ) {
      k++;
    }
    // A line ending in a backslash is a line break (Shift+Enter); any other wrap is a space
    text = [text, ...lines.slice(0, k).map((l) => l.trim())]
      .filter(Boolean)
      .reduce((all, line) => (ENDS_IN_BREAK.test(all) ? `${all.slice(0, -1)}\n${line}` : `${all} ${line}`), '')
      .trimStart();
    lines = lines.slice(k);
  }

  const content: TipTapNodeJSON[] = [
    { type: 'paragraph', content: parseInlineMarkdown(text) },
    ...readListLines(lines, marker.column)
  ];

  if (marker.kind === 'task') {
    const checked = marker.stateChar === 'x' || marker.stateChar === 'X';
    return { type: 'taskItem', attrs: { checked, stateChar: marker.stateChar }, content };
  }
  return { type: 'listItem', content };
}

/** The cells of a table row. The outer pipes are optional, and \| is a pipe inside a cell. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const cells = trimmed.split(/(?<!\\)\|/);
  if (trimmed.startsWith('|')) cells.shift();
  if (cells.length > 0 && trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop();
  const out = cells.map((c) => c.trim().replace(/\\\|/g, '|'));
  return out.length > 0 ? out : [''];
}

/**
 * The blocks of a cell as the editor holds it. <br> (outside code) is a line break, and a picture or
 * file on a line of its own is a picture or file, not the text of its link.
 */
function parseTableCell(text: string): TipTapNodeJSON[] {
  const withBreaks = text
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/<br\s*\/?>/gi, '\n')))
    .join('');

  const blocks: TipTapNodeJSON[] = [];
  let lines: string[] = [];
  const endText = () => {
    if (lines.length > 0) blocks.push({ type: 'paragraph', content: parseInlineMarkdown(lines.join('\n')) });
    lines = [];
  };
  for (const line of withBreaks.split('\n')) {
    const alone = /^!?\[.*\](\(.*\)|\])$/.test(line.trim())
      ? markdownToTipTapDoc(`\n${line.trim()}`, false).content
      : [];
    const [only] = alone;
    if (alone.length === 1 && (only!.type === 'image' || only!.type === 'fileChip')) {
      endText();
      blocks.push(only!);
    } else {
      lines.push(line);
    }
  }
  endText();
  // A cell begins with a line of text, empty or not
  if (blocks[0]?.type !== 'paragraph') blocks.unshift({ type: 'paragraph', content: [] });
  return blocks;
}

/** A heading is one line */
function serializeHeading(node: TipTapNodeJSON): string {
  const level = (node.attrs?.['level'] as number) || 1;
  const text = serializeInlineNodes(node.content).replace(/\s*[\r\n]+\s*/g, ' ');
  return `${'#'.repeat(level)} ${text}`;
}

/** Four columns of indentation would turn a paragraph into a code block, so they are not written */
function serializeParagraph(node: TipTapNodeJSON): string {
  return serializeInlineNodes(node.content).replace(/^(?: {4}| {0,3}\t)[ \t]*/, '');
}

/** A fenced code block, with a fence longer than any that starts a line of the code */
function serializeCodeBlock(node: TipTapNodeJSON): string {
  const lang = (node.attrs?.['language'] as string) || '';
  const text = getNodeRawText(node);
  // A backtick fence cannot have a backtick in its language
  const mark = lang.includes('`') ? '~' : '`';
  const runs = text.matchAll(mark === '`' ? /^[ \t]*(`{3,})/gm : /^[ \t]*(~{3,})/gm);
  let length = 3;
  for (const run of runs) length = Math.max(length, run[1]!.length + 1);
  const fence = mark.repeat(length);
  return `${fence}${lang}\n${text}\n${fence}`;
}

/** A cell is one line of the table: line breaks are written as <br> and pipes as \| */
function serializeTableCell(cell: TipTapNodeJSON): string {
  const children = cell.content ?? [];
  const parts = children.some((c) => c.type !== 'text')
    ? children.map((c) => serializeBlockNode(c))
    : [serializeInlineNodes(children)];
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n')
    .replace(/`[^`]*`/g, (code) => code.replace(/\r?\n/g, ' '))
    .replace(/\r?\n/g, '<br>')
    .replace(/\|/g, '\\|');
}

function serializeTable(node: TipTapNodeJSON): string {
  const rows = node.content ?? [];
  if (rows.length === 0) return '';

  const headerCells = rows[0]?.content ?? [];
  const delimiters = headerCells.map((c) => {
    const align = c.attrs?.['align'];
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    return '---';
  });

  // Column widths, only when the user dragged them and they still match the columns
  const widths = node.attrs?.['colWidths'];
  const widthsLine =
    Array.isArray(widths) &&
    widths.length === headerCells.length &&
    widths.every((w) => typeof w === 'number' && w > 0)
      ? [colWidthsComment(widths as number[])]
      : [];

  const toLine = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [
    ...widthsLine,
    toLine(headerCells.map(serializeTableCell)),
    toLine(delimiters),
    ...rows.slice(1).map((row) => toLine((row.content ?? []).map(serializeTableCell)))
  ].join('\n');
}

/**
 * Converts TipTap document JSON into a serialized Markdown string.
 */
export function tipTapDocToMarkdown(doc: TipTapDocJSON): string {
  if (!doc.content || doc.content.length === 0) return '';

  const blocks: string[] = [];

  for (const node of doc.content) {
    if (node.type === 'heading') {
      blocks.push(serializeHeading(node));
      continue;
    }

    if (node.type === 'paragraph') {
      blocks.push(serializeParagraph(node));
      continue;
    }

    if (node.type === 'codeBlock') {
      blocks.push(serializeCodeBlock(node));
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

    if (node.type === 'table' && (node.content?.length ?? 0) > 0) {
      blocks.push(serializeTable(node));
      continue;
    }

    if (node.type === 'image') {
      blocks.push(imageMarkdown(node.attrs));
      continue;
    }

    if (node.type === 'fileChip') {
      blocks.push(fileChipMarkdown(node.attrs));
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

  return joinBlocks(blocks);
}

/** Blank line between blocks, and one more for each empty line the user left there */
function joinBlocks(blocks: readonly string[]): string {
  let out = '';
  let empty = 0;
  for (const block of blocks) {
    if (block === '') {
      empty++;
      continue;
    }
    out += (out ? '\n\n' : '') + '\n'.repeat(empty) + block;
    empty = 0;
  }
  return out ? out + '\n'.repeat(empty + 1) : '\n'.repeat(Math.max(1, empty));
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
  if (node.type === 'heading') return serializeHeading(node);
  if (node.type === 'paragraph') return serializeParagraph(node);
  if (node.type === 'codeBlock') return serializeCodeBlock(node);

  if (node.type === 'horizontalRule') {
    return '---';
  }

  if (node.type === 'blockquote') {
    return serializeBlockquote(node);
  }

  if (node.type === 'callout') {
    return serializeCallout(node);
  }

  if (node.type === 'table') return serializeTable(node);

  if (node.type === 'image') return imageMarkdown(node.attrs);

  if (node.type === 'fileChip') return fileChipMarkdown(node.attrs);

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

  const isList = (n: TipTapNodeJSON) => ['bulletList', 'orderedList', 'taskList'].includes(n.type);
  // Lines after the first are indented to the item's content: past "1. " for numbers, else two
  const pad = ' '.repeat(/^\d/.test(prefix) ? prefix.length : 2);

  // An item whose own line is empty starts there with its code block, quote or next paragraph
  let parts = children;
  const [first, second] = children;
  if (
    second &&
    first?.type === 'paragraph' &&
    !serializeParagraph(first) &&
    ['paragraph', 'codeBlock', 'blockquote', 'callout'].includes(second.type)
  ) {
    parts = children.slice(1);
  }

  const [head, ...rest] = parts;
  let headText = serializeBlockNode(head!);
  // Wrapped lines of a point are read as one line, so its line breaks are marked
  if (head!.type === 'paragraph') headText = headText.replace(/\n/g, '\\\n');
  const headLines = headText.split('\n');
  const resultLines: string[] = [`${prefix}${headLines[0] ?? ''}`];
  for (const line of headLines.slice(1)) resultLines.push(line ? `${pad}${line}` : '');

  for (const child of rest) {
    const childText = serializeBlockNode(child);
    if (!childText) continue;
    // A blank line keeps a second paragraph, code or quote apart from the text above it
    if (!isList(child)) resultLines.push('');
    for (const line of childText.split('\n')) resultLines.push(line ? `${pad}${line}` : '');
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
