import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { markdownToTipTapDoc } from '../markdown-converter';
import { htmlToCleanMarkdown } from './paste-handler';
import { parseBrowserImageDrop, parseBrowserLinkDrop } from '../../../shared/domain/drag-drop';
import { isInlineImageExtension } from '../../../shared/domain/attachments';
import { insertWikilink } from './wikilink-suggest';
import { fileChipAttrsFor } from './file-chip';

export interface DropHandlerOptions {
  getActiveNotePath?: (() => string | null) | undefined;
  onNotice?: ((message: string) => void) | undefined;
  onRequestLargeFileConfirm?: ((
    fileName: string,
    sizeMb: number,
    onConfirm: () => void,
    onCancel: () => void
  ) => void) | undefined;
  onRequestImageFailureModal?: ((
    reason: string,
    url: string,
    onInsertLink: () => void,
    onCancel: () => void
  ) => void) | undefined;
  onProgressChange?: ((
    progress: { fileName: string; percent: number; onCancel: () => void } | null
  ) => void) | undefined;
}

export const dropHandlerPluginKey = new PluginKey('dropHandler');

/**
 * Holds the "Copying ..." marks shown in the note at the place where files were dropped, while they
 * are copied. A mark follows the edits made meanwhile, so the files land where the drop was, not at a
 * position worked out once when the drop happened.
 */
export const dropPlaceholderKey = new PluginKey<DecorationSet>('dropPlaceholder');

interface DropPlaceholderMeta {
  readonly add?: { readonly id: string; readonly pos: number; readonly label: string };
  readonly remove?: string;
}

function dropPlaceholderPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: dropPlaceholderKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        let next = set.map(tr.mapping, tr.doc);
        const meta = tr.getMeta(dropPlaceholderKey) as DropPlaceholderMeta | undefined;
        if (meta?.add) {
          const { id, pos, label } = meta.add;
          const toDOM = () => {
            const el = document.createElement('span');
            el.className = 'wr-drop-placeholder';
            el.contentEditable = 'false';
            el.textContent = `Copying ${label}\u2026`;
            return el;
          };
          next = next.add(tr.doc, [Decoration.widget(pos, toDOM, { id, side: -1, key: `drop-${id}` })]);
        }
        if (meta?.remove) {
          const id = meta.remove;
          next = next.remove(next.find(undefined, undefined, (spec) => spec['id'] === id));
        }
        return next;
      }
    },
    props: {
      decorations(state) {
        return dropPlaceholderKey.getState(state);
      }
    }
  });
}

/** Where the mark of a drop is now in the note, or null if it is gone */
function findDropPlaceholder(state: any, id: string): number | null {
  const set = dropPlaceholderKey.getState(state);
  const found = set?.find(undefined, undefined, (spec: any) => spec['id'] === id) ?? [];
  return found.length > 0 ? found[0]!.from : null;
}

/**
 * Calculates the exact placement position for dropping an image block:
 * - Between blocks: goes there.
 * - Mid-paragraph: splits paragraph at drop point, image between halves.
 * - Empty paragraph: takes that line (replaces empty paragraph).
 * - Inside code block, table, list, quote, callout, or toggle: right after top-level block.
 */
export function calculateImageDropPlacement(doc: PMNode, dropPos: number): {
  action: 'replaceParagraph' | 'splitParagraph' | 'insertAt';
  pos: number;
  splitPos?: number;
  paragraphPos?: { from: number; to: number };
} {
  const $pos = doc.resolve(dropPos);

  // 1. Check if inside code block, table, list, quote, callout or toggle
  const containerTypeRegex = /^(codeBlock|code_block|table|tableRow|tableCell|tableHeader|bulletList|orderedList|taskList|listItem|taskItem|blockquote|callout|details)$/i;

  let insideContainer = false;
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (containerTypeRegex.test(node.type.name)) {
      insideContainer = true;
      break;
    }
  }

  if (insideContainer) {
    // Put the image right after the top-level block that contains the drop point
    const targetPos = $pos.after(1);
    return { action: 'insertAt', pos: targetPos };
  }

  // 2. Depth 1 is a paragraph
  if ($pos.depth >= 1 && $pos.node(1).type.name === 'paragraph') {
    const pNode = $pos.node(1);
    const pFrom = $pos.before(1);
    const pTo = $pos.after(1);

    // Empty paragraph: takes that line
    if (pNode.content.size === 0) {
      return {
        action: 'replaceParagraph',
        pos: pFrom,
        paragraphPos: { from: pFrom, to: pTo }
      };
    }

    // Mid-paragraph: split the paragraph at the drop point
    if ($pos.parent.isTextblock && $pos.parentOffset > 0 && $pos.parentOffset < $pos.parent.content.size) {
      return {
        action: 'splitParagraph',
        pos: $pos.pos,
        splitPos: $pos.pos,
        paragraphPos: { from: pFrom, to: pTo }
      };
    }

    if ($pos.parentOffset === 0) {
      return { action: 'insertAt', pos: pFrom };
    }

    return { action: 'insertAt', pos: pTo };
  }

  // 3. Between blocks
  return { action: 'insertAt', pos: dropPos };
}

/**
 * Applies block image insertion to a ProseMirror transaction based on calculated placement.
 */
export function applyImageBlockInsertion(
  tr: any,
  schema: any,
  placement: ReturnType<typeof calculateImageDropPlacement>,
  imageNode: PMNode,
  doc: PMNode
): { tr: any; insertedPos: number } {
  if (placement.action === 'replaceParagraph' && placement.paragraphPos) {
    tr = tr.replaceWith(placement.paragraphPos.from, placement.paragraphPos.to, imageNode);
    return { tr, insertedPos: placement.paragraphPos.from };
  }

  if (placement.action === 'splitParagraph' && placement.paragraphPos && placement.splitPos !== undefined) {
    const $pos = doc.resolve(placement.splitPos);
    const pNode = doc.nodeAt(placement.paragraphPos.from);
    if (pNode && pNode.isTextblock) {
      const offset = $pos.parentOffset;
      const beforeContent = pNode.content.cut(0, offset);
      const afterContent = pNode.content.cut(offset);

      const pType = schema.nodes['paragraph'] || pNode.type;
      const nodesToInsert: PMNode[] = [];
      if (beforeContent.size > 0) {
        nodesToInsert.push(pType.create(pNode.attrs, beforeContent));
      }
      nodesToInsert.push(imageNode);
      if (afterContent.size > 0) {
        nodesToInsert.push(pType.create(pNode.attrs, afterContent));
      }

      tr = tr.replaceWith(placement.paragraphPos.from, placement.paragraphPos.to, nodesToInsert);
      const insertedPos = placement.paragraphPos.from + (beforeContent.size > 0 && nodesToInsert[0] ? nodesToInsert[0].nodeSize : 0);
      return { tr, insertedPos };
    }
  }

  // Default: insertAt
  tr = tr.insert(placement.pos, imageNode);
  return { tr, insertedPos: placement.pos };
}

export const DropHandlerExtension = Extension.create<DropHandlerOptions>({
  name: 'dropHandler',

  addOptions() {
    return {
      getActiveNotePath: () => null,
      onNotice: undefined,
      onRequestLargeFileConfirm: undefined,
      onRequestImageFailureModal: undefined,
      onProgressChange: undefined
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let dropIndicatorEl: HTMLElement | null = null;

    const removeDropIndicator = () => {
      if (dropIndicatorEl) {
        dropIndicatorEl.remove();
        dropIndicatorEl = null;
      }
    };

    const updateDropIndicator = (view: EditorView, clientX: number, clientY: number) => {
      const editorDom = view.dom as HTMLElement;
      const coords = view.posAtCoords({ left: clientX, top: clientY });
      if (!coords) {
        removeDropIndicator();
        return;
      }

      if (!dropIndicatorEl) {
        dropIndicatorEl = document.createElement('div');
        dropIndicatorEl.className = 'wr-drop-indicator';
        editorDom.parentElement?.appendChild(dropIndicatorEl) ?? editorDom.appendChild(dropIndicatorEl);
      }

      try {
        const placement = calculateImageDropPlacement(view.state.doc, coords.pos);
        const targetPos = placement.action === 'splitParagraph' && placement.splitPos !== undefined
          ? placement.splitPos
          : placement.pos;
        const domCoords = view.coordsAtPos(targetPos);
        const containerRect = (editorDom.parentElement ?? editorDom).getBoundingClientRect();
        const top = domCoords.top - containerRect.top;
        dropIndicatorEl.style.top = `${Math.max(0, top)}px`;
        dropIndicatorEl.style.display = 'block';
      } catch {
        removeDropIndicator();
      }
    };

    return [
      new Plugin({
        key: dropHandlerPluginKey,

        props: {
          handleDOMEvents: {
            dragover(view, event) {
              // Show accent-colour drop line indicator during dragover
              updateDropIndicator(view, event.clientX, event.clientY);
              return false;
            },
            dragleave(_view, event) {
              const related = event.relatedTarget as HTMLElement | null;
              if (!related || !related.closest('.wrriter-prosemirror')) {
                removeDropIndicator();
              }
              return false;
            },
            dragend() {
              removeDropIndicator();
              return false;
            }
          },

          handleDrop(view, event, _slice, moved) {
            removeDropIndicator();

            if (moved) {
              // Internal ProseMirror selection move
              return false;
            }

            const dataTransfer = event.dataTransfer;
            if (!dataTransfer) return false;

            const notePath = options.getActiveNotePath?.() || '';

            // 1. Folders dropped from folder tree onto note
            if (dataTransfer.types.includes('application/x-wrriter-folder')) {
              event.preventDefault();
              options.onNotice?.('Folders cannot be added to a note. Drop onto the folder tree or note list to import it.');
              return true;
            }

            // 2. Note dropped from note list onto note -> insert wikilink [[Note]]
            const noteDataStr = dataTransfer.getData('application/x-wrriter-note');
            if (noteDataStr) {
              event.preventDefault();
              let title = '';
              try {
                const parsed = JSON.parse(noteDataStr);
                title = parsed.title || parsed.path || '';
              } catch {
                title = noteDataStr;
              }

              if (title) {
                const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
                const dropPos = coords ? coords.pos : view.state.selection.from;
                insertWikilink(view, dropPos, dropPos, title);
              }
              return true;
            }

            const html = dataTransfer.getData('text/html');
            const plain = dataTransfer.getData('text/plain');
            const mozUrl = dataTransfer.getData('text/x-moz-url');
            const uriList = dataTransfer.getData('text/uri-list');

            // 3. Remote image dropped from browser (Chrome, Edge, Firefox)
            const browserImg = parseBrowserImageDrop(html, plain, uriList, mozUrl);
            const files = Array.from(dataTransfer.files || []);
            const firstFile = files[0];

            // Check if dropped item is a browser drag (no local OS file path) or remote image URL
            const isBrowserImage = Boolean(browserImg && browserImg.imageUrl);
            const isBrowserFile = Boolean(
              files.length === 1 &&
              firstFile &&
              !(window as any).wrriter?.getPathForFile?.(firstFile) &&
              !(firstFile as any).path
            );

            if (isBrowserImage || (isBrowserFile && firstFile && firstFile.type.startsWith('image/'))) {
              event.preventDefault();
              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
              const dropPos = coords ? coords.pos : view.state.selection.from;

              const imageType = view.state.schema.nodes['image'];
              if (!imageType) return true;

              // Placement rule
              const placement = calculateImageDropPlacement(view.state.doc, dropPos);

              // Live feedback: show soft placeholder block while file saves
              const placeholderNode = imageType.create({
                src: '__wr_placeholder__',
                alt: 'Saving image...',
                alignment: 'center'
              });

              // Initial transaction: inserted into history so Ctrl+Z removes image in one step
              const insertRes = applyImageBlockInsertion(
                view.state.tr,
                view.state.schema,
                placement,
                placeholderNode,
                view.state.doc
              );
              view.dispatch(insertRes.tr.scrollIntoView());

              void (async () => {
                let dlRes: any = null;

                if (isBrowserFile && firstFile && firstFile.size > 0) {
                  // Real file payload present in dataTransfer
                  try {
                    const buf = await firstFile.arrayBuffer();
                    const bytes = new Uint8Array(buf);
                    const saveRes = await (window as any).wrriter?.attachment?.save?.({
                      notePath,
                      fileName: firstFile.name || 'image.png',
                      bytes
                    });
                    if (saveRes?.ok) {
                      dlRes = {
                        ok: true,
                        value: {
                          downloaded: true,
                          fileName: saveRes.value.fileName,
                          relativePath: saveRes.value.relativePath,
                          encodedPath: saveRes.value.encodedPath,
                          isImage: true,
                          markdown: saveRes.value.markdown
                        }
                      };
                    } else {
                      dlRes = {
                        ok: true,
                        value: {
                          downloaded: false,
                          error: saveRes?.error?.message || 'Failed to save dropped file',
                          reason: saveRes?.error?.message || 'Failed to save dropped file',
                          hasWebLink: false,
                          isNonImage: false
                        }
                      };
                    }
                  } catch (e: any) {
                    dlRes = {
                      ok: true,
                      value: {
                        downloaded: false,
                        error: e?.message || 'Failed to read file payload',
                        reason: e?.message || 'Failed to read file payload',
                        hasWebLink: false
                      }
                    };
                  }
                } else if (browserImg?.imageUrl) {
                  // Download in main process
                  dlRes = await (window as any).wrriter?.attachment?.downloadImage?.({
                    notePath,
                    url: browserImg.imageUrl,
                    altText: browserImg.altText
                  });
                }

                // Locate the placeholder in the document
                let placeholderPos: number | null = null;
                view.state.doc.descendants((node, pos) => {
                  if (node.type.name === 'image' && node.attrs['src'] === '__wr_placeholder__') {
                    placeholderPos = pos;
                    return false;
                  }
                  return true;
                });

                if (dlRes?.ok && dlRes.value.downloaded) {
                  if (placeholderPos !== null) {
                    const realImageNode = imageType.create({
                      src: dlRes.value.relativePath,
                      alt: dlRes.value.fileName || browserImg?.altText || 'image',
                      alignment: 'center'
                    });

                    // Swap in image with no layout jump & addToHistory: false so Ctrl+Z is one step!
                    let tr = view.state.tr.replaceWith(placeholderPos, placeholderPos + 1, realImageNode);
                    tr.setMeta('addToHistory', false);
                    view.dispatch(tr);
                  }
                  return;
                }

                // Failure handling
                const outcome = dlRes?.value;
                const hasWebLink = Boolean(outcome?.hasWebLink && browserImg?.imageUrl && /^https?:\/\//i.test(browserImg.imageUrl));

                if (hasWebLink && browserImg) {
                  // Show Failure Modal
                  const reason = outcome?.reason || outcome?.error || 'The website blocked the download.';
                  if (options.onRequestImageFailureModal) {
                    options.onRequestImageFailureModal(
                      reason,
                      browserImg.imageUrl,
                      // onInsertLink
                      () => {
                        let currentPos: number | null = null;
                        view.state.doc.descendants((node, pos) => {
                          if (node.type.name === 'image' && node.attrs['src'] === '__wr_placeholder__') {
                            currentPos = pos;
                            return false;
                          }
                          return true;
                        });
                        if (currentPos !== null) {
                          const linkNode = imageType.create({
                            src: browserImg.imageUrl,
                            alt: browserImg.altText || 'image',
                            alignment: 'center'
                          });
                          let tr = view.state.tr.replaceWith(currentPos, currentPos + 1, linkNode);
                          tr.setMeta('addToHistory', false);
                          view.dispatch(tr);
                        }
                      },
                      // onCancel
                      () => {
                        let currentPos: number | null = null;
                        view.state.doc.descendants((node, pos) => {
                          if (node.type.name === 'image' && node.attrs['src'] === '__wr_placeholder__') {
                            currentPos = pos;
                            return false;
                          }
                          return true;
                        });
                        if (currentPos !== null) {
                          let tr = view.state.tr.delete(currentPos, currentPos + 1);
                          tr.setMeta('addToHistory', false);
                          view.dispatch(tr);
                        }
                      }
                    );
                  } else {
                    // Fallback if modal callback not attached: remove placeholder and insert web link
                    if (placeholderPos !== null) {
                      const linkNode = imageType.create({
                        src: browserImg.imageUrl,
                        alt: browserImg.altText || 'image',
                        alignment: 'center'
                      });
                      let tr = view.state.tr.replaceWith(placeholderPos, placeholderPos + 1, linkNode);
                      tr.setMeta('addToHistory', false);
                      view.dispatch(tr);
                    }
                  }
                } else {
                  // No web link (non-image or unreadable data URL): remove placeholder & plain notice only
                  if (placeholderPos !== null) {
                    let tr = view.state.tr.delete(placeholderPos, placeholderPos + 1);
                    tr.setMeta('addToHistory', false);
                    view.dispatch(tr);
                  }
                  options.onNotice?.(outcome?.reason || outcome?.error || 'This file is not an image.');
                }
              })();

              return true;
            }

            // 4. Files dropped from File Explorer
            if (files.length > 0) {
              event.preventDefault();

              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
              const dropPos = coords ? coords.pos : view.state.selection.from;

              // A mark in the note shows where the files will land. It follows the edits made meanwhile.
              const dropId = `drop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
              const firstPlacement = calculateImageDropPlacement(view.state.doc, dropPos);
              const markPos =
                firstPlacement.action === 'replaceParagraph'
                  ? firstPlacement.pos + 1
                  : firstPlacement.action === 'splitParagraph' && firstPlacement.splitPos !== undefined
                    ? firstPlacement.splitPos
                    : firstPlacement.pos;
              const markLabel = files.length === 1 ? files[0]!.name : `${files.length} files`;
              view.dispatch(
                view.state.tr
                  .setMeta(dropPlaceholderKey, { add: { id: dropId, pos: markPos, label: markLabel } })
                  .setMeta('addToHistory', false)
              );
              const removeMark = () => {
                try {
                  view.dispatch(view.state.tr.setMeta(dropPlaceholderKey, { remove: dropId }).setMeta('addToHistory', false));
                } catch {
                  // The editor is gone
                }
              };

              void (async () => {
                const validFileItems: { file: File; sourcePath: string; isDir: boolean; size: number; name: string }[] = [];

                for (const file of files) {
                  const sourcePath = (window as any).wrriter?.getPathForFile
                    ? (window as any).wrriter.getPathForFile(file)
                    : (file as any).path || '';

                  if (sourcePath && (window as any).wrriter?.attachment?.inspectPath) {
                    const infoRes = await (window as any).wrriter.attachment.inspectPath({ path: sourcePath });
                    if (infoRes.ok) {
                      validFileItems.push({
                        file,
                        sourcePath,
                        isDir: infoRes.value.isDirectory,
                        size: infoRes.value.size,
                        name: infoRes.value.name
                      });
                    }
                  } else {
                    validFileItems.push({
                      file,
                      sourcePath,
                      isDir: false,
                      size: file.size,
                      name: file.name
                    });
                  }
                }

                // Check for folder dropped on note
                const hasDir = validFileItems.some((item) => item.isDir);
                if (hasDir) {
                  options.onNotice?.('Folders cannot be added to a note. Drop onto the folder tree or note list to import it.');
                }

                const nonDirItems = validFileItems.filter((item) => !item.isDir);
                if (nonDirItems.length === 0) {
                  removeMark();
                  return;
                }

                // Check for file over 500 MB (confirmation dialog)
                const FIVE_HUNDRED_MB = 500 * 1024 * 1024;
                const largeItem = nonDirItems.find((item) => item.size > FIVE_HUNDRED_MB);

                const processFiles = async (itemsToSave: typeof nonDirItems) => {
                  const nodesToInsert: any[] = [];
                  let isAborted = false;
                  let currentJobId: string | null = null;
                  let currentIndex = 0;
                  let currentName = '';
                  let showProgress = false;
                  const total = itemsToSave.length;

                  const api = (window as any).wrriter?.attachment;
                  const percentFor = (done: number, of: number) => {
                    const fraction = of > 0 ? Math.min(1, done / of) : 0;
                    // 100% is shown only when the file is really in
                    return Math.min(99, Math.round(((currentIndex + fraction) / total) * 100));
                  };

                  // The real bytes copied, as main reports them for the file being copied
                  const stopListening: (() => void) | undefined = api?.onSaveProgress?.(
                    (event: { jobId: string; bytesDone: number; bytesTotal: number }) => {
                      if (!showProgress || isAborted || event.jobId !== currentJobId) return;
                      options.onProgressChange?.({
                        fileName: currentName,
                        percent: percentFor(event.bytesDone, event.bytesTotal),
                        onCancel: cancelProgress
                      });
                    }
                  );

                  // Cancel stops the copy in main, which removes the unfinished file. Files that were
                  // already copied stay and are inserted.
                  function cancelProgress() {
                    isAborted = true;
                    if (currentJobId) void api?.cancelSave?.({ jobId: currentJobId });
                    options.onProgressChange?.(null);
                  }

                  try {
                    for (let i = 0; i < itemsToSave.length; i++) {
                      if (isAborted) break;
                      const item = itemsToSave[i]!;
                      currentIndex = i;
                      currentName = item.name;
                      currentJobId = `${dropId}-${i}`;
                      showProgress = item.size > 20 * 1024 * 1024 || itemsToSave.length > 1;

                      if (showProgress) {
                        options.onProgressChange?.({
                          fileName: item.name,
                          percent: percentFor(0, item.size),
                          onCancel: cancelProgress
                        });
                      }

                      try {
                        let saved: any = null;
                        if (item.sourcePath && api?.saveDroppedFile) {
                          const saveRes = await api.saveDroppedFile({
                            notePath,
                            sourcePath: item.sourcePath,
                            jobId: currentJobId
                          });
                          if (saveRes.ok) {
                            saved = saveRes.value;
                          }
                        } else {
                          const buf = await item.file.arrayBuffer();
                          const bytes = new Uint8Array(buf);
                          const saveRes = await api?.save?.({
                            notePath,
                            fileName: item.name,
                            bytes
                          });
                          if (saveRes?.ok) {
                            saved = saveRes.value;
                          }
                        }

                        if (saved) {
                          const isImage = isInlineImageExtension(saved.fileName);
                          if (isImage) {
                            const imageType = view.state.schema.nodes['image'];
                            if (imageType) {
                              nodesToInsert.push(
                                imageType.create({
                                  src: saved.relativePath,
                                  alt: saved.fileName,
                                  alignment: 'center'
                                })
                              );
                            }
                          } else {
                            const fchipType = view.state.schema.nodes['fileChip'];
                            if (fchipType) {
                              nodesToInsert.push(
                                fchipType.create(fileChipAttrsFor(saved))
                              );
                            }
                          }
                        }
                      } catch {
                        // Skip failed item
                      } finally {
                        if (!isAborted && showProgress) {
                          options.onProgressChange?.({
                            fileName: item.name,
                            percent: Math.round(((i + 1) / total) * 100),
                            onCancel: cancelProgress
                          });
                        }
                      }
                    }
                  } finally {
                    stopListening?.();
                    options.onProgressChange?.(null);
                  }

                  // Every file that was copied is inserted, one step for Ctrl+Z, where the mark of the drop is now
                  try {
                    let tr = view.state.tr.setMeta(dropPlaceholderKey, { remove: dropId });
                    if (nodesToInsert.length > 0) {
                      const where = findDropPlaceholder(view.state, dropId) ?? view.state.selection.from;
                      const placement = calculateImageDropPlacement(view.state.doc, where);
                      const first = applyImageBlockInsertion(tr, view.state.schema, placement, nodesToInsert[0], view.state.doc);
                      tr = first.tr;
                      let nextPos = first.insertedPos + nodesToInsert[0].nodeSize;
                      for (const node of nodesToInsert.slice(1)) {
                        tr = tr.insert(nextPos, node);
                        nextPos += node.nodeSize;
                      }
                      tr = tr.scrollIntoView();
                    } else {
                      tr = tr.setMeta('addToHistory', false);
                    }
                    view.dispatch(tr);
                  } catch {
                    // The editor is gone (the note was closed while the files copied)
                  }
                };

                if (largeItem && options.onRequestLargeFileConfirm) {
                  const sizeMb = Math.round(largeItem.size / (1024 * 1024));
                  options.onRequestLargeFileConfirm(
                    largeItem.name,
                    sizeMb,
                    () => {
                      void processFiles(nonDirItems);
                    },
                    () => {
                      const remaining = nonDirItems.filter((i) => i !== largeItem);
                      if (remaining.length > 0) {
                        void processFiles(remaining);
                      } else {
                        removeMark();
                      }
                    }
                  );
                } else {
                  void processFiles(nonDirItems);
                }
              })();

              return true;
            }

            // 5. Link dropped from browser
            const browserLink = parseBrowserLinkDrop(html, plain, uriList, mozUrl);
            if (browserLink && browserLink.url) {
              event.preventDefault();
              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
              const dropPos = coords ? coords.pos : view.state.selection.from;

              const title = browserLink.title || browserLink.url;
              const linkMarkType = view.state.schema.marks['link'];
              if (linkMarkType) {
                const linkMark = linkMarkType.create({ href: browserLink.url });
                const textNode = view.state.schema.text(title, [linkMark]);
                view.dispatch(view.state.tr.insert(dropPos, textNode).scrollIntoView());
              } else {
                view.dispatch(view.state.tr.insertText(`[${title}](${browserLink.url})`, dropPos).scrollIntoView());
              }
              return true;
            }

            // 6. Selected text from a browser or another app -> markdown at drop point
            if (html || plain) {
              event.preventDefault();
              const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
              const dropPos = coords ? coords.pos : view.state.selection.from;

              let markdown = '';
              if (html) {
                markdown = htmlToCleanMarkdown(html);
              }
              if (!markdown.trim() && plain) {
                markdown = plain;
              }

              if (markdown.trim()) {
                const docJson = markdownToTipTapDoc(markdown);
                if (docJson && docJson.content && docJson.content.length > 0) {
                  const nodes = docJson.content.map((n) => view.state.schema.nodeFromJSON(n));
                  view.dispatch(view.state.tr.replaceWith(dropPos, dropPos, nodes).scrollIntoView());
                  return true;
                }
              }

              if (plain) {
                view.dispatch(view.state.tr.insertText(plain, dropPos).scrollIntoView());
                return true;
              }
            }

            return false;
          }
        }
      }),
      dropPlaceholderPlugin()
    ];
  }
});
