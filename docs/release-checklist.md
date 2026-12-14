# Release check on a clean PC

For a Windows 11 PC that has never had Wrriter or its build tools. About 30 minutes. It covers what cannot be checked on the development PC (v1 plan, M5).

Write **pass** or **fail** in the last column, and what you saw when it failed. Windows 10 is not part of this check: Version 1 has not been run on it.

**Before you start**

- Copy `dist\Wrriter Setup <version>.exe` to the PC (USB stick).
- Sign in as a normal user, not an administrator.
- Make a folder `Check vault` with a few `.md` files in it. Copy the whole folder somewhere else too, to compare at the end.
- Note whether the PC has the Inter font (Settings, Personalisation, Fonts). A PC without it is the one wanted.

| # | Do this | It should | Result |
|---|---|---|---|
| 1 | Run the installer. On the SmartScreen warning press **More info**, then **Run anyway** | Install without ever asking for an administrator password | |
| 2 | On the **Shortcuts** page, untick **Create a desktop shortcut** and finish | No icon on the desktop | |
| 3 | Look in the Start menu | **Wrriter** and **Wrriter Quick Note** are there | |
| 4 | Start Wrriter and open `Check vault` | The notes are listed. Text is in Inter, the same as on your own PC | |
| 5 | Look at the window: drag it, double-click the top, Win+arrow keys, drag to a screen edge, resize from every edge and corner | All work. Corners are rounded, and square when maximised | |
| 6 | Close Wrriter. In File Explorer right-click a `.md` file | **Open with Wrriter** is offered, and opens that note. Double-clicking still opens the program it opened before | |
| 7 | Close the window so Wrriter stays in the tray, then press **Ctrl+Alt+N** in another program | The quick note window appears with the cursor in it | |
| 8 | Start **Wrriter Quick Note** from the Start menu | The quick note window appears | |
| 9 | Turn off Windows **Animation effects** (Settings, Accessibility, Visual effects) and use menus, panes and the palette | Nothing slides or bounces. Turn it back on | |
| 10 | Unplug the cable and turn Wi-Fi off. Restart the PC. Write a note, rename it, search for a word in it, paste a picture | Everything works, and nothing asks for the network | |
| 11 | With the network still off, after that restart, time the first start with a stopwatch | A usable window in under 2 seconds (cold start) | |
| 12 | Run the installer again and tick **Create a desktop shortcut** | A desktop icon that opens Wrriter | |
| 13 | Uninstall from Windows Settings, Apps. Answer **Yes** to removing settings and index | The app, the Start menu entries, the desktop icon and `%APPDATA%\Wrriter` are gone | |
| 14 | Compare `Check vault` with your copy | Only the changes you made. The `.wrriter` folder inside is Wrriter's | |

PC used: ______ Windows build: ______ Date: ______ Installer version: ______
