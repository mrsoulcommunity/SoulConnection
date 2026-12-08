'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Where a downloaded update lives.
//
// The folder is called "Updates" and the file in it is something the user is
// explicitly allowed to keep and run by hand: if auto-install is off -- or they
// cancel it -- the installer is simply still there, named after its version,
// ready to double-click (the update panel opens the folder).
//
// It must NEVER be inside the installed program folder. It used to be, and no
// update could ever succeed: the installer's first step is to run the old
// uninstaller, which moves every file out of that folder and aborts if any one
// of them is busy -- and the installer, still running from there, always is.
// The user saw "Failed to uninstall old application files ... : 2" and stayed
// on the old version. So an installed build downloads to userData, which no
// install or uninstall touches. scripts/installer.nsh covers the copies already
// in the field, which still download to the old place.
//
// A portable build keeps everything beside its exe (same rule main.cjs uses for
// userData). It has no installer step, so the problem above cannot arise.
// ---------------------------------------------------------------------------

const FOLDER_NAME = 'Updates';
const INSTALLER_PREFIX = 'SoulConnection-Setup-';
const PART_SUFFIX = '.part';
const BLOCKMAP_SUFFIX = '.blockmap';
const STALE_PART_MS = 7 * 24 * 3600 * 1000;

const README = [
  'Soul Connection — پوشه‌ی به‌روزرسانی',
  '',
  'فایل نصب نسخه‌ی جدید اینجا دانلود می‌شود.',
  'اگر نصب خودکار را لغو کنید، همین فایل باقی می‌ماند و هر وقت خواستید',
  'می‌توانید روی آن دو بار کلیک کنید تا نسخه‌ی جدید نصب شود. تنظیمات،',
  'سرورها و ساب‌اسکریپشن‌های شما دست‌نخورده باقی می‌مانند.',
  '',
  'فایل‌های با پسوند .part دانلودهای نیمه‌تمام هستند و خودکار پاک می‌شوند.',
  '',
  '---',
  '',
  'This folder holds the downloaded installer for the next version.',
  'If you cancel the automatic install, the file stays here — run it',
  'whenever you like. Your servers and settings are preserved.',
  '',
].join('\r\n');

function canWrite(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.w${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// userData is also the fallback for a portable exe sitting somewhere read-only:
// downloads keep working there, just out of the way.
function candidates(app) {
  const list = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    list.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, FOLDER_NAME));
  }
  list.push(path.join(app.getPath('userData'), FOLDER_NAME));
  return list;
}

let resolved = null;

function updatesDir(app) {
  if (resolved) return resolved;
  const list = candidates(app);
  resolved = list.find(canWrite) || list[list.length - 1];
  try {
    fs.mkdirSync(resolved, { recursive: true });
    const readme = path.join(resolved, 'README.txt');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, README, 'utf8');
  } catch { /* the folder is still usable for reads; a write will report the real error */ }
  return resolved;
}

function installerName(version) {
  return `${INSTALLER_PREFIX}${version}.exe`;
}

function installerPath(app, version) {
  return path.join(updatesDir(app), installerName(version));
}

function blockmapPath(app, version) {
  return `${installerPath(app, version)}${BLOCKMAP_SUFFIX}`;
}

function isOurArtifact(name) {
  return name.startsWith(INSTALLER_PREFIX) && (
    name.endsWith('.exe')
    || name.endsWith(`.exe${PART_SUFFIX}`)
    || name.endsWith(`.exe${BLOCKMAP_SUFFIX}`)
  );
}

// Housekeeping, so the folder never grows without bound: once a version is
// downloaded, every older installer we put there is redundant -- EXCEPT the
// currently running version, which we keep as the delta base for the next
// release so updates only fetch changed blocks instead of 180 MB from scratch.
function prune(app, keepVersion, alsoKeepVersion = null) {
  const dir = updatesDir(app);
  const keepSet = new Set();
  for (const v of [keepVersion, alsoKeepVersion]) {
    if (!v) continue;
    const base = installerName(v);
    keepSet.add(base);
    keepSet.add(`${base}${PART_SUFFIX}`);
    keepSet.add(`${base}${BLOCKMAP_SUFFIX}`);
  }
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }

  for (const name of entries) {
    if (!isOurArtifact(name)) continue;
    if (keepSet.has(name)) continue;
    const full = path.join(dir, name);
    try {
      // An abandoned .part is kept for a while: the user may simply have quit
      // mid-download, and resuming beats re-fetching 90 MB.
      if (name.endsWith(PART_SUFFIX) && !keepVersion) {
        const age = Date.now() - fs.statSync(full).mtimeMs;
        if (age < STALE_PART_MS) continue;
      }
      fs.unlinkSync(full);
    } catch { /* locked by a scanner; it will be retried on the next prune */ }
  }
}

function existingInstaller(app, version) {
  const file = installerPath(app, version);
  try {
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size > 0) return { path: file, size: stat.size };
  } catch { /* not downloaded yet */ }
  return null;
}

module.exports = { updatesDir, installerName, installerPath, blockmapPath, prune, existingInstaller, FOLDER_NAME };
