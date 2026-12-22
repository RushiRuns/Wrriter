import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { Fragment, Slice, type Node as PMNode, type ResolvedPos, type Schema } from '@tiptap/pm/model';
import { markdownToTipTapDoc } from '../markdown-converter';
import { shouldReadAsHtml } from './clipboard-html';
import { extractPlainTextFromHtml, isWordsNotBlock } from './paste-handler';
import { parseBrowserImageDrop, parseBrowserLinkDrop } from '../../../shared/domain/drag-drop';
import { encodeAttachmentPath, isInlineImageExtension } from '../../../shared/domain/attachments';
import { wikilinkTargetFor } from '../../../shared/domain/wikilinks';
import { insertWikilink } from './wikilink-suggest';
import { fileChipAttrsFor } from './file-chip';
import { toMessage, type Result } from '../../../shared/result';
import type {
  AttachmentDownloadImageResult,
  AttachmentInspectPathResult,
  AttachmentSaveResult
} from '../../../shared/ipc';
import type { DropTarget } from '../drop-target';

export interface DropHandlerOptions {
  getActiveNotePath?: (() => string | null) | undefined;
  /** The note the drop is made in. Without it, what was dropped goes to what the view shows */
  getDropTarget?: (() => DropTarget | null) | undefined;
  /** The paths of every note in the vault, to write a link that finds the note that was dragged */
  getNotePaths?: (() => readonly string[]) | undefined;
  onNotice?: ((message: string) => void) | undefined;
  onRequestLargeFileConfirm?: ((
    fileName: string,
    sizeMb: number,
    onConfirm: () => void,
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
            el.textContent = `${label}\u2026`;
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
function findDropPlaceholder(state: EditorState, id: string): number | null {
  const set = dropPlaceholderKey.getState(state);
  const found = set?.find(undefined, undefined, (spec) => spec['id'] === id) ?? [];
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

  // 2. Depth 1 is a line of text: a paragraph, or a heading
  if ($pos.depth >= 1 && $pos.node(1).isTextblock) {
    const isParagraph = $pos.node(1).type.name === 'paragraph';
    const pNode = $pos.node(1);
    const pFrom = $pos.before(1);
    const pTo = $pos.after(1);

    // Empty paragraph: takes that line
    if (isParagraph && pNode.content.size === 0) {
      return {
        action: 'replaceParagraph',
        pos: pFrom,
        paragraphPos: { from: pFrom, to: pTo }
      };
    }

    // Mid-paragraph: split the paragraph at the drop point. A heading stays whole
    if (isParagraph && $pos.parentOffset > 0 && $pos.parentOffset < $pos.parent.content.size) {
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
  tr: Transaction,
  schema: Schema,
  placement: ReturnType<typeof calculateImageDropPlacement>,
  imageNode: PMNode,
  doc: PMNode
): { tr: Transaction; insertedPos: number } {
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

/**
 * Where in the note the pointer is. Below the text it is the end of the note, and beside a line it is
 * that line.
 */
function dropPosAt(view: EditorView, event: { clientX: number; clientY: number }): number {
  const box = (view.dom as Partial<HTMLElement>).getBoundingClientRect?.();
  if (box && event.clientY > box.bottom) return view.state.doc.content.size;
  const left = box ? Math.min(Math.max(event.clientX, box.left + 2), box.right - 2) : event.clientX;
  return view.posAtCoords({ left, top: event.clientY })?.pos ?? view.state.selection.from;
}

/** A place in a line of text for a drop at `pos`: an empty line is used, or one is made, where there is none */
function placeForText(view: EditorView, pos: number): number {
  const $pos = view.state.doc.resolve(pos);
  if ($pos.parent.isTextblock) return pos;
  const before = $pos.nodeBefore;
  if (before?.type.name === 'paragraph' && before.content.size === 0) return pos - 1;
  view.dispatch(view.state.tr.insert(pos, view.state.schema.nodes['paragraph']!.create()));
  return pos + 1;
}

/** Whether text at this place is code, where nothing is formatted and a link is only its characters */
function isCode($pos: ResolvedPos): boolean {
  return Boolean($pos.parent.type.spec.code) || $pos.marks().some((mark) => mark.type.name === 'code');
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

/**
 * Puts a link to a note dragged from the list into the note. A link holds a name, or a folder and a
 * name when two notes share it: where neither can point at this note, nothing is written.
 */
function dropNoteLink(
  view: EditorView,
  pos: number,
  note: { path: string; title: string },
  sourcePath: string,
  notePaths: readonly string[],
  onNotice: DropHandlerOptions['onNotice']
): void {
  const path = note.path.replace(/\\/g, '/');
  const target = path ? wikilinkTargetFor(path, notePaths) : note.title;
  const name = path ? baseName(path) : note.title;

  if (isCode(view.state.doc.resolve(pos))) {
    view.dispatch(view.state.tr.insertText(`[[${target ?? name}]]`, pos).scrollIntoView());
    return;
  }
  if (target === null) {
    onNotice?.(`"${name}" was not linked: a link cannot hold [ ] or # in a name. Rename the note to link it.`);
    return;
  }
  // A note at the top of the vault has no folder to tell it by: from inside a folder, a link to it
  // could open another note of that name
  const shared = notePaths.some((other) => other !== path && baseName(other).toLowerCase() === name.toLowerCase());
  if (shared && !target.includes('/') && sourcePath.includes('/')) {
    onNotice?.(`"${name}" was not linked: another note has the same name, so the link could open that one. Rename one of them.`);
    return;
  }
  const at = placeForText(view, pos);
  insertWikilink(view, at, at, target);
}

/**
 * The editor is only as tall as its text, so a drop on the empty space below it, or beside it, would
 * reach nothing. The note's scrolling area passes those on to the editor's own drop handling.
 */
function takeDropsAroundEditor(
  view: EditorView,
  handlers: { over: (event: DragEvent) => void; drop: (event: DragEvent) => void; leave: () => void }
): { destroy?: () => void } {
  const area = (view.dom as Partial<HTMLElement>).closest?.('.edscroll') as HTMLElement | null | undefined;
  if (!area) return {};
  // Not what is dragged within the note, nor the space above it, where the date is
  const isBeside = (event: DragEvent): boolean =>
    !view.dragging &&
    !view.dom.contains(event.target as Node) &&
    event.clientY >= view.dom.getBoundingClientRect().top;
  const onOver = (event: DragEvent) => {
    if (!isBeside(event)) return;
    event.preventDefault(); // Without this there is no drop
    handlers.over(event);
  };
  const onDrop = (event: DragEvent) => {
    if (!isBeside(event)) return;
    event.preventDefault();
    handlers.drop(event);
  };
  const onLeave = (event: DragEvent) => {
    if (!area.contains(event.relatedTarget as Node | null)) handlers.leave();
  };
  area.addEventListener('dragover', onOver);
  area.addEventListener('drop', onDrop);
  area.addEventListener('dragleave', onLeave);
  return {
    destroy() {
      area.removeEventListener('dragover', onOver);
      area.removeEventListener('drop', onDrop);
      area.removeEventListener('dragleave', onLeave);
    }
  };
}

const newDropId = (): string => `drop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Shows a mark at the drop point, which follows the edits made meanwhile. It is never saved. */
function addDropMark(view: EditorView, id: string, dropPos: number, label: string): void {
  const placement = calculateImageDropPlacement(view.state.doc, dropPos);
  const pos =
    placement.action === 'replaceParagraph'
      ? placement.pos + 1
      : placement.action === 'splitParagraph' && placement.splitPos !== undefined
        ? placement.splitPos
        : placement.pos;
  view.dispatch(
    view.state.tr.setMeta(dropPlaceholderKey, { add: { id, pos, label } }).setMeta('addToHistory', false)
  );
}

/**
 * Takes the mark of a drop away and puts the finished blocks where it was (at the end of the note
 * if it is gone), as one step for Ctrl+Z.
 */
function insertAtDropMark(state: EditorState, id: string, nodes: readonly PMNode[]): Transaction {
  let tr = state.tr.setMeta(dropPlaceholderKey, { remove: id });
  const [first, ...rest] = nodes;
  if (!first) return tr.setMeta('addToHistory', false);

  const where = findDropPlaceholder(state, id) ?? state.doc.content.size;
  const placement = calculateImageDropPlacement(state.doc, where);
  const inserted = applyImageBlockInsertion(tr, state.schema, placement, first, state.doc);
  tr = inserted.tr;
  let nextPos = inserted.insertedPos + first.nodeSize;
  for (const node of rest) {
    tr = tr.insert(nextPos, node);
    nextPos += node.nodeSize;
  }
  return tr.scrollIntoView();
}

/** The note on screen as the target, for an editor that has only one note */
const shownViewTarget = (view: EditorView): DropTarget => ({
  async apply(change) {
    try {
      view.dispatch(change(view.state));
      return true;
    } catch {
      return false; // The editor is gone
    }
  }
});

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');

/** A web address as a link, or as markdown text where a link cannot be (a code block) */
function linkText(schema: Schema, label: string, href: string, allowsLink = true): PMNode {
  const mark = schema.marks['webLink'];
  return mark && allowsLink
    ? schema.text(label, [mark.create({ href })])
    : schema.text(`[${label}](${href})`);
}

export const DropHandlerExtension = Extension.create<DropHandlerOptions>({
  name: 'dropHandler',

  addOptions() {
    return {
      getActiveNotePath: () => null,
      getDropTarget: undefined,
      getNotePaths: undefined,
      onNotice: undefined,
      onRequestLargeFileConfirm: undefined,
      onProgressChange: undefined
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let dropIndicatorEl: HTMLElement | null = null;
    const dropTargetFor = (view: EditorView): DropTarget => options.getDropTarget?.() ?? shownViewTarget(view);

    // One question at a time, also when a second drop arrives while the first is still asking
    let lastQuestion: Promise<unknown> = Promise.resolve();
    const confirmLargeFile = (name: string, size: number): Promise<boolean> => {
      const answer = lastQuestion.then(
        () =>
          new Promise<boolean>((resolve) => {
            options.onRequestLargeFileConfirm!(
              name,
              Math.round(size / (1024 * 1024)),
              () => resolve(true),
              () => resolve(false)
            );
          })
      );
      lastQuestion = answer;
      return answer;
    };

    const removeDropIndicator = () => {
      if (dropIndicatorEl) {
        dropIndicatorEl.remove();
        dropIndicatorEl = null;
      }
    };

    const updateDropIndicator = (view: EditorView, clientX: number, clientY: number) => {
      const editorDom = view.dom as HTMLElement;

      if (!dropIndicatorEl) {
        dropIndicatorEl = document.createElement('div');
        dropIndicatorEl.className = 'wr-drop-indicator';
        editorDom.parentElement?.appendChild(dropIndicatorEl) ?? editorDom.appendChild(dropIndicatorEl);
      }

      try {
        const placement = calculateImageDropPlacement(view.state.doc, dropPosAt(view, { clientX, clientY }));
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

        view: (editorView) =>
          takeDropsAroundEditor(editorView, {
            over: (event) => updateDropIndicator(editorView, event.clientX, event.clientY),
            drop: (event) =>
              void editorView.someProp('handleDrop', (handle) => handle(editorView, event, Slice.empty, false)),
            leave: removeDropIndicator
          }),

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

          handleDrop(view, event, slice, moved) {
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
              const note = { path: '', title: '' };
              try {
                const parsed = JSON.parse(noteDataStr);
                note.path = parsed.path || '';
                note.title = parsed.title || note.path;
              } catch {
                note.title = noteDataStr;
              }

              if (note.title) {
                const notePaths = options.getNotePaths?.() ?? [];
                dropNoteLink(view, dropPosAt(view, event), note, notePath, notePaths, options.onNotice);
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
              !window.wrriter?.getPathForFile?.(firstFile) &&
              !(firstFile as File & { path?: string }).path
            );

            if (isBrowserImage || (isBrowserFile && firstFile && firstFile.type.startsWith('image/'))) {
              event.preventDefault();
              const dropPos = dropPosAt(view, event);

              const imageType = view.state.schema.nodes['image'];
              if (!imageType) return true;

              // A mark shows where the picture will be while it is fetched. It is not part of the
              // note, so a note saved meanwhile holds no half-finished picture
              const dropId = newDropId();
              const target = dropTargetFor(view);
              const schema = view.state.schema;
              addDropMark(view, dropId, dropPos, 'Saving image');

              void (async () => {
                let dlRes: Result<AttachmentDownloadImageResult> | undefined;
                try {
                  if (isBrowserFile && firstFile && firstFile.size > 0) {
                    // Real file payload present in dataTransfer
                    const bytes = new Uint8Array(await firstFile.arrayBuffer());
                    const saveRes = await window.wrriter?.attachment?.save?.({
                      notePath,
                      fileName: firstFile.name || 'image.png',
                      bytes
                    });
                    dlRes = saveRes?.ok
                      ? { ok: true, value: { ...saveRes.value, downloaded: true } }
                      : saveRes;
                  } else if (browserImg?.imageUrl) {
                    // Download in main process
                    dlRes = await window.wrriter?.attachment?.downloadImage?.({
                      notePath,
                      url: browserImg.imageUrl,
                      altText: browserImg.altText
                    });
                  }
                } catch (e) {
                  dlRes = { ok: false, error: { kind: 'unexpected', message: (e as Partial<Error> | null | undefined)?.message || 'Failed to read file payload' } };
                }

                const outcome = dlRes?.ok ? dlRes.value : null;
                const blocks: PMNode[] = [];
                let notice = '';

                if (outcome?.downloaded && outcome.relativePath) {
                  blocks.push(
                    imageType.create({
                      src: encodeAttachmentPath(outcome.relativePath),
                      alt: outcome.fileName || browserImg?.altText || 'image',
                      alignment: 'center'
                    })
                  );
                } else if (outcome?.hasWebLink && browserImg && /^https?:\/\//i.test(browserImg.imageUrl)) {
                  // An image that cannot be downloaded becomes a link (Features 5). A text link, not an
                  // image: web pictures are never loaded (ADR-W07), so an image node would show broken.
                  const label = browserImg.altText || 'image';
                  blocks.push(schema.nodes['paragraph']!.create(null, linkText(schema, label, browserImg.imageUrl)));
                  notice = `${outcome.reason || outcome.error || 'The website blocked the download.'} A link to the image was inserted instead.`;
                } else {
                  const failure = dlRes && !dlRes.ok && dlRes.error ? toMessage(dlRes.error) : '';
                  notice = outcome?.reason || outcome?.error || failure || 'This file is not an image.';
                }

                const placed = await target.apply((state) => insertAtDropMark(state, dropId, blocks));
                if (!placed && blocks.length > 0) {
                  notice = outcome?.downloaded && outcome.fileName
                    ? `Could not add ${quoted([outcome.fileName])} to its note, which was changed or removed. The picture is in the attachments folder.`
                    : 'Could not add the picture to its note, which was changed or removed.';
                }
                if (notice) options.onNotice?.(notice);
              })();

              return true;
            }

            // 4. Files dropped from File Explorer
            if (files.length > 0) {
              event.preventDefault();

              const dropPos = dropPosAt(view, event);

              // A mark in the note shows where the files will land. It follows the edits made meanwhile.
              const dropId = newDropId();
              const target = dropTargetFor(view);
              const markLabel = files.length === 1 ? files[0]!.name : `${files.length} files`;
              addDropMark(view, dropId, dropPos, `Copying ${markLabel}`);
              const removeMark = () => void target.apply((state) => insertAtDropMark(state, dropId, []));

              void (async () => {
                const validFileItems: { file: File; sourcePath: string; isDir: boolean; size: number; name: string }[] = [];
                const failed: { name: string; reason: string }[] = [];
                const reportFailed = () => {
                  if (failed.length === 0) return;
                  const what = failed.length === 1 ? quoted([failed[0]!.name]) : `${failed.length} files (${quoted(failed.map((f) => f.name))})`;
                  options.onNotice?.(`Could not add ${what}. ${failed[0]!.reason}`.trim());
                };

                for (const file of files) {
                  const sourcePath = window.wrriter?.getPathForFile
                    ? window.wrriter.getPathForFile(file)
                    : (file as File & { path?: string }).path || '';

                  if (sourcePath && window.wrriter?.attachment?.inspectPath) {
                    let infoRes: Result<AttachmentInspectPathResult> | undefined;
                    try {
                      infoRes = await window.wrriter.attachment.inspectPath({ path: sourcePath });
                    } catch {
                      // Reported below
                    }
                    if (infoRes?.ok) {
                      validFileItems.push({
                        file,
                        sourcePath,
                        isDir: infoRes.value.isDirectory,
                        size: infoRes.value.size,
                        name: infoRes.value.name
                      });
                    } else {
                      failed.push({ name: file.name, reason: infoRes?.error ? toMessage(infoRes.error) : 'The file could not be read.' });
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
                  reportFailed();
                  return;
                }

                const processFiles = async (itemsToSave: typeof nonDirItems) => {
                  const nodesToInsert: PMNode[] = [];
                  let isAborted = false;
                  let currentJobId: string | null = null;
                  let currentIndex = 0;
                  let currentName = '';
                  let showProgress = false;
                  const total = itemsToSave.length;

                  const api = window.wrriter?.attachment;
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
                        let saved: AttachmentSaveResult | null = null;
                        let saveRes: Result<AttachmentSaveResult> | undefined;
                        if (item.sourcePath && api?.saveDroppedFile) {
                          saveRes = await api.saveDroppedFile({
                            notePath,
                            sourcePath: item.sourcePath,
                            jobId: currentJobId
                          });
                        } else {
                          const buf = await item.file.arrayBuffer();
                          const bytes = new Uint8Array(buf);
                          saveRes = await api?.save?.({
                            notePath,
                            fileName: item.name,
                            bytes
                          });
                        }

                        if (saveRes?.ok) {
                          saved = saveRes.value;
                        } else if (!isAborted) {
                          // A copy the user stopped is not a failure
                          failed.push({ name: item.name, reason: saveRes?.error ? toMessage(saveRes.error) : 'The file could not be copied.' });
                        }

                        if (saved) {
                          // By the stored file, as the note is read: it may be an older copy with another name
                          const isImage = isInlineImageExtension(saved.relativePath);
                          if (isImage) {
                            const imageType = view.state.schema.nodes['image'];
                            if (imageType) {
                              nodesToInsert.push(
                                imageType.create({
                                  src: encodeAttachmentPath(saved.relativePath),
                                  alt: saved.fileName,
                                  alignment: 'center'
                                })
                              );
                            }
                          } else {
                            const fchipType = view.state.schema.nodes['fileChip'];
                            if (fchipType) {
                              nodesToInsert.push(
                                fchipType.create(
                                  fileChipAttrsFor({ ...saved, relativePath: encodeAttachmentPath(saved.relativePath) })
                                )
                              );
                            }
                          }
                        }
                      } catch (e) {
                        if (!isAborted) failed.push({ name: item.name, reason: (e as Partial<Error> | null | undefined)?.message || 'The file could not be read.' });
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

                  // Every file that was copied is inserted into the note it was dropped on
                  const placed = await target.apply((state) => insertAtDropMark(state, dropId, nodesToInsert));
                  reportFailed();
                  if (!placed && nodesToInsert.length > 0) {
                    const names = nodesToInsert.map((n) => (n.attrs['name'] || n.attrs['alt']) as string);
                    options.onNotice?.(
                      `Could not add ${quoted(names)} to the note, which was changed or removed. The files are in the attachments folder.`
                    );
                  }
                };

                // Every file over 500 MB is asked about, one after another
                const FIVE_HUNDRED_MB = 500 * 1024 * 1024;
                const approved: typeof nonDirItems = [];
                for (const item of nonDirItems) {
                  if (item.size <= FIVE_HUNDRED_MB || !options.onRequestLargeFileConfirm) {
                    approved.push(item);
                  } else if (await confirmLargeFile(item.name, item.size)) {
                    approved.push(item);
                  }
                }

                if (approved.length > 0) {
                  await processFiles(approved);
                } else {
                  removeMark();
                  reportFailed();
                }
              })();

              return true;
            }

            // 5. Link dropped from browser
            const browserLink = parseBrowserLinkDrop(html, plain, uriList, mozUrl);
            if (browserLink && browserLink.url) {
              event.preventDefault();
              const dropPos = placeForText(view, dropPosAt(view, event));

              const title = browserLink.title || browserLink.url;
              const { schema, doc } = view.state;
              const mark = schema.marks['webLink'];
              const $drop = doc.resolve(dropPos);
              const allowsLink = !$drop.parent.isTextblock || (mark ? $drop.parent.type.allowsMarkType(mark) : false);
              view.dispatch(
                view.state.tr.insert(dropPos, linkText(schema, title, browserLink.url, allowsLink)).scrollIntoView()
              );
              return true;
            }

            // 6. Selected text from a browser or another app -> markdown at drop point
            if (html || plain) {
              // HTML the editor can read itself is left to it, as for a paste
              const types = Array.from(dataTransfer.types ?? []);
              if (slice && slice.content.size > 0 && shouldReadAsHtml(html, plain, types)) return false;

              event.preventDefault();
              const dropPos = dropPosAt(view, event);
              const $drop = view.state.doc.resolve(dropPos);

              const markdown = plain || extractPlainTextFromHtml(html);
              // Into code, and for a mark such as "# " dropped inside a sentence, the text as it is
              if (markdown && (isCode($drop) || isWordsNotBlock(markdown, $drop))) {
                view.dispatch(view.state.tr.insertText(markdown, dropPos).scrollIntoView());
                return true;
              }
              if (markdown.trim()) {
                const docJson = markdownToTipTapDoc(markdown);
                if (docJson && docJson.content && docJson.content.length > 0) {
                  const nodes = docJson.content.map((n) => view.state.schema.nodeFromJSON(n));
                  // Paragraphs at the ends run into the line they land in, as text does; a list or a
                  // heading stays whole
                  const open = (node: PMNode | undefined) => (node?.type.name === 'paragraph' ? 1 : 0);
                  const content = new Slice(Fragment.from(nodes), open(nodes[0]), open(nodes[nodes.length - 1]));
                  view.dispatch(view.state.tr.replace(dropPos, dropPos, content).scrollIntoView());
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
