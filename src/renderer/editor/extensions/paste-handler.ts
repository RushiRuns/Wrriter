import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type NodeSelection } from '@tiptap/pm/state';
import { markdownToTipTapDoc } from '../markdown-converter';
import { encodeAttachmentPath } from '../../../shared/domain/attachments';
import { isEditorHtml, keepBlocksWhole, shouldReadAsHtml } from './clipboard-html';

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

export interface PasteHandlerOptions {
  getActiveNotePath?: () => string | null;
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
    const options = this.options;

    return [
      new Plugin({
        key: new PluginKey('pasteHandler'),
        props: {
          // Both run for a paste and for a drop, before the handlers see the slice
          transformPastedHTML(html) {
            fromOtherApp = !isEditorHtml(html);
            return html;
          },
          transformPasted(slice) {
            if (!fromOtherApp) return slice;
            fromOtherApp = false;
            return keepBlocksWhole(slice);
          },
          handleKeyDown(_view, event) {
            shiftHeld = event.shiftKey;
            return false;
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
                        const nextTr = tr.replaceSelectionWith(imageNode).scrollIntoView();
                        view.dispatch(nextTr);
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
            if (!markdown.trim()) {
              if (plainText) {
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText)).setMeta('paste', true));
                return true;
              }
              return false;
            }

            // 4. Parse markdown to TipTap document structure and insert formatted nodes
            try {
              const docJson = markdownToTipTapDoc(markdown);
              if (docJson && docJson.content && docJson.content.length > 0) {
                const BLOCK_START_REGEX = /^[ ]{0,3}(?:#{1,6}\s|[-*+][ \t]|\d+[.)][ \t]|>[ \t]?|`{3,}|~{3,}|\||---|\*\*\*|___|!\[.*\]\(.*\)|<img)/;
                const isMultiBlock =
                  markdown.includes('\n') ||
                  BLOCK_START_REGEX.test(markdown) ||
                  docJson.content.length > 1;

                if (!isMultiBlock && docJson.content.length === 1 && docJson.content[0]?.type === 'paragraph') {
                  const inlineJson = docJson.content[0]?.content ?? [];
                  if (inlineJson.length > 0) {
                    const inlineNodes = inlineJson.map((n) => view.state.schema.nodeFromJSON(n));
                    const { from, to } = view.state.selection;
                    const tr = view.state.tr.replaceWith(from, to, inlineNodes).setMeta('paste', true);
                    tr.scrollIntoView();
                    view.dispatch(tr);
                    return true;
                  }
                } else {
                  const blockNodes = docJson.content.map((n) => view.state.schema.nodeFromJSON(n));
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
