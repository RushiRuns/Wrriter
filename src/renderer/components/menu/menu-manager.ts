/**
 * Keeps menus to one open at a time (checklist: "one open at a time, closed by a click outside or a
 * choice"). A menu registers itself when it opens; opening another closes it. Things that are not
 * menus but must also close when a menu opens or the palette opens (a selected row in a tree, the
 * slash menu, the floating toolbar) subscribe with onMenusClosed.
 *
 * This replaces the window event wrriter:close-all-menus that nine files used to send and answer.
 */

type Closer = () => void;
type ClosedListener = (except?: string) => void;

const openMenus = new Map<string, Closer>();
const closedListeners = new Set<ClosedListener>();

/**
 * Registers an open menu and closes every other one. Returns the function that unregisters it when
 * the menu closes.
 *
 * A menu that opens from inside another menu (the right-click menu of a vault in the vault menu)
 * names it as its parent, and the parent stays open.
 */
export function openMenu(id: string, close: Closer, parentId?: string): () => void {
  closeAllMenus(id, parentId);
  openMenus.set(id, close);
  return () => {
    if (openMenus.get(id) === close) openMenus.delete(id);
  };
}

/**
 * Closes every open menu except the one with this id (all of them when no id is given), and except
 * its parent menu if it has one. Listeners are told which menu stays open: the parent when there is
 * one, since that is the menu the rest of the window sees.
 */
export function closeAllMenus(except?: string, parentId?: string): void {
  for (const [id, close] of [...openMenus]) {
    if (id === except || id === parentId) continue;
    openMenus.delete(id);
    close();
  }
  closedListeners.forEach((listener) => listener(parentId ?? except));
}

/** Runs when menus are closed all at once. Returns the function that stops listening. */
export function onMenusClosed(listener: ClosedListener): () => void {
  closedListeners.add(listener);
  return () => {
    closedListeners.delete(listener);
  };
}

/** For tests */
export function resetMenuManager(): void {
  openMenus.clear();
  closedListeners.clear();
}
