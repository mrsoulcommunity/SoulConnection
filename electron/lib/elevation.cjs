'use strict';
const { execFile } = require('child_process');
const path = require('path');

// By full path: PATH may lead to another whoami first (Git's knows no /groups).
const WHOAMI = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');

// The process's own integrity level: S-1-16-12288 is "High" (run as
// administrator), 16384 is "System". "net session" used to be asked instead,
// and it also fails for an administrator when the Server service is off, which
// is common on "debloated" Windows: such a user was told to run the app as
// administrator while doing exactly that. A whoami that cannot run is a yes:
// the packed app is always started as administrator (its manifest asks for it),
// and a no would make it start itself again, forever. A process's elevation
// never changes after startup, so the answer is cached.
let cachedElevation = null;
function isElevated() {
  if (cachedElevation !== null) return Promise.resolve(cachedElevation);
  return new Promise((resolve) => {
    execFile(WHOAMI, ['/groups'], { windowsHide: true }, (err, stdout) => {
      cachedElevation = !!err || /S-1-16-(12288|16384)\b/.test(stdout);
      resolve(cachedElevation);
    });
  });
}

// Launches a new elevated instance of this same app via UAC (PowerShell's
// Start-Process -Verb RunAs is the standard trick; there's no direct Win32
// "runas" binding available from plain Node/Electron). Resolves true and
// exits the current, unelevated process only once Windows confirms the
// elevated instance actually launched. If the user cancels the UAC prompt
// (or it fails for any other reason), Start-Process throws immediately and
// we resolve false instead -- callers must fall back to something visible
// rather than assuming the relaunch always succeeds.
function relaunchElevated(app) {
  const exePath = process.execPath;
  const appPath = app.isPackaged ? null : app.getAppPath();

  const quoted = (s) => `'${s.replace(/'/g, "''")}'`;
  // Start-Process joins -ArgumentList array elements into a single lpParameters
  // string for ShellExecute without quoting them, so a path containing spaces
  // (like this project's own directory) gets split into multiple argv entries
  // by the child process unless we embed literal double quotes ourselves.
  const command = appPath
    ? `Start-Process -FilePath ${quoted(exePath)} -ArgumentList ${quoted(`"${appPath}"`)} -Verb RunAs`
    : `Start-Process -FilePath ${quoted(exePath)} -Verb RunAs`;

  // The elevated copy starts while this one is still here, and would take
  // itself for a second copy of the app and leave.
  app.releaseSingleInstanceLock();
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', command],
      { windowsHide: true },
      (err) => {
        if (err) {
          app.requestSingleInstanceLock();
          resolve(false);
          return;
        }
        app.exit(0);
        resolve(true);
      }
    );
  });
}

module.exports = { isElevated, relaunchElevated };
