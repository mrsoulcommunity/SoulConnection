'use strict';
// "Am I running as administrator?" must not depend on anything a machine can
// have broken: it used to need `net` on the PATH and the Server service.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('the answer is the same with an empty PATH', () => {
  const ask = (env) => execFileSync(process.execPath, ['-e',
    `require(${JSON.stringify(path.join(__dirname, '../electron/lib/elevation.cjs'))}).isElevated().then((v) => console.log(v))`,
  ], { env, encoding: 'utf8' }).trim();
  // fsutil refuses anyone who is not an administrator, by another route.
  let admin = true;
  try { execFileSync('fsutil', ['dirty', 'query', process.env.SystemDrive || 'C:'], { stdio: 'ignore' }); } catch { admin = false; }
  assert.equal(ask(process.env), String(admin));
  assert.equal(ask({ SystemRoot: process.env.SystemRoot, PATH: '' }), String(admin));
});
