import type {
  AppSettingsContract,
  BacklinkRecord,
  FolderNode,
  IndexSearchResultItem,
  IndexTagCount,
  IndexTitleItem,
  NoteListItem,
  VaultInfo,
  VaultListItem
} from '../../../shared/ipc/contracts';

/** Made-up data for the component gallery. Nothing here comes from a real vault. */

const day = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 3, 10, 0, 0);

// A small picture served by the development server (src/renderer/gallery/picture.svg). A web address that
// ends in a picture extension, so the editor draws it as a picture without a vault to read it from.
export const FAKE_PICTURE = `${typeof window === 'undefined' ? '' : window.location.origin}/gallery/picture.svg`;

export const FAKE_NOTES: readonly NoteListItem[] = [
  { path: 'Welcome.md', title: 'Welcome to the gallery', preview: 'Every component here is the real one, with made-up data.', modified: now, pinned: true },
  { path: 'Ideas/Garden.md', title: 'Garden plan', preview: 'Tomatoes by the wall, herbs near the kitchen door.', modified: now - day, pinned: false, hasImage: true, imageSrc: FAKE_PICTURE },
  { path: 'Inbox/Quick note.md', title: 'Quick note 2026-12-02 18.20', preview: 'Call about the roof.', modified: now - 2 * day, pinned: false },
  { path: 'Work/Meeting.md', title: 'Meeting with the team', preview: '- [ ] Send the notes\n- [x] Book the room', modified: now - 6 * day, pinned: false },
  { path: 'Reading/List.md', title: 'Reading list', preview: '', modified: now - 20 * day, pinned: false }
];

export const MANY_NOTES: readonly NoteListItem[] = Array.from({ length: 200 }, (_, i) => ({
  path: `Many/Note ${i + 1}.md`,
  title: `Note number ${i + 1}`,
  preview: 'A row in a long list: only the rows on screen are drawn.',
  modified: now - i * day,
  pinned: false
}));

export const FAKE_FOLDERS: readonly FolderNode[] = [
  { name: 'Ideas', relPath: 'Ideas', parentPath: '', noteCount: 3, children: [] },
  {
    name: 'Work',
    relPath: 'Work',
    parentPath: '',
    noteCount: 12,
    children: [{ name: 'Archive 2025', relPath: 'Work/Archive 2025', parentPath: 'Work', noteCount: 40, children: [] }]
  },
  { name: 'Inbox', relPath: 'Inbox', parentPath: '', noteCount: 2, children: [] }
];

export const FAKE_TAGS: readonly IndexTagCount[] = [
  { tag: 'garden', count: 4, total: 4 },
  { tag: 'work', count: 2, total: 9 },
  { tag: 'work/meeting', count: 7, total: 7 },
  { tag: 'reading', count: 1, total: 1 }
];

export const FAKE_VAULT: VaultInfo = { vaultId: 'gallery-1', name: 'Personal', path: 'C:\\Notes\\Personal' };

export const FAKE_VAULTS: readonly VaultListItem[] = [
  { id: 'gallery-1', name: 'Personal', path: 'C:\\Notes\\Personal', isAvailable: true, isActive: true },
  { id: 'gallery-2', name: 'Work', path: 'C:\\Notes\\Work', isAvailable: true, isActive: false },
  { id: 'gallery-3', name: 'Old drive', path: 'E:\\Notes', isAvailable: false, isActive: false }
];

export const FAKE_TITLES: readonly IndexTitleItem[] = FAKE_NOTES.map((n) => ({ path: n.path, title: n.title, mtime_ms: n.modified }));

export const FAKE_SEARCH: readonly IndexSearchResultItem[] = FAKE_NOTES.slice(0, 3).map((n, i) => ({
  path: n.path,
  title: n.title,
  folder: n.path.includes('/') ? n.path.split('/')[0]! : '',
  mtime_ms: n.modified,
  preview: n.preview,
  snippet: '',
  rank: i
}));

export const FAKE_BACKLINKS: readonly BacklinkRecord[] = [
  { sourcePath: 'Ideas/Garden.md', sourceTitle: 'Garden plan', targetName: 'Welcome to the gallery', lineText: 'See [[Welcome to the gallery]] first.', modified: now - day },
  { sourcePath: 'Work/Meeting.md', sourceTitle: 'Meeting with the team', targetName: 'Welcome to the gallery', lineText: 'Linked from [[Welcome to the gallery]].', modified: now - 6 * day }
];

export const FAKE_SETTINGS: AppSettingsContract = {
  theme: 'light',
  accent: 'sky',
  motion: 'follow-windows',
  noteMargin: 24,
  tableOverflow: 'scroll',
  showNoteInfo: false,
  keepRunningInBackground: true,
  startWithWindows: false,
  captureHotkey: 'Ctrl+Alt+N',
  captureVault: 'last-active',
  captureMode: 'on-demand',
  shutdownIndexWorkerOnIdle: false,
  noteList: { sortBy: 'modified', showSortIcon: true, showPreviews: true, showDates: true, showImages: true },
  dragHintShown: true
};

/** A note that uses every kind of block the editor draws */
export const SAMPLE_NOTE = [
  '# Welcome to the gallery',
  '',
  'This editor is the real one. Type `/` for the slash menu, `[[` for note names, select words for the',
  'format toolbar, and press Ctrl+F for find. **Bold**, *italic*, ~~struck~~, `code` and a [link](https://example.com).',
  '',
  '## Lists',
  '',
  '- a bullet',
  '  - a nested bullet',
  '- another',
  '',
  '1. first',
  '2. second',
  '',
  '- [ ] a task to do',
  '- [x] a task done',
  '',
  '> [!tip] A callout',
  '> Callouts can be folded.',
  '',
  '> [!warning] A warning',
  '> Warnings have their own colour.',
  '',
  '> A quote.',
  '',
  '| Colour | Use |',
  '|---|---|',
  '| Sky | default |',
  '| Coral | accent |',
  '',
  '```ts',
  "const greeting = 'hello';",
  '```',
  '',
  `![A drawn picture|320](${FAKE_PICTURE})`,
  '',
  '[report.pdf](attachments/report.pdf)',
  '',
  '---',
  '',
  'A line after the divider with #garden and a [[Garden plan]] link.',
  ''
].join('\n');
