# The trial name "wrriter123"

An older app also called "wrriter" is installed and in use on the same PC. Until this app replaces it,
this app goes by **wrriter123**, so the two share no name, settings folder, installer or shortcuts.

| | Older app | This app while on trial |
|---|---|---|
| Name | wrriter | wrriter123 |
| Settings | %APPDATA%\wrriter | %APPDATA%\wrriter123 |
| Installed in | %LOCALAPPDATA%\wrriter | %LOCALAPPDATA%\Programs\wrriter123 |

## Switching back to "Wrriter"

Do this only after the older app has been uninstalled.

1. Change the name in four places: `productName` in package.json (`Wrriter`), `appId` in
   electron-builder.yml (`app.wrriter`), both values in src/shared/app-identity.ts, and the two
   `<title>` lines in src/renderer/windows.
2. Update the tests that name the trial: trial-name, installer-config, tray and vault-service.
3. Write the move of the settings: %APPDATA%\wrriter123 to %APPDATA%\Wrriter. Windows treats
   `Wrriter` and `wrriter` as the same folder, so back up and clear out what the older app left there
   first. This is not written yet.
4. `npm run build:win`, uninstall wrriter123 (answer **No** to removing settings), install the new build.
5. Turn "Start with Windows" on again if it was on.

A vault created with the suggested folder stays at Documents\wrriter123; it is an ordinary folder.
The icon (src/main/platform/app-icon.ts, `npm run icon`) can stay.
