import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import { findBareUrls, type BareUrl } from '../../../shared/markdown/bare-urls';

/**
 * Turns web addresses that are typed or pasted into links. The link is a mark over the address as
 * written (`bare`), so the note's file holds the address and nothing else.
 *
 * An address being typed becomes a link once it is finished: at a space, a new line, or when the
 * cursor leaves it. A pasted one is a link at once.
 */

/** The place of the cursor in an address still being typed, or null */
const autolinkKey = new PluginKey<number | null>('autolink');

const isBareLink = (mark: Mark): boolean => mark.type.name === 'webLink' && Boolean(mark.attrs['bare']);

/** The block's text with one character for each thing in it that is not text, so places match */
const blockText = (block: PMNode): string => block.textBetween(0, block.content.size, '\n', '￼');

/** Code, [[links]] and [text](address) links keep what they have */
const isTaken = (block: PMNode, url: BareUrl): boolean => {
  let taken = false;
  block.nodesBetween(url.from, url.to, (node) => {
    if (node.marks.some((m) => m.type.name === 'code' || m.type.name === 'wikilink' || (m.type.name === 'webLink' && !m.attrs['bare']))) {
      taken = true;
    }
  });
  return taken;
};

const hasBareLink = (block: PMNode, from: number, to: number): boolean => {
  let linked = false;
  block.nodesBetween(from, to, (node) => {
    if (node.marks.some(isBareLink)) linked = true;
  });
  return linked;
};

/** Whether the cursor is at or in an address that is not a link yet, with no space after it */
const isStillTyped = (block: PMNode, url: BareUrl, cursor: number): boolean =>
  cursor > url.from && !/\s/.test(blockText(block).slice(url.to, cursor)) && !hasBareLink(block, url.from, url.to);

/** The address the cursor is still writing, if any */
function typedAt(state: EditorState): boolean {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  return findBareUrls(blockText($from.parent)).some((url) => isStillTyped($from.parent, url, $from.parentOffset));
}

/** Makes the links of one block match the addresses written in it */
function linkBlock(tr: Transaction, block: PMNode, pos: number, typingAt: number | null): void {
  const type = tr.doc.type.schema.marks['webLink'];
  if (!type || !block.type.allowsMarkType(type)) return;
  const start = pos + 1;
  const urls = findBareUrls(blockText(block)).filter((url) => !isTaken(block, url));

  // Links over text that is no longer an address, or no longer all of one
  block.forEach((node, offset) => {
    const mark = node.marks.find(isBareLink);
    if (!mark) return;
    const covered = urls.some((u) => u.href === mark.attrs['href'] && u.from <= offset && u.to >= offset + node.nodeSize);
    if (!covered) tr.removeMark(start + offset, start + offset + node.nodeSize, mark);
  });

  for (const url of urls) {
    if (typingAt !== null && isStillTyped(block, url, typingAt - start)) continue;
    const mark = type.create({ href: url.href, bare: true });
    if (!tr.doc.rangeHasMark(start + url.from, start + url.to, type) || !coveredBy(tr.doc, start + url.from, start + url.to, url.href)) {
      tr.addMark(start + url.from, start + url.to, mark);
    }
  }
}

const coveredBy = (doc: PMNode, from: number, to: number, href: string): boolean => {
  let covered = true;
  doc.nodesBetween(from, to, (node) => {
    if (node.isText && !node.marks.some((m) => isBareLink(m) && m.attrs['href'] === href)) covered = false;
  });
  return covered;
};

export const AutolinkExtension = Extension.create({
  name: 'autolink',

  addProseMirrorPlugins() {
    return [
      new Plugin<number | null>({
        key: autolinkKey,
        state: {
          init: () => null,
          apply(tr, waiting, _before, state) {
            if (tr.docChanged) {
              if (tr.getMeta('paste') || tr.getMeta('preventUpdate')) return null;
              return typedAt(state) ? state.selection.from : null;
            }
            // Still waiting while the cursor has not moved
            return waiting !== null && state.selection.empty && state.selection.from === waiting ? waiting : null;
          }
        },
        appendTransaction(transactions, oldState, newState) {
          // A note being shown is left as it was read: the reader has linked it already
          if (transactions.some((t) => t.getMeta('preventUpdate'))) return null;

          const waiting = autolinkKey.getState(oldState) ?? null;
          const left = waiting !== null && autolinkKey.getState(newState) === null;
          const changed = transactions.some((t) => t.docChanged);
          if (!changed && !left) return null;

          const blocks = new Set<number>();
          const addBlocks = (from: number, to: number) => {
            const size = newState.doc.content.size;
            newState.doc.nodesBetween(Math.max(0, Math.min(from, size)), Math.max(0, Math.min(to, size)), (node, pos) => {
              if (node.isTextblock) blocks.add(pos);
              return !node.isTextblock;
            });
          };
          // What was typed or pasted, in the places it has ended up
          transactions.forEach((transaction, index) => {
            transaction.mapping.maps.forEach((map, step) => {
              map.forEach((_from, _to, from, to) => {
                let start = transaction.mapping.slice(step + 1).map(from, -1);
                let end = transaction.mapping.slice(step + 1).map(to, 1);
                for (const later of transactions.slice(index + 1)) {
                  start = later.mapping.map(start, -1);
                  end = later.mapping.map(end, 1);
                }
                addBlocks(start, end);
              });
            });
          });
          if (left) {
            let at = waiting as number;
            for (const transaction of transactions) at = transaction.mapping.map(at);
            addBlocks(at, at);
          }

          const pasted = transactions.some((t) => t.getMeta('paste'));
          const typingAt = changed && !pasted && newState.selection.empty ? newState.selection.from : null;
          const tr = newState.tr;
          for (const pos of blocks) {
            const block = tr.doc.nodeAt(pos);
            if (block) linkBlock(tr, block, pos, typingAt);
          }
          if (!tr.docChanged) return null;
          // Linking on leaving an address is not a change of its own to undo
          return changed ? tr : tr.setMeta('addToHistory', false);
        }
      })
    ];
  }
});
