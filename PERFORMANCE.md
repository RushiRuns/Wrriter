# Wrriter - Performance

> Performance is a precondition, not a feature.
> These targets are rejection criteria. A change that breaks one is redesigned before it ships.
> The source is Features 9. This file is the working copy Antigravity measures against. If the two ever differ, Features 9 wins and this file is fixed.

**Status of the numbers.** Every number below began as a starting value from Features 9. The first measurements on the reference machine are recorded under "Measured Baselines"; the rows not measured yet say so where they appear. A number changes only by Krishna's decision. Antigravity never loosens one on its own: it reports the measured number, the cause and the options.

---

## Reference Machine and Test Setup

- One reference machine, written down in the repository: 64-bit Windows 11, a 4-core laptop CPU of the i5 class, 8 GB of RAM and an SSD. Antigravity reports the exact machine it used.
  - **Exact Machine:**
    - **OS:** 64-bit Windows 11 Home Single Language, Version 10.0.26200
    - **CPU:** AMD Ryzen 5 5600H with Radeon Graphics (6 cores, 12 logical processors, 3.30 GHz base / 4.20 GHz boost, mobile i5-equivalent)
    - **RAM:** 8 GB DDR4 (7.35 GB usable)
    - **Primary Disk:** INTEL SSDPEKNW512G8H (512 GB NVMe SSD)
- A second run on a slow disk (a hard drive or a throttled disk) is reported next to it, because that is where bad file handling shows.
- Windows Defender real-time protection stays on for every measurement. A run with it off may be added for comparison only.
- Always the packaged installer build, never the dev build. A dev build of an Electron app is slow by design and is never used to judge speed.
- Test data: the generated 50,000-note vault, with some notes of 1 MB, one note with 200 headings, 5,000 notes that link to one note, and nested folders. The hand-made sample notes stay separate.
- Cold means the first start after a reboot. Warm means a later start. The first start after a fresh install is reported on its own, because Defender scans it.
- Every number is the median of at least 20 runs, with the 95th percentile beside it. Frame and typing times use the 99th percentile.

---

## Targets

| Metric | Target | How measured |
|---|---|---|
| Cold start to a usable window | Under 2 s | Full set, reference machine, cold, warm and first after install |
| Quick capture, hotkey to typing cursor | Under 300 ms | Full set, both capture approaches, with and without the 120 ms entrance |
| First search results on 50,000 notes | Under 200 ms | Quick set |
| Replace all of 5,000 matches in a 1 MB note | Under 1 s | Quick set |
| Frame rate while anything animates | Steady 60 frames per second | Performance trace, dropped frames reported per animation |
| Key press to letter on screen, 1 MB note | Median under 8 ms, 99th percentile under 16 ms, all animations on | Full set, trace |
| Open a note from the list | Under 50 ms for 10 KB, under 150 ms for 1 MB | Quick set |
| Switch tab | Under 50 ms | Quick set |
| First page of the note list, folder of 50,000 notes | Under 100 ms | Quick set |
| Quick switcher, key press to results, 50,000 notes | Under 30 ms | Quick set |
| Main process blocked at any one time | Never more than 50 ms, in every case in this table | Lag monitor during every benchmark |
| First index of 50,000 notes | Under 2 minutes, window usable the whole time | Quick set |
| Relaunch with nothing changed, index up to date | Under 3 s, in the background | Quick set |
| Rename a note with 5,000 links to it | Under 30 s in the background, window never frozen | Quick set, SSD and slow disk |
| Move a folder of 5,000 notes | Control back at once, link updates done in under 30 s | Quick set, SSD and slow disk |
| Import 5,000 notes | Under 60 s | Quick set, SSD and slow disk |
| Memory, idle in the tray, all processes together | Starting target 200 MB, set for real after M1 | Full set, with and without the index worker kept alive, for both capture approaches |
| Memory, main window open on the 50,000-note vault | Under 600 MB, all processes together | Full set |
| Memory after 8 hours of use | No steady growth | Scripted 8-hour run: opening notes, typing, searching, switching vaults, opening and closing windows |
| Opening Wrriter from the tray | Tabs and the first page of the list in under 500 ms | Full set |
| Installer size | Under 120 MB | Size report on every build |

The rename, move and import times depend on the disk, so those rows are the most likely to be tuned after M1. A miss is reported and fixed or decided on, never quietly accepted.

### Rows added by later features

Each of these gets a real number in the milestone that builds it, with the same measure-and-report rule.

| Feature | What is measured | From |
|---|---|---|
| Automatic backup | 50,000 notes backed up while typing stays smooth | V2 |
| Journal calendar | Instant on a year of daily notes | V2 |
| Table and wall views | Smooth scroll on 50,000 notes | V2 |
| PDF preview | Only on-screen pages drawn, viewer loaded on first use | V2 |
| A note with twenty large videos | Opens in the same time as an empty note | V2 |
| Encrypting 5,000 notes | Window usable throughout | V2 |
| Notes graph | Time to the first picture, smooth panning on 50,000 notes | V3 |

---

## Measured Baselines

*14 December 2026. Packaged installer builds, 50,000-note test vault, Windows Defender on, 120 Hz screen, made with `npm run perf`. Causes and first fixes of the misses are in `docs/reports/speed-report.md`; the numbers are in `docs/perf/2026-12-14.json`. No target was changed.*

### Reference Machine
- **OS:** 64-bit Windows 11 Home Single Language, Build 26300 (26200 before 14 December)
- **CPU:** AMD Ryzen 5 5600H (6 cores, 12 threads, 3.30 GHz base / 4.20 GHz boost)
- **RAM:** 8 GB DDR4 (7.35 GB usable)
- **Disk:** INTEL SSDPEKNW512G8H (512 GB NVMe SSD)
- **Defender:** Real-time protection ON

### Measured

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Start to the first notes, warm (the saved first page; the whole list follows) | 2 s | 490 ms | 524 ms | 20 | Pass |
| Frames: panes hiding and showing | none lost | 7 lost |  | 10 | **Miss** |
| Back to the list of all 50,000 notes | 100 ms | 554 ms | 565 ms | 20 | **Miss** |
| Open a 10 KB note | 50 ms | 74 ms | 89 ms | 20 | **Miss** |
| Open a 1 MB note | 150 ms | 287 ms | 305 ms | 20 | **Miss** |
| Switch tab | 50 ms | 110 ms | 113 ms | 20 | **Miss** |
| Key press to letter, 1 MB, all animations (102 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 33 ms | 41 ms | 102 | **Miss** |
| Key press to letter, 1 MB, normal (200 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 31 ms | 39 ms | 200 | **Miss** |
| Replace all 5,000 matches, 1 MB | 1 s | 366 ms | 403 ms | 20 | Pass |
| Frames: command palette | none lost | 8 lost |  | 10 | **Miss** |
| Frames: find bar | none lost | 1 lost |  | 10 | **Miss** |
| Frames: switching tabs | none lost | 28 lost |  | 10 | **Miss** |
| First search results | 200 ms | 63 ms | 76 ms | 20 | Pass |
| Quick switcher | 30 ms | 13 ms | 17 ms | 20 | Pass |
| Frames: quick switcher | none lost | 15 lost |  | 10 | **Miss** |
| First index (other runs today: 124 to 146 s) | 2 min | 124.7 s |  | 1 | **Miss** |
| Relaunch, index up to date | 3 s | 13.3 s | 14.4 s | 20 | **Miss** |
| Rename a note with 5,000 links (other runs today: 37 to 54 s) | 30 s | 34.7 s |  | 1 | **Miss** |
| Move a folder of 5,000 notes, links done (asked as the rename ended: control back after 2.4 s, against under 0.1 s when idle; other runs today: 41 to 66 s) | 30 s | 51 s |  | 1 | **Miss** |
| Links left wrong after that move | 0 | 0 |  | 1 | Pass |
| Import 5,000 notes | 60 s | 19.8 s |  | 1 | Pass |
| Quick capture, window made at the shortcut | 300 ms | 140 ms | 155 ms | 20 | Pass |
| Quick capture, window kept ready | 300 ms | 9 ms | 10 ms | 20 | Pass |
| Quick Note start, app closed | none | 390 ms | 407 ms | 20 | Report |
| Memory in the tray, index kept, capture at shortcut (301 MB in Task Manager) | 200 MB | 553 MB | 635 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture at shortcut (the saved first page) | 500 ms | 322 ms | 336 ms | 10 | Pass |
| Memory in the tray, index kept, capture ready (342 MB in Task Manager) | 200 MB | 682 MB | 822 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture ready (the saved first page) | 500 ms | 318 ms | 344 ms | 10 | Pass |
| Memory in the tray, index shut down, capture at shortcut (236 MB in Task Manager) | 200 MB | 429 MB | 464 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture at shortcut (the saved first page) | 500 ms | 306 ms | 352 ms | 10 | Pass |
| Memory in the tray, index shut down, capture ready (257 MB in Task Manager) | 200 MB | 515 MB | 561 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture ready (the saved first page) | 500 ms | 308 ms | 4.15 s | 10 | Pass |
| Open from the tray, window ready | 500 ms | 176 ms | 186 ms | 10 | Pass |
| Index worker start after a shut down | none | 792 ms | 812 ms | 10 | Report |
| Memory, window open on 50,000 notes (302 MB in Task Manager) | 600 MB | 638 MB |  | 1 | **Miss** |
| Installer size | 120 MB | 103.14 MB |  | 1 | Pass |
| Main process blocked over 50 ms (one run of every row; longest 399 ms, 523 ms in another run) | never | 199 times |  | 1 | **Miss** |

Not measured: cold start, first start after install, a slow disk, memory after 8 hours.

The table that stood here before timed single file reads, a search of 500 notes and a start to quit. Those are not the rows above, so it was removed.

---

## The Benchmark Harness

- Built in M1, right after the day-one check and before any feature. It holds the test vault generator, scripted benchmarks that run against the packaged app, and one command that runs them all and writes the results to a file in the repository.
- The **quick set** runs on every build and fails the build when a result is more than 20% worse than the stored baseline. It covers what can be measured without a person: indexing, note open, rename and move jobs, import, replace all, and the memory of the index worker. The rows timed in the packaged app run when the installer is built (`npm run build:win`, or `npm run perf -- --quick`), and there a difference under 20 ms, 2 s or 30 MB is ignored as noise.
- The **full set** covers what needs the real screen, such as cold start and frame times. It runs on the reference machine and is reported per milestone.
- The **lag monitor** is built into development builds. It logs every block of the main process longer than 50 ms and every long task in a window longer than 50 ms, with where it came from. Offenders are found while the code is written, not in M5. **Not yet:** it records how long each block lasted, not where it came from.
- Profile first. Nothing is optimised without a trace showing where the time goes.

---

## Mitigation Strategies

### Startup

**1. Startup path purity.** Before the first frame: the single-instance lock, reading settings, and a hidden window already in the theme's background colour. Nothing else (ARCHITECTURE.md rule 19).

**2. Show when ready.** The window is shown only when its first frame is ready, so there is no white flash.

**3. First paint from saved state.** Open tabs, pane widths and the first page of the note list come from the app data folder. Nothing waits for the index, the watcher, the settings window or the vault list.

**4. Idle loading.** After the first paint: the index worker, the watcher, the command palette (prepared at once so Ctrl+Shift+P is instant), interrupted jobs. On first use only: the settings window, extra code block languages, and in Version 2 the PDF viewer and other Version 2 parts.

**5. Lean bundle.** The interface is split into pieces that load on demand. The main process is one bundled file. V8 code caching for both, with the start time reported with and without it.

**6. Lean installer.** Only the English language files of the browser engine are kept. The size report lists the biggest parts on every build.

### The main process

**7. It does almost nothing.** Windows, the tray, the hotkey, routing and small file operations. Everything that can take more than a few milliseconds runs in a worker.

**8. No synchronous file calls** after startup. A lint rule fails the build on one.

**9. better-sqlite3 only in the index worker.** It is synchronous, so in the main process a slow query would freeze the hotkey and every window.

**10. One job at a time in the job worker**, so a long job never competes with another.

**11. Throttled progress.** Progress is sent at most a few times per second.

**12. A second launch hands over** to the running copy without starting a second engine.

### The search index

**13. Fast SQLite settings.** WAL mode, one transaction per batch of about 500 files, prepared statements, relaxed durability. The file is a cache, so it does not need to survive a power cut.

**14. FTS5 prefix indexes** on the searched columns only. Snippets are built only for rows on screen.

**15. Titles in memory.** Every note's title, path and modified time live in memory in the index worker, so the quick switcher never queries the database.

**16. Pages by "continue after this row"**, never a growing offset, so page 200 costs the same as page 1.

**17. A light indexer.** Each note is read with simple pattern matching for the frontmatter, tags, wikilinks and first lines. Never the editor, never a full markdown parse.

**18. Low priority, a few files at a time** (around 8, Antigravity reports the number). On the first index, the folder on screen is indexed first.

**19. Only changed files** (modified time or size) are read again on later launches.

**20. Batched watcher.** Events that arrive together become one batch. Wrriter's own writes are ignored for a short moment, so an autosave never triggers a re-read of the note it just saved. Lost events trigger a full rescan.

### The editor

**21. Note text stays in the editor.** It is never copied into React state.

**22. A key press redraws nothing else** except the saved state and the counts, at most once per frame.

**23. Markdown only on pause.** The note is turned back into markdown only when typing pauses, and only the edited blocks are re-serialized. Writing a whole 1 MB note after each key would be the first thing to make typing slow.

**24. Autosave off the typing path.** Preparing the text, comparing bytes and writing never block a key press.

**25. Counts from changed blocks**, not by counting the whole note again.

**26. Find draws nearby matches.** Highlights are drawn only near the visible area, while the count covers the whole note. If drawing every match is still instant when measured, Antigravity may keep it simple and says so.

**27. Lazy images.** Opening a note does not wait for its images. They decode off the main thread, and their saved width reserves the space so the text never jumps.

**28. One live editor.** Only the tab on screen has a drawn editor. Other tabs keep text, cursor, scroll and undo history in memory. If TipTap does not allow it, the three newest tabs keep editors and older tabs lose undo history while hidden, and Antigravity tells Krishna before building it.

**29. Small changes between windows.** A note open in two windows exchanges small changes, never the whole note.

**30. Capped undo if needed.** If the 8-hour run shows undo history growing memory steadily, Antigravity caps the steps kept and reports the number.

### Windows and memory

**31. The main window is destroyed** when it closes to the tray. Only the main process, the tray, the hotkey and the quick capture window stay alive.

**32. Pop-out windows are destroyed** when closed.

**33. Nothing runs while idle in the tray**: no timers except the next reminder (Version 2), no polling, no rendering.

**34. Every cache has a size limit.**

**35. The index worker may shut down when idle.** Antigravity measures memory saved against start time, and Krishna chooses.

### File work

**36. Lists read file names and file information only.** Note text is read for the index in the worker, never while a list is drawn.

**37. The flush stays on every file**, including each file in a job. Skipping it could leave an empty note after a power cut that the redo rule could not tell from a finished one.

**38. Parallel writes instead.** Jobs write about 4 to 8 files at a time, so the disk overlaps the waiting. Antigravity picks and reports the number.

**39. Plain text link updates.** Read the note, replace only the link text, write it back. The index is updated once per batch.

**40. Fast imports.** The operating system's own copy, a few files at a time, reading only the .md files that need a `created:` check, then setting the modified time back.

**41. A folder move is one rename on disk.** The link work after it runs in the job worker.

### Motion

**42. Transform and opacity only**, except the listed size changes, which animate one container and never re-wrap text.

**43. Only rows on screen animate.** If a change would move more than about 50 visible rows, the list updates at once instead. Antigravity tunes and reports the number.

**44. The typing touches step aside.** If the caret glide, the selection fade or the new-letter fade add any delay or dropped frames in a 1 MB note, the new-letter fade goes first, then the others, and Antigravity tells Krishna.

**45. Nothing animates while idle or hidden.**

### Later features (Version 2 and 3)

**46.** scrypt and encryption run in a worker and stream large files. **47.** PDF.js runs in its own worker and draws only the pages on screen. **48.** Audio and video players are made only when asked for. **49.** Folder views and the calendar read the index in pages and draw only what is on screen; wall card heights come from the index. **50.** Backup writes its zip as a stream at low priority in a worker. **51.** Graph positions are worked out in a worker and drawn on the graphics card.

---

## Debug-Only Tools

- **Test vault generator:** the 50,000-note vault with large notes, many headings, heavy backlinks and nested folders. Development only.
- **Lag monitor:** logs main process blocks and long window tasks over 50 ms. Development builds only.
- **Slow-motion switch:** every duration five times longer, for tuning motion by feel. Hidden, development only (Features 8).
- **Size report:** the biggest parts of the packaged app, on every build.

---

## Measuring the two quick capture approaches

Settings, System, "Quick capture window" has two modes. **Made when I press the shortcut** (approach B) makes the window at the shortcut and keeps nothing. **Kept ready in the background** (approach A) keeps a hidden window prepared and shows it at the shortcut.

The running app writes the real numbers to `logs/performance.log` (Settings, Open log folder), one line each:

- `quick capture visible in N ms (on demand)` or `(ready)`: from the shortcut to the window on screen, with `Wrriter uses N MB in total` (the working set of all Wrriter processes together, as Electron reports it).
- `quick capture window kept ready (prepared in N ms)`: when a hidden window has been prepared, with the same memory figure. This is the idle memory of approach A. For approach B, read the memory of a window left idle in the tray.

To measure: on the reference machine, packaged build, Windows Defender on, set each mode in turn, restart Wrriter, and press the shortcut several times from the tray. "Visible" is the first frame; the 120 ms entrance is added on top of it, and in ready mode it has already played while the window was hidden. Record the numbers for both modes in `CHANGELOG_INTERNAL.md` with the machine and the Defender state, then record the choice below.

**Measured 14 December:** visible in 140 ms made at the shortcut, 9 ms kept ready.

**Choice:** not recorded yet. Krishna decides. Until then the default is approach B (on demand).

### Measuring the index worker idle shutdown

Settings, System, "Save memory while idle in the tray" (off by default) stops the index worker when the main window closes to the tray, and starts it again when the window opens. It is only stopped when no other window (a pop-out or the quick capture window) is showing, because they use the index.

The running app writes these lines to `logs/performance.log`:

- `idle in the tray before opening: Wrriter used N MB (index worker kept running | shut down)`: written when the window is opened again from the tray, before anything is built, so it is the memory of Wrriter idle in the tray.
- `index worker shut down while idle in the tray`, and `index worker started in N ms (after an idle shutdown | at startup)`: the real time to start the worker again. This is the start time to weigh against the memory saved. It is the start of the worker, not a full re-index.

To measure: on the reference machine, packaged build, Windows Defender on, close the window to the tray, wait a minute, open it from the tray, and read the lines. Do it with the setting off and on, several times each. Record the numbers in `CHANGELOG_INTERNAL.md` with the machine and the Defender state, then record the choice here.

**Measured 14 December:** shut down, Wrriter in the tray used 429 MB instead of 553 MB (Task Manager: 236 instead of 301), and the worker starts again in 0.8 s (1.4 s on battery).

**Choice:** not recorded yet. Krishna decides. Until then the setting is off.

---

## Measuring key press to letter (typing touches)

The unit tests (`tests/renderer/typing-touches.test.ts`) time only the plugin's own work on a small test schema: no layout and no paint. The real key press to paint is measured in the running editor, in a development build (`npm run dev`):

1. Open a 1 MB note (the test vault generator makes one).
2. In the window's developer console run `wrriterTypingTouches.allOn()`. This forces every typing touch on: the new-letter fade stays on in a 1 MB note (the size rule would cut it at 500,000 characters) and no keystroke counts as fast typing. This is the "all animations on" condition.
3. Type at an ordinary pace, about 100 letters (not fast bursts: fast typing skips the touches by design).
4. Run `wrriterTypingTouches.stats()`. It gives `count`, `median` and `p99` in ms from the key press to two animation frames after the change, which is when the letter is on screen. The budget is a median under 8 ms and a 99th percentile under 16 ms.
5. Run `wrriterTypingTouches.normal()` to put the rules back, and repeat from step 3 to measure the normal behaviour in the same note.

If all-on misses the budget, the step-aside rule applies (item 44): the new-letter fade goes first, then the others, and Krishna is told. When the size rule cuts the new-letter fade in a large note the editor shows the notice "This note is large, so the letter fade is turned off to keep typing fast."

Record the numbers in `CHANGELOG_INTERNAL.md` with the machine and the Defender state. A run in the packaged app is still to be done by hand.

---

## Pre-Ship Checklist

Run on the reference machine, packaged build, Windows Defender on, before every release. A box is ticked only when a saved result shows it.

- [ ] (warm measured, a miss; cold and first after install not measured) Cold start under target, reported cold, warm and first after install
- [ ] Quick capture under 300 ms to the cursor, reported for both approaches with and without the entrance animation (both approaches pass, timed from the request reaching the app; the entrance not timed on its own)
- [ ] (measured, a miss) Key-to-screen in a 1 MB note under target with all animations on
- [ ] (run on installer builds; see the speed report for how much the folder move varies) Every quick-set row passes against the stored baseline
- [ ] (rename and folder move are over; no slow-disk times) Rename, move and import within budget on the SSD, with the slow-disk times reported
- [ ] (measured, a miss) Main process never blocked over 50 ms during the full set
- [ ] (tray 429 to 682 MB as the app counts it, over 200) Memory under target idle in the tray and with the 50,000-note vault open
- [ ] (not run) The 8-hour run shows no steady memory growth
- [ ] (no saved result) No white flash in either theme on start
- [x] Installer under 120 MB, size report attached
- [ ] (counted for five animations, not every one, and not reviewed) Dropped frames reported for every animation, reviewed with the slow-motion switch
- [ ] (no saved result) Nothing animates and nothing runs while idle in the tray
- [ ] (developer tools have open reports) Dependency vulnerability audit clean
- [ ] (the type definition packages have no entry) Every dependency added since the last release has a DEPENDENCIES.md entry
- [ ] (some causes are not traced) Every miss has a cause and a first fix, and no number was loosened without Krishna
