; VoiceLink server: setup wizard and uninstaller (.exe) for Windows 10/11.
; Built by scripts/build-installer.js (npm run build:installer), which stages the files and passes
; VERSION, STAGE (folder with the files), OUT (setup .exe) and FILES (generated list of top-level items).
; The setup copies the files, then runs install.ps1 (Node.js, ffmpeg, yt-dlp, certificate, firewall,
; background task, shortcuts, Apps entry) and shows its output. The uninstaller runs uninstall.ps1.
Unicode true
ManifestDPIAware true
RequestExecutionLevel admin
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

Name "VoiceLink"
OutFile "${OUT}"
InstallDir "C:\VoiceLink"
InstallDirRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\VoiceLink" "InstallLocation"
BrandingText "VoiceLink ${VERSION}"
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "VoiceLink"
VIAddVersionKey "FileDescription" "VoiceLink server setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT License"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install VoiceLink"
!define MUI_WELCOMEPAGE_TEXT "VoiceLink runs your Discord bots in voice channels from a web panel.$\r$\n$\r$\nSetup copies VoiceLink, then installs what it needs (Node.js, ffmpeg, yt-dlp) with winget, and adds VoiceLink (starts the server, a tray icon and the panel).$\r$\n$\r$\nAn internet connection is needed. This can take a few minutes."
!define MUI_DIRECTORYPAGE_TEXT_TOP "VoiceLink keeps its data (accounts, bots, sounds) in this folder. Do not choose Program Files: the background task must be able to write here."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start VoiceLink now (server, tray icon and panel)"
!define MUI_FINISHPAGE_RUN_FUNCTION StartApp
!define MUI_FINISHPAGE_TEXT "VoiceLink is installed. It does not start by itself: open VoiceLink (desktop or Start menu) to start the server, the tray icon and the panel. Quit in the tray icon stops it. To start it with Windows: tray icon > Settings.$\r$\n$\r$\nThe first time, your browser warns about the certificate: that is normal, accept it once.$\r$\n$\r$\nStart menu > VoiceLink has VoiceLink, the log, repair and uninstall."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${STAGE}\LICENSE"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var PS

; Setup is 32-bit: Sysnative gives the 64-bit PowerShell, so HKLM (Apps entry) is the real one, not WOW6432Node.
!macro SetPS un
Function ${un}SetPS
  ${If} ${RunningX64}
    StrCpy $PS "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${Else}
    StrCpy $PS "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
FunctionEnd
!macroend
!insertmacro SetPS ""
!insertmacro SetPS "un."

Function .onInit
  Call SetPS
FunctionEnd

; Program Files is refused: the task runs as the person, not as an admin, and writes data\ here.
Function .onVerifyInstDir
  StrLen $0 "$PROGRAMFILES"
  StrCpy $1 "$INSTDIR" $0
  StrCmp $1 "$PROGRAMFILES" 0 +2
    Abort
  StrLen $0 "$PROGRAMFILES64"
  StrCpy $1 "$INSTDIR" $0
  StrCmp $1 "$PROGRAMFILES64" 0 +2
    Abort
FunctionEnd

; explorer.exe starts it as the signed-in person: setup itself runs as administrator.
Function StartApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\VoiceLink.exe"'
FunctionEnd

Section "VoiceLink" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  ; Stop a running copy first: Windows locks files in use.
  IfFileExists "$INSTDIR\scripts\stop.ps1" 0 +3
    DetailPrint "Stopping the running VoiceLink…"
    nsExec::ExecToLog '"$PS" -NoProfile -ExecutionPolicy Bypass -Command ". \"$INSTDIR\scripts\stop.ps1\""'
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall VoiceLink.exe"
  DetailPrint "Setting up VoiceLink (this downloads what it needs)…"
  ; The server is not started: the Finish page offers to (VoiceLink.exe).
  nsExec::ExecToLog '"$PS" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install.ps1" -NoBrowser'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "VoiceLink was copied, but setting it up did not finish (code $0).$\r$\n$\r$\nCheck the messages in this window. Fix the problem, then run this setup again (it repairs and keeps your data)." /SD IDOK
  ${EndIf}
SectionEnd

Var RemoveData
Section "Uninstall"
  MessageBox MB_ICONQUESTION|MB_YESNOCANCEL|MB_DEFBUTTON2 "Also delete your VoiceLink data (accounts, bots, sounds, clips, settings)?$\r$\n$\r$\nYes: delete everything. This cannot be undone; make a backup first (Admin > Backup).$\r$\nNo: keep the data, so installing again brings everything back." /SD IDNO IDYES yes IDNO no
    Abort
  yes:
    StrCpy $RemoveData "-RemoveData"
    Goto go
  no:
    StrCpy $RemoveData ""
  go:
  Call un.SetPS
  DetailPrint "Removing the background task, firewall rule, shortcuts and Apps entry…"
  nsExec::ExecToLog '"$PS" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\uninstall.ps1" -Yes $RemoveData'
  Pop $0
  DetailPrint "Removing program files…"
  !include "${FILES}"
  RMDir /r "$INSTDIR\node_modules"
  Delete "$INSTDIR\VoiceLink.url"
  Delete "$INSTDIR\VoiceLink.exe"
  Delete "$INSTDIR\Uninstall VoiceLink.exe"
  ${If} $RemoveData == ""
    DetailPrint "Kept: $INSTDIR\data, certs and .env"
  ${Else}
    RMDir /r "$INSTDIR\data"
    RMDir /r "$INSTDIR\certs"
    Delete "$INSTDIR\.env"
  ${EndIf}
  RMDir "$INSTDIR"
SectionEnd
