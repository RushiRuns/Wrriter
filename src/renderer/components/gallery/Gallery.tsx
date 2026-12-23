import React, { useEffect, useMemo, useState } from 'react';
import { Editor, Node } from '@tiptap/core';
import * as Icons from '../icons';
import { WindowShell } from '../WindowShell';
import { SidebarTiles, type SidebarTileId } from '../SidebarTiles';
import { FolderTree } from '../FolderTree';
import { TagTree } from '../TagTree';
import { VaultMenu } from '../VaultMenu';
import { NoteRow } from '../NoteRow';
import { VirtualList } from '../VirtualList';
import { NotesPaneMenu } from '../NotesPaneMenu';
import { TabStrip } from '../TabStrip';
import { Notice } from '../Notice';
import { BackgroundProgress } from '../BackgroundProgress';
import { SelectionBar } from '../SelectionBar';
import { BacklinksList } from '../BacklinksList';
import { Dialog } from '../Dialog';
import { Tooltip } from '../Tooltip';
import { FindBar } from '../FindBar';
import { SearchView } from '../SearchView';
import { QuickSwitcher } from '../QuickSwitcher';
import { CommandPalette } from '../CommandPalette';
import { SlashMenu } from '../SlashMenu';
import { FloatingToolbar } from '../FloatingToolbar';
import { WikilinkSuggest } from '../WikilinkSuggest';
import { SettingsWindow } from '../SettingsWindow';
import { FirstRunScreen } from '../FirstRunScreen';
import { ContextMenu } from '../menu/ContextMenu';
import { EditorMenu } from '../menu/EditorMenu';
import { EditorHost } from '../../editor/EditorHost';
import { SLASH_MENU_ITEMS, filterSlashItems } from '../../editor/extensions/slash-menu-items';
import { commandRegistry } from '../../palette/command-registry';
import { applyMotionSetting, setSlowMotion } from '../../motion';
import type { AppSettingsContract, NoteListItem } from '../../../shared/ipc/contracts';
import {
  FAKE_BACKLINKS,
  FAKE_FOLDERS,
  FAKE_NOTES,
  FAKE_SETTINGS,
  FAKE_TAGS,
  FAKE_TITLES,
  FAKE_VAULT,
  MANY_NOTES
} from './fake-data';
import '../../styles/tokens.css';
import '../../styles/components.css';

/**
 * The component gallery: every shared component and view, drawn by the real component with made-up data,
 * in light and dark and all five accents. A page for developers only (`npm run gallery`); it is not part
 * of the built app.
 */

const ACCENTS = ['sky', 'yellow', 'coral', 'mint', 'lilac'] as const;
type Accent = (typeof ACCENTS)[number];

const Section: React.FC<{ name: string; hint?: string; height?: number; children: React.ReactNode }> = ({
  name,
  hint,
  height,
  children
}) => (
  <section data-gallery={name} style={{ padding: 'var(--s-4)', borderBottom: '1px solid var(--div)' }}>
    <h2 style={{ fontSize: 'var(--fs-h2)', fontWeight: 'var(--fw-bold)', color: 'var(--tx)', margin: '0 0 4px' }}>{name}</h2>
    {hint ? <p style={{ color: 'var(--tx)', opacity: 0.7, fontSize: 'var(--fs-small)', margin: '0 0 12px' }}>{hint}</p> : null}
    {/* A box of its own: fixed pieces such as menus and screens stay inside it */}
    <div
      style={{
        position: 'relative',
        transform: 'translateZ(0)',
        overflow: 'hidden',
        background: 'var(--note)',
        border: '1px solid var(--div)',
        ...(height ? { height } : { padding: 'var(--s-3)' })
      }}
    >
      {children}
    </div>
  </section>
);

const Button: React.FC<{ onClick: (e: React.MouseEvent) => void; children: React.ReactNode; pressed?: boolean }> = ({
  onClick,
  children,
  pressed
}) => (
  <button type="button" className={`fb ${pressed ? 'on' : ''}`} aria-pressed={pressed} onClick={onClick}>
    {children}
  </button>
);

/** A small editor for the popups that act on an editor */
function useSampleEditor(): Editor {
  const editor = useMemo(
    () =>
      new Editor({
        extensions: [
          Node.create({ name: 'doc', topNode: true, content: 'block+' }),
          Node.create({ name: 'paragraph', group: 'block', content: 'text*', renderHTML: () => ['p', 0] }),
          Node.create({ name: 'text' })
        ],
        content: '<p>Sample</p>'
      }),
    []
  );
  useEffect(() => () => editor.destroy(), [editor]);
  return editor;
}

const WindowDemo: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tile, setTile] = useState<SidebarTileId>('notes');
  const [folder, setFolder] = useState<string | null>(null);
  const [selected, setSelected] = useState(FAKE_NOTES[0]!.path);
  return (
    <WindowShell
      sidebarOpen={sidebarOpen}
      onToggleSidebar={() => setSidebarOpen((v) => !v)}
      noteName="Welcome to the gallery"
      canGoBack
    >
      <div style={{ display: 'flex', height: '100%', minHeight: 0, width: '100%' }}>
        {sidebarOpen && (
          <aside style={{ width: 248, overflow: 'auto', background: 'var(--side)' }}>
            <SidebarTiles activeId={tile} onSelect={setTile} />
            <FolderTree
              folders={FAKE_FOLDERS}
              selectedFolder={folder}
              onSelectFolder={setFolder}
              totalVaultNotesCount={57}
              onRefresh={async () => {}}
            />
          </aside>
        )}
        <div style={{ width: 320, overflow: 'auto' }}>
          {FAKE_NOTES.map((note) => (
            <NoteRow
              key={note.path}
              note={note}
              isSelected={selected === note.path}
              showDates
              showPreviews
              showImages
              onSelect={() => setSelected(note.path)}
              onContextMenu={(e: React.MouseEvent) => e.preventDefault()}
            />
          ))}
        </div>
        <div style={{ flex: 1, padding: 'var(--s-4)', color: 'var(--tx)' }}>The editor pane is shown under EditorHost.</div>
      </div>
    </WindowShell>
  );
};

const ListsDemo: React.FC = () => {
  const [tag, setTag] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const row = (note: NoteListItem) => (
    <NoteRow
      note={note}
      isSelected={selected === note.path}
      showDates
      showPreviews
      showImages
      onSelect={() => setSelected(note.path)}
      onContextMenu={(e: React.MouseEvent) => e.preventDefault()}
    />
  );
  return (
    <>
      <Section name="NoteRow" hint="Pinned, with a picture, without a preview">
        <div style={{ width: 340 }}>
          {FAKE_NOTES.map((note) => (
            <React.Fragment key={note.path}>{row(note)}</React.Fragment>
          ))}
        </div>
      </Section>
      <Section name="VirtualList" hint="200 rows, only those on screen are drawn" height={320}>
        {/* Its own scroll box, as the note list has in the app */}
        <div style={{ height: '100%', width: 340, overflowY: 'auto' }}>
          <VirtualList items={MANY_NOTES} itemHeight={80} getKey={(n) => n.path} renderItem={row} />
        </div>
      </Section>
      <Section name="TagTree" height={260}>
        <div style={{ width: 300, height: '100%', overflow: 'auto' }}>
          <TagTree tagsWithCounts={FAKE_TAGS} selectedTag={tag} onSelectTag={setTag} onRefresh={async () => {}} />
        </div>
      </Section>
      <Section name="SearchView" hint="Type anything: the answers are made up" height={420}>
        <div style={{ width: 360, height: '100%', display: 'flex', flexDirection: 'column' }}>
          <SearchView selectedNotePath={selected} onSelectNote={setSelected} />
        </div>
      </Section>
      <Section name="BacklinksList">
        <BacklinksList items={FAKE_BACKLINKS} onOpen={setSelected} />
      </Section>
    </>
  );
};

const MenusDemo: React.FC = () => {
  const [vault, setVault] = useState(false);
  const [notesMenu, setNotesMenu] = useState(false);
  const [editorMenu, setEditorMenu] = useState(false);
  const [context, setContext] = useState<{ x: number; y: number } | null>(null);
  const [view, setView] = useState({ sortBy: 'modified' as 'manual' | 'modified' | 'title', icon: true, previews: true, dates: true, images: true });
  const [pinned, setPinned] = useState(false);
  return (
    <>
      <Section name="VaultMenu" height={420}>
        <div style={{ position: 'absolute', left: 16, bottom: 16, width: 248 }}>
          <VaultMenu
            isOpen={vault}
            onClose={() => setVault(false)}
            activeVaultId={FAKE_VAULT.vaultId}
            onChangeVault={(change) => change()}
            onVaultListChanged={() => {}}
            onShowFirstRun={() => setVault(false)}
          />
          <Button onClick={() => setVault((v) => !v)}>Open the vault menu</Button>
        </div>
      </Section>
      <Section name="SelectionBar" hint="Stands in for the list header while notes are selected">
        <SelectionBar count={2} busy={false} onMove={() => {}} onArchive={() => {}} onDelete={() => {}} onDone={() => {}} />
      </Section>

      <Section name="NotesPaneMenu" height={420}>
        <div style={{ position: 'absolute', right: 16, top: 16 }}>
          <Button onClick={() => setNotesMenu((v) => !v)}>Open the notes pane menu</Button>
          <NotesPaneMenu
            isOpen={notesMenu}
            onClose={() => setNotesMenu(false)}
            sortBy={view.sortBy}
            onSortByChange={(sortBy) => setView({ ...view, sortBy })}
            showSortIcon={view.icon}
            onToggleShowSortIcon={() => setView({ ...view, icon: !view.icon })}
            showPreviews={view.previews}
            onToggleShowPreviews={() => setView({ ...view, previews: !view.previews })}
            showDates={view.dates}
            onToggleShowDates={() => setView({ ...view, dates: !view.dates })}
            showImages={view.images}
            onToggleShowImages={() => setView({ ...view, images: !view.images })}
            onNewFolder={() => {}}
            onImportNotes={() => {}}
            onImportFolder={() => {}}
          />
        </div>
      </Section>
      <Section name="EditorMenu" height={360}>
        <div style={{ position: 'absolute', right: 16, top: 16 }}>
          <Button onClick={() => setEditorMenu((v) => !v)}>Open the editor menu</Button>
          <EditorMenu
            isOpen={editorMenu}
            onClose={() => setEditorMenu(false)}
            isPinned={pinned}
            onTogglePin={() => setPinned((v) => !v)}
            onFindInNote={() => {}}
            onShowInExplorer={() => {}}
            onDeleteNote={() => {}}
            onDuplicateNote={() => {}}
            onPopOut={() => {}}
          />
        </div>
      </Section>
      <Section name="ContextMenu">
        <Button onClick={(e) => setContext({ x: e.clientX, y: e.clientY })}>Open a context menu</Button>
        <ContextMenu
          isOpen={context !== null}
          x={context?.x ?? 0}
          y={context?.y ?? 0}
          onClose={() => setContext(null)}
          items={[
            { id: 'pin', label: 'Pin note', icon: <Icons.PinIcon />, onClick: () => {} },
            { id: 'move', label: 'Move to folder', icon: <Icons.MoveToFolderIcon />, children: [{ id: 'ideas', label: 'Ideas', icon: <Icons.FolderClosedIcon />, onClick: () => {} }] },
            { id: 'div', label: '', isDivider: true },
            { id: 'delete', label: 'Delete note', icon: <Icons.TrashTileIcon />, isDanger: true, onClick: () => {} }
          ]}
        />
      </Section>
    </>
  );
};

const PopupsDemo: React.FC = () => {
  const editor = useSampleEditor();
  const [open, setOpen] = useState<'slash' | 'toolbar' | 'wikilink' | null>(null);
  const [at, setAt] = useState({ top: 0, bottom: 0, left: 0 });
  const show = (which: 'slash' | 'toolbar' | 'wikilink') => (e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ top: rect.top, bottom: rect.bottom + 4, left: rect.left });
    setOpen((now) => (now === which ? null : which));
  };
  const coords = { ...at, flipAbove: false };
  return (
    <>
      <Section name="SlashMenu">
        <Button onClick={show('slash')}>Show the slash menu</Button>
        <SlashMenu
          editor={editor}
          onClose={() => setOpen(null)}
          menuState={
            open === 'slash'
              ? { isOpen: true, query: '', filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''), selectedIndex: 0, linePos: 0, coords }
              : null
          }
        />
      </Section>
      <Section name="FloatingToolbar">
        <Button onClick={show('toolbar')}>Show the format toolbar</Button>
        <FloatingToolbar
          editor={editor}
          onClose={() => setOpen(null)}
          toolbarState={
            open === 'toolbar'
              ? {
                  isVisible: true,
                  coords: { top: at.bottom + 8, left: at.left },
                  isBold: true,
                  isItalic: false,
                  isStrike: false,
                  isCode: false,
                  isLink: false,
                  currentBlockType: 'paragraph',
                  currentListType: 'none'
                }
              : null
          }
        />
      </Section>
      <Section name="WikilinkSuggest">
        <Button onClick={show('wikilink')}>Show note name suggestions</Button>
        <WikilinkSuggest
          editor={editor}
          onClose={() => setOpen(null)}
          availableNotes={FAKE_TITLES.map((t) => ({ path: t.path, title: t.title, modified: t.mtime_ms }))}
          suggestState={open === 'wikilink' ? { isOpen: true, query: '', fromPos: 1, toPos: 1, selectedIndex: 0, coords } : null}
        />
      </Section>
    </>
  );
};

const OverlaysDemo: React.FC = () => {
  const [dialog, setDialog] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const [palette, setPalette] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettingsContract>(FAKE_SETTINGS);
  const [notice, setNotice] = useState<{ message: string; type: 'info' | 'error' | 'success' } | null>(null);
  const [find, setFind] = useState({ term: 'garden', replacement: '', matchCase: false, wholeWord: false, replaceOpen: true });

  useEffect(() => {
    const commands = ['New note', 'Search all notes', 'Open settings'].map((title) => ({
      id: `gallery.${title}`,
      title,
      category: 'Gallery',
      run: () => {}
    }));
    commandRegistry.registerBatch(commands);
    return () => commands.forEach((c) => commandRegistry.unregister(c.id));
  }, []);

  return (
    <>
      <Section name="Notice">
        <Button onClick={() => setNotice({ message: 'Imported 3 notes', type: 'success' })}>Success</Button>{' '}
        <Button onClick={() => setNotice({ message: 'A link to the image was inserted instead.', type: 'info' })}>Information</Button>{' '}
        <Button onClick={() => setNotice({ message: 'The note could not be saved.', type: 'error' })}>Error</Button>
        {notice && <Notice message={notice.message} type={notice.type} onDismiss={() => setNotice(null)} durationMs={60000} />}
      </Section>
      <Section name="BackgroundProgress" height={120}>
        <BackgroundProgress message="Indexing 12,400 of 50,000" />
      </Section>
      <Section name="Tooltip">
        <Tooltip content="Tooltips appear after about half a second">
          <button type="button" className="fb">
            Hover over this
          </button>
        </Tooltip>
      </Section>
      <Section name="Dialog">
        <Button onClick={() => setDialog(true)}>Open a dialog</Button>
        <Dialog isOpen={dialog} onClose={() => setDialog(false)} title="Delete folder" width={420}>
          <p style={{ color: 'var(--tx)' }}>The notes in this folder go to the Recycle Bin.</p>
          <Button onClick={() => setDialog(false)}>Cancel</Button>
        </Dialog>
      </Section>
      <Section name="FindBar" height={150}>
        <FindBar
          isOpen
          isReplaceOpen={find.replaceOpen}
          searchTerm={find.term}
          replaceText={find.replacement}
          matchCase={find.matchCase}
          wholeWord={find.wholeWord}
          currentIndex={1}
          totalMatches={4}
          skippedMatches={1}
          onSearchChange={(term) => setFind({ ...find, term })}
          onReplaceChange={(replacement) => setFind({ ...find, replacement })}
          onToggleMatchCase={() => setFind({ ...find, matchCase: !find.matchCase })}
          onToggleWholeWord={() => setFind({ ...find, wholeWord: !find.wholeWord })}
          onToggleReplace={() => setFind({ ...find, replaceOpen: !find.replaceOpen })}
          onNext={() => {}}
          onPrev={() => {}}
          onReplaceCurrent={() => {}}
          onReplaceAll={() => {}}
          onClose={() => {}}
        />
      </Section>
      <Section name="CommandPalette">
        <Button onClick={() => setPalette(true)}>Open the command palette</Button>
        <CommandPalette isOpen={palette} onClose={() => setPalette(false)} />
      </Section>
      <Section name="QuickSwitcher">
        <Button onClick={() => setSwitcher(true)}>Open the quick switcher</Button>
        <QuickSwitcher isOpen={switcher} onClose={() => setSwitcher(false)} onOpenNote={() => setSwitcher(false)} onCreateNote={() => setSwitcher(false)} />
      </Section>
      <Section name="SettingsWindow">
        <Button onClick={() => setSettingsOpen(true)}>Open settings</Button>
        <SettingsWindow
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          currentSettings={settings}
          onSaveSettings={async (patch) => setSettings({ ...settings, ...patch })}
        />
      </Section>
    </>
  );
};

export const ComponentGallery: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [accent, setAccent] = useState<Accent>('sky');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [slowMotion, setSlow] = useState(false);
  const [tab, setTab] = useState('Welcome.md');
  const [tabs, setTabs] = useState(FAKE_NOTES.slice(0, 3).map((n) => ({ path: n.path, title: n.title })));

  // Components that take the focus as they appear (the find bar, the editor) would scroll the page to
  // themselves: start at the top
  useEffect(() => {
    const timers = [50, 600].map((ms) => window.setTimeout(() => window.scrollTo(0, 0), ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  // The same attributes the app sets on the page, so every component and popup follows them
  useEffect(() => {
    const root = document.documentElement;
    root.className = 'wr';
    root.dataset['theme'] = theme;
    root.dataset['accent'] = accent;
    applyMotionSetting(reducedMotion ? 'reduced' : 'full');
  }, [theme, accent, reducedMotion]);
  useEffect(() => {
    setSlowMotion(slowMotion);
  }, [slowMotion]);

  return (
    <div style={{ background: 'var(--bar)', minHeight: '100vh' }}>
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 500,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'var(--s-3)',
          alignItems: 'center',
          padding: 'var(--s-2) var(--s-4)',
          background: 'var(--pop)',
          borderBottom: '1px solid var(--div)'
        }}
      >
        <strong style={{ color: 'var(--tx)' }}>Component gallery</strong>
        {(['light', 'dark'] as const).map((name) => (
          <Button key={name} pressed={theme === name} onClick={() => setTheme(name)}>
            {name}
          </Button>
        ))}
        {ACCENTS.map((name) => (
          <Button key={name} pressed={accent === name} onClick={() => setAccent(name)}>
            {name}
          </Button>
        ))}
        <Button pressed={reducedMotion} onClick={() => setReducedMotion((v) => !v)}>
          Reduced motion
        </Button>
        <Button pressed={slowMotion} onClick={() => setSlow((v) => !v)}>
          Slow motion
        </Button>
      </header>

      <Section name="WindowShell" hint="The window, with the sidebar tiles, the folder tree and note rows" height={560}>
        <div className="gallery-window" style={{ width: '100%', height: '100%' }}>
          <WindowDemo />
        </div>
      </Section>
      <Section name="SidebarTiles">
        <div style={{ width: 248 }}>
          <SidebarTiles activeId="notes" onSelect={() => {}} />
        </div>
      </Section>
      <Section name="FolderTree" height={280}>
        <div style={{ width: 260, height: '100%', overflow: 'auto', background: 'var(--side)' }}>
          <FolderTree folders={FAKE_FOLDERS} selectedFolder="Work" onSelectFolder={() => {}} totalVaultNotesCount={57} onRefresh={async () => {}} />
        </div>
      </Section>
      <ListsDemo />
      <Section name="TabStrip">
        <TabStrip
          tabs={tabs}
          activeTabPath={tab}
          onSelectTab={setTab}
          onCloseTab={(path) => setTabs((all) => all.filter((t) => t.path !== path))}
          onNewTab={() => setTabs((all) => [...all, { path: `New ${all.length}.md`, title: `New note ${all.length}` }])}
          savedState="saved"
          wordCount={128}
        />
      </Section>
      <MenusDemo />
      <PopupsDemo />
      <OverlaysDemo />
      <Section name="EditorHost" hint="The real editor with a note that uses every kind of block" height={720}>
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <EditorHost activeNotePath="Welcome.md" noteMargin={24} availableNotes={FAKE_TITLES.map((t) => ({ path: t.path, title: t.title, modified: t.mtime_ms }))} />
        </div>
      </Section>
      <Section name="FirstRunScreen" height={560}>
        <FirstRunScreen onVaultOpened={() => {}} />
      </Section>
      <Section name="Icons">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s-3)', color: 'var(--tx)' }}>
          {Object.entries(Icons)
            .filter(([name]) => name.endsWith('Icon'))
            .map(([name, Icon]) => (
              <figure key={name} style={{ margin: 0, width: 110, textAlign: 'center' }}>
                {React.createElement(Icon as React.FC)}
                <figcaption style={{ fontSize: 'var(--fs-small)', wordBreak: 'break-word' }}>{name.replace(/Icon$/, '')}</figcaption>
              </figure>
            ))}
        </div>
      </Section>
    </div>
  );
};
