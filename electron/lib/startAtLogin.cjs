'use strict';
// "Start with Windows", for a program that asks for administrator rights.
//
// The usual Run entry (app.setLoginItemSettings) never worked here: Windows
// skips every Run entry that would need a UAC prompt at sign-in, silently. A
// scheduled task with highest privileges starts without one. PowerShell rather
// than schtasks.exe, whose tasks do not start on battery, are stopped when the
// charger is unplugged or after three days, and run at low priority.
const { execFile } = require('child_process');

const TASK = 'Soul Connection';
const quoted = (s) => `'${String(s).replace(/'/g, "''")}'`;

function registerScript(exe) {
  return "$ErrorActionPreference='Stop'; $u=[Security.Principal.WindowsIdentity]::GetCurrent().Name; "
    + `Register-ScheduledTask -TaskName ${quoted(TASK)} -Force `
    + `-Action (New-ScheduledTaskAction -Execute ${quoted(exe)}) `
    + '-Trigger (New-ScheduledTaskTrigger -AtLogOn -User $u) '
    + '-Principal (New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive -RunLevel Highest) '
    + '-Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries '
    + '-ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 5) | Out-Null';
}

/** Resolves to whether Windows took it; there is nothing to undo if not. */
function setStartAtLogin(app, on) {
  if (!app.isPackaged) return Promise.resolve(false);
  app.setLoginItemSettings({ openAtLogin: false }); // the entry of 1.5.2 and before
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
  const [file, args] = on
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', registerScript(exe)]]
    : ['schtasks.exe', ['/delete', '/tn', TASK, '/f']];
  return new Promise((resolve) => execFile(file, args, { windowsHide: true }, (err) => resolve(!err)));
}

module.exports = { setStartAtLogin };
