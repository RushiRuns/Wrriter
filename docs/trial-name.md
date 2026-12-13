# The trial name "wrriter123" (over)

The app was tried as **wrriter123** while an older app also called "wrriter" was installed. That app
has been removed, and this one is now **Wrriter**.

At its first start, Wrriter copies the trial's vaults and settings from %APPDATA%\wrriter123 into
%APPDATA%\Wrriter (src/main/store/move-settings.ts). Windows does not tell `Wrriter` and `wrriter`
apart, so any file of the older app that would be replaced is first copied to
%APPDATA%\wrriter-old-app-settings.

To finish on a PC that had the trial: install Wrriter, open it once, then uninstall wrriter123 and
answer **No** to removing settings.
