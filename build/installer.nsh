; Wrriter NSIS Custom Installer Script
; Defines custom actions for install and uninstall per ARCHITECTURE.md and M5 Finish requirements.

!macro customInstall
  ; 1. Start Menu shortcut for Quick Note with --quick-note flag
  CreateShortCut "$SMPROGRAMS\Wrriter Quick Note.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--quick-note"

  ${if} ${FileExists} "$SMPROGRAMS\Wrriter"
    CreateShortCut "$SMPROGRAMS\Wrriter\Wrriter Quick Note.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--quick-note"
  ${endIf}

  ; 2. Context menu registration: "Open with Wrriter" on .md files without becoming the default handler
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWithWrriter" "" "Open with Wrriter"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWithWrriter" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWithWrriter\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; 3. Application registry for Windows "Open with..." menu and Suggested Programs list
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "Wrriter"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".md" ""
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open" "FriendlyAppName" "Wrriter"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "${APP_EXECUTABLE_FILENAME}" ""
!macroend

!macro customUnInstall
  ; 1. Remove Start Menu Quick Note shortcuts
  Delete "$SMPROGRAMS\Wrriter Quick Note.lnk"
  Delete "$SMPROGRAMS\Wrriter\Wrriter Quick Note.lnk"

  ; 2. Clean up "Open with Wrriter" and application registry entries
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.md\shell\OpenWithWrriter"
  DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "${APP_EXECUTABLE_FILENAME}"

  ; 3. Prompt user whether to remove app settings and index (vaults and note files are never touched)
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION "Do you want to remove Wrriter's settings and search index?$\r$\n$\r$\nYour note vaults and markdown files will never be touched." IDNO skip_appdata_cleanup
    RMDir /r "$APPDATA\wrriter"
    RMDir /r "$APPDATA\Wrriter"
    RMDir /r "$LOCALAPPDATA\wrriter"
    RMDir /r "$LOCALAPPDATA\Wrriter"
    skip_appdata_cleanup:
  ${endIf}
!macroend

