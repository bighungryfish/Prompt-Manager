Unicode true
!include MUI2.nsh
!include x64.nsh
Name "Prompt Manager"
OutFile "build\Prompt-Manager-Windows-x64-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Prompt Manager"
SetCompressor /SOLID lzma
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Prompt Manager"
!define MUI_ICON "PromptManager.ico"
!define MUI_UNICON "PromptManager.ico"
!define MUI_ABORTWARNING
VIProductVersion "${PM_VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "Prompt Manager"
VIAddVersionKey /LANG=1033 "FileDescription" "Prompt Manager Installer"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Prompt Manager contributors (MIT)"
VIAddVersionKey /LANG=1033 "FileVersion" "${PM_VERSION}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Prompt Manager requires Windows x64."
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

Section "Prompt Manager"
  SetOutPath "$INSTDIR"
  File /r "build\Prompt Manager\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Prompt Manager.lnk" "$INSTDIR\Prompt Manager.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Prompt Manager"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${PM_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Prompt Manager contributors"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Prompt Manager.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
    Delete "$SMPROGRAMS\Prompt Manager.lnk"
    DeleteRegKey HKCU "${UNINSTALL_KEY}"
  ${EndIf}
  !include "build\remove-payload.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
