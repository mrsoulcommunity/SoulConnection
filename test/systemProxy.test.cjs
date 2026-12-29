'use strict';
// Whose proxy is it, and what goes back when ours comes off -- against a fake
// Windows, so nothing here touches this machine's registry.
const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const { SystemProxyController } = require('../electron/lib/systemProxyController.cjs');
const { parseHostPort } = require('../electron/lib/systemProxy.cjs');

const OFF = { enabled: false, server: '', bypass: '', pac: null, readable: true };

function make(windowsState = {}, stored = {}) {
  const reg = { ...OFF, ...windowsState };
  const state = { systemProxyDesired: true, ...stored };
  const windows = {
    read: async () => ({ ...reg, ...parseHostPort(reg.server) }),
    apply: async (host, port, bypass) => {
      Object.assign(reg, { enabled: true, server: `http=${host}:${port};https=${host}:${port}`, bypass, pac: null });
      return windows.read();
    },
    clear: async ({ restore }) => {
      const r = restore || {};
      Object.assign(reg, { enabled: !!r.enabled, server: r.server || '' }, r.pac && { pac: r.pac });
      return windows.read();
    },
  };
  const tunnel = { connected: false };
  const controller = new SystemProxyController({
    store: { get: (k, d) => (k in state ? state[k] : d), set: (k, v) => { state[k] = v; } },
    getSettings: () => ({ socksPort: 10808, httpPort: 10809, customBypass: '' }),
    getTunnel: () => tunnel,
    onChange: () => {},
    windows,
  });
  return {
    reg, state, controller,
    sync: async (up, reason = 'drift') => {
      Object.assign(tunnel, up ? { connected: true, host: '127.0.0.1', port: 10809 } : { connected: false, port: undefined });
      await controller.reconcile({ reason });
      controller.stop();
    },
  };
}

test('another VPN app\'s proxy is left alone while we are idle, on our default ports too', async () => {
  for (const port of [10808, 10809]) {
    const p = make({ enabled: true, server: `127.0.0.1:${port}` }, { systemProxyApplied: null });
    await p.sync(false);
    assert.equal(p.reg.enabled, true, String(port));
    assert.equal(p.controller.status().foreign, true);
  }
});

test('our own leftover is taken off after a crash, also one written by an older version', async () => {
  for (const stored of [{ systemProxyApplied: 10811 }, { systemProxyKnownPorts: [10811] }]) {
    const p = make({ enabled: true, server: 'http=127.0.0.1:10811;https=127.0.0.1:10811' }, stored);
    await p.sync(false, 'startup');
    assert.equal(p.reg.enabled, false);
    assert.equal(p.state.systemProxyApplied, null);
  }
});

test('a PAC script comes back after a disconnect', async () => {
  const p = make({ pac: 'http://proxy.example/x.pac' });
  await p.sync(true);
  assert.equal(p.reg.pac, null, 'with it set, Windows would ignore our proxy');
  await p.sync(false);
  assert.deepEqual([p.reg.pac, p.reg.enabled], ['http://proxy.example/x.pac', false]);
});

test('the user\'s own proxy comes back, but not at a port nobody listens on any more', async () => {
  const other = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const server = `127.0.0.1:${other.address().port}`;
  const p = make({ enabled: true, server });
  await p.sync(true);
  await p.sync(false);
  assert.deepEqual([p.reg.enabled, p.reg.server], [true, server]);

  await p.sync(true);
  await new Promise((r) => other.close(r));
  await p.sync(false);
  assert.deepEqual([p.reg.enabled, p.reg.server], [false, '']);
});

test('settings we still hold are given back after Windows switched ours off at sign-in', async () => {
  const p = make({ enabled: true, server: 'proxy.example:3128' });
  await p.sync(true);
  p.reg.enabled = false; // what the RunOnce entry does
  await p.sync(false, 'startup');
  assert.deepEqual([p.reg.enabled, p.reg.server], [true, 'proxy.example:3128']);
});
