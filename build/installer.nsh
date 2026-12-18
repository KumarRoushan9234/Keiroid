; Extra installer steps, picked up by electron-builder (nsis.include).
;
; Registers Keiroid as a web browser so Windows lists it under Settings > Default apps. It never makes Keiroid the
; default: Windows makes the person choose. Everything it writes is removed again on uninstall. The uninstaller also asks whether to delete the person's data (it keeps it unless they say yes).
;
; Keys (SHCTX is the current user, since the install is per user):
;   Software\Classes\KeiroURL and KeiroHTML       what a link or a web file opens with
;   Software\Clients\StartMenuInternet\Keiroid    the browser entry and the links and files it can open
;   Software\RegisteredApplications               points Windows at that entry

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\KeiroURL" "" "Keiroid URL"
  WriteRegStr SHCTX "Software\Classes\KeiroURL" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\KeiroURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\KeiroURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'

  WriteRegStr SHCTX "Software\Classes\KeiroHTML" "" "Keiroid HTML Document"
  WriteRegStr SHCTX "Software\Classes\KeiroHTML\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\KeiroHTML\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'

  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid" "" "Keiroid"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities" "ApplicationName" "Keiroid"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities" "ApplicationDescription" "A browser for coders and AI agents, by KeiroLabs"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\URLAssociations" "http" "KeiroURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\URLAssociations" "https" "KeiroURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\FileAssociations" ".htm" "KeiroHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\FileAssociations" ".html" "KeiroHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\FileAssociations" ".xhtml" "KeiroHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\FileAssociations" ".svg" "KeiroHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Keiroid\Capabilities\FileAssociations" ".pdf" "KeiroHTML"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Keiroid" "Software\Clients\StartMenuInternet\Keiroid\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Keiroid"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\Keiroid"
  DeleteRegKey SHCTX "Software\Classes\KeiroURL"
  DeleteRegKey SHCTX "Software\Classes\KeiroHTML"

  ; Ask whether to keep the person's data (history, bookmarks, saved passwords, settings, sign-ins, profiles). Never during an
  ; update, which reinstalls over it, and a silent uninstall keeps it. The default button is No.
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your Keiroid data?$\r$\n$\r$\nThis removes history, bookmarks, saved passwords, settings and sign-ins on this computer, in every profile. It can't be undone.$\r$\n$\r$\nChoose No to keep it for a later install." /SD IDNO IDNO keepKeiroidData
    RMDir /r "$APPDATA\Keiroid"
    ; Old-name folders too: Keiroid moves one over when it finds no Keiroid folder, so leaving one brings the data back.
    RMDir /r "$APPDATA\Keiro"
    RMDir /r "$APPDATA\Wayline"
    RMDir /r "$APPDATA\Keiro Browser"
    keepKeiroidData:
  ${endIf}
!macroend
