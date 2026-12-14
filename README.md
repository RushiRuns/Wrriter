# Wrriter

Wrriter is a fast, offline markdown note-taking app designed as a daily driver.

It opens folders of standard markdown files as vaults without proprietary lock-in. Existing notes are preserved byte for byte, with line endings, byte order marks, and unedited blocks kept intact.

## Features

- Fast startup and responsive typing without lag or blocking background operations
- Safe file writes with atomic file updates to guarantee notes are never damaged
- Built-in SQLite full-text search across up to 50,000 notes with sub-200 ms query times
- Wikilinks, backlinks, and automated link updates when notes or folders are renamed
- Quick capture from any application via global shortcut (default Ctrl+Alt+N)
- System tray integration with option to run in background
- File chip attachments and drag-and-drop import for notes, folders, and images
- Completely offline and private: no accounts, no analytics, no network telemetry

## Building from Source

### Prerequisites

- Windows 10 or Windows 11 (64-bit)
- Node.js 22 or higher
- npm 10 or higher

### Steps

1. Clone the repository:
   ```bash
   git clone https://github.com/RushiRuns/Wrriter.git
   cd Wrriter
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Run verification and tests:
   ```bash
   npm run check
   ```

4. Build application bundles:
   ```bash
   npm run bundle
   ```

5. Launch in development mode:
   ```bash
   npm run dev
   ```

6. Package the Windows installer:
   ```bash
   npm run build:win
   ```
   The packaged NSIS installer executable will be generated inside the `dist/` directory, and the fuses of the built app are read back and checked.

7. Optional: try the installer on this PC. It installs into a temporary folder, starts the app, uninstalls it and checks what is left, after backing up your settings:
   ```bash
   npm run test:installer
   ```

## Which Windows

Version 1 is made and tested on Windows 11 (64-bit). **It has not been run on Windows 10.** The window there would have square corners (see `docs/decisions/ADR-W06-window-shell.md`).

## Windows SmartScreen Warning

When running the installer on Windows, Windows SmartScreen may display a warning:
"Windows protected your PC - Microsoft Defender SmartScreen prevented an unrecognized app from starting."

### Why this happens

Code signing certificates issued by commercial certificate authorities cost hundreds of dollars every year. Because Wrriter is an independent, free and open source project with zero monetisation, the binary is not signed with a commercial certificate.

### How to proceed

1. Click "More info" on the SmartScreen dialog.
2. Click "Run anyway" to proceed with the installation.

Wrriter is completely open source under the MIT License. Every line of source code can be reviewed in this repository, and you can build and run the application directly from source if you prefer.

## License

MIT License. Copyright (c) 2026 Rushi. See the LICENSE file for details.

