import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { markdownToTipTapDoc } from '../markdown-converter';
import { encodeAttachmentPath } from '../../../shared/domain/attachments';

/**
 * Converts basic HTML elements into clean Markdown syntax without raw HTML injection.
 */
export function htmlToCleanMarkdown(html: string): string {
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, '').trim();
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Remove scripts, styles, iframes, objects
  const dangerous = doc.querySelectorAll('script, style, iframe, object, embed');
  dangerous.forEach((el) => el.remove());

  function processNode(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? '';
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const childrenText = Array.from(el.childNodes).map(processNode).join('');

    switch (tag) {
      case 'h1':
        return `\n# ${childrenText.trim()}\n\n`;
      case 'h2':
        return `\n## ${childrenText.trim()}\n\n`;
      case 'h3':
        return `\n### ${childrenText.trim()}\n\n`;
      case 'h4':
        return `\n#### ${childrenText.trim()}\n\n`;
      case 'h5':
        return `\n##### ${childrenText.trim()}\n\n`;
      case 'h6':
        return `\n###### ${childrenText.trim()}\n\n`;
      case 'p':
        return `\n${childrenText.trim()}\n\n`;
      case 'strong':
      case 'b':
        return `**${childrenText}**`;
      case 'em':
      case 'i':
        return `*${childrenText}*`;
      case 's':
      case 'del':
        return `~~${childrenText}~~`;
      case 'code':
        if (el.parentElement?.tagName.toLowerCase() === 'pre') {
          return childrenText;
        }
        return `\`${childrenText}\``;
      case 'pre': {
        const lang = el.querySelector('code')?.className.match(/language-(\w+)/)?.[1] ?? '';
        return `\n\`\`\`${lang}\n${childrenText.trim()}\n\`\`\`\n\n`;
      }
      case 'blockquote':
        return `\n> ${childrenText.trim().replace(/\n/g, '\n> ')}\n\n`;
      case 'li': {
        const parentTag = el.parentElement?.tagName.toLowerCase();
        if (parentTag === 'ol') {
          const index = Array.from(el.parentElement?.children ?? []).indexOf(el) + 1;
          return `${index}. ${childrenText.trim()}\n`;
        }
        return `- ${childrenText.trim()}\n`;
      }
      case 'ul':
      case 'ol':
        return `\n${childrenText}\n`;
      case 'a': {
        const href = el.getAttribute('href') ?? '';
        return href ? `[${childrenText}](${href})` : childrenText;
      }
      case 'img': {
        const src = el.getAttribute('src') ?? '';
        const alt = el.getAttribute('alt') ?? '';
        return src ? `![${alt}](${src})` : '';
      }
      case 'br':
        return '\n';
      default:
        return childrenText;
    }
  }

  const rawMd = Array.from(doc.body.childNodes).map(processNode).join('');
  return rawMd.replace(/\n{3,}/g, '\n\n').trim();
}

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
    const options = this.options;

    return [
      new Plugin({
        key: new PluginKey('pasteHandler'),
        props: {
          handleKeyDown(_view, event) {
            shiftHeld = event.shiftKey;
            return false;
          },
          handlePaste(view, event) {
            const clipboardData = event.clipboardData;
            if (!clipboardData) return false;

            const isShift = shiftHeld;
            shiftHeld = false;

            // Check for clipboard images/screenshots first
            const items = Array.from(clipboardData.items || []);
            const imageItem = items.find((item) => item.type.startsWith('image/'));
            if (imageItem) {
              const file = imageItem.getAsFile();
              if (file) {
                event.preventDefault();
                void file.arrayBuffer().then(async (buf) => {
                  try {
                    const bytes = new Uint8Array(buf);
                    const notePath = options.getActiveNotePath?.() || '';
                    const saveRes = await (window as any).wrriter?.attachment?.savePastedImage?.({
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

            const plainText = clipboardData.getData('text/plain');
            const htmlText = clipboardData.getData('text/html');

            // 1. Shift+Ctrl+V: Paste as unformatted plain text
            if (isShift) {
              if (plainText) {
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText)));
                return true;
              }
              return false;
            }

            // 2. Code block: preserve literal code text without parsing markdown
            const selection = view.state.selection;
            const { $from } = selection;
            const isInsideCodeBlock = $from.parent.type.name === 'codeBlock';
            const isCodeBlockNodeSelected = (selection as any).node?.type?.name === 'codeBlock';

            if (isInsideCodeBlock || isCodeBlockNodeSelected) {
              const codeText = plainText || (htmlText ? extractPlainTextFromHtml(htmlText) : '');
              if (codeText) {
                if (isInsideCodeBlock) {
                  view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(codeText)));
                } else if (isCodeBlockNodeSelected) {
                  const node = (selection as any).node;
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

            // 3. Determine markdown content to parse
            let markdown = '';
            if (htmlText) {
              markdown = htmlToCleanMarkdown(htmlText);
            }
            if (!markdown.trim() && plainText) {
              markdown = plainText;
            }

            if (!markdown.trim()) {
              if (plainText) {
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText)));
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
                    const tr = view.state.tr.replaceWith(from, to, inlineNodes);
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

            view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(plainText || markdown)));
            return true;
          }
        }
      })
    ];
  }
});
