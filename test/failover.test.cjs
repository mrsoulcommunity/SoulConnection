'use strict';
// What these tests pin is WHO gets overruled. Automatic failover exists to
// rescue a connection that has stopped working; it must not also be able to
// quietly replace the server the user just picked with one it likes better.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { FailoverController } = require('../electron/lib/health/failover.cjs');

const GOOD = { id: 'good', name: 'Good' };

function makeFailover({ mode = 'fast' } = {}) {
  const monitor = Object.assign(new EventEmitter(), {
    best: () => ({ profile: GOOD, score: 95, measured: 'tunnel' }),
  });
  const failover = new FailoverController({
    monitor,
    getConfig: () => ({ enabled: true, mode }),
    getCurrentId: () => 'live',
  });
  const switches = [];
  failover.on('switch', (e) => switches.push(e));
  return { monitor, failover, switches };
}

// Enough consecutive bad snapshots to pass any mode's streak requirement.
const feed = (monitor, health, times = 8) => {
  for (let i = 0; i < times; i++) monitor.emit('active', health);
};

const DEAD = { consecutiveFails: 4, loss: 100, latency: null, jitter: null, score: 0, total: 4 };
const SLOW = { consecutiveFails: 0, loss: 0, latency: 2400, jitter: 30, score: 20, total: 8 };

test('an app-chosen server that gets slow is replaced by a better one', () => {
  const { monitor, failover, switches } = makeFailover();
  failover.resetSession({ manual: false });
  feed(monitor, SLOW);
  assert.strictEqual(switches.length, 1);
  assert.strictEqual(switches[0].candidate.id, 'good');
});

test('a server the user picked by hand is NOT replaced for being slow', () => {
  const { monitor, failover, switches } = makeFailover();
  failover.resetSession({ manual: true });
  feed(monitor, SLOW);
  assert.strictEqual(switches.length, 0, 'degradation alone must not override a manual choice');
  assert.strictEqual(failover.snapshot().badStreak, 0);
});

test('a manual server that stops answering altogether is still rescued', () => {
  const { monitor, failover, switches } = makeFailover();
  failover.resetSession({ manual: true });
  feed(monitor, DEAD);
  assert.strictEqual(switches.length, 1);
  assert.strictEqual(switches[0].reason, 'lost');
});

test('the next session starts from the new session\'s own origin', () => {
  const { monitor, failover, switches } = makeFailover();
  failover.resetSession({ manual: true });
  feed(monitor, SLOW);
  assert.strictEqual(switches.length, 0);

  // The user then lets the app choose: slow is fair game again.
  failover.resetSession({ manual: false });
  feed(monitor, SLOW);
  assert.strictEqual(switches.length, 1);
});
