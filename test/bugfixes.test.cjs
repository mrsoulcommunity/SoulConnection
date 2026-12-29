'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');

const { parseLink, parseMany, buildLink } = require('../electron/lib/parsers.cjs');
const { sanitizeBackup } = require('../electron/lib/backup.cjs');
const { normalizeDomain, matchRoute, normalizeRule } = require('../electron/lib/routing/rules.cjs');
const { compileRoutingRules } = require('../electron/lib/routing/xrayRouting.cjs');
const { allocatePorts } = require('../electron/vpn/ports.cjs');
const { findFreePort } = require('../electron/lib/freePort.cjs');
const { Tunnel } = require('../electron/vpn/tunnel.cjs');
const { VpnCore } = require('../electron/vpn/core.cjs');
const { ConnectionMachine } = require('../electron/vpn/machine.cjs');
const { ReconnectPolicy } = require('../electron/vpn/reconnect.cjs');
const { createSession } = require('../electron/vpn/session.cjs');
const { HealthMonitor } = require('../electron/lib/health/monitor.cjs');
const { maskFromPrefix } = require('../electron/lib/tunNetwork.cjs');
const { buildXrayConfig } = require('../electron/lib/xrayConfig.cjs');
const { UpdateManager } = require('../electron/lib/update/index.cjs');
const { buildManifest } = require('../electron/lib/update/feed.cjs');
const { Dispatcher } = require('../electron/lib/routing/dispatcher.cjs');
const { TunnelStatusTracker } = require('../electron/vpn/tunnelStatus.cjs');
const { SoulPool } = require('../electron/lib/soulPool.cjs');
const { ShieldTuner } = require('../electron/lib/shield/tuner.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('parsers: mixed-case schemes, unescaped % remarks, SIP002 trailing slash & unencoded userinfo, Trojan colon password, VMess gRPC, IPv6 round-trip', () => {
  // Mixed-case scheme
  const upper = parseMany('VLESS://11111111-2222-3333-4444-555555555555@example.com:443?security=tls#Test');
  assert.equal(upper.length, 1);
  assert.equal(upper[0].protocol, 'vless');

  // Literal '%' in remark does not throw URIError and drop link
  const pct = parseLink('vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls#Speed 100%');
  assert.ok(pct);
  assert.equal(pct.name, 'Speed 100%');

  // SIP002 trailing slash and plain unencoded userinfo
  const ssSlash = parseLink('ss://YWVzLTI1Ni1nY206c2VjcmV0@1.2.3.4:8388/?outline=1#Node');
  assert.ok(ssSlash);
  assert.equal(ssSlash.address, '1.2.3.4');
  assert.equal(ssSlash.port, 8388);
  assert.equal(ssSlash.method, 'aes-256-gcm');
  assert.equal(ssSlash.password, 'secret');

  const ssPlain = parseLink('ss://aes-256-gcm:my:pass@1.2.3.4:8388#Plain');
  assert.ok(ssPlain);
  assert.equal(ssPlain.method, 'aes-256-gcm');
  assert.equal(ssPlain.password, 'my:pass');

  // Trojan password containing ':'
  const tr = parseLink('trojan://user:pass123@example.com:443#TR');
  assert.ok(tr);
  assert.equal(tr.password, 'user:pass123');

  // VMess gRPC preserves serviceName & mode
  const vmessObj = {
    v: '2', ps: 'gRPC', add: 'example.com', port: 443,
    id: '11111111-2222-3333-4444-555555555555', net: 'grpc',
    path: 'my-grpc-svc', type: 'multi', tls: 'tls',
  };
  const vmess = parseLink(`vmess://${Buffer.from(JSON.stringify(vmessObj)).toString('base64')}`);
  assert.equal(vmess.serviceName, 'my-grpc-svc');
  assert.equal(vmess.mode, 'multi');
  const rebuiltVmess = parseLink(buildLink(vmess));
  assert.equal(rebuiltVmess.serviceName, 'my-grpc-svc');
  assert.equal(rebuiltVmess.mode, 'multi');

  // IPv6 round-trip through buildLink -> parseLink
  const v6 = parseLink('vless://11111111-2222-3333-4444-555555555555@[2001:db8::1]:443?security=tls#V6');
  assert.equal(v6.address, '2001:db8::1');
  const v6Rebuilt = parseLink(buildLink(v6));
  assert.ok(v6Rebuilt);
  assert.equal(v6Rebuilt.address, '2001:db8::1');
});

test('backup preserves subscription usage fields produced by parseSubscriptionUserinfo', () => {
  const { subscriptions } = sanitizeBackup({
    profiles: [],
    subscriptions: [{
      id: 's1', url: 'https://example.com/sub',
      usage: { uploadBytes: 100, downloadBytes: 200, totalBytes: 1000, expireAt: 9999999 },
    }],
  });
  assert.deepEqual(subscriptions[0].usage, {
    uploadBytes: 100, downloadBytes: 200, totalBytes: 1000, expireAt: 9999999,
  });
});

test('routing: normalizeDomain strips [::1]:port and xrayRouting matches rules.cjs specificity and IP rules', () => {
  assert.deepEqual(normalizeDomain('[::1]:443'), { kind: 'exact', value: '::1' });

  const rules = [
    normalizeRule({ domain: '*.example.com', route: 'direct' }),
    normalizeRule({ domain: '*.api.example.com', route: 'proxy' }),
    normalizeRule({ domain: '*.local', route: 'proxy' }),
    normalizeRule({ domain: 'nas.local', route: 'proxy' }),
    normalizeRule({ domain: '192.168.1.50', route: 'proxy' }),
  ];

  // Confirm rules.cjs expectations
  assert.equal(matchRoute({ exe: null, host: 'v1.api.example.com' }, rules, { mode: 'smart', lanDirect: true }).route, 'proxy');
  assert.equal(matchRoute({ exe: null, host: 'app.local' }, rules, { mode: 'smart', lanDirect: true }).route, 'direct');
  assert.equal(matchRoute({ exe: null, host: 'nas.local' }, rules, { mode: 'smart', lanDirect: true }).route, 'proxy');
  assert.equal(matchRoute({ exe: null, host: '192.168.1.50' }, rules, { mode: 'smart', lanDirect: true }).route, 'proxy');

  const compiled = compileRoutingRules({ mode: 'smart', lanDirect: true, rules });
  const lanIdx = compiled.findIndex((r) => Array.isArray(r.ip) && r.ip.includes('geoip:private'));
  const exactNasIdx = compiled.findIndex((r) => Array.isArray(r.domain) && r.domain.includes('full:nas.local'));
  const exactIpIdx = compiled.findIndex((r) => Array.isArray(r.ip) && r.ip.includes('192.168.1.50'));
  const wildLocalIdx = compiled.findIndex((r) => Array.isArray(r.domain) && r.domain.includes('domain:local') && r.outboundTag === 'proxy');
  const apiIdx = compiled.findIndex((r) => Array.isArray(r.domain) && r.domain.includes('domain:api.example.com'));
  const exampleIdx = compiled.findIndex((r) => Array.isArray(r.domain) && r.domain.includes('domain:example.com'));

  assert.ok(exactNasIdx >= 0 && exactNasIdx < lanIdx, 'exact local override precedes LAN rule');
  assert.ok(exactIpIdx >= 0 && exactIpIdx < lanIdx, 'exact IP rule emits under ip[] before LAN rule');
  assert.ok(wildLocalIdx > lanIdx, 'wildcard local rule stays behind LAN rule');
  assert.ok(apiIdx >= 0 && apiIdx < exampleIdx, 'deeper wildcard precedes shallower wildcard regardless of route');
});

test('xrayConfig trims ALPN values and routes TUN DNS bootstrap UDP:53 direct', () => {
  const cfg = buildXrayConfig({
    id: 'p1', protocol: 'vless', address: 'vpn.example.com', port: 443,
    uuid: '11111111-2222-3333-4444-555555555555', security: 'tls', alpn: ' h2 , http/1.1 ',
  }, { mode: 'tun', dnsServers: ['9.9.9.9'] });

  assert.deepEqual(cfg.outbounds[0].streamSettings.tlsSettings.alpn, ['h2', 'http/1.1']);
  const tunHijackIdx = cfg.routing.rules.findIndex((r) => Array.isArray(r.inboundTag) && r.inboundTag.includes('tun-in'));
  const bootstrapIdx = cfg.routing.rules.findIndex((r) => Array.isArray(r.ip) && r.ip.includes('9.9.9.9') && r.port === 53 && r.outboundTag === 'direct');
  assert.ok(bootstrapIdx > tunHijackIdx, 'DNS bootstrap rule follows tun-in hijack');
});

test('ports & tunNetwork: port 65535 overflow does not throw ERR_SOCKET_BAD_PORT and maskFromPrefix(0) is 0.0.0.0', async () => {
  assert.equal(maskFromPrefix(0), '0.0.0.0');
  assert.equal(maskFromPrefix(24), '255.255.255.0');

  const ports = await allocatePorts({
    settings: { socksPort: 65535, httpPort: 65534 },
    findFreePort: async (pref) => {
      if (pref > 65535) throw new RangeError('bad port');
      return pref === 0 ? 40001 : pref;
    },
  });
  assert.equal(ports.socksPort, 65535);
  assert.equal(ports.httpPort, 65534);
  assert.ok(ports.apiPort >= 1 && ports.apiPort <= 65535);

  const p = await findFreePort(70000);
  assert.ok(p >= 1 && p <= 65535);
});

test('Tunnel.open rejects if xray exited during setup steps after xray.start()', async () => {
  const xray = new EventEmitter();
  xray.start = async () => {};
  xray.stop = async () => {};
  const tunNetwork = {
    apply: async () => { xray.emit('exit', 1); return {}; },
    currentDefaultRoute: async () => null,
    teardown: async () => {},
  };
  const dispatcherHost = { start: async () => {}, stop: async () => {} };
  const tunnel = new Tunnel({
    xray, tunNetwork, dispatcherHost,
    buildConfig: () => ({}),
    tunConfig: { name: 'tun', address: '10.90.90.2', prefixLength: 24, gateway: '10.90.90.1', dnsServers: ['1.1.1.1'] },
  });

  await assert.rejects(
    () => tunnel.open({
      profile: { id: 'p1', name: 'T', address: 'a.com', port: 443 },
      mode: 'tun',
      settings: {},
      ports: { socksPort: 10808, httpPort: 10809, apiPort: 10810 },
      routing: { useDispatcher: false, rules: [], fallbackRules: [] },
    }),
    /Xray/
  );
  assert.equal(tunnel.active, null);
});

test('VpnCore: auto-reconnect retries through multiple failed _open() attempts without needing extra drop events', async () => {
  const profiles = [{ id: 'a', name: 'Alpha', address: 'a.example', port: 443 }];
  const state = { profiles, activeProfileId: null, connectionMode: 'proxy' };
  const store = { get: (k, d) => (k in state ? state[k] : d), set: (k, v) => { state[k] = v; } };

  const tunnel = new EventEmitter();
  tunnel.active = null;
  let openCalls = 0;
  tunnel.open = async ({ profile, mode }) => {
    openCalls++;
    if (openCalls <= 2) throw new Error('network down'); // initial open succeeds; retries 1 & 2 fail; retry 3 succeeds
    tunnel.active = createSession({ profileId: profile.id, profileName: profile.name, mode, ports: { socksPort: 1080, httpPort: 1081, apiPort: 1082, probeHttpPort: 1081 } });
    return tunnel.active;
  };
  // Initial connect succeeds, then fails twice on reconnect, then succeeds on 3rd attempt:
  let initial = true;
  const origOpen = tunnel.open;
  tunnel.open = async (args) => {
    if (initial) {
      initial = false;
      tunnel.active = createSession({ profileId: args.profile.id, profileName: args.profile.name, mode: args.mode, ports: { socksPort: 1080, httpPort: 1081, apiPort: 1082, probeHttpPort: 1081 } });
      return tunnel.active;
    }
    return origOpen(args);
  };
  tunnel.close = async () => { tunnel.active = null; };
  tunnel.cleanupAfterDrop = async () => {};

  const noop = () => ({ attach() {}, detach() {}, takeTraffic: () => ({ uplink: 0, downlink: 0 }), refreshBaseline() {} });
  const core = new VpnCore({
    machine: new ConnectionMachine(),
    tunnel,
    telemetry: noop(),
    tunnelStatus: noop(),
    killSwitch: { blocking: false, onConnected: async () => {}, onSessionEnded: async () => {}, syncAtStartup: async () => {} },
    systemProxy: { reconcile: async () => ({}), status: () => ({}), stop() {}, withdrawForShutdown: async () => {} },
    health: Object.assign(new EventEmitter(), { startActive() {}, startBackup() {}, stopBackup() {}, stop() {}, activeHealth: () => ({}), backupSnapshot: () => [] }),
    failover: Object.assign(new EventEmitter(), { resetSession() {}, snapshot: () => ({}), noteSwitchResult: () => ({}) }),
    reconnectPolicy: new ReconnectPolicy({ maxAttempts: 4, baseDelayMs: 10 }),
    dispatcherHost: { active: false, stats: null, neededFor: () => false },
    store,
    getSettings: () => ({ autoReconnect: true, failoverEnabled: false, backupMonitoring: false }),
    findProfile: (id) => profiles.find((p) => p.id === id),
    getRoutingPolicy: () => ({ mode: 'proxy', lanDirect: true, rules: [] }),
    findFreePort: async (p) => p,
    proxyPing: async () => 20,
    testLocalProxy: async () => ({ ok: true }),
  });

  await core.connect('a');
  tunnel.emit('dropped', tunnel.active);
  tunnel.active = null;
  await sleep(140);

  assert.equal(openCalls, 3);
  assert.equal(core.state, 'connected');
});

test('HealthMonitor: stopBackup() aborted probes are not recorded as 100% packet loss', async () => {
  const monitor = new HealthMonitor({
    probeActive: async () => 20,
    probeTcp: async (_p, { signal }) => {
      await sleep(20);
      if (signal.aborted) throw new Error('aborted');
      return { avg: 50, loss: 0 };
    },
    probeTunnel: async () => ({ avg: 50, jitter: 5, loss: 0 }),
  });

  monitor.startBackup({ getCandidates: () => [{ id: 'a', name: 'A', address: 'a.com', port: 443 }] });
  const sweep = monitor._sweepTcp();
  monitor.stopBackup();
  await sweep;
  assert.equal(monitor.results.size, 0);
  monitor.stop();
});

test('UpdateManager: download({ install: false }) does not auto-arm install when autoUpdateMode is auto', async () => {
  const um = new UpdateManager();
  um.getMode = () => 'auto';
  um.state.canInstall = true;
  um.check = async ({ skipAutoDownload } = {}) => {
    um.manifest = { version: '2.0.0', url: 'https://example.com/setup.exe', size: 100 };
    assert.equal(skipAutoDownload, true);
    return um.getState();
  };
  // Stub _download via Download replacement? Easier: verify check({ skipAutoDownload: true }) was called and _installWhenReady stayed false.
  um._downloading = true; // short-circuit actual network after check()
  await um.download({ install: false });
  assert.equal(um._installWhenReady, false);
});

test('update feed: buildManifest handles invalid percent-encoding in assetName', () => {
  const m = buildManifest({
    version: '1.5.0',
    files: [{ url: 'SoulConnection-Setup-100%.exe', sha512: 'abc', size: 123 }],
  });
  assert.equal(m.version, '1.5.0');
  assert.equal(m.assetName, 'SoulConnection-Setup-100%.exe');
});

test('TunnelStatusTracker: attach(null) does not trigger refreshBaseline and session-keyed inFlight allows new session', async () => {
  let lookups = 0;
  let releaseFirst;
  const firstGate = new Promise((r) => { releaseFirst = r; });

  const tracker = new TunnelStatusTracker({
    lookupPublicIp: async ({ proxy }) => {
      lookups += 1;
      if (proxy && lookups === 1) await firstGate;
      return { ip: proxy ? '1.1.1.1' : '9.9.9.9', family: 4, country: 'DE', countryCode: 'DE' };
    },
    getSettings: () => ({ httpHost: '127.0.0.1' }),
    getServerAddress: () => 'server.example',
    emit: () => {},
  });

  const s1 = createSession({ profileId: 'p1', ports: { probeHttpPort: 10809, httpPort: 10809 } });
  const s2 = createSession({ profileId: 'p2', ports: { probeHttpPort: 10810, httpPort: 10810 } });

  try {
    tracker.attach(s1);
    await sleep(10); // s1 probe is pending in firstGate
    tracker.attach(null);
    const lookupsOnDetach = lookups;
    assert.equal(lookupsOnDetach, 1); // no baseline lookup fired by attach(null)

    tracker.attach(s2);
    await sleep(15);
    assert.equal(lookups, 2); // s2 started its own probe without being blocked by s1's inFlight
    assert.equal(tracker.snapshot().ip, '1.1.1.1');
  } finally {
    tracker.attach(null);
    releaseFirst();
    await firstGate;
  }
});

test('SoulPool: selectBest cancels background _probeAll when reused winner succeeds', async () => {
  let probeSignalAborted = false;
  const pool = new SoulPool({
    store: { get: (k, f) => (k === 'soulProfiles' ? [{ id: 'w1', address: '1.1.1.1', port: 443, link: 'vless://x' }] : k === 'soulProfilesFetchedAt' ? Date.now() : f), set() {} },
  });
  pool.refresh = async () => [{ id: 'w1', address: '1.1.1.1', port: 443, link: 'vless://x' }];
  pool._verifyLastWinner = async () => {
    await sleep(10);
    return { profile: { id: 'w1', address: '1.1.1.1', port: 443 }, metrics: { avg: 20 } };
  };
  pool._probeAll = async (_profiles, { signal }) => {
    signal.addEventListener('abort', () => { probeSignalAborted = true; });
    await sleep(60);
    return [];
  };

  const res = await pool.selectBest({});
  assert.equal(res.profile.id, 'w1');
  assert.equal(probeSignalAborted, true);
});

test('ShieldTuner: aborted tune returns cancelled instead of clean-network', async () => {
  const ctl = new AbortController();
  const tuner = new ShieldTuner({ xrayBin: 'xray', xrayAssetDir: '.', workRoot: '.' });
  tuner._measure = async (profile, key) => {
    ctl.abort();
    return { key, ok: true, score: 90, latency: 40, loss: 0, samples: [40] };
  };
  const res = await tuner.tune({ id: 'p1', protocol: 'vless' }, { signal: ctl.signal });
  assert.equal(res.reason, 'cancelled');
});

test('Dispatcher: block rule drops HTTP CONNECT IPv6 without port and SOCKS5 ::1 without error', async () => {
  const net = require('net');
  const seen = [];
  const d = new Dispatcher({
    resolveRoute: ({ host, port }) => {
      seen.push({ host, port });
      return 'block';
    },
    lookupExe: async () => null,
    targets: { proxy: { socksPort: 1, httpPort: 2 }, direct: { socksPort: 3, httpPort: 4 } },
  });
  await d.start({ socksHost: '127.0.0.1', socksPort: 0, httpHost: '127.0.0.1', httpPort: 0 });
  try {
    const socksPort = d.servers[0].address().port;
    const httpPort = d.servers[1].address().port;

    await new Promise((resolve) => {
      const c = net.connect(httpPort, '127.0.0.1', () => c.write('CONNECT [::1] HTTP/1.1\r\nHost: [::1]\r\n\r\n'));
      c.on('close', resolve);
      c.on('error', resolve);
    });

    await new Promise((resolve) => {
      const c = net.connect(socksPort, '127.0.0.1', () => c.write(Buffer.from([0x05, 0x01, 0x00])));
      let step = 0;
      c.on('data', () => {
        if (step++ === 0) {
          // CONNECT ATYP=0x04 ::1 port 443
          c.write(Buffer.from([0x05, 0x01, 0x00, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0x01, 0xbb]));
        } else {
          c.end();
        }
      });
      c.on('close', resolve);
      c.on('error', resolve);
    });

    assert.deepEqual(seen, [
      { host: '::1', port: 443 },
      { host: '::1', port: 443 },
    ]);
  } finally {
    await d.stop();
  }
});
