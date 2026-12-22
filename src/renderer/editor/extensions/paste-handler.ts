import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type NodeSelection } from '@tiptap/pm/state';
import type { ResolvedPos } from '@tiptap/pm/model';
import { markdownToTipTapDoc, type TipTapDocJSON } from '../markdown-converter';
import { encodeAttachmentPath } from '../../../shared/domain/attachments';
import { isEditorHtml, keepBlocksWhole, linkWebPictures, looksLikeIndentedCode, shouldReadAsHtml, tidyForeignHtml } from './clipboard-html';
import { Fragment, Slice } from '@tiptap/pm/model';
import { asCellLines } from './table';
import { tableAt } from './table-commands';

/**
 * Extracts plain text from an HTML string without applying any Markdown syntax conversions.
 * Preserves block element line breaks while discarding HTML formatting tags.
 */
export function extractPlainTextFromHtml(html: string): string {
  if (!html) return '';

  if (typeof DOMParser === 'undefined') {
    return html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<\/li>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Remove scripts and styles
  doc.querySelectorAll('script, style, iframe, object, embed').forEach((el) => el.remove());

  // Replace <br> with newlines
  doc.querySelectorAll('br').forEach((br) => {
    br.replaceWith(doc.createTextNode('\n'));
  });

  // Ensure block containers produce newlines
  doc.querySelectorAll('p, div, li, tr').forEach((block) => {
    block.append(doc.createTextNode('\n'));
  });

  return (doc.body.textContent ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** What makes a line a block of its own when markdown reads it */
const BLOCK_START_REGEX = /^[ ]{0,3}(?:#{1,6}\s|[-*+][ \t]|\d+[.)][ \t]|>[ \t]?|`{3,}|~{3,}|\||---|\*\*\*|___|!\[.*\]\(.*\)|<img)/;
/** The same for the marks that are ordinary writing in the middle of a sentence: not a picture */
const BLOCK_WORDS_REGEX = /^[ ]{0,3}(?:#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|>|`{3,}|~{3,}|\||(?:---|\*\*\*|___)[ \t]*$)/;

/**
 * Whether one pasted or dropped line that starts like a block ("# 5", "1984. ") is only words,
 * because it lands after other text on its line.
 */
export function isWordsNotBlock(text: string, $at: ResolvedPos): boolean {
  const line = text.replace(/\r?\n$/, '');
  return $at.parent.isTextblock && $at.parentOffset > 0 && !line.includes('\n') && BLOCK_WORDS_REGEX.test(line);
}

/** A code block holding the text as it was, less the indent that every line of it has */
function codeDoc(text: string): TipTapDocJSON {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+|\s+$/g, '').split('\n');
  const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0].length);
  const common = Math.min(...indents);
  const code = lines.map((line) => line.slice(common)).join('\n');
  return { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: code }] }] };
}

/** A plain line of the note, not a heading and not in a table: where a code block can go */
function canTakeCodeBlock($at: ResolvedPos): boolean {
  if ($at.parent.type.name !== 'paragraph' || !$at.parent.type.schema.nodes['codeBlock']) return false;
  for (let d = $at.depth - 1; d > 0; d--) {
    if ($at.node(d).type.name === 'table') return false;
  }
  return true;
}

export interface PasteHandlerOptions {
  getActiveNotePath?: () => string | null;
  onNotice?: ((message: string) => void) | undefined;
}

export const PasteHandlerExtension = Extension.create<PasteHandlerOptions>({
  name: 'pasteHandler',

  addOptions() {
    return {
      getActiveNotePath: () => null
    };
  },

  addProseMirrorPlugins() {
    let shiftHeld = false;
    let fromOtherApp = false;
    let lostPictures = false;
    const options = this.options;

    return [
      new Plugin({
        key: new PluginKey('pasteHandler'),
        props: {
          // Both run for a paste and for a drop, before the handlers see the slice
          transformPastedHTML(html) {
            fromOtherApp = !isEditorHtml(html);
            lostPictures = false;
            if (!fromOtherApp) return html;
            const tidied = tidyForeignHtml(html);
            lostPictures = tidied.lostPictures;
            return tidied.html;
          },
          transformPasted(slice) {
            if (!fromOtherApp) return slice;
            fromOtherApp = false;
            // Said only when the text came: a picture copied on its own is saved from the clipboard
            if (lostPictures && slice.content.textBetween(0, slice.content.size).trim()) {
              options.onNotice?.('The pictures in that text were not pasted. Copy a picture on its own to paste it.');
            }
            lostPictures = false;
            return linkWebPictures(keepBlocksWhole(slice));
          },
          handleKeyDown(_view, event) {
            shiftHeld = event.shiftKey;
            return false;
          },
          // Shift counts only while it is down. Left over from typing a capital letter, it would make
          // the next Paste from the right-click menu a plain one
          handleDOMEvents: {
            keyup(_view, event) {
              if (!event.shiftKey) shiftHeld = false;
              return false;
            },
            mousedown() {
              shiftHeld = false;
              return false;
            }
          },
          handlePaste(view, event, slice) {
            const clipboardData = event.clipboardData;
            if (!clipboardData) return false;

            const isShift = shiftHeld;
            shiftHeld = false;

            const plainText = clipboardData.getData('text/plain');
            const htmlText = clipboardData.getData('text/html');

            // A picture or screenshot. Word and Excel put a picture of the selection beside its
            // text, so it is taken only when no text came with it
            const hasText = Boolean(plainText.trim()) && (!htmlText || Boolean(extractPlainTextFromHtml(htmlText)));
            const items = Array.from(clipboardData.items || []);
            const imageItem = items.find((item) => item.type.startsWith('image/'));
            if (imageItem && !hasText) {
              const file = imageItem.getAsFile();
              if (file) {
                event.preventDefault();
                void file.arrayBuffer().then(async (buf) => {
                  try {
                    const bytes = new Uint8Array(buf);
                    const notePath = options.getActiveNotePath?.() || '';
                    const saveRes = await window.wrriter?.attachment?.savePastedImage?.({
                      notePath,
                      bytes
                    });
                    if (saveRes?.ok && saveRes.value) {
                      const { tr, schema } = view.state;
                      const imageType = schema.nodes['image'];
                      if (imageType) {
                        const imageNode = imageType.create({
                          src: encodeAttachmentPath(saveRes.value.relativePath),
                          alt: saveRes.value.fileName,
                          alignment: 'center'
                        });
                        const { $from } = tr.selection;
                        // A heading is not cut in two: the picture goes after it (or before, at its start)
                        const nextTr =
                          $from.parent.type.name === 'heading'
                            ? tr.insert($from.parentOffset === 0 ? $from.before() : $from.after(), imageNode)
                            : tr.replaceSelectionWith(imageNode);
                        view.dispatch(nextTr.scrollIntoView());
                      }
                    }
                  } catch {
                    // Safe skip on clipboard image processing error
                  }
                });
                return true;
              }
            }

            // 1. Shift+Ctrl+V: Paste as unformatted plain text
            if (isShift) {
              if (plainText) {
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText)).setMeta('paste', true));
                return true;
              }
              return false;
            }

            // 2. Code block: preserve literal code text without parsing markdown
            const selection = view.state.selection;
            const { $from } = selection;
            const isInsideCodeBlock = $from.parent.type.name === 'codeBlock';
            const isCodeBlockNodeSelected = (selection as Partial<NodeSelection>).node?.type?.name === 'codeBlock';

            if (isInsideCodeBlock || isCodeBlockNodeSelected) {
              const codeText = plainText || (htmlText ? extractPlainTextFromHtml(htmlText) : '');
              if (codeText) {
                if (isInsideCodeBlock) {
                  view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(codeText)).setMeta('paste', true));
                } else if (isCodeBlockNodeSelected) {
                  const node = (selection as NodeSelection).node;
                  const codeBlockType = view.state.schema.nodes['codeBlock'];
                  if (codeBlockType) {
                    const newCodeBlock = codeBlockType.create(
                      node.attrs,
                      view.state.schema.text(codeText)
                    );
                    view.dispatch(view.state.tr.replaceSelectionWith(newCodeBlock));
                  }
                }
                return true;
              }
              return false;
            }

            // 3. HTML: the editor reads it with its own parse rules, so what was copied from a note
            // comes back as it was, and formatting from other apps is kept. False hands it over.
            const types = Array.from(clipboardData.types ?? []);
            if (slice && slice.content.size > 0 && shouldReadAsHtml(htmlText, plainText, types)) {
              return false;
            }

            // Otherwise the text, read as markdown
            const markdown = plainText || (htmlText ? extractPlainTextFromHtml(htmlText) : '');
            if (isWordsNotBlock(markdown, $from)) {
              view.dispatch(view.state.tr.insertText(markdown.replace(/\r?\n$/, '')).setMeta('paste', true).scrollIntoView());
              return true;
            }
            if (!markdown.trim()) {
              if (plainText) {
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText)).setMeta('paste', true));
                return true;
              }
              return false;
            }

            // 4. Parse markdown to TipTap document structure and insert formatted nodes
            try {
              const docJson =
                canTakeCodeBlock($from) && looksLikeIndentedCode(markdown) ? codeDoc(markdown) : markdownToTipTapDoc(markdown);
              if (docJson && docJson.content && docJson.content.length > 0) {
                const isMultiBlock =
                  markdown.includes('\n') ||
                  BLOCK_START_REGEX.test(markdown) ||
                  docJson.content.length > 1;

                if (!isMultiBlock && docJson.content.length === 1 && docJson.content[0]?.type === 'paragraph') {
                  const inlineJson = docJson.content[0]?.content ?? [];
                  if (inlineJson.length > 0) {
                    const inlineNodes = inlineJson.map((n) => view.state.schema.nodeFromJSON(n));
                    // The reader drops the spaces around a line, which are what keep pasted words apart
                    const line = markdown.replace(/\r?\n$/, '');
                    const read = inlineNodes.map((n) => n.textContent).join('');
                    const before = /^[ \t]*/.exec(line)![0];
                    const after = /[ \t]*$/.exec(line)![0];
                    if (before && !/^[ \t]/.test(read)) inlineNodes.unshift(view.state.schema.text(before));
                    if (after && !/[ \t]$/.test(read)) inlineNodes.push(view.state.schema.text(after));
                    const { from, to } = view.state.selection;
                    const tr = view.state.tr.replaceWith(from, to, inlineNodes).setMeta('paste', true);
                    tr.scrollIntoView();
                    view.dispatch(tr);
                    return true;
                  }
                } else {
                  const blockNodes = docJson.content.map((n) => view.state.schema.nodeFromJSON(n));
                  // A table cell holds lines, not lists or headings: they would land below the table
                  if (tableAt(view.state.selection.$from)) {
                    const lines = asCellLines(Slice.maxOpen(Fragment.from(blockNodes)));
                    view.dispatch(view.state.tr.replaceSelection(lines).setMeta('paste', true).scrollIntoView());
                    return true;
                  }
                  let { from, to } = view.state.selection;
                  const tr = view.state.tr;
                  const res = tr.doc.resolve(from);
                  if (
                    from === to &&
                    res.parent.isTextblock &&
                    !res.parent.type.spec.code &&
                    res.parent.content.size === 0
                  ) {
                    from = res.before();
                    to = res.after();
                  }
                  tr.replaceWith(from, to, blockNodes);
                  tr.scrollIntoView();
                  view.dispatch(tr);
                  return true;
                }
              }
            } catch {
              // Fallback to literal text if parsing fails
            }

            view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText || markdown)).setMeta('paste', true));
            return true;
          }
        }
      })
    ];
  }
});
