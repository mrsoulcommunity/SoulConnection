'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODULE = require.resolve('../electron/lib/update/paths.cjs');

// updatesDir() remembers its answer, so every case needs a fresh module.
function load() {
  delete require.cache[MODULE];
  return require(MODULE);
}

function fakeApp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-upd-'));
  const dirs = {
    exe: path.join(root, 'Programs', 'Soul Connection', 'Soul Connection.exe'),
    userData: path.join(root, 'userData'),
  };
  fs.mkdirSync(path.dirname(dirs.exe), { recursive: true });
  return { root, dirs, app: { isPackaged: true, getPath: (name) => dirs[name] } };
}

test('an installed build never downloads inside its own program folder', (t) => {
  const saved = process.env.PORTABLE_EXECUTABLE_DIR;
  delete process.env.PORTABLE_EXECUTABLE_DIR;
  const { root, dirs, app } = fakeApp();
  t.after(() => {
    if (saved !== undefined) process.env.PORTABLE_EXECUTABLE_DIR = saved;
    fs.rmSync(root, { recursive: true, force: true });
  });

  // The installer cannot replace a folder it is itself running from.
  const installDir = path.dirname(dirs.exe);
  const file = load().installerPath(app, '9.9.9');
  assert.ok(!file.startsWith(installDir + path.sep), file);
  assert.strictEqual(path.dirname(file), path.join(dirs.userData, 'Updates'));
});

test('a portable build keeps its download beside the exe', (t) => {
  const saved = process.env.PORTABLE_EXECUTABLE_DIR;
  const { root, app } = fakeApp();
  const portableDir = path.join(root, 'portable');
  process.env.PORTABLE_EXECUTABLE_DIR = portableDir;
  t.after(() => {
    if (saved === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR;
    else process.env.PORTABLE_EXECUTABLE_DIR = saved;
    fs.rmSync(root, { recursive: true, force: true });
  });

  assert.strictEqual(load().updatesDir(app), path.join(portableDir, 'Updates'));
});
