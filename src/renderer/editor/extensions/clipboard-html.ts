import { Slice } from '@tiptap/pm/model';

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
  // Only wrappers: markdown is read as markdown, anything else keeps the lines of the HTML
  return !MARKDOWN_TEXT.test(plain);
}
