'use strict';
// The backup side of health monitoring schedules work minutes into the future
// and spawns real xray processes to do it. What these tests pin is that none
// of that survives the session it belongs to -- a sweep that runs after the
// user has disconnected is not a wasted timer, it is xray processes and
// network traffic appearing on a machine that is supposed to be idle.
const test = require('node:test');
const assert = require('node:assert');
const { HealthMonitor } = require('../electron/lib/health/monitor.cjs');

const profiles = [
  { id: 'a', name: 'A', address: 'a.example.com', port: 443 },
  { id: 'b', name: 'B', address: 'b.example.com', port: 443 },
];

function makeMonitor() {
  const calls = [];
  const monitor = new HealthMonitor({
    probeActive: async () => { calls.push('active'); return 42; },
    probeTcp: async (p) => { calls.push(`tcp:${p.id}`); return { avg: 50, loss: 0 }; },
    probeTunnel: async (p) => { calls.push(`tunnel:${p.id}`); return { avg: 60, jitter: 5, loss: 0, bootMs: 100 }; },
  });
  return { monitor, calls };
}

const settle = () => new Promise((r) => setImmediate(r));

test('stopBackup cancels the kick-off sweeps, not just the intervals', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { monitor, calls } = makeMonitor();
  monitor.startBackup({ getCandidates: () => profiles });

  // Disconnect well before either staggered kick-off is due.
  monitor.stopBackup();

  // Run past both of them (TCP at 3s, tunnel at 25s).
  t.mock.timers.tick(30000);
  await settle();
  await settle();

  assert.deepEqual(calls, [], 'a stopped monitor probed anyway');
  monitor.stop();
});

test('a restart does not leave the previous run\'s kick-offs pending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { monitor, calls } = makeMonitor();
  monitor.startBackup({ getCandidates: () => profiles });
  t.mock.timers.tick(1000);
  // Reconnect inside the stagger window: startBackup() stops the previous run
  // first, so only ONE set of kick-offs may remain.
  monitor.startBackup({ getCandidates: () => profiles });
  t.mock.timers.tick(4000);
  await settle();
  await settle();

  const tcpCalls = calls.filter((c) => c.startsWith('tcp:'));
  assert.deepEqual(
    tcpCalls, ['tcp:a', 'tcp:b'],
    `each candidate should be probed once per sweep, got ${JSON.stringify(tcpCalls)}`
  );
  monitor.stop();
});

test('the kick-off sweeps do run when the monitor is left alone', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { monitor, calls } = makeMonitor();
  monitor.startBackup({ getCandidates: () => profiles });
  t.mock.timers.tick(4000);
  await settle();
  await settle();
  assert.ok(calls.includes('tcp:a'), 'the TCP kick-off never fired');
  monitor.stop();
});

test('a sweep reached with no live run refuses to probe', async () => {
  // The guard that made the abort signal meaningful again: without a live
  // AbortController there is no way to stop a sweep once it starts, so it must
  // not start at all.
  const { monitor, calls } = makeMonitor();
  monitor.getCandidates = () => profiles;
  await monitor._sweepTcp();
  await monitor._sweepTunnel();
  assert.deepEqual(calls, []);
});

test('stopActive clears the rolling window so a new session starts clean', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { monitor } = makeMonitor();
  monitor.startActive({ intervalMs: 1000 });
  t.mock.timers.tick(3000);
  await settle();
  await settle();
  assert.ok(monitor.activeHealth().total > 0, 'expected samples to accumulate');
  monitor.stopActive();
  assert.equal(monitor.activeHealth().total, 0);
  assert.equal(monitor.activeHealth().consecutiveFails, 0);
  monitor.stop();
});

test('candidates that disappear are pruned rather than kept forever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { monitor } = makeMonitor();
  let candidates = profiles;
  monitor.startBackup({ getCandidates: () => candidates });
  t.mock.timers.tick(4000);
  await settle();
  await settle();
  assert.equal(monitor.results.size, 2);

  // A subscription refresh drops one of them.
  candidates = [profiles[0]];
  t.mock.timers.tick(30000);
  await settle();
  await settle();
  assert.deepEqual([...monitor.results.keys()], ['a']);
  monitor.stop();
});
