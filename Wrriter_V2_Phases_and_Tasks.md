# Wrriter - Project Breakdown into Phases and Tasks (Version 2)

> **Version 1 first.** No Version 2 code is written until the Version 1 Done when list passes and Krishna uses Wrriter as his only notes app (versions doc).
> **Notes are never at risk.** Everything new that Wrriter writes into a note (`remind:`, `cover:`, template text) gets its sample notes in the round-trip check before it ships. Encryption passes its gate before any real note is encrypted.
> **Offline and free.** Version 2 adds no network call, no account and no online service. Backups go to a folder you pick, and PDF.js is bundled.
> **Encryption last, and on its own.** It is the only Risky part. Nothing else in Version 2 waits for it, and every earlier step is written so encryption arrives without reworking it: previews decrypt in memory, backups carry encrypted files as they are, reminders are refused on encrypted notes (versions doc).
> **Ready for Version 3, not built for it.** The conflict screen takes any sync provider, backups are plain zips that a later restore can read, and reminders leave room for the Task Scheduler wake-up. No Version 3 feature is built before Version 2 is done.

**Scope.** Version 2 only, Your day and your data: Wrriter runs your day (journal, reminders, folder views, previews) and protects your notes (backup, conflicts, encryption) (versions doc). Version 1, Version 3 and the Later list are not in this file. Columns, the layout elements, images inside columns and the unnamed fourth element are on the Later list and are not built, so their motion is not built either (versions doc, ARCHITECTURE.md).

**Numbering.** The versions doc builds Version 2 in four steps. This file names them S1 to S4, plus one setup phase before S1 and one release phase after S4, the same way the Version 1 file added a setup phase to M1 to M5. M1 to M5 always mean the Version 1 milestones. "Phase 2" anywhere in the Wrriter docs means Version 2, and "the first version" in the Features docs means Version 1.

**What this file is.** The Version 2 counterpart of the Version 1 list: every Version 2 feature assigned to a step, drafted from the versions doc, the Feature map by version, Features 1 to 9, the UI hand-off and the governance set. Antigravity checks it against those docs and reports anything missing or misplaced. Krishna approves it before S1 starts. Once approved, it fills the step for every Version 2 row in UTILITIES.md.

**Status.** Nothing is ticked. Drafted on 2 Nov 2026 from the docs as they stood on 25 Oct 2026. Decisions taken during Version 1 that were not written back into those docs are not reflected here, so the open items table asks for them instead of guessing.

**The five checks** from the session template in SYSTEM.md hold for every task:

- **Convenience:** extremely convenient for the note-taking it serves, with no friction left in
- **Speed:** the budget rows it touches still hold, Version 1 rows included
- **Feel:** pleasant and minimal, with motion that is smooth and never in the way
- **Safety:** it cannot damage a note, lose typed text, leave a job half done or leave a readable copy of an encrypted note
- **Match:** it looks like part of the same app, built from the same tokens, icons, menu look and motion, with every screen shown to Krishna

## No time estimates: read this first

- No dates or pace have been set, so this file gives no week ranges (versions doc, Rules). Feasible means it can be built and proven. It does not mean how long it takes.
- The order is the plan. Each step runs its Check first items before anything is built on them. Each step ends with a report of measured numbers, and the next one starts only when Krishna says go.
- If dates are wanted, they should come from the pace measured on M1 to M5, not from a guess.

## Rules for every phase

- A step is done when the Done when checks of its features pass and Krishna has used it (versions doc, Rules).
- Each step ends with a short report: what works, what does not, the measured numbers compared with PERFORMANCE.md as pass or miss, and dropped frames for the animations built in it. Each miss comes with its cause and a first fix.
- Antigravity does not start the next step until Krishna says go.
- The Version 2 screens are not in the Editor view mockup. Each one is built from UI hand-off section 13 (same tokens, icons, menu look and motion), shown to Krishna in light and dark on all five accents, before the next one starts. That includes the empty state, notices and dialogs of every feature.
- A part that depends on an open decision is not built until Krishna answers (ARCHITECTURE.md rule 25). The table at the end of the setup phase says what each one blocks.
- A Check first item runs its check before anything is built on it, and the result goes to Krishna in plain words. A feature that fails its check moves to a later version or is changed by Krishna. It is never quietly built weaker (versions doc, Rules).
- Every feature closes against DONE.md line by line, and every session uses the template in SYSTEM.md section 9.
- Every Version 2 feature gets a real number in its PERFORMANCE.md row in the step that builds it (Features 9).
- Every animation is one listed in Features 8, Later motion, on the four speeds and three curves. A new animation site needs an ADR and Krishna's yes.
- Every change to what Wrriter writes into a note or the vault needs Krishna's yes and a SCHEMA.md entry, and anything written into a note also needs new sample notes in the round-trip check (ARCHITECTURE.md, Formats and Data Rules).
- The Version 1 checks keep running on every build: the round-trip check, the random-stop tests, the benchmark quick set and the build checks. A Version 1 regression fails the build.
- A feature is cut only from the cut line at the end of this file, and the cut is recorded in the report of the step that would have built it.

---

## SETUP: Before S1

### Version 1 closed

- [ ] The Version 1 Done when list in the versions doc passes, and the M5 report was sent
- [ ] Krishna uses Wrriter as his only notes app
- [ ] Every Version 1 feature that was cut is listed from the M2 to M4 reports. Cut features move to Version 2 (versions doc) and are built in S3 (open item 1)

### Governance updated for Version 2

- [ ] `ARCHITECTURE.md` Build Phase: Version 2 becomes the current target, built in S1 to S4. Rule 24 reads: nothing from Version 3 before Version 2 is done, and nothing from the Later list at all. Krishna approves the change
- [ ] `SCHEMA.md`: every Version 2 format in the open items table answered before anything is written to a note or the vault. Krishna reviews every change
- [ ] `PERFORMANCE.md`: the six Version 2 rows under Rows added by later features get starting numbers, proposed by Antigravity and approved by Krishna before the step that measures them
- [ ] `DEPENDENCIES.md`: the zip writer (yazl or archiver, must stream) and the line diff library (diff) are decided in S1, and PDF.js is added in S3. Licence and last release checked on the day each is added
- [ ] `UTILITIES.md`: the Version 2 rows added as planned entries, each with the step that builds it
- [ ] The Version 2 parts of Features 1 to 9, the versions doc, the Feature map, the UI hand-off and the UI reference re-read. Where the versions doc and the Feature map disagree about which version a feature belongs to, the versions doc wins. Where the UI hand-off changed Version 1 (no bottom bar, six tiles, tabs at the bottom of the editor), Version 2 features follow the hand-off
- [ ] This file checked by Antigravity and approved by Krishna

### Machines and test data

- [ ] Two Windows PCs, real or virtual, running Syncthing on one shared test vault, for the real conflict check in S1. Never Krishna's own vault
- [ ] A clean Windows 10 and a clean Windows 11 for the notification check in S2 and the upgrade test in the release phase
- [ ] Vault generator extended: a year of daily notes in `Journal/`, notes with `remind:`, notes with `cover:`, PDFs in folders beside 50,000 notes, a note with twenty large videos, and a folder of 5,000 notes for the encryption tests
- [ ] Sample media for the format test: mp3, wav, m4a, ogg, mp4, webm and mov, and PDFs of several sizes, one of them large

### Open items and what each blocks

Nothing that depends on a row is built until it is decided. Rows 7, 8 and 12 carry over from the Version 1 docs and may already be answered. Every other row is a gap found while writing this file, not a decision anyone has made. A row already answered during Version 1 gets its answer written in and counts as decided.

| # | Open item | Decided by | Blocks | Needed by |
|---|---|---|---|---|
| 1 | Which Version 1 features, if any, were cut and now move into Version 2: tab reordering, dragging notes out to File Explorer, dragging images from websites | Krishna, from the M2 to M4 reports | Their tasks in S3 | Before S1 |
| 2 | Where status items show now that the bottom bar is gone. Features 6 puts the conflict count (`2 conflicts`) and `Backing up` in the bottom bar, and Features 6 gives the unlock indexing progress no place. If Version 1 open item 15 gave job and index progress a place, the same place is proposed | Krishna | The conflict count and list, backup progress, unlock progress | S1 |
| 3 | What "close Wrriter" means. Features 6 runs a backup once more when you close Wrriter, and keeps the vault unlocked until you close Wrriter. With keep running in the background on, closing the main window leaves Wrriter in the tray. Quit only, or also closing the main window to the tray? | Krishna | The closing backup in S1, locking in S4 | S1 |
| 4 | Backup details the docs leave open: two backups on one day (Back up now, or a due backup and a closing one) share the name `<Vault name> YYYY-MM-DD.zip`. Overwrite, or add a number or a time? And does a backup cover every vault added to Wrriter, or only the open one? | Krishna | Backup names, which vaults are backed up | S1 |
| 5 | How a backup and a running job avoid a zip that holds a half-finished rename or move | Antigravity proposes, Krishna approves | Backups | S1 |
| 6 | Does the Version 1 outside-change copy (typed text kept, the outside version saved beside the note) now open the conflict screen? Features 2 says the proper two-option screen comes in Version 2. Features 6 describes the screen for Syncthing copies only | Krishna | Outside changes after S1 | S1 |
| 7 | UI hand-off decision 4: the Archive and Trash tiles. The hand-off recommends dropping Trash so the sixth place stays free for Journal | Krishna | Where the Journal tile goes | S2 |
| 8 | Application ID (placeholder `app.wrriter`, Version 1 open item 18). The installer registers it, and notifications need it | Krishna | Notifications | S2 |
| 9 | The `{{time}}` format in templates. SCHEMA.md fixes `{{date}}` as `YYYY-MM-DD` and gives `{{time}}` no format | Krishna | Templates | S2 |
| 10 | A new note from a template, and a journal note started from one: is the file written when the template text appears, or only at the first keystroke as for a blank note (Features 2, 3)? And what does `{{title}}` become before the note has a first line, and in a journal note named by its date? | Krishna | New note from template, the journal template | S2 |
| 11 | The icons Version 2 needs that are not in the UI reference icon set (for example the Journal tile, the bell, the lock, the PDF row, the players, the view switcher, the calendar arrows). Antigravity lists them and draws each in the reference's style | Antigravity proposes, Krishna approves | The look of each feature that needs one | S1, then each step |
| 12 | Versions doc Question 2: text wrapping around images stays in Version 2, or is parked with columns | Krishna | Text wrapping in S3, or nothing | S3 |
| 13 | Features 5 says double-clicking a chip opens its preview in Version 2, and clicking a PDF chip expands its preview. One click or two for every chip? And does Open in the chip's right-click menu still open the default Windows app? | Krishna | How every preview opens | S3 |
| 14 | Where the folder view switcher sits. Features 4 puts a small view button at the top of the note list. The UI hand-off notes pane header holds the pane toggle, the folder name, the sort icon and the three-dot menu | Krishna | The view switcher | S3 |
| 15 | The table of contents shortcut. Features 2 says "a shortcut" and names none | Antigravity proposes, Krishna approves | The shortcut and its row in the shortcut list | S3 |
| 16 | Does a split tab come back after a restart? Open tabs do (Features 1). The split is not mentioned | Krishna | Saved state of split tabs | S3 |
| 17 | The `cover:` path: relative to the note like images, or to the vault root as in the Features 2 example `cover: attachments/pic.png`? And does moving a note rewrite it like its image paths? | Krishna | Cover, the note move job, SCHEMA.md | S3 |
| 18 | Encrypting the `Journal` folder. Encrypted files get random names, and the calendar finds daily notes by their date names. Allow it with the calendar working only while unlocked, or refuse it? | Krishna | Encrypting Journal, the calendar | S4 |
| 19 | A quick capture or a new note whose folder is encrypted while the vault is locked (Inbox or any encrypted folder). Notes created there are encrypted (Features 6), which needs the vault key | Krishna | Quick capture and new notes in encrypted folders | S4 |
| 20 | Remove encryption names the file after its title (Features 6), so a note whose file name differed from its first line comes back under its first line. Keep that, or keep the original file name inside the encrypted file? | Krishna | The encrypted file format | S4, before `docs/encrypted-format.md` |
| 21 | The extension of encrypted files | Antigravity proposes (Features 6), Krishna approves | The encrypted file format | S4, before `docs/encrypted-format.md` |
| 22 | Waking Wrriter through Task Scheduler for reminders | Krishna, after living with Version 2 (Features 3) | Version 3 only | Does not block Version 2 |

**Done when**

- [ ] The Version 1 Done when list passes, and Krishna uses Wrriter as his only notes app
- [ ] The governance changes above are approved
- [ ] Rows 1 to 6 and 11 are answered before S1 starts, and every other row is answered before the step it blocks
- [ ] Krishna has approved this list

---

## S1: Safety net

**At the end:** your vault is backed up on a schedule, and a note changed on two devices is settled with one click. Both protect your notes from the first day of Version 2 (versions doc).

### Checks first (reported to Krishna before the conflict screen is built)

- [ ] Real conflict test on the two Syncthing PCs: the same note edited on both before they sync. Record exactly what Syncthing writes: the conflict copy's name, where it lands, the device code in it, and what happens to `.wrriter` files and attachments (Features 6)
- [ ] The same test with a note in a subfolder, a note with a long name near the path limit, and a note conflicted twice
- [ ] Both results reported to Krishna in plain words before `SyncthingConflictProvider` is written
- [ ] Zip writer chosen on a streaming test: a 50,000-note vault zipped in a worker at low priority while typing in a 1 MB note, with memory staying flat. DEPENDENCIES.md updated
- [ ] Line diff library checked on two 1 MB versions of a note, with the window never blocked. DEPENDENCIES.md updated

### Automatic backup

- [ ] Settings: Automatic backup with a folder picker, Off, Daily or Weekly, and the number to keep (default 10). Off until a folder is chosen. Stored as `backup.folder`, `backup.frequency` and `backup.keep` in the app data folder
- [ ] Back up now in the palette
- [ ] `BackupService`: one zip of the whole vault folder, named `<Vault name> YYYY-MM-DD.zip` with the name built by `shared/domain/names`, holding the notes, `attachments/` and `.wrriter/`. It leaves out `.stfolder`, `.stversions` and everything in the app data folder, the index included. Same-day names and which vaults are backed up wait on open item 4
- [ ] Written as a stream in a worker at low priority. 50,000 notes never fill memory and never freeze typing
- [ ] Runs while Wrriter is open when one is due, and once more on close if anything changed. What close means waits on open item 3. Wrriter never stays in the background just for backups
- [ ] Skipped when nothing in the vault changed since the last backup
- [ ] Encrypted files go in exactly as they are on disk, so a backup never holds a readable copy (proven again in S4)
- [ ] Folder missing or disk full: a short notice, a retry next time, never a block
- [ ] Only Wrriter's own old backups beyond the number to keep are deleted, recognised by their name. Nothing else in that folder is ever touched
- [ ] Backups and running jobs: as open item 5 decides
- [ ] Backup progress on screen: waits on open item 2
- [ ] No online connection. A folder that Google Drive for desktop, OneDrive or Dropbox already syncs is just a folder to Wrriter

### The conflict screen

- [ ] `SyncthingConflictProvider` built from what the check recorded: finds `sync-conflict` copies as they appear and when a vault opens, next to a note of the same name, and raises a conflict event for that note. It uses `conflictNames` from Version 1
- [ ] Conflict copies hidden from the note list, search, tags and backlinks
- [ ] Banner at the top of the note: This note was changed on two devices, with Resolve
- [ ] The conflict count and the list of conflicts: where they show waits on open item 2
- [ ] `ConflictScreen` as its own component: it takes two versions with a label and a time each and returns the choice. It knows nothing about Syncthing (ARCHITECTURE.md, Sync Readiness 6). Whether it opens as a tab or a dialog is proposed by Antigravity and shown to Krishna
- [ ] Side by side, read only, the lines that differ highlighted, each side with its label and last-changed time
- [ ] Exactly two buttons: Keep this computer's version and Keep the other device's version. No merging
- [ ] The chosen version becomes the note through `SafeWriter`, the conflict copy is removed, and the version not chosen goes to the Windows Recycle Bin so a wrong choice can be undone
- [ ] Device labels: the first time, Wrriter asks which device made the version shown and remembers the answer in `.wrriter/devices.json`. Later conflicts are labelled by themselves
- [ ] Conflict copies of attachments are ignored. Both files stay, and the note keeps pointing at the original name
- [ ] Changes to `pins.json`, `order.json` and the other `.wrriter` files never open the screen. The newer file wins
- [ ] The same day's journal note created on two devices goes through the same screen once S2 lands (Features 3)
- [ ] The Version 1 outside-change copy: as open item 6 decides
- [ ] A test provider swapped in for the Syncthing one needs no change to the screen
- [ ] Unlock to resolve for encrypted notes is built in S4

### Motion built here

- [ ] Features 8 lists no animation of its own for the backup or the conflict screen. The banner and notices use the existing notice motion, and the screen uses the existing dialog or tab motion, whichever Krishna approves

**Done when**

- [ ] With a folder chosen and Daily selected, a dated zip appears after the first day of use, and only the number to keep are left after many days
- [ ] A vault of 50,000 notes is backed up while typing stays smooth, and the budget row is measured
- [ ] An unavailable backup folder gives a notice and no crash
- [ ] Nothing in the backup folder except Wrriter's own old backups is ever deleted
- [ ] A note edited on two devices shows the banner, and the conflict copy does not appear in the note list or in search
- [ ] Both versions show side by side, each button makes that version the note and removes the conflict copy, and the version not chosen is in the Recycle Bin
- [ ] The conflict screen resolves a real Syncthing conflict, and typing never freezes
- [ ] Switching conflict detection to a different provider needs no change to the conflict screen
- [ ] A vault of 50,000 notes receiving all its files from Syncthing at once stays usable and ends fully indexed, with conflict detection on
- [ ] The S1 report is sent, and Krishna says go

---

## S2: Your day

**At the end:** today has a place. The Journal opens today's note, templates start repeat notes, and a reminder on a note shows a Windows notification that opens it.

### Checks first

- [ ] Notification check on a clean Windows 10 and a clean Windows 11, installed with the registered Application ID (open item 8): a reminder one minute ahead, one that comes due during sleep, one during Focus Assist or Do not disturb. Reported to Krishna in plain words. A hidden notification still reaches the missed list (decided)
- [ ] Wrriter can read the first day of the week from the Windows regional settings on both systems. Reported

### Index additions

- [ ] The index holds each note's reminder time (SCHEMA.md, Search index). The index version is bumped, and the old index is deleted and rebuilt, with no migration
- [ ] Daily notes can be read by date a month at a time, for the calendar marks

### Templates

- [ ] `Templates/` at the vault root, its name changeable in settings (`templatesFolder`). Templates are ordinary notes
- [ ] Insert template at the cursor, from the palette and from the slash menu (the slash menu gains its template entry, Features 2)
- [ ] New note from template, as a palette command
- [ ] `{{title}}`, `{{date}}` as `YYYY-MM-DD`, and `{{time}}` filled in on insert. The `{{time}}` format waits on open item 9. When the file is written and what `{{title}}` becomes wait on open item 10
- [ ] Placeholder filling lives in `shared/domain`, with the time injected through `Clock`
- [ ] Templater tags inside a template are inserted as plain text and never run
- [ ] Inserted text goes through autosave like typing, and only the new blocks are written
- [ ] No Templates folder, or an empty one: the command says in one line where templates live

### Journal

- [ ] `Journal/` at the vault root. Daily notes are named `YYYY-MM-DD.md` by the PC's local date
- [ ] The Journal tile: one new entry in the tile list in code. Where it goes waits on open item 7, and its icon on open item 11
- [ ] The tile opens today's note. No file exists until typing starts
- [ ] A daily note's file name always stays its date. The title rules never rename it, and `shared/domain/titles` holds that exception
- [ ] Today follows the local date and rolls over at midnight while Wrriter stays open
- [ ] A setting picks a template for each new daily note (`journalTemplate`)
- [ ] Daily notes are ordinary notes in search, tags, wikilinks and, from S3, folder views
- [ ] The same day created on two devices goes to the S1 conflict screen

### Calendar

- [ ] With the Journal tile active, a month calendar at the top of the notes pane, the daily notes below it newest first, and the editor showing the selected day
- [ ] Arrows move between months, and a Today button returns to the current month
- [ ] Marked days come from the index, so a year of daily notes shows at once. Today is highlighted
- [ ] Clicking a day with no note opens an empty note for that date, written on the first keystroke
- [ ] The week starts on the day set in Windows (the check above)

### Reminders

- [ ] `remind: YYYY-MM-DDTHH:mm` in local time, written only by `shared/domain/frontmatter`. Removing the reminder removes the key. Every other key, every comment and the key order stay as they were
- [ ] New sample notes in the round-trip check: a reminder set, changed and removed on a note with unknown keys and comments, and on a note with no frontmatter
- [ ] Set, change and remove from a palette command and from the properties line under the title, with a date and time picker
- [ ] One reminder per note, no repeats
- [ ] A small bell on the note's row in the list
- [ ] `ReminderService` in the main process keeps one timer for the next due reminder across every vault added to Wrriter, not only the open one, and resets it whenever reminders change. No polling. It is the only thing that runs while idle in the tray (ARCHITECTURE.md), and it keeps working with the main window closed and, if the index worker sleeps when idle (chosen in M4), without waking it every minute
- [ ] `Notifications` adapter in `main/platform`: a native Windows notification with the note title and an Open button. Clicking it or Open brings Wrriter to the note, building the main window if it was closed
- [ ] A reminder that came due during sleep fires right after wake-up
- [ ] A reminder cannot be set on an encrypted note, with a plain message. The rest of that rule is finished in S4
- [ ] Duplicate never copies a reminder (Features 4)

### Missed reminders

- [ ] At start, one notice lists every reminder that passed while Wrriter was closed, each with Open and Dismiss
- [ ] A handled reminder is recorded in `.wrriter/reminders.json`, and the note file is never changed. Changing the reminder's time arms it again

### Motion built here

- [ ] Changing month slides the calendar grid sideways at Base. Marked days are already in place, with no one-by-one entrance (Features 8)

**Done when**

- [ ] Clicking the Journal tile opens today's note, no file exists until typing starts, and typing any first line never renames it
- [ ] Leaving Wrriter open past midnight makes the tile open the new day
- [ ] Days with a note show a mark, today is highlighted, and the calendar is instant on a year of daily notes, with the budget row measured
- [ ] Clicking an empty past day and typing creates that day's file
- [ ] A template from the Templates folder can be inserted into an open note and into a new note, with the three placeholders filled
- [ ] A reminder can be set, changed and removed from the palette and the properties line, and only the `remind` key changes in the file
- [ ] A reminder set a minute ahead shows a notification that opens the note, on clean Windows 10 and 11
- [ ] A reminder that came due during sleep fires after wake-up, and two reminders in two different vaults both fire
- [ ] Closing Wrriter, letting a reminder pass and reopening shows it in the missed list, and dismissing it does not change the note file
- [ ] The round-trip check passes with the new `remind` sample notes
- [ ] The S2 report is sent, and Krishna says go

---

## S3: Folders and files

**At the end:** a folder can be seen as a list, a table, a gallery or a wall, files open inside Wrriter, PDFs sit in folders beside notes, and long notes get a table of contents, a split view and a cover.

### Index additions (needed by the checks)

- [ ] The index holds each note's cover, and PDFs in folders as rows found by file name only. The index version is bumped and rebuilt
- [ ] Wall card heights can be worked out from what the index holds: the preview text and the cover or first image

### Checks first

- [ ] Wall view scroll test on 50,000 notes, with card heights from the index and no note ever opened while scrolling. If it fails, the proposed fallback is that Wall moves to a later version and the other three views ship. Krishna decides (versions doc)
- [ ] Format test in the packaged app: mp3, wav, m4a, ogg, mp4, webm and mov. Reported to Krishna. A format that cannot play stays a chip that opens in the default Windows app (decided)
- [ ] PDF.js bundled, in its own worker, loaded only when a PDF is first opened, drawing only the pages on screen, with no network. DEPENDENCIES.md updated

### Folder views

- [ ] List, table, gallery and wall for one folder, opened as a tab in the editor area in place of the editor. Choosing a note opens it in a new tab
- [ ] The view switcher: where it sits waits on open item 14
- [ ] The choice is remembered per folder in `.wrriter/views.json`. The newer file wins on sync
- [ ] Table: exactly the five properties as columns (title, tag, status, created, modified), with no date column and no custom columns. Clicking a header sorts by it. Editing a tag or status cell writes only that frontmatter key. Editing the title renames the note like any rename, links included. Created and modified are not editable
- [ ] Gallery cards are all one size. Wall cards share one width, each card as tall as its content, with at most about 12 lines of text
- [ ] Cards use the note's cover, else its first image, else its first lines of text
- [ ] Rows and cards are drawn only for what is on screen, with data from the index a page at a time and "continue after this row" queries
- [ ] Empty states for an empty folder and for a folder that holds only PDFs

### Image viewer, PDF preview, audio and video

- [ ] Image: clicking an inline image opens a larger view over the note, with zoom. Esc closes it
- [ ] PDF: the chip expands a preview directly under it inside the note, with scrolling, zoom, jump to a page, and selecting and copying text. Clicking again folds it. A button on the preview opens the PDF larger in its own tab. No editing, drawing or signing
- [ ] Audio: the chip turns into a small player with play and pause, a position bar, the time and the volume. Playing stops when the note is left
- [ ] Video: the same controls plus full screen
- [ ] How a chip opens its preview, one click or two, and what Open in its menu does: wait on open item 13
- [ ] A preview loads only when asked for, never when the note opens. A note with twenty large videos opens as fast as an empty note
- [ ] Previews are read only and never change a file
- [ ] Files reach the window only through `VaultProtocol`
- [ ] No preview ever writes a temp copy to disk, so S4 can decrypt in memory only

### PDFs in folders

- [ ] A PDF in a folder shows in that folder's list with a PDF icon. Opening it shows it in the viewer in a tab, read only
- [ ] Rename, move, pin, reorder and delete work as for a note, and moving it in Wrriter moves the real file. Names come from `shared/domain/names`
- [ ] Search finds a PDF by its file name only. The text inside is not searched
- [ ] Files in folders are never moved into `attachments/`
- [ ] Only PDFs join the list. Other file types stay out of it
- [ ] A PDF dropped on a folder in the sidebar is copied there as a file, replacing the Version 1 rule that made a note holding it (Features 5)
- [ ] The list is built from file names and never reads contents. A folder of 50,000 notes with PDFs still scrolls smoothly

### Table of contents

- [ ] A slim panel on the right edge of the editor, hidden by default, shown by a palette command and a shortcut. The shortcut waits on open item 15
- [ ] Entries indented by heading level, updating live as headings change, with the current section highlighted while scrolling
- [ ] Clicking an entry scrolls to that heading and unfolds it if it is folded
- [ ] A note with no headings shows a short message instead of an empty panel

### Split tab

- [ ] Split from the tab's right-click menu, or by dragging a tab onto the right half of the editor
- [ ] Side by side only, with a draggable divider. Each side has its own back and forward history
- [ ] Closing one side returns the tab to one note
- [ ] The same note on both sides stays in step as you type, using the same-note sync that pop-outs proved in M4
- [ ] Whether a split comes back after a restart waits on open item 16

### Cover

- [ ] Set by dragging an image onto the top of a note or by a palette command, and changed or removed the same way
- [ ] `cover:` written only by `shared/domain/frontmatter`. A note with no frontmatter gets the block at the top with the body untouched, and every other key is kept. The path form and what a note move does to it wait on open item 17
- [ ] New sample notes in the round-trip check: a cover set and removed, on a note with existing frontmatter and on one without
- [ ] A band of fixed height (proposed by Antigravity, shown to Krishna) with the image cropped to fill and centred. No repositioning
- [ ] Shown in the editor, and used by gallery and wall cards
- [ ] Duplicate keeps the cover (Features 4)

### Text wrapping around images

- [ ] Built only if open item 12 keeps it in Version 2. Other apps must still show the image (Features 2). Its syntax gets Krishna's yes, a SCHEMA.md entry and sample notes before it ships

### Features moved from Version 1

- [ ] Each Version 1 feature listed in open item 1 is built here from its Version 1 tasks and closes against its Version 1 Done when lines

### Motion built here

- [ ] Folder views cross-fade at Base when switched, and cards never animate one by one
- [ ] The clicked image grows from its spot in the note to the larger view at Slow, and Esc shrinks it back. Zoom follows the wheel with a short Fast ease
- [ ] The PDF preview unfolds under its chip at Base and the note below slides down. Folding reverses it
- [ ] The audio and video chip cross-fades into the player at Fast
- [ ] The table of contents slides in from the right at Base, the current-section marker glides between entries at Fast, and clicking an entry glides the scroll at Base
- [ ] The new split side slides in from the right at Base, closing a side lets the other widen at Base, and the divider follows the pointer
- [ ] The cover band grows from nothing at Base when set and shrinks when removed

**Done when**

- [ ] A folder switches between list, table, gallery and wall, and the choice is remembered after a restart
- [ ] The table shows the five properties, sorts by each of them, and editing a status cell changes only that key in the note
- [ ] Table and wall scroll smoothly on 50,000 notes with the budget row measured, or Krishna has decided on the Wall fallback
- [ ] Clicking an image opens a larger view with zoom, and Esc closes it
- [ ] A PDF previews inside a note, scrolls, zooms, and its text can be selected and copied, with only the pages on screen drawn
- [ ] An mp3 and an mp4 play inside a note, and a format that cannot play opens in the default Windows app
- [ ] A note with twenty large videos opens in the same time as an empty note
- [ ] A PDF copied into a folder with File Explorer appears in the list and opens in a tab
- [ ] The table of contents matches the headings and updates as they change, follows the scroll, and jumps to a folded heading
- [ ] Two different notes can be edited side by side in one tab, and the same note on both sides stays in step
- [ ] Dropping an image on the top of a note sets the cover, and removing it deletes only the `cover` key
- [ ] The round-trip check passes with the new `cover` sample notes
- [ ] The S3 report is sent, and Krishna says go

---

## S4: Encryption

**At the end:** chosen notes and folders are locked with a vault password and readable only in Wrriter, every other note stays plain markdown, and nothing readable of a locked note exists anywhere on disk.

### The gate (before any encryption code that depends on the format)

- [ ] Open items 3 and 18 to 21 answered
- [ ] `docs/encrypted-format.md` written: the format version, the header with the nonce, AES-256-GCM, random file names with no title, the extension, how the vault key is wrapped with the scrypt-derived key, what `.wrriter/encryption.json` holds, and how the pending jobs list stores encrypted names. Krishna approves it before code depends on it (versions doc)
- [ ] scrypt settings that take about half a second on the reference machine, measured and written into the format doc
- [ ] SCHEMA.md updated from the approved format and reviewed by Krishna
- [ ] If any part of the gate fails, Antigravity stops and Krishna decides. Nothing else in Version 2 waits for it

### Keys and the vault password

- [ ] `CryptoService` running in a worker, using Node's built-in `crypto` only: scrypt and AES-256-GCM, a new random nonce for every file, nothing homemade and no extra library
- [ ] One random vault key per vault, wrapped by the scrypt-derived key and stored in `.wrriter/encryption.json` with the scrypt settings and the format version. The password is never stored
- [ ] The first Encrypt in a vault asks for a password typed twice, at least 8 characters, and says plainly that a forgotten password cannot be recovered and there is no recovery key
- [ ] Unlock by opening a locked note or with Unlock vault in the palette. The vault stays unlocked until Lock vault or until Wrriter closes (open item 3). No idle timer
- [ ] The vault key lives in memory only while unlocked and is wiped on lock
- [ ] Locking closes every tab, split side and window that shows an encrypted note
- [ ] Change password in the palette asks for the old and the new password, rewrites only `encryption.json`, and touches no note
- [ ] A wrong password, or a changed or damaged file, is caught by GCM. A plain message says the note could not be unlocked or is damaged, and the file is never overwritten
- [ ] Logs hold no note text and no names of encrypted notes

### Encrypting and decrypting

- [ ] Encrypt from the right-click menu of a note or a folder. Remove encryption needs the vault unlocked and gives back a plain .md, named as open item 20 decides
- [ ] An encrypted file has a random name with no title in it, stays in the same folder, uses the extension from open item 21, and holds the whole note, frontmatter and title included
- [ ] When a note is encrypted, its plain file is removed permanently and never sent to the Recycle Bin (the one exception in ARCHITECTURE.md, Platform Integration)
- [ ] Encrypting a folder marks it, so notes created in it or moved into it later are encrypted too. A note moved out stays encrypted until its encryption is removed
- [ ] Encrypting or decrypting a folder is a job on the pending jobs list, with progress. Each note is fully plain or fully encrypted at every moment, and a job cut off by closing Wrriter is finished at the next start with a notice
- [ ] Names of encrypted notes in the pending jobs list are stored encrypted with the vault key, and a job that needs them is finished at the next unlock (SCHEMA.md)
- [ ] No readable copy ever reaches disk: not the safe-save temp file, not the index, not a crash file, not a preview, not a backup
- [ ] Pins and manual order follow a note when its path changes on encrypt and decrypt
- [ ] A note encrypted and then decrypted comes back byte for byte the same in its content

### Attachments of encrypted notes

- [ ] Attachments added to an encrypted note are stored encrypted and shown only after unlocking
- [ ] Dropping images onto an encrypted note encrypts the image file with AES-256-GCM and the 36-byte header (WRRENC01), failing closed if locked/key unavailable
- [ ] Removing encryption from a note decrypts the images that note uses, leaving an image encrypted if another note that is still encrypted also uses it
- [ ] References from locked encrypted notes are preserved in the attachment index so that deleting a plain note never wrongly recycles an image referenced by a locked encrypted note
- [ ] Encrypting a note that already has attachments makes encrypted copies. The plain originals are removed only when no other note uses them, and the user is told first. This is the one case where Wrriter deletes an attachment
- [ ] An encrypted note never shares an attachment with a plain note. The reuse of identical files does not cross the two
- [ ] Previews of these attachments decrypt in memory only

### Everything else encryption touches

- [ ] Note list: a locked note shows a lock icon and the label Locked note, with its title, text, tags and dates hidden until unlock
- [ ] Index: encrypted notes never go into the SQLite file. Their index lives in memory in the index worker and is rebuilt in the background at every unlock, with progress (where it shows: open item 2)
- [ ] Search, tags, backlinks, wikilinks and the quick switcher include encrypted notes only while the vault is unlocked. While locked, links from them are not counted and links to them show as unresolved
- [ ] Rename and move jobs: links inside locked notes stay on the pending jobs list and are fixed at the next unlock (Features 4, 7)
- [ ] Find and replace in an unlocked encrypted note works as usual, and the note is saved encrypted
- [ ] Dragging an encrypted note out to File Explorer is refused (`DragOut`)
- [ ] Reminders: a note with a reminder cannot be encrypted until the reminder is removed, and Wrriter says so. An encrypted note cannot get a reminder
- [ ] Backups carry encrypted files exactly as they are on disk
- [ ] A conflict on an encrypted note shows Unlock to resolve while the vault is locked. After unlocking, both versions are decrypted in memory for the screen
- [ ] Folder views, the calendar, covers and card previews show nothing of a locked note beyond Locked note
- [ ] Encrypting the `Journal` folder: as open item 18 decides
- [ ] Quick capture and new notes in an encrypted folder while the vault is locked: as open item 19 decides

### Motion built here

- [ ] A wrong password shakes the box side to side by about 3 px over 200 ms, with a red outline. In Reduced motion, only the outline
- [ ] After unlocking, locked rows fade to their real titles at Fast. Locking closes tabs with the normal tab close

**Done when**

- [ ] Encrypting a note turns it into an unreadable file with no title in its name, and unlocking shows the original text
- [ ] A wrong password shows an error and changes nothing on disk
- [ ] Editing one byte of an encrypted file gives a damaged note message, and the file is not overwritten
- [ ] Encrypting a folder of 5,000 notes keeps the window usable with the budget row measured, and closing Wrriter in the middle finishes the job on the next start
- [ ] The random-stop test while encrypting 5,000 notes passes 100 times: after each restart every note is fully plain or fully encrypted, and nothing else changed
- [ ] Searching for a word that only appears in a locked note finds nothing, and finds it once the vault is unlocked
- [ ] A scan of the vault, the app data folder and a fresh backup finds no readable text of an encrypted note
- [ ] Changing the password changes only `encryption.json`, and notes stay readable
- [ ] A note with a reminder cannot be encrypted until the reminder is removed, and an encrypted note cannot get a reminder
- [ ] Previewing a file from an encrypted note leaves no readable copy on disk
- [ ] `docs/encrypted-format.md` is in the repository and matches what the code writes
- [ ] The S4 report is sent, and Krishna says go

---

## RELEASE: Version 2

**At the end:** Version 2 installs over Version 1 without touching a vault or a setting, is measured against the budget, and runs your day.

### Upgrade and installer

- [ ] The Version 2 installer installs over Version 1 for the current user with no administrator rights. Every vault and setting survives, the old index is rebuilt by its version bump, and any Version 1 job still on the list is finished, never dropped (SCHEMA.md, Format Versions)
- [ ] Installed on a clean Windows 10 and a clean Windows 11, and installed over the Version 1 installer on both
- [ ] The Application ID is the same as in Version 1, so pinned shortcuts and notification settings keep working
- [ ] Uninstalling leaves every vault and the backup folder untouched
- [ ] The installer stays under 120 MB with PDF.js and the new libraries in, with the size report
- [ ] README updated with the Version 2 features, a link to `docs/encrypted-format.md`, and a plain line that a forgotten vault password cannot be recovered, with no long dashes

### Measured and polished

- [ ] Speed report: the full set on the reference machine, packaged build, Windows Defender on, with every Version 1 row and the six Version 2 rows. Each row shows pass or miss, each miss has its cause and a first fix, and no number was loosened without Krishna
- [ ] The 8-hour memory run repeated with Version 2 in use: journal notes, reminders firing, folder views, previews played and closed, the vault locked and unlocked
- [ ] Motion polish pass with Krishna on every Version 2 animation, reviewed with the slow-motion switch, dropped frames reported, any cut animation recorded
- [ ] With the network cable unplugged, every feature except downloading an image from a website works
- [ ] The Electron security checklist checked again against the Electron version in use
- [ ] The dependency audit is clean, and PDF.js, the zip writer and the diff library each have their DEPENDENCIES.md entry
- [ ] The PERFORMANCE.md pre-ship checklist is fully ticked
- [ ] Release notes with highlights only, and no long dashes
- [ ] The Version 2 release tagged in git

**Done when** (the Version 2 Done when list in the versions doc)

- [ ] Each of the four steps ended with a report, and Krishna said go before the next one started
- [ ] A backup appears on schedule, only the 10 newest are kept, and the conflict screen resolves a real Syncthing conflict, with neither freezing typing
- [ ] Today's journal note opens, the calendar is instant on a year of notes, and a reminder shows a Windows notification that opens the note
- [ ] A folder switches between list, table, gallery and wall, and the choice is remembered. Table and wall scroll smoothly on 50,000 notes
- [ ] A PDF previews inside a note, and an mp3 and an mp4 play, or the formats that cannot play open in the default Windows app
- [ ] A scan of the vault and the app data folder finds no readable text of an encrypted note
- [ ] Every new feature has its row in the budget table of Features 9, and passes or has a reported miss
- [ ] Krishna has used Version 2 (versions doc, Rules)

---

## Risks

Taken from the feasibility table in the versions doc, ordered by how much damage they can do.

| # | Risk | Rating | Why it matters | Mitigation |
|---|---|---|---|---|
| R1 | **Encryption plumbing** | Risky | Locking touches search, the index, jobs, previews, backups, conflicts and dragging out, and one readable copy on disk breaks the promise. A forgotten password loses notes for good | Last in Version 2, behind a gate: the format approved first, the disk scan, the random-stop test 100 times. If the gate fails, Antigravity stops and Krishna decides, and the rest of Version 2 does not wait |
| R2 | **New writes into notes** (`remind`, `cover`, template text, text wrapping if kept) | Not rated | The Version 1 promise that notes keep their bytes now covers new keys and new syntax | Sample notes for each in the round-trip check on every build. Only `shared/domain/frontmatter` edits the keys |
| R3 | **The conflict screen** | Check first | It rests on what Syncthing really writes, and the wrong button keeps the wrong version | The real conflict test first in S1. The version not chosen goes to the Recycle Bin, so a wrong choice can be undone |
| R4 | **Version 1 code reopened** | Not rated | Encryption, PDFs in folders and the conflict screen change parts that already pass: the index, jobs, the note list, dragging out, the drop on a folder | The Version 1 checks run on every build, and a Version 1 regression fails it |
| R5 | **Reminders and notifications** | Check first | The installer must register the app with Windows, and sleep, wake and Do not disturb change what shows | Checked on clean Windows 10 and 11 first in S2. The missed list catches a hidden notification |
| R6 | **Wall view on 50,000 notes** | Check first | Card heights must come from the index without opening notes, and the wall must still scroll smoothly | The scroll test first in S3. Proposed fallback: Wall moves later and the other three views ship. Krishna decides |
| R7 | **Image viewer, PDF preview, audio and video** | Check first | PDF.js must run bundled in its own worker, and which formats play depends on Electron | The format test and the PDF.js check first in S3. A format that cannot play stays a chip that opens in the default app |
| R8 | **Backups** | Proven | A zip of 50,000 notes must never freeze typing or catch a job halfway | Streamed in a worker at low priority. Open item 5 settles backups and jobs |
| R9 | **Open decisions** | Not rated | Each row in the setup table blocks part of a step | Not built until answered. The setup table says what each one blocks |
| R10 | **The Version 2 screens are not in the mockup** | Not rated | Every screen is new and could drift from the look of Version 1 | UI hand-off section 13 for each, shown to Krishna, with the token, contrast and motion checks on every build |

### Cut line, if time runs short

Features move to Version 3 in this order (versions doc):

1. Split tab
2. Table of contents
3. Cover
4. Wall view
5. Audio and video players

Nothing else is cut without asking Krishna. Encryption is not on this list: if its gate fails, Krishna decides.

Features 8 gives a cut order for the Version 1 animations only. The Version 2 animations have none, so if one has to go, Antigravity asks Krishna first. A cut animation becomes an instant change and appears in the report of its step.

Never cut (Features 8): typing never delayed, undo and redo never animated, interruptible animations, nothing blocking input, the speeds and curves list, and Reduced motion.

---

## Governance documents

| Document | Purpose | Updated when |
|---|---|---|
| `ARCHITECTURE.md` | Processes, layers, source layout, 25 rejection rules, security | In the setup phase for Version 2, before breaking any rule, and when an open item is decided |
| `SYSTEM.md` | Conventions, patterns, NEVER DO list, session template | When a convention is added or a recurring mistake is found |
| `SCHEMA.md` | Note syntax, frontmatter, `.wrriter` and app data formats, the sample-note checklist | When any stored format or note syntax changes, with Krishna's review |
| `PERFORMANCE.md` | The budget, the harness, mitigations, the pre-ship checklist | After each step's measurements. A number changes only by Krishna's decision |
| `DEPENDENCIES.md` | Approved, pending and banned libraries | When a dependency is added or a pending item is decided |
| `DONE.md` | Definition of done | Consulted before closing any feature |
| `UTILITIES.md` | Registry of reusable code | When anything reusable is created |
| `CHANGELOG_INTERNAL.md` | Session-by-session log | After every coding session |
| `docs/decisions/` | ADRs (ADR-W01 onwards) | Before a new pattern, library, animation site or structural change |
| `docs/encrypted-format.md` | The encrypted file format and its version | Written and approved in S4 before code depends on it. Changed only with a version bump |
| Features 1 to 9 | What the app does | When Krishna decides a change |
| Versions doc | Each version's job, contents and feasibility | When Krishna decides a change. It wins over the Feature map on which version a feature belongs to |
| UI hand-off and UI reference | How the app looks and moves | When Krishna decides a change. They win over Features 1 to 9 on looks |
| The Version 1 file | The Version 1 milestone list and its ticks | Kept as the record of Version 1 |
| This file | The Version 2 step list and its tasks | When Krishna approves the list or a change to it, and its ticks after each step report |

---

## Phase summary

| Phase | What you can do at the end | Key deliverables | Gate |
|---|---|---|---|
| Setup | Version 1 is closed. Nothing new runs yet | Governance updated, test PCs and data, the open items that block S1 answered, this list approved | Krishna approves the list |
| S1 | Your vault is backed up, and a conflict is settled with one click | Syncthing conflict check, zip writer, backup, conflict provider and screen | Report, Krishna says go |
| S2 | Your day has a place | Notification check, templates, journal, calendar, reminders, missed list | Report, Krishna says go |
| S3 | See folders your way and open files inside Wrriter | Wall, format and PDF.js checks, folder views, image viewer, PDF preview, audio and video, PDFs in folders, table of contents, split tab, cover | Report, Krishna says go |
| S4 | Lock chosen notes and folders | Format doc, keys and password, encrypt and decrypt jobs, encrypted attachments, every feature encryption touches | Gate, report, Krishna says go |
| Release | Install Version 2 over Version 1 and use it | Upgrade test, installer, README, speed report, 8-hour test, motion polish | **Version 2 done** |
