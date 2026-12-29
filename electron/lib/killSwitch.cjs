'use strict';
const { execFile } = require('child_process');

// In Windows Firewall a block rule beats every allow rule, however specific
// the allow rule is: measured on a real machine, xray gets nothing out while
// the block is on, and loopback works only because the firewall never filters
// it. So whoever has to reach a server first lifts the block -- see
// killSwitchGuard.cjs and VpnCore.connectVia. The two allow rules are kept for
// a policy that blocks outbound traffic by default, where they do count.
const RULE_BLOCK = 'SoulConnectionKillSwitch-Block';
const RULE_ALLOW_XRAY = 'SoulConnectionKillSwitch-AllowXray';
const RULE_ALLOW_LOOPBACK = 'SoulConnectionKillSwitch-AllowLoopback';
const ALL_RULES = [RULE_BLOCK, RULE_ALLOW_XRAY, RULE_ALLOW_LOOPBACK];

function run(args) {
  return new Promise((resolve, reject) => {
    execFile('netsh.exe', args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

async function deleteRule(name) {
  try {
    await run(['advfirewall', 'firewall', 'delete', 'rule', `name=${name}`]);
  } catch {
    // Rule may simply not exist -- deleting is always best-effort cleanup.
  }
}

async function disable() {
  for (const name of ALL_RULES) await deleteRule(name);
}

// Adds the two allow rules first and the block-all rule last, so that if
// anything throws partway through (most likely: not actually elevated, which
// fails every one of these identically), we abort before the dangerous
// block-all rule ever lands and roll back whatever partial state resulted.
async function enable(xrayBinPath) {
  await disable(); // idempotent: clear any stale rules from a previous run first
  try {
    await run(['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_ALLOW_LOOPBACK}`, 'dir=out', 'action=allow', 'remoteip=127.0.0.1', 'enable=yes', 'profile=any']);
    await run(['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_ALLOW_XRAY}`, 'dir=out', 'action=allow', `program=${xrayBinPath}`, 'enable=yes', 'profile=any']);
    await run(['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_BLOCK}`, 'dir=out', 'action=block', 'enable=yes', 'profile=any']);
  } catch (err) {
    await disable();
    throw err;
  }
}

async function isActive() {
  try {
    const out = await run(['advfirewall', 'firewall', 'show', 'rule', `name=${RULE_BLOCK}`]);
    return !/no rules match/i.test(out);
  } catch {
    return false;
  }
}

module.exports = { enable, disable, isActive };
