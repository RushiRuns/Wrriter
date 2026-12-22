import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';

/**
 * Whether HTML on the clipboard (or in a drop) is read by the editor itself, with the schema's own
 * parse rules, or only its plain text is used.
 */

/** HTML a ProseMirror editor put there: Wrriter's own copy, cut and drag */
const EDITOR_HTML = /\sdata-pm-slice=/;

/** Tags that carry meaning. <p>, <div> and <span> are only wrappers */
const MEANINGFUL_TAG = /<(?:h[1-6]|ul|ol|table|blockquote|pre|strong|b|em|i|s|del|strike|code|mark|img|hr)(?=[\s/>])/i;
const LINK_TAG = /<a\b[^>]*\shref\s*=/i;
const MEANINGFUL_STYLE = /font-weight\s*:\s*(?:bold|[6-9]00)|font-style\s*:\s*italic|line-through/i;

/** Markdown written as text: a block marker at the start of a line, or bold or a link in it */
const MARKDOWN_TEXT =
  /^[ \t]{0,3}(?:#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|>[ \t]|```|\|.*\|)|\*\*[^*\n]+\*\*|\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\)/m;

/** Whether a ProseMirror editor wrote this HTML, so it says itself how it joins what is around it */
export function isEditorHtml(html: string): boolean {
  return EDITOR_HTML.test(html);
}

/**
 * A list, table, quote or heading from another app stays one, also when it lands on a line that
 * already has text. Only paragraphs at its ends run into that line.
 */
export function keepBlocksWhole(slice: Slice): Slice {
  const { content } = slice;
  return new Slice(
    content,
    content.firstChild?.type.name === 'paragraph' ? slice.openStart : 0,
    content.lastChild?.type.name === 'paragraph' ? slice.openEnd : 0
  );
}

/** An address a picture would have to be loaded from, which the editor never does (ADR-W07) */
const WEB_PICTURE = /^(?:https?:)?\/\//i;

/** A picture from a web page would show as broken, so it is pasted as a link to it */
export function linkWebPictures(slice: Slice): Slice {
  const rewrite = (fragment: Fragment): Fragment => {
    const nodes: PMNode[] = [];
    fragment.forEach((node) => {
      const src = node.type.name === 'image' ? String(node.attrs['src'] ?? '') : '';
      const { schema } = node.type;
      const link = schema.marks['webLink'];
      if (WEB_PICTURE.test(src) && link) {
        const label = String(node.attrs['alt'] || 'image');
        nodes.push(schema.nodes['paragraph']!.create(null, schema.text(label, [link.create({ href: src })])));
      } else {
        nodes.push(node.isText || node.isLeaf ? node : node.copy(rewrite(node.content)));
      }
    });
    return Fragment.from(nodes);
  };
  return new Slice(rewrite(slice.content), slice.openStart, slice.openEnd);
}

/** A tag or a comment; attribute values may hold a ">" */
const TOKEN = /(<!--[\s\S]*?-->|<(?:[^<>"']|"[^"]*"|'[^']*')*>)/;
/** Tags whose edges swallow the spaces next to them, as a browser shows them */
const BLOCK_TAG = /^<\/?(?:p|div|li|ul|ol|h[1-6]|table|thead|tbody|tr|td|th|blockquote|body|html|br)(?![\w:-])/i;
const VOID_TAG = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
/** Styles under which the line breaks in the source are part of the text */
const KEEPS_SPACES = /white-space\s*:\s*(?:pre|break-spaces)/i;

/**
 * Line breaks in the HTML of another app are only where its source wraps (Word wraps every 80
 * characters or so), and a paragraph here would keep them. They become the space a browser shows,
 * except in preformatted text.
 */
function joinSourceLines(html: string): string {
  const open: Array<{ name: string; keeps: boolean }> = [];
  const parts = html.split(TOKEN);
  return parts
    .map((part, i) => {
      if (i % 2 === 0) {
        if (open.some((element) => element.keeps)) return part;
        let text = part.replace(/[ \t\r\n\f]+/g, ' ');
        if (i === 0 || BLOCK_TAG.test(parts[i - 1]!)) text = text.replace(/^ /, '');
        if (i === parts.length - 1 || BLOCK_TAG.test(parts[i + 1]!)) text = text.replace(/ $/, '');
        return text;
      }
      const tag = /^<(\/?)([a-z][\w:-]*)/i.exec(part);
      if (!tag) return part;
      const name = tag[2]!.toLowerCase();
      if (tag[1]) {
        const at = open.map((element) => element.name).lastIndexOf(name);
        if (at >= 0) open.length = at;
      } else if (!VOID_TAG.test(name) && !part.endsWith('/>')) {
        open.push({ name, keeps: name === 'pre' || name === 'textarea' || KEEPS_SPACES.test(part) });
      }
      return part;
    })
    .join('');
}

const PARAGRAPH = /<p\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/p>/gi;
/** Word's way of saying that a paragraph is a list point, and how deep */
const WORD_LEVEL = /mso-list\s*:\s*l\d+\s+level(\d+)/i;
/** The bullet or number Word types at the start of a point, for apps that have no lists */
const WORD_MARKER = /<!(?:--)?\[if !supportLists\](?:--)?>([\s\S]*?)<!(?:--)?\[endif\](?:--)?>/i;
const NUMBER_MARKER = /^\(?(\d+|[a-z]{1,4})[.)]$/i;

/** Word copies a list as paragraphs with a typed bullet. They are made into lists again */
function listsFromWord(html: string): string {
  if (!/mso-list/i.test(html)) return html;
  const open: Array<{ level: number; tag: 'ul' | 'ol' }> = [];
  let out = '';
  let last = 0;
  const closeDeeperThan = (level: number) => {
    while (open.length && open[open.length - 1]!.level > level) out += `</li></${open.pop()!.tag}>`;
  };
  for (const paragraph of html.matchAll(PARAGRAPH)) {
    const depth = WORD_LEVEL.exec(paragraph[1]!)?.[1];
    if (!depth) continue;
    const between = html.slice(last, paragraph.index);
    // Anything else between two points ends the list
    if (between.replace(/<!--[\s\S]*?-->/g, '').trim()) {
      closeDeeperThan(0);
      out += between;
    }
    const marker = (WORD_MARKER.exec(paragraph[2]!)?.[1] ?? '').replace(/<[^>]*>|&nbsp;/g, ' ').trim();
    const number = NUMBER_MARKER.exec(marker);
    const tag = number ? 'ol' : 'ul';
    const level = Number(depth);
    closeDeeperThan(level);
    const top = open[open.length - 1];
    if (top && top.level === level && top.tag === tag) {
      out += '</li><li>';
    } else {
      if (top && top.level === level) out += `</li></${open.pop()!.tag}>`;
      const start = number && /^\d+$/.test(number[1]!) && number[1] !== '1' ? ` start="${number[1]}"` : '';
      out += `<${tag}${start}><li>`;
      open.push({ level, tag });
    }
    out += `<p>${paragraph[2]!.replace(WORD_MARKER, '')}</p>`;
    last = paragraph.index! + paragraph[0].length;
  }
  closeDeeperThan(0);
  return out + html.slice(last);
}

/** A picture that is a file on this computer, or a part of an email: neither can be loaded */
const UNREACHABLE_PICTURE = /<img\b(?=(?:[^<>"']|"[^"]*"|'[^']*')*?\ssrc\s*=\s*["']?(?:file|cid):)(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;

/** HTML from another app, put into the shape the editor reads; and whether a picture was left out */
export function tidyForeignHtml(html: string): { html: string; lostPictures: boolean } {
  const reachable = html.replace(UNREACHABLE_PICTURE, '');
  // Word's empty lines hold one space that is not meant as text
  const emptied = reachable.replace(/<o:p>(?:\s|&nbsp;)*<\/o:p>/gi, '');
  return { html: joinSourceLines(listsFromWord(emptied)), lostPictures: reachable !== html };
}

/** A line that opens something indented under it, as "def f():" or "function f() {" do */
const OPENS_BLOCK = /[:{([>][ \t]*$/;
/** A line of markdown's own lists and quotes, which indent what is under them too */
const LIST_OR_QUOTE = /^[ \t]*(?:[-*+]|\d+[.)]|>)(?:[ \t]|$)/;

const indentOf = (line: string): number => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;

/**
 * Indented code written as plain text, which read as markdown would lose its shape: a line opens a
 * block and the line right under it is indented further. Text that is plainly markdown is not.
 */
export function looksLikeIndentedCode(text: string): boolean {
  if (/^[ \t]{0,3}(?:```|~~~)/m.test(text)) return false;
  const lines = text.split(/\r?\n/);
  const first = lines.find((line) => line.trim()) ?? '';
  if (LIST_OR_QUOTE.test(first) || /^#{1,6}[ \t]/.test(first)) return false;
  return lines.some((line, i) => {
    const next = lines[i + 1] ?? '';
    return (
      next.trim() !== '' &&
      OPENS_BLOCK.test(line) &&
      !LIST_OR_QUOTE.test(line) &&
      !LIST_OR_QUOTE.test(next) &&
      indentOf(next) >= indentOf(line) + 2
    );
  });
}

function hasFormatting(html: string): boolean {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, '')
    // Google Docs wraps everything in a <b> that is not bold
    .replace(/<b\b[^>]*font-weight\s*:\s*(?:normal|400)[^>]*>/gi, '');
  return MEANINGFUL_TAG.test(body) || LINK_TAG.test(body) || MEANINGFUL_STYLE.test(body);
}

export function shouldReadAsHtml(html: string, plain: string, types: readonly string[]): boolean {
  if (!html) return false;
  if (EDITOR_HTML.test(html) || !plain.trim()) return true;
  // A code editor styles its text, but what was copied is the text
  if (types.includes('vscode-editor-data')) return false;
  if (hasFormatting(html)) return true;
  // Only wrappers: markdown is read as markdown and code as code, anything else keeps the lines of
  // the HTML
  return !MARKDOWN_TEXT.test(plain) && !looksLikeIndentedCode(plain);
}
