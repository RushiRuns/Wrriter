; Wrriter NSIS Custom Installer Script
; Defines custom actions for install and uninstall per ARCHITECTURE.md and M5 Finish requirements.

; The installer and the uninstaller are compiled one after the other with this file in both. The page
; variables belong to the installer only (an unused variable fails the uninstaller build).
!ifndef BUILD_UNINSTALLER
  Var WrriterDesktopShortcutBox
  ; "0" when the desktop shortcut was unticked. Empty in a silent install, which shows no page.
  Var WrriterDesktopShortcutChoice
!endif

; Where this installer notes what it made itself, so the uninstaller removes only that.
!define WRRITER_INSTALLER_KEY "Software\${PRODUCT_NAME} Installer"

; Wrriter installs for the current user only, so the "only me / all users" page is not shown.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; A page of its own, after the folder page: the desktop shortcut is a choice, ticked to begin with.
!macro customPageAfterChangeDir
  Page custom WrriterShortcutPageShow WrriterShortcutPageLeave

  Function WrriterShortcutPageShow
    ; An update keeps what was chosen at install time, so it asks nothing
    ${if} ${isUpdated}
      Abort
    ${endIf}
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose whether ${PRODUCT_NAME} gets an icon on the desktop."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateCheckbox} 0u 10u 280u 14u "Create a desktop shortcut"
    Pop $WrriterDesktopShortcutBox
    ${if} $WrriterDesktopShortcutChoice != "0"
      ${NSD_Check} $WrriterDesktopShortcutBox
    ${endIf}
    nsDialogs::Show
  FunctionEnd

  Function WrriterShortcutPageLeave
    ${NSD_GetState} $WrriterDesktopShortcutBox $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $WrriterDesktopShortcutChoice "1"
    ${else}
      StrCpy $WrriterDesktopShortcutChoice "0"
    ${endIf}
  FunctionEnd
!macroend

!macro customInstall
  ; 1. Desktop shortcut, when chosen. A silent install creates it unless --no-desktop-shortcut is given.
  ;    An update leaves the desktop as it is.
  ${ifNot} ${isUpdated}
  ${andIfNot} ${isNoDesktopShortcut}
    ${if} $WrriterDesktopShortcutChoice != "0"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      WriteRegStr HKCU "${WRRITER_INSTALLER_KEY}" "DesktopShortcut" "1"
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${endIf}
  ${endIf}

  ; 2. Start Menu shortcut for Quick Note with --quick-note flag
  CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME} Quick Note.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--quick-note"

  ${if} ${FileExists} "$SMPROGRAMS\${PRODUCT_NAME}"
    CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}\${PRODUCT_NAME} Quick Note.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--quick-note"
  ${endIf}

  ; 3. Context menu registration: "Open with ${PRODUCT_NAME}" on .md files without becoming the default handler
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWith${PRODUCT_NAME}" "" "Open with ${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWith${PRODUCT_NAME}" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWith${PRODUCT_NAME}\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; 4. Application registry for Windows "Open with..." menu and Suggested Programs list
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".md" ""
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open" "FriendlyAppName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "${APP_EXECUTABLE_FILENAME}" ""
!macroend

!macro customUnInstall
  ; 1. Remove Start Menu Quick Note shortcuts, and the desktop shortcut if this installer made it: another
  ;    program's "Wrriter" icon is not ours to delete. An update keeps the shortcut.
  Delete "$SMPROGRAMS\${PRODUCT_NAME} Quick Note.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}\${PRODUCT_NAME} Quick Note.lnk"
  ${ifNot} ${isUpdated}
    ReadRegStr $0 HKCU "${WRRITER_INSTALLER_KEY}" "DesktopShortcut"
    ${if} $0 == "1"
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
    ${endIf}
    DeleteRegKey HKCU "${WRRITER_INSTALLER_KEY}"
  ${endIf}

  ; 2. Clean up "Open with Wrriter" and application registry entries
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWith${PRODUCT_NAME}"
  DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "${APP_EXECUTABLE_FILENAME}"

  ; 3. Prompt user whether to remove app settings and index (vaults and note files are never touched).
  ;    /SD IDNO: a silent uninstall cannot ask, so it keeps them.
  ;    Only the files Wrriter writes are removed, one by one. The folder can hold other things (another
  ;    program of the same name keeps its files there), and %LOCALAPPDATA%\wrriter is never ours: it is
  ;    where such a program may be installed.
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION "Do you want to remove ${PRODUCT_NAME}'s settings and search index?$\r$\n$\r$\nYour note vaults and markdown files will never be touched." /SD IDNO IDNO skip_appdata_cleanup
    ; The * also removes the copies kept of a damaged file (name.json.corrupt-123)
    Delete "$APPDATA\${PRODUCT_NAME}\vaults.json*"
    Delete "$APPDATA\${PRODUCT_NAME}\settings.json*"
    Delete "$APPDATA\${PRODUCT_NAME}\window-state.json*"
    Delete "$APPDATA\${PRODUCT_NAME}\capture-window-state.json*"
    RMDir /r "$APPDATA\${PRODUCT_NAME}\first-paint"
    RMDir /r "$APPDATA\${PRODUCT_NAME}\index"
    RMDir /r "$APPDATA\${PRODUCT_NAME}\jobs"
    RMDir /r "$APPDATA\${PRODUCT_NAME}\logs"
    ; The folder itself goes only when nothing is left in it
    RMDir "$APPDATA\${PRODUCT_NAME}"
    skip_appdata_cleanup:
  ${endIf}
!macroend
