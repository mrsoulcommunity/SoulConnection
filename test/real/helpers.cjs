'use strict';
// What the two real runs share: the CI-only guard, a tally, and asking Windows
// and the internet from another process than the one under test.
if (!process.env.GITHUB_ACTIONS) {
  console.error('This changes routes, DNS, proxy and firewall. CI only.');
  process.exit(2);
}

const { execFile } = require('child_process');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (file, args, opts = {}) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 60000, ...opts }, (err, out, serr) => (
    resolve({ ok: !err, code: err ? err.code : 0, out: String(out).trim(), err: String(serr).trim() })));
});
const ps = async (script) => (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])).out;
const until = async (test, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await test()) return true; await sleep(250); }
  return false;
};

let failed = 0;
const check = (ok, what, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail !== '' ? `  [${detail}]` : ''}`);
};
const note = (what, value) => console.log(`NOTE  ${what}: ${value}`);
const section = (name) => console.log(`\n== ${name}`);
const finish = () => {
  console.log(`\n${failed ? `${failed} FAILED` : 'all passed'}`);
  process.exit(failed ? 1 : 0);
};

const CURL = path.join(process.env.SystemRoot, 'System32', 'curl.exe');
async function curl(...args) {
  const t = Date.now();
  const r = await run(CURL, ['-s', '--noproxy', '*', '--max-time', '15', ...args]);
  return { ok: r.ok, ms: Date.now() - t, text: r.ok ? r.out.replace(/\s+/g, ' ').slice(0, 60) : `curl exit ${r.code}` };
}

const INET = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'";
const tunRoutes = () => ps("(Get-NetRoute -EA 0 | ? { $_.InterfaceAlias -like 'soulconnection*' -or $_.NextHop -eq '10.90.90.1' } | % { $_.DestinationPrefix }) -join ' '");
const proxyState = () => ps(`$p=Get-ItemProperty ${INET}; "$($p.ProxyEnable)|$($p.ProxyServer)|$($p.AutoConfigURL)"`);

module.exports = { sleep, run, ps, until, check, note, section, finish, curl, INET, tunRoutes, proxyState };
