; Custom NSIS hooks, pulled in by electron-builder (build.nsis.include).
;
; Kept in scripts/ and not in electron-builder's default build/ folder, which
; is gitignored here.
;
; preInit: never install from inside the folder being replaced.
;
; Every release up to 1.3.0 downloads its update into "<install dir>\Updates"
; and runs it from there. The installer then asks the old uninstaller to clear
; that same folder, which cannot move a running exe, gives up, and the user gets
; "Failed to uninstall old application files ... : 2". Those copies are already
; on people's machines and will go on downloading to that place, so the fix has
; to be in the installer they download: notice where it is running from, copy
; itself to %TEMP%, hand over with the same arguments, and leave.
;
; preInit and not customInit: it runs before the single-instance mutex is taken,
; so the relaunched copy cannot lose a race against this one and abort.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    Push $0
    Push $1
    Push $2

    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 != ""
      ; Strip any trailing backslash from InstallLocation before appending one,
      ; so both "C:\...\App" and "C:\...\App\" compare identically to "$EXEDIR\".
      StrCpy $1 $0 1 -1
      ${If} $1 == "\"
        StrCpy $0 $0 -1
      ${EndIf}
      ; Trailing separators on both sides, so that "...\Soul Connection Beta"
      ; does not count as being inside "...\Soul Connection".
      StrLen $1 "$0\"
      StrCpy $2 "$EXEDIR\" $1
      ${If} $2 == "$0\"
        CreateDirectory "$TEMP\soul-connection-setup"
        ClearErrors
        CopyFiles /SILENT "$EXEPATH" "$TEMP\soul-connection-setup\$EXEFILE"
        ${IfNot} ${Errors}
          ${GetParameters} $1
          ; Out of the install folder before the child inherits it: a working
          ; directory is a handle too.
          SetOutPath "$TEMP"
          ClearErrors
          Exec '"$TEMP\soul-connection-setup\$EXEFILE" $1'
          ${IfNot} ${Errors}
            ; Quit from .onInit reports failure unless told otherwise.
            SetErrorLevel 0
            Quit
          ${EndIf}
        ${EndIf}
        ; Could not hand over: carry on and let the normal error be reported.
      ${EndIf}
    ${EndIf}

    Pop $2
    Pop $1
    Pop $0
  !endif
!macroend

; customUnInstall: what the app has put into Windows and nobody else would ever
; take out -- the start-at-sign-in task, a system proxy left at a dead port (the
; app keeps the command that switches it off in RunOnce while it is on), and the
; Kill Switch, which would block all traffic for good. The uninstaller has no
; admin rights of its own, so only that last one asks for them, and only when
; the rule is really there. Not during an update: the new version is about to
; start and needs all three as they are.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec 'schtasks.exe /delete /tn "Soul Connection" /f'
    Pop $R0
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "SoulConnectionProxyOff"
    ${if} $R0 != ""
      nsExec::Exec '$R0'
      Pop $R1
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "SoulConnectionProxyOff"
    ${endIf}
    nsExec::Exec 'netsh.exe advfirewall firewall show rule name=SoulConnectionKillSwitch-Block'
    Pop $R0
    ${if} $R0 == 0
      ExecShellWait "runas" "netsh.exe" 'advfirewall firewall delete rule name=SoulConnectionKillSwitch-Block' SW_HIDE
    ${endIf}
  ${endIf}
!macroend
