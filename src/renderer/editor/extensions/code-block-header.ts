import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * The header of a code block has two controls: the language label opens a list of languages, and
 * the Copy pill copies the code. The header is drawn by CodeBlockNode.renderHTML and is not
 * editable, so the clicks are handled here, by looking at what was clicked.
 */

/** The languages in the list. A language already in the note that is not here is kept and shown too. */
export const CODE_LANGUAGES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'json', label: 'JSON' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'bash', label: 'Bash' },
  { id: 'sql', label: 'SQL' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'yaml', label: 'YAML' },
  { id: 'java', label: 'Java' },
  { id: 'csharp', label: 'C#' },
  { id: 'cpp', label: 'C++' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' }
];

export interface LanguageOption {
  /** null is plain text: the block is written with a bare ``` fence */
  id: string | null;
  label: string;
}

/** Plain text first, then the languages. A language the list does not know is added after plain text so it stays visible and selected. */
export function languageMenuOptions(current: string | null): LanguageOption[] {
  const options: LanguageOption[] = [{ id: null, label: 'Plain text' }];
  if (current && !CODE_LANGUAGES.some((l) => l.id === current.toLowerCase())) {
    options.push({ id: current, label: current });
  }
  for (const l of CODE_LANGUAGES) options.push({ id: l.id, label: l.label });
  return options;
}

/** The code block whose header element was clicked */
export function findCodeBlock(
  view: EditorView,
  blockEl: Element
): { pos: number; node: ProseMirrorNode } | null {
  let found: { pos: number; node: ProseMirrorNode } | null = null;
  view.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'codeBlock' && view.nodeDOM(pos) === blockEl) {
      found = { pos, node };
      return false;
    }
    return true;
  });
  return found;
}

/** Puts the text on the clipboard. False when the clipboard refused it. */
export async function copyCodeText(
  text: string,
  writeText: (text: string) => Promise<void> = (t) => navigator.clipboard.writeText(t)
): Promise<boolean> {
  try {
    await writeText(text);
    return true;
  } catch {
    return false;
  }
}

const COPY_LABEL = 'Copy';
const COPIED_FOR_MS = 1500;

/** The pill says what happened for a moment, then goes back to Copy */
export function flashCopyResult(pill: HTMLElement, copied: boolean): void {
  pill.textContent = copied ? 'Copied' : 'Copy failed';
  setTimeout(() => {
    pill.textContent = COPY_LABEL;
  }, COPIED_FOR_MS);
}

/** Sets the language of the code block at pos. null is plain text. */
export function setCodeBlockLanguage(view: EditorView, pos: number, language: string | null): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'codeBlock') return;
  if ((node.attrs['language'] ?? null) === language) return;
  view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language }));
}

/** The language list, under the label, in the same look as the callout type list */
export function showCodeLanguageMenu(view: EditorView, blockPos: number, anchorEl: HTMLElement): void {
  document.querySelector('.cb-lang-menu')?.remove();

  const node = view.state.doc.nodeAt(blockPos);
  const current = ((node?.attrs['language'] as string | null) ?? null) || null;

  const menu = document.createElement('div');
  menu.className = 'co-type-dropdown cb-lang-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Code language');

  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;

  const close = (e?: MouseEvent) => {
    if (e && menu.contains(e.target as Node)) return;
    menu.remove();
    window.removeEventListener('click', close);
  };

  for (const option of languageMenuOptions(current)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'co-type-item';
    row.textContent = option.label;
    row.setAttribute('role', 'menuitemradio');
    row.setAttribute('aria-checked', String((option.id ?? null) === (current ?? null)));
    row.onclick = (e) => {
      e.stopPropagation();
      close();
      setCodeBlockLanguage(view, blockPos, option.id);
      view.focus();
    };
    menu.appendChild(row);
  }

  setTimeout(() => window.addEventListener('click', close), 0);
  document.body.appendChild(menu);
}

/** Runs the control that was clicked (or pressed with Enter or Space). True when the event was for a header control. */
function runHeaderAction(view: EditorView, target: Element | null): boolean {
  const control = target?.closest('[data-codeb-action]') as HTMLElement | null;
  if (!control) return false;
  const block = control.closest('.codeb');
  if (!block) return false;
  const found = findCodeBlock(view, block);
  if (!found) return false;

  if (control.getAttribute('data-codeb-action') === 'copy') {
    void copyCodeText(found.node.textContent).then((ok) => flashCopyResult(control, ok));
  } else {
    showCodeLanguageMenu(view, found.pos, control);
  }
  return true;
}

export const codeBlockHeaderPluginKey = new PluginKey('codeBlockHeader');

export function createCodeBlockHeaderPlugin(): Plugin {
  return new Plugin({
    key: codeBlockHeaderPluginKey,
    props: {
      handleDOMEvents: {
        click(view, event) {
          if (!runHeaderAction(view, event.target as Element | null)) return false;
          event.preventDefault();
          return true;
        },
        keydown(view, event) {
          if (event.key !== 'Enter' && event.key !== ' ') return false;
          if (!runHeaderAction(view, event.target as Element | null)) return false;
          event.preventDefault();
          return true;
        }
      }
    }
  });
}
