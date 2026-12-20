!include LogicLib.nsh

; The library lives in <install dir>\data. The NSIS uninstaller removes the
; install directory, so every update first backs up the data to a per-user
; temporary location and restores it after the new program files are in place.
; A failed install leaves the backup behind; the next successful install
; restores it (the source is only overwritten when it still exists).
!macro customInit
  ${If} ${FileExists} "$INSTDIR\data\data.json"
    RMDir /r "$LOCALAPPDATA\Ebook Viewer\update-backup"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\books"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts"
    CreateDirectory "$LOCALAPPDATA\Ebook Viewer\update-backup\exports"
    CopyFiles /SILENT "$INSTDIR\data\data.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json"
    CopyFiles /SILENT "$INSTDIR\data\update-state.json" "$LOCALAPPDATA\Ebook Viewer\update-backup\update-state.json"
    CopyFiles /SILENT "$INSTDIR\data\books\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\books"
    CopyFiles /SILENT "$INSTDIR\data\fonts\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts"
    CopyFiles /SILENT "$INSTDIR\data\exports\*.*" "$LOCALAPPDATA\Ebook Viewer\update-backup\exports"
  ${EndIf}
!macroend

!macro customInstall
  ${If} ${FileExists} "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json"
    CreateDirectory "$INSTDIR\data"
    CreateDirectory "$INSTDIR\data\books"
    CreateDirectory "$INSTDIR\data\fonts"
    CreateDirectory "$INSTDIR\data\exports"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\data.json" "$INSTDIR\data\data.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\update-state.json" "$INSTDIR\data\update-state.json"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\books\*.*" "$INSTDIR\data\books"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\fonts\*.*" "$INSTDIR\data\fonts"
    CopyFiles /SILENT "$LOCALAPPDATA\Ebook Viewer\update-backup\exports\*.*" "$INSTDIR\data\exports"
    RMDir /r "$LOCALAPPDATA\Ebook Viewer\update-backup"
  ${EndIf}
!macroend
