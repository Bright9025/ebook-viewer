!include LogicLib.nsh

; The library lives in <install dir>\data.
;
; 1. Before an update the old uninstaller runs: back up an existing install-dir
;    store to a per-user temporary location outside $INSTDIR.
; 2. After the new program files are installed: restore that backup. On the
;    first install/upgrade from an older version whose store is still in
;    %LOCALAPPDATA%\Ebook Viewer, migrate that store into <install dir>\data.
; 3. A failed install leaves the backup behind; the next successful install
;    restores it. The old LocalAppData store is kept as a fallback copy.
!macro customInit
  ${If} ${FileExists} "$INSTDIR\data\data.json"
    RMDir /r "$LOCALAPPDATA\Ebook Viewer\update-backup"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\books"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\exports"
    CopyFiles /SILENT "$INSTDIR\data\data.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json"
    CopyFiles /SILENT "$INSTDIR\data\books.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\books.json"
    CopyFiles /SILENT "$INSTDIR\data\settings.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\settings.json"
    CopyFiles /SILENT "$INSTDIR\data\annotations.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\annotations.json"
    CopyFiles /SILENT "$INSTDIR\data\bookmarks.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\bookmarks.json"
    CopyFiles /SILENT "$INSTDIR\data\progress.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\progress.json"
    CopyFiles /SILENT "$INSTDIR\data\update-state.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\update-state.json"
    CopyFiles /SILENT "$INSTDIR\data\books\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\books"
    CopyFiles /SILENT "$INSTDIR\data\fonts\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts"
    CopyFiles /SILENT "$INSTDIR\data\exports\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\exports"
  ${EndIf}
!macroend

!macro customInstall
  ${If} ${FileExists} "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json"
    ; Normal update of a build that already stores data in the install dir.
    CreateDirectory "$INSTDIR\data"
    CreateDirectory "$INSTDIR\data\books"
    CreateDirectory "$INSTDIR\data\fonts"
    CreateDirectory "$INSTDIR\data\exports"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json" "$INSTDIR\data\data.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\books.json" "$INSTDIR\data\books.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\settings.json" "$INSTDIR\data\settings.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\annotations.json" "$INSTDIR\data\annotations.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\bookmarks.json" "$INSTDIR\data\bookmarks.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\progress.json" "$INSTDIR\data\progress.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\update-state.json" "$INSTDIR\data\update-state.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\books\*.*" "$INSTDIR\data\books"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts\*.*" "$INSTDIR\data\fonts"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\exports\*.*" "$INSTDIR\data\exports"
    RMDir /r "$LOCALAPPDATA\Ebook Viewer\update-backup"
  ${Else}
    ${If} ${FileExists} "$LOCALAPPDATA\Ebook Viewer\data.json"
      ; First install/upgrade from v1.0.3-v1.0.5: their store still lives in
      ; LocalAppData. Copy only store data, never the Chromium cache subfolder.
      CreateDirectory "$INSTDIR\data"
      CreateDirectory "$INSTDIR\data\books"
      CreateDirectory "$INSTDIR\data\fonts"
      CreateDirectory "$INSTDIR\data\exports"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\data.json" "$INSTDIR\data\data.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\books.json" "$INSTDIR\data\books.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\settings.json" "$INSTDIR\data\settings.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\annotations.json" "$INSTDIR\data\annotations.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\bookmarks.json" "$INSTDIR\data\bookmarks.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\progress.json" "$INSTDIR\data\progress.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-state.json" "$INSTDIR\data\update-state.json"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\books\*.*" "$INSTDIR\data\books"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\fonts\*.*" "$INSTDIR\data\fonts"
      CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\exports\*.*" "$INSTDIR\data\exports"
    ${EndIf}
  ${EndIf}
!macroend
