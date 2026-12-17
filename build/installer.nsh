; Extra installer steps, picked up by electron-builder (nsis.include).
;
; Registers Keiroid as a web browser so Windows lists it under Settings > Default apps. It never makes Keiroid the
; default: Windows makes the person choose. Everything it writes is removed again on uninstall.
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
!macroend
