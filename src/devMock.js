// Dev-only stub of the preload bridge (window.soul) so the renderer can run
// in a plain browser via `vite` without Electron. Never bundled into the app:
// main.jsx only imports it when import.meta.env.DEV && !window.soul.

// `let`, not `const`: addCustomConfig below must REPLACE this with a new
// array reference (not push() in place) so React's reference-equality check
// on setProfiles() actually sees a change -- mirroring how a real IPC call
// always hands the renderer a freshly-cloned array, never the same object.
let profiles = [
  { id: 'p1', name: 'Tokyo — NTT Premium', address: 'jp1.soulnet.dev', port: 443, protocol: 'vless', network: 'ws', security: 'tls', subId: 's1', totalBytes: 4.2e9, favorite: true, lastUsedAt: Date.now() - 3600e3, link: 'vless://uuid-p1@jp1.soulnet.dev:443?type=ws&security=tls#Tokyo-NTT-Premium' },
  { id: 'p2', name: 'Frankfurt — Hetzner', address: 'de2.soulnet.dev', port: 8443, protocol: 'vmess', network: 'ws', security: 'tls', subId: 's1', totalBytes: 1.1e9, link: 'vmess://eyJhZGQiOiJkZTIuc291bG5ldC5kZXYiLCJwb3J0Ijo4NDQzfQ==' },
  { id: 'p3', name: 'Helsinki — Reality', address: 'fi1.soulnet.dev', port: 443, protocol: 'vless', network: 'tcp', security: 'reality', subId: 's1', totalBytes: 0, link: 'vless://uuid-p3@fi1.soulnet.dev:443?type=tcp&security=reality#Helsinki-Reality' },
  { id: 'p4', name: 'Warsaw — Trojan', address: 'pl3.soulnet.dev', port: 2053, protocol: 'trojan', network: 'grpc', security: 'tls', subId: 's2', totalBytes: 6.4e8, link: 'trojan://pass-p4@pl3.soulnet.dev:2053?type=grpc&security=tls#Warsaw-Trojan' },
  { id: 'p5', name: 'Istanbul — Direct', address: 'tr1.soulnet.dev', port: 443, protocol: 'shadowsocks', network: 'tcp', security: 'none', subId: 's2', totalBytes: 0, link: 'ss://YWVzLTI1Ni1nY206cGFzcw==@tr1.soulnet.dev:443#Istanbul-Direct' },
  { id: 'p6', name: 'خانگی — سرور شخصی', address: '91.108.4.12', port: 8080, protocol: 'vless', network: 'ws', security: 'tls', subId: null, totalBytes: 2.3e10, favorite: true, link: 'vless://uuid-p6@91.108.4.12:8080?type=ws&security=tls#خانگی' },
  { id: 'p7', name: 'US Dallas — Reality', address: 'us4.soulnet.dev', port: 443, protocol: 'vless', network: 'tcp', security: 'reality', subId: 's1', totalBytes: 0, link: 'vless://uuid-p7@us4.soulnet.dev:443?type=tcp&security=reality#US-Dallas-Reality' },
  { id: 'p8', name: 'Amsterdam — WS CDN', address: 'nl1.soulnet.dev', port: 2087, protocol: 'vmess', network: 'ws', security: 'tls', subId: 's1', totalBytes: 3.1e8, link: 'vmess://eyJhZGQiOiJubDEuc291bG5ldC5kZXYiLCJwb3J0IjoyMDg3fQ==' },
  { id: 'p9', name: 'Singapore — Edge', address: 'sg2.soulnet.dev', port: 443, protocol: 'trojan', network: 'ws', security: 'tls', subId: 's2', totalBytes: 0, link: 'trojan://pass-p9@sg2.soulnet.dev:443?type=ws&security=tls#Singapore-Edge' },
];

// Mirrors main.cjs's patchProfile: a new array AND a new object for the row
// that changed, because the cards are React.memo'd on the profile object.
function replaceProfile(id, patch) {
  profiles = profiles.map((p) => (p.id === id ? { ...p, ...patch } : p));
  return profiles;
}

let subscriptions = [
  {
    id: 's1',
    name: 'SoulNet Premium',
    lastUpdated: Date.now() - 42 * 60000,
    url: 'https://sub.soulnet.dev/premium/abc123',
    configCount: 5,
    usage: {
      uploadBytes: 12.4 * 1024 ** 3,
      downloadBytes: 74.2 * 1024 ** 3,
      totalBytes: 150 * 1024 ** 3,
      expireAt: Date.now() + 18 * 86400000,
    },
  },
  {
    id: 's2',
    name: 'SoulTunnel',
    lastUpdated: Date.now() - 26 * 3600000,
    url: 'https://sub.soulnet.dev/free/xyz789',
    configCount: 3,
    usage: {
      uploadBytes: 94.12 * 1024 ** 3,
      downloadBytes: 750 * 1024 ** 3,
      totalBytes: 0,
      expireAt: null,
    },
  },
];

// ---- The list the app is actually used with ----
//
// Nine servers is enough to lay out a sidebar and nothing like what this app
// runs against: a real subscription is hundreds of entries, and the sidebar,
// the Server Finder and the ping sweep all behave differently at that size.
// Without a way to produce one, every performance claim about those screens is
// a guess -- so `?bulk=N` mints N synthetic servers across a third
// subscription. Dev harness only; devMock is never bundled into the app.
//
//     http://localhost:5173/?bulk=800
const BULK_COUNT = (() => {
  try {
    const n = Number(new URLSearchParams(location.search).get('bulk'));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 20000) : 0;
  } catch { return 0; }
})();

if (BULK_COUNT) {
  const CITIES = ['Tokyo', 'Osaka', 'Seoul', 'Singapore', 'Mumbai', 'Dubai', 'Istanbul', 'Warsaw',
    'Frankfurt', 'Amsterdam', 'Paris', 'London', 'Dublin', 'Reykjavik', 'Helsinki', 'Stockholm',
    'Toronto', 'New York', 'Dallas', 'Los Angeles', 'São Paulo', 'Sydney'];
  const PROTOS = ['vless', 'vmess', 'trojan', 'shadowsocks'];
  const NETS = ['tcp', 'ws', 'grpc', 'h2'];
  const SECS = ['tls', 'reality', 'none'];
  subscriptions.push({
    id: 's3',
    name: `فهرست بزرگ (${BULK_COUNT} سرور)`,
    lastUpdated: Date.now() - 5 * 60000,
    url: 'https://sub.soulnet.dev/bulk/perf-harness',
    configCount: BULK_COUNT,
  });
  const bulk = [];
  for (let i = 0; i < BULK_COUNT; i++) {
    const city = CITIES[i % CITIES.length];
    const protocol = PROTOS[i % PROTOS.length];
    const host = `${city.toLowerCase().replace(/[^a-z]/g, '')}${(i % 97) + 1}.bulk.soulnet.dev`;
    bulk.push({
      id: `bulk-${i}`,
      name: `${city} #${Math.floor(i / CITIES.length) + 1} — ${protocol.toUpperCase()}`,
      address: host,
      port: 443 + (i % 5) * 1000,
      protocol,
      network: NETS[i % NETS.length],
      security: SECS[i % SECS.length],
      subId: 's3',
      totalBytes: i % 4 === 0 ? (i % 900) * 1e6 : 0,
      favorite: i % 53 === 0,
      link: `${protocol}://bulk-${i}@${host}:443#${encodeURIComponent(city)}`,
    });
  }
  profiles = profiles.concat(bulk);
}

const DEFAULT_SETTINGS = {
  launchOnStartup: false,
  runLocalProxyOnStartup: false,
  startMinimized: false,
  restorePreviousSession: false,
  sortByPingAfterTest: true,
  minimizeToTray: true,
  autoReconnect: true,
  reconnectAttempts: 5,
  reconnectDelayMs: 2000,
  killSwitchEnabled: false,
  subAutoUpdateInterval: 0,
  reduceMotion: false,
  notifications: true,
  notifyConnection: true,
  notifyFailover: true,
  notifyUpdates: true,
  autoUpdateMode: 'auto',
  shieldMode: 'auto',
  xrayLogLevel: 'warning',
  socksPort: 10808,
  httpPort: 10809,
  socksHost: '127.0.0.1',
  socksUsername: '',
  socksPassword: '',
  httpHost: '127.0.0.1',
  httpUsername: '',
  httpPassword: '',
  customBypass: '',
  tunDns: '1.1.1.1, 8.8.8.8',
  routingMode: 'smart',
  lanDirect: true,
  sessionHistoryEnabled: true,
  autoSelectBestServer: false,
  failoverEnabled: true,
  failoverMode: 'balanced',
  backupMonitoring: true,
};

// Mirrors electron/lib/routing/rules.cjs closely enough for the UI to behave
// realistically in the browser -- the real normalization (and the matching it
// feeds) lives in the main process and is never bundled here.
function mockNormalizeRule(input, existing) {
  const raw = String(input.exe || '').trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
  const base = raw.slice(raw.lastIndexOf('/') + 1).toLowerCase();
  const exe = base ? (/\.[a-z0-9]{1,8}$/.test(base) ? base : `${base}.exe`) : '';
  let d = String(input.domain || '').trim().toLowerCase().replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[/?#].*$/, '');
  if (d === '*' || d === 'all' || d === 'any') d = '';
  let domainKind = 'any';
  let domainValue = '';
  if (d.startsWith('*.') || d.startsWith('.')) {
    domainKind = 'suffix';
    domainValue = d.replace(/^\*?\.+/, '');
  } else if (d) {
    domainKind = 'exact';
    domainValue = d;
  }
  if (!exe && domainKind === 'any') throw new Error('هر قانون باید حداقل یک برنامه یا یک دامنه داشته باشد');
  return {
    id: existing?.id || input.id || `r${Math.random().toString(36).slice(2, 9)}`,
    enabled: input.enabled === undefined ? (existing ? existing.enabled : true) : !!input.enabled,
    appName: (input.appName || '').trim() || (exe ? exe.replace(/\.exe$/, '') : domainValue),
    exe,
    domain: domainKind === 'any' ? '' : (domainKind === 'suffix' ? `*.${domainValue}` : domainValue),
    domainKind,
    domainValue,
    route: input.route === 'direct' ? 'direct' : 'proxy',
    createdAt: existing?.createdAt || Date.now(),
  };
}

export function installDevMock() {
  let settings = { ...DEFAULT_SETTINGS };
  // Mirrors the real controller's split: persisted intent vs what the "system"
  // actually has. `spActive` is only ever true when a tunnel is up, which is
  // what makes the pending state visible while developing in a browser.
  let spDesired = true; // same default as main's store: proxy mode must actually proxy
  let spActive = false;
  let spError = null;
  let state = {
    activeProfileId: 'p1',
    connectionMode: 'proxy',
    connectionState: 'disconnected',
    connectedAt: null,
    killSwitchBlocking: false,
  };
  let killSwitchArmed = false;
  const listeners = { state: [], latency: [], traffic: [], profiles: [], settings: [], updater: [], test: [], proxyLog: [], soul: [], routing: [], health: [], failover: [], tunnel: [], systemProxy: [], shield: [] };

  // Smart Routing / health / failover, mocked well enough to drive the whole
  // screen: rules round-trip through the same normalization shape the main
  // process applies, and the health numbers drift so the readout is alive.
  let routingRules = [
    mockNormalizeRule({ appName: 'Chrome', exe: 'chrome.exe', route: 'proxy' }),
    mockNormalizeRule({ appName: 'Steam', exe: 'steam.exe', route: 'direct' }),
    mockNormalizeRule({ appName: 'Chrome', exe: 'chrome.exe', domain: 'example.com', route: 'direct' }),
    mockNormalizeRule({ appName: 'سایت‌های ایرانی', domain: '*.ir', route: 'direct' }),
  ];
  let healthTimer = null;
  let health = { active: { latency: null, jitter: null, loss: null, score: null, total: 0, samples: [] }, backup: [] };
  const failoverState = { mode: 'balanced', lastEvent: null };
  const emitRouting = (extra) => listeners.routing.forEach((fn) => fn({ ...routingState(), ...extra }));
  const emitHealth = (patch) => listeners.health.forEach((fn) => fn(patch));

  function routingState() {
    return {
      mode: settings.routingMode,
      lanDirect: settings.lanDirect,
      rules: routingRules,
      dispatcherActive: settings.routingMode === 'smart' && routingRules.some((r) => r.enabled && r.exe) && state.connectionState === 'connected',
      dispatcherNeeded: settings.routingMode === 'smart' && routingRules.some((r) => r.enabled && r.exe),
      stats: null,
    };
  }
  // Soul Connection pool, mocked: enough to drive the sidebar row through
  // fetch -> probe -> tunnel-test -> connect without a backend.
  let soulModeEnabled = false;
  let activeSoulProfile = null;
  let soulCancelled = false;
  const SOUL_COUNT = 32;
  const cancelled = new Set();
  let proxyLogRing = [];
  let proxyLogTimer = null;

  const emitTest = (payload) => listeners.test.forEach((fn) => fn(payload));
  const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
  // Per-server "true" characteristics so repeated tests look coherent.
  const nature = {};
  const natureOf = (id) => {
    if (!nature[id]) {
      nature[id] = {
        base: rnd(45, 420),
        jitter: rnd(3, 60),
        loss: Math.random() < 0.7 ? 0 : rnd(0, 20),
        down: rnd(0.4e6, 12e6),
        up: rnd(0.1e6, 3e6),
        dead: Math.random() < 0.12,
      };
    }
    return nature[id];
  };
  const checkCancel = (token) => {
    if (cancelled.has(token)) {
      cancelled.delete(token);
      throw new Error('cancelled');
    }
  };
  let trafficTimer = null;
  let latencyTimer = null;
  let sessionTotal = 0;

  // Reconciles intent against the (mock) machine exactly as the real
  // SystemProxyController does, so the UI's pending/active distinction is
  // exercised in the browser too.
  const spReconcile = () => {
    spActive = spDesired && state.connectionState === 'connected';
    return spStatus();
  };
  const spStatus = () => ({
    desired: spDesired,
    active: spActive,
    pending: spDesired && !spActive,
    host: spActive ? '127.0.0.1' : null,
    port: spActive ? settings.httpPort : null,
    server: spActive ? `http=127.0.0.1:${settings.httpPort};https=127.0.0.1:${settings.httpPort}` : '',
    pac: null,
    foreign: false,
    readable: true,
    tunnelUp: state.connectionState === 'connected',
    lastError: spError,
    checkedAt: Date.now(),
  });
  const emitSystemProxy = () => listeners.systemProxy.forEach((fn) => fn(spStatus()));

  const emitState = () => {
    spReconcile();
    listeners.state.forEach((fn) => fn({
      ...state, systemProxy: spStatus(), soulModeEnabled, activeSoulProfile,
    }));
    emitSystemProxy();
  };
  const emitSoul = (payload) => listeners.soul.forEach((fn) => fn(payload));
  const emitUpdater = (payload) => listeners.updater.forEach((fn) => fn(payload));
  const emitShield = (payload) => listeners.shield.forEach((fn) => fn(payload));

  // ---- update protocol mock ----
  //
  // Walks the same state machine as electron/lib/update, including a wobbling
  // download rate, so the progress readout and the auto-install countdown can
  // actually be exercised in the browser rather than only on a real release.
  const UPDATE_SIZE = 188 * 1024 * 1024;
  let updateState = {
    status: 'idle',
    currentVersion: '1.1.2',
    version: null,
    notes: '',
    releaseDate: null,
    size: null,
    transferred: 0,
    total: 0,
    percent: 0,
    bytesPerSecond: 0,
    etaSeconds: null,
    filePath: null,
    folder: 'C:\\Users\\you\\AppData\\Roaming\\Soul Connection\\Updates',
    canInstall: true,
    autoInstallAt: null,
    autoInstallDelayMs: 15000,
    checkedAt: null,
    error: null,
  };
  let updateTimer = null;
  let updateCancelled = false;

  // ---- shield mock state ----
  let shieldBlocked = false;
  let shieldCancelled = false;
  let shieldState = {
    mode: 'auto', manualKey: 'off', running: false, runningFor: null,
    activeKey: 'off', activeLabel: 'بدون تغییر', applicable: true,
    choice: null, network: 'devmock',
  };

  const patchUpdate = (patch) => {
    updateState = { ...updateState, ...patch };
    emitUpdater({ ...updateState });
    return { ...updateState };
  };

  const runMockDownload = (thenInstall) => {
    if (updateTimer) return { ...updateState };
    updateCancelled = false;
    patchUpdate({
      status: 'downloading',
      version: updateState.version || '2.1.0',
      size: UPDATE_SIZE,
      total: UPDATE_SIZE,
      transferred: 0,
      percent: 0,
      error: null,
      autoInstallAt: null,
    });

    updateTimer = setInterval(() => {
      if (updateCancelled) return;
      // A rate that drifts between ~1.5 and ~6 MB/s, sampled five times a
      // second -- the same cadence the real downloader emits at.
      const bps = (1.5 + Math.random() * 4.5) * 1024 * 1024;
      const transferred = Math.min(UPDATE_SIZE, updateState.transferred + bps / 5);
      const remaining = UPDATE_SIZE - transferred;
      patchUpdate({
        transferred,
        percent: (transferred / UPDATE_SIZE) * 100,
        bytesPerSecond: bps,
        etaSeconds: remaining > 0 ? Math.round(remaining / bps) : null,
      });

      if (transferred >= UPDATE_SIZE) {
        clearInterval(updateTimer);
        updateTimer = null;
        patchUpdate({ status: 'verifying', bytesPerSecond: 0, etaSeconds: null });
        setTimeout(() => {
          patchUpdate({
            status: 'ready',
            percent: 100,
            filePath: `${updateState.folder}\\SoulConnection-Setup-${updateState.version}.exe`,
            autoInstallAt: thenInstall ? Date.now() + updateState.autoInstallDelayMs : null,
          });
          if (thenInstall) {
            setTimeout(() => {
              if (updateState.autoInstallAt) patchUpdate({ status: 'installing', autoInstallAt: null });
            }, updateState.autoInstallDelayMs);
          }
        }, 1200);
      }
    }, 200);

    return { ...updateState };
  };
  const on = (key) => (fn) => {
    listeners[key].push(fn);
    return () => listeners[key].splice(listeners[key].indexOf(fn), 1);
  };

  function startTelemetry() {
    sessionTotal = 0;
    trafficTimer = setInterval(() => {
      const down = 0.4e6 + Math.random() * 2.4e6;
      const up = 0.05e6 + Math.random() * 0.4e6;
      sessionTotal += down + up;
      listeners.traffic.forEach((fn) => fn({ downlinkSpeed: down, uplinkSpeed: up, sessionTotal }));
    }, 1000);
    latencyTimer = setInterval(() => {
      listeners.latency.forEach((fn) => fn({ ms: 38 + Math.round(Math.random() * 30) }));
    }, 2000);
    const PROXY_LOG_LINES = [
      'accepted socks:127.0.0.1', 'accepted http:127.0.0.1', '[Warning] transport/internet/tcp: dial tcp failed, retrying',
      'tunnel: handshake completed', 'proxy/socks: TCP Connect', 'app/dispatcher: sniffed domain: example.com',
    ];
    proxyLogTimer = setInterval(() => {
      const entry = { t: Date.now(), text: PROXY_LOG_LINES[Math.floor(Math.random() * PROXY_LOG_LINES.length)] };
      proxyLogRing = [...proxyLogRing, entry].slice(-300);
      listeners.proxyLog.forEach((fn) => fn(entry));
    }, 1800);
  }

  // ---- Tunnel status ----
  // Mirrors the real sequence (probing -> ok, then periodic re-checks) so the
  // panel's skeleton, pulse and "checked N seconds ago" can all be seen in a
  // plain browser. The real thing measures this from outside the machine.
  const MOCK_EXITS = {
    p1: { ip: '103.214.168.42', countryCode: 'JP', city: 'Tokyo', isp: 'NTT Communications', source: 'ip-api.com' },
    p2: { ip: '185.199.108.153', countryCode: 'DE', city: 'Frankfurt', isp: 'Hetzner Online GmbH', source: 'ip-api.com' },
    p3: { ip: '141.98.118.70', countryCode: 'FI', city: 'Helsinki', isp: 'Hetzner Online GmbH', source: 'ipinfo.io' },
    p4: { ip: '91.228.197.14', countryCode: 'PL', city: 'Warsaw', isp: 'OVH Sp. z o.o.', source: 'ip-api.com' },
    p5: { ip: '185.86.14.90', countryCode: 'TR', city: 'Istanbul', isp: 'TurkNet Iletisim', source: 'ip-api.com' },
    p7: { ip: '104.244.76.19', countryCode: 'US', city: 'Dallas', isp: 'FranTech Solutions', source: 'ipinfo.io' },
    p8: { ip: '45.87.212.19', countryCode: 'NL', city: 'Amsterdam', isp: 'Serverius Holding B.V.', source: 'ip-api.com' },
    p9: { ip: '103.152.220.8', countryCode: 'SG', city: 'Singapore', isp: 'DigitalOcean, LLC', source: 'ip-api.com' },
  };
  const DEFAULT_EXIT = { ip: '185.199.108.153', countryCode: 'DE', city: 'Frankfurt', isp: 'Hetzner Online GmbH', source: 'ip-api.com' };
  const MOCK_BASELINE_IP = '2.178.44.91';
  let tunnelStatus = { phase: 'idle' };
  let tunnelTimer = null;
  const emitTunnel = () => listeners.tunnel.forEach((fn) => fn(tunnelStatus));
  const setTunnel = (patch) => { tunnelStatus = { ...tunnelStatus, ...patch }; emitTunnel(); };

  async function probeTunnel() {
    setTunnel({ phase: tunnelStatus.ip ? 'refreshing' : 'probing', message: null });
    await new Promise((r) => setTimeout(r, rnd(500, 1100)));
    if (state.connectionState !== 'connected') return tunnelStatus;
    const exit = MOCK_EXITS[state.activeProfileId] || DEFAULT_EXIT;
    setTunnel({
      phase: 'ok', ...exit, family: 4, country: null, asn: null,
      checkedAt: Date.now(), baselineIp: MOCK_BASELINE_IP, matchesServer: false, message: null,
    });
    return tunnelStatus;
  }

  function startTunnel() {
    clearInterval(tunnelTimer);
    probeTunnel();
    tunnelTimer = setInterval(probeTunnel, 20000);
  }

  function stopTunnel() {
    clearInterval(tunnelTimer);
    tunnelTimer = null;
    setTunnel({
      phase: 'idle', ip: null, city: null, countryCode: null, isp: null,
      source: null, checkedAt: null, message: null, matchesServer: false,
    });
  }

  function stopTelemetry() {
    clearInterval(trafficTimer);
    clearInterval(latencyTimer);
    clearInterval(proxyLogTimer);
    clearInterval(healthTimer);
    stopTunnel();
    healthTimer = null;
    health = { active: { latency: null, jitter: null, loss: null, score: null, total: 0, samples: [] }, backup: [] };
  }

  function startHealth() {
    clearInterval(healthTimer);
    const samples = [];
    healthTimer = setInterval(() => {
      samples.push(Math.round(rnd(70, 210)));
      if (samples.length > 12) samples.shift();
      const latency = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
      const jitter = samples.length > 1 ? Math.round(rnd(4, 40)) : 0;
      const loss = Math.random() < 0.85 ? 0 : Math.round(rnd(1, 9));
      const score = Math.max(0, Math.min(100, Math.round(100 - latency / 12 - jitter / 4 - loss * 4)));
      health = {
        active: { latency, jitter, loss, score, total: samples.length, alive: samples.length, consecutiveFails: 0, samples: [...samples] },
        backup: profiles.slice(0, 4).map((p, i) => ({
          id: p.id, name: p.name,
          score: Math.max(10, Math.round(rnd(35, 92) - i * 4)),
          measured: i < 2 ? 'tunnel' : 'tcp',
          latency: Math.round(rnd(60, 320)),
          loss: 0,
          at: Date.now(),
        })),
      };
      emitHealth(health);
    }, 3000);
  }

  // ---- session history ----
  //
  // Mirrors electron/lib/sessionLog.cjs closely enough for the screen to
  // behave realistically in the browser: newest first, the same entry shape,
  // the same seven zero-filled columns. The REAL arithmetic lives in the main
  // process and is never bundled here -- a summary is always what main
  // answered, which is why this stub computes one at all rather than shipping
  // a frozen snapshot that could never show a session being added.
  //
  // Seeded with a week of plausible history, because an empty screen is the
  // one state that needs no design work and the one state that never happens
  // to a real user.
  const HISTORY_REASONS = ['user', 'user', 'drop', 'switch', 'failover', 'user'];
  let sessionHistory = (() => {
    const out = [];
    const now = Date.now();
    for (let i = 0; i < 22; i++) {
      const profile = profiles[i % Math.min(profiles.length, 6)];
      const startedAt = now - i * rnd(2.5, 9) * 3600e3;
      const lengthMs = rnd(4, 190) * 60e3;
      out.push({
        profileId: profile.id,
        name: profile.name,
        startedAt,
        endedAt: startedAt + lengthMs,
        uplink: rnd(2e6, 9e7),
        downlink: rnd(4e7, 2.4e9),
        mode: i % 5 === 0 ? 'tun' : 'proxy',
        reason: HISTORY_REASONS[i % HISTORY_REASONS.length],
      });
    }
    return out.sort((a, b) => b.startedAt - a.startedAt);
  })();

  const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

  function mockSummarize(sessions, days = 7) {
    const columns = [];
    let cursor = startOfDay(Date.now());
    for (let i = 0; i < days; i++) {
      columns.unshift({ at: cursor, bytes: 0, ms: 0, count: 0 });
      const d = new Date(cursor);
      d.setDate(d.getDate() - 1);
      cursor = startOfDay(d.getTime());
    }
    const index = new Map(columns.map((c) => [c.at, c]));
    const servers = new Map();
    let bytes = 0; let ms = 0; let count = 0; let allTimeBytes = 0;
    for (const s of sessions) {
      const moved = s.uplink + s.downlink;
      allTimeBytes += moved;
      const column = index.get(startOfDay(s.startedAt));
      if (!column) continue;
      const length = s.endedAt - s.startedAt;
      column.bytes += moved; column.ms += length; column.count += 1;
      bytes += moved; ms += length; count += 1;
      const key = s.profileId || s.name;
      const server = servers.get(key) || { profileId: s.profileId, name: s.name, bytes: 0, ms: 0, count: 0 };
      server.bytes += moved; server.ms += length; server.count += 1;
      servers.set(key, server);
    }
    const busiest = columns.filter((c) => c.bytes > 0).sort((a, b) => b.bytes - a.bytes)[0] || null;
    return {
      days: columns,
      bytes,
      ms,
      count,
      busiest: busiest ? { at: busiest.at, bytes: busiest.bytes } : null,
      topServers: [...servers.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 5),
      allTimeBytes,
      stored: sessions.length,
    };
  }

  const historySnapshot = () => ({
    enabled: !!settings.sessionHistoryEnabled,
    sessions: sessionHistory.slice(0, 40),
    summary: mockSummarize(sessionHistory),
  });

  window.soul = {
    historyGet: async () => historySnapshot(),
    historyClear: async () => { sessionHistory = []; return historySnapshot(); },

    listProfiles: async () => ({
      profiles, subscriptions, ...state,
      settings,
      systemProxy: spStatus(),
      soulModeEnabled,
      soulCount: SOUL_COUNT,
      activeSoulProfile,
      routing: routingState(),
      health,
      failover: failoverState,
    }),

    // ---- Smart Routing ----
    routingGet: async () => routingState(),
    routingSetMode: async (mode) => {
      settings = { ...settings, routingMode: mode };
      const s = { ...routingState(), needsReconnect: state.connectionState === 'connected' };
      emitRouting({ needsReconnect: s.needsReconnect });
      return s;
    },
    routingSetLanDirect: async (enabled) => {
      settings = { ...settings, lanDirect: !!enabled };
      const s = { ...routingState(), needsReconnect: state.connectionState === 'connected' };
      emitRouting({ needsReconnect: s.needsReconnect });
      return s;
    },
    routingSaveRule: async (rule) => {
      const idx = rule.id ? routingRules.findIndex((r) => r.id === rule.id) : -1;
      const next = mockNormalizeRule(rule, idx >= 0 ? routingRules[idx] : null);
      routingRules = idx >= 0
        ? routingRules.map((r, i) => (i === idx ? next : r))
        : routingRules.concat(next);
      // Only a destination rule changes what xray itself runs; app rules are
      // applied live by the dispatcher.
      const needsReconnect = state.connectionState === 'connected' && next.domainKind !== 'any';
      emitRouting({ needsReconnect });
      return { ...routingState(), needsReconnect };
    },
    routingDeleteRule: async (id) => {
      routingRules = routingRules.filter((r) => r.id !== id);
      emitRouting({});
      return routingState();
    },
    routingToggleRule: async (id, enabled) => {
      routingRules = routingRules.map((r) => (r.id === id ? { ...r, enabled: !!enabled } : r));
      emitRouting({});
      return routingState();
    },
    routingAddDomains: async ({ domains, route }) => {
      const parts = String(domains || '').split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean);
      if (!parts.length) throw new Error('هیچ دامنه‌ای وارد نشده است');
      const seen = new Set(routingRules.map((r) => `${r.exe}|${r.domain}`));
      const added = [];
      for (const domain of parts) {
        const rule = mockNormalizeRule({ domain, route });
        const key = `${rule.exe}|${rule.domain}`;
        if (seen.has(key)) continue;
        seen.add(key);
        added.push(rule);
      }
      if (!added.length) throw new Error('همه‌ی این دامنه‌ها از قبل اضافه شده بودند');
      routingRules = routingRules.concat(added);
      const needsReconnect = state.connectionState === 'connected';
      emitRouting({ needsReconnect });
      return { ...routingState(), needsReconnect };
    },
    onRoutingChanged: on('routing'),
    // Stands in for the PowerShell enumeration, including its ~2s cost, so the
    // loading state is actually visible while developing in a browser.
    listApps: async () => {
      await new Promise((r) => setTimeout(r, 700));
      return {
        source: 'powershell',
        apps: [
          { exe: 'chrome.exe', name: 'Google Chrome', windowed: true, instances: 14, memoryMb: 1820 },
          { exe: 'msedge.exe', name: 'Microsoft Edge', windowed: true, instances: 8, memoryMb: 910 },
          { exe: 'code.exe', name: 'Visual Studio Code', windowed: true, instances: 11, memoryMb: 1532 },
          { exe: 'telegram.exe', name: 'Telegram Desktop', windowed: true, instances: 1, memoryMb: 419 },
          { exe: 'discord.exe', name: 'Discord', windowed: true, instances: 5, memoryMb: 604 },
          { exe: 'steam.exe', name: 'Steam', windowed: true, instances: 3, memoryMb: 388 },
          { exe: 'explorer.exe', name: 'Windows Explorer', windowed: true, instances: 1, memoryMb: 357 },
          { exe: 'spotify.exe', name: 'Spotify', windowed: true, instances: 4, memoryMb: 275 },
          { exe: 'onedrive.exe', name: 'Microsoft OneDrive', windowed: false, instances: 1, memoryMb: 96 },
          { exe: 'nvcontainer.exe', name: 'NVIDIA Container', windowed: false, instances: 3, memoryMb: 64 },
          { exe: 'steamwebhelper.exe', name: 'Steam Web Helper', windowed: false, instances: 6, memoryMb: 412 },
        ],
      };
    },

    // ---- health & failover ----
    getHealth: async () => ({ ...health, failover: failoverState }),
    onHealthUpdate: on('health'),
    onFailoverEvent: on('failover'),
    connectBest: async () => {
      state = { ...state, connectionState: 'connecting' };
      emitState();
      await new Promise((r) => setTimeout(r, 1200));
      const winner = profiles[0];
      state = { ...state, activeProfileId: winner.id, connectionState: 'connected', connectedAt: Date.now() };
      emitState();
      startTelemetry();
      startTunnel();
      startHealth();
      return { connectionState: state.connectionState, profile: { id: winner.id, name: winner.name }, score: 78 };
    },
    // Dev-only trigger so the failover card can be seen without waiting for a
    // real connection to degrade: window.soul.__mockFailover().
    __mockFailover: async () => {
      const from = profiles[0];
      const to = profiles[2];
      const emit = (p) => listeners.failover.forEach((fn) => fn(p));
      emit({ phase: 'switching', reason: 'loss', reasonText: 'پکت‌لاس بالا', from, to });
      await new Promise((r) => setTimeout(r, 1600));
      failoverState.lastEvent = { at: Date.now(), ok: true, reason: 'loss', reasonText: 'پکت‌لاس بالا', from, to };
      emit({ phase: 'done', ...failoverState.lastEvent });
    },
    getAppInfo: async () => ({ version: '2.0.0-dev', xrayVersion: '25.1.30' }),
    connect: async (id) => {
      state = { ...state, activeProfileId: id, connectionState: 'connecting' };
      emitState();
      await new Promise((r) => setTimeout(r, 1400));
      state = { ...state, connectionState: 'connected', connectedAt: Date.now() };
      if (settings.killSwitchEnabled) {
        killSwitchArmed = true;
        state = { ...state, killSwitchBlocking: false };
      }
      emitState();
      startTelemetry();
      startTunnel();
      startHealth();
    },
    disconnect: async () => {
      state = { ...state, connectionState: 'disconnecting' };
      emitState();
      await new Promise((r) => setTimeout(r, 700));
      stopTelemetry();
      // Mirrors the core's _detachSubsystems: one line of history per finished
      // tunnel, written from what the session moved, gated on the setting.
      if (settings.sessionHistoryEnabled && state.connectedAt) {
        const profile = profiles.find((p) => p.id === state.activeProfileId);
        sessionHistory = [{
          profileId: state.activeProfileId,
          name: (profile && profile.name) || 'بدون نام',
          startedAt: state.connectedAt,
          endedAt: Date.now(),
          uplink: sessionTotal * 0.12,
          downlink: sessionTotal * 0.88,
          mode: state.connectionMode === 'tun' ? 'tun' : 'proxy',
          reason: 'user',
        }, ...sessionHistory].slice(0, 200);
      }
      // Mirrors the real controller: the proxy comes off the machine because
      // its port is about to die, but the user's INTENT survives -- so the next
      // connect puts it straight back instead of silently resetting the toggle.
      spActive = false;
      state = { ...state, connectionState: 'disconnected', connectedAt: null };
      // Mirrors the real Kill Switch: any disconnect while armed blocks traffic.
      if (killSwitchArmed && settings.killSwitchEnabled) {
        state = { ...state, killSwitchBlocking: true };
      }
      emitState();
    },
    setMode: async (mode) => { state = { ...state, connectionMode: mode }; },
    status: async () => ({
      connectionState: state.connectionState,
      activeProfileId: state.activeProfileId,
      killSwitchBlocking: state.killSwitchBlocking,
    }),
    pingCancel: async () => 0,
    // Same shape the real ping:test answers with: a median over real samples,
    // plus the spread the tooltip reports. 'tunnel' when the profile is the one
    // currently connected, exactly as main decides it.
    pingTest: async (profileId) => {
      await new Promise((r) => setTimeout(r, 500 + Math.random() * 900));
      if (Math.random() < 0.12) return { profileId, ms: -1, loss: 100, method: 'tcp' };
      const live = state.connectionState === 'connected' && state.activeProfileId === profileId;
      const base = 30 + Math.random() * (live ? 90 : 320);
      const samples = Array.from({ length: live ? 3 : 5 }, () => Math.round(base + rnd(-8, 22)));
      const sorted = [...samples].sort((a, b) => a - b);
      return {
        profileId,
        method: live ? 'tunnel' : 'tcp',
        ms: sorted[Math.floor(sorted.length / 2)],
        min: sorted[0],
        max: sorted[sorted.length - 1],
        avg: Math.round(samples.reduce((a, b) => a + b, 0) / samples.length),
        jitter: Math.round(rnd(2, 18)),
        loss: 0,
        samples,
      };
    },

    tunnelGet: async () => ({ ...tunnelStatus, baselineIp: MOCK_BASELINE_IP }),
    tunnelRefresh: async () => {
      if (state.connectionState !== 'connected') return { ...tunnelStatus };
      return probeTunnel();
    },
    onTunnelStatus: on('tunnel'),
    addLink: async () => { throw new Error('در حالت پیش‌نمایش در دسترس نیست'); },
    addSubscription: async () => { throw new Error('در حالت پیش‌نمایش در دسترس نیست'); },
    addCustomConfig: async (fields) => {
      await new Promise((r) => setTimeout(r, 300));
      if (!fields.address?.trim()) throw new Error('آدرس سرور را وارد کن');
      const port = Number(fields.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('پورت باید بین ۱ تا ۶۵۵۳۵ باشد');
      if ((fields.protocol === 'vmess' || fields.protocol === 'vless') && !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(fields.uuid || '')) {
        throw new Error('UUID نامعتبر است (فرمت: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)');
      }
      if ((fields.protocol === 'trojan' || fields.protocol === 'shadowsocks') && !fields.password?.trim()) {
        throw new Error('رمز عبور را وارد کن');
      }
      const profile = {
        id: `custom-${Date.now()}`,
        protocol: fields.protocol,
        name: fields.name?.trim() || `${fields.address}:${port}`,
        address: fields.address.trim(),
        port,
        network: fields.network || 'tcp',
        security: fields.security || 'none',
        link: `${fields.protocol}://preview-custom@${fields.address}:${port}`,
        subId: null,
        totalBytes: 0,
        createdAt: Date.now(),
      };
      profiles = [...profiles, profile];
      return profile;
    },
    refreshSubscription: async (id) => {
      await new Promise((r) => setTimeout(r, 900));
      const sub = subscriptions.find((s) => s.id === id);
      if (sub) sub.lastUpdated = Date.now();
      return { subscription: sub, profiles: profiles.filter((p) => p.subId === id) };
    },
    // Answers with the real shape -- one entry per subscription, a failure
    // carrying `error` rather than rejecting -- because the toast that reads
    // this counts the failures. A bare `undefined` here let the renderer's
    // "everything updated" path go untested in the browser harness, which is
    // exactly the divergence devMock exists to prevent. The second group is
    // made to fail on purpose so the partial-failure wording is reachable.
    refreshAllSubscriptions: async () => {
      await new Promise((r) => setTimeout(r, 900));
      return subscriptions.map((sub, i) => (i === 1
        ? { subscription: sub, error: 'دریافت ساب‌اسکریپشن ناموفق بود (کد 403)' }
        : { subscription: Object.assign(sub, { lastUpdated: Date.now() }), profiles: profiles.filter((p) => p.subId === sub.id) }));
    },
    deleteSubscription: async (id) => {
      subscriptions = subscriptions.filter((s) => s.id !== id);
      profiles = profiles.filter((p) => p.subId !== id);
      return profiles;
    },
    deleteProfile: async (id) => {
      profiles = profiles.filter((p) => p.id !== id);
      return profiles;
    },
    // Replaces rather than mutates, exactly as main.cjs's patchProfile does.
    // A mock that edited the profile object in place would hand the renderer a
    // row React.memo considers unchanged -- so the edit would persist and never
    // appear, which is precisely the bug this harness exists to surface early.
    renameProfile: async (id, name) => {
      const clean = String(name || '').trim().slice(0, 120);
      if (!clean) throw new Error('نام نمی‌تواند خالی باشد');
      return replaceProfile(id, { name: clean });
    },
    updateProfile: async () => { throw new Error('در حالت پیش‌نمایش در دسترس نیست'); },
    // Mirrors main.cjs's validation, not just its shape: a harness that accepts
    // an address the real handler rejects is a harness that reports the error
    // path as working.
    updateSubscription: async (id, patch) => {
      const i = subscriptions.findIndex((x) => x.id === id);
      if (i < 0) throw new Error('ساب‌اسکریپشن پیدا نشد');
      const clean = {};
      if (patch.name !== undefined) {
        const name = String(patch.name).trim().slice(0, 120);
        if (!name) throw new Error('نام نمی‌تواند خالی باشد');
        clean.name = name;
      }
      if (patch.url !== undefined) {
        const url = String(patch.url).trim();
        if (!/^https?:\/\//i.test(url)) throw new Error('آدرس باید با http:// یا https:// شروع شود');
        clean.url = url;
      }
      subscriptions[i] = { ...subscriptions[i], ...clean };
      return [...subscriptions];
    },
    getSettings: async () => ({ ...settings }),
    updateSettings: async (patch) => {
      settings = { ...settings, ...patch };
      // Mirrors main.cjs: turning the log off clears what is already stored.
      if ('sessionHistoryEnabled' in patch && !patch.sessionHistoryEnabled) sessionHistory = [];
      if ('killSwitchEnabled' in patch) {
        if (patch.killSwitchEnabled) {
          if (state.connectionState === 'connected') killSwitchArmed = true;
        } else {
          killSwitchArmed = false;
          state = { ...state, killSwitchBlocking: false };
          emitState();
        }
      }
      return { ...settings };
    },
    resetAllSettings: async () => {
      if (state.connectionState !== 'disconnected') throw new Error('اول باید قطع اتصال کنی');
      killSwitchArmed = false;
      settings = { ...DEFAULT_SETTINGS };
      state = { ...state, killSwitchBlocking: false };
      emitState();
      return { ...settings };
    },
    exportBackup: async () => ({ canceled: true }),
    importBackup: async () => ({ canceled: true }),
    saveImage: async () => ({ canceled: true }),
    copyImage: async () => true,
    resetUsage: async () => profiles,
    resetAllUsage: async () => profiles,
    // ---- Adaptive Shield ----
    // Walks the same sweep the real tuner does, including the "clean network"
    // short-circuit, so the panel's two very different outcomes -- a fast
    // all-clear and a full six-candidate sweep on a blocked network -- can both
    // be looked at. `window.soul.mockShieldBlocked(true)` picks which.
    shieldState: async (profileId) => {
      const target = profiles.find((p) => p.id === (profileId || state.activeProfileId));
      const applicable = !!target && target.protocol !== 'shadowsocks';
      return { ...shieldState, applicable };
    },
    shieldTune: async (profileId) => {
      const target = profiles.find((p) => p.id === (profileId || state.activeProfileId));
      if (!target) throw new Error('اول یک سرور انتخاب کن');
      const keys = ['off', 'tlshello-fine', 'tlshello-wide', 'stream', 'noise', 'combo'];
      shieldCancelled = false;
      const results = [];
      for (let i = 0; i < keys.length; i += 1) {
        if (shieldCancelled) break;
        const key = keys[i];
        emitShield({ running: true, phase: 'candidate', key, index: i, total: keys.length });
        for (let p = 1; p <= 5; p += 1) {
          if (shieldCancelled) break;
          await new Promise((r) => setTimeout(r, 90));
          emitShield({ running: true, phase: 'probe', key, done: p, total: 5 });
        }
        // On a "blocked" network plain dies and the TLS slicers get through.
        const blocked = shieldBlocked && (key === 'off' || key === 'stream');
        const loss = blocked ? 100 : key === 'noise' ? 20 : 0;
        const latency = blocked ? null : 180 + Math.round(Math.random() * 220) + (key === 'combo' ? 90 : 0);
        const r = { key, ok: !blocked, loss, latency, score: blocked ? 0 : Math.max(10, 90 - Math.round((latency - 180) / 6) - loss) };
        results.push(r);
        emitShield({ running: true, phase: 'result', result: r });
        if (key === 'off' && !shieldBlocked) break; // clean-network short-circuit
      }
      const usable = results.filter((r) => r.ok);
      const best = shieldBlocked
        ? (usable.sort((a, b) => b.score - a.score)[0] || { key: 'off' }).key
        : 'off';
      shieldState = {
        ...shieldState,
        activeKey: best,
        activeLabel: best,
        running: false,
        choice: { key: best, at: Date.now(), reason: shieldBlocked ? 'measured' : 'clean-network', results },
      };
      emitShield({ running: false, phase: 'done', best, results });
      return { ...shieldState };
    },
    shieldCancel: async () => { shieldCancelled = true; emitShield({ running: false, phase: 'done' }); return true; },
    shieldClear: async (profileId) => {
      const target = profiles.find((p) => p.id === (profileId || state.activeProfileId));
      const applicable = !!target && target.protocol !== 'shadowsocks';
      shieldState = { ...shieldState, choice: null, activeKey: 'off' };
      return { ...shieldState, applicable };
    },
    shieldSetManualKey: async (key, profileId) => {
      const target = profiles.find((p) => p.id === (profileId || state.activeProfileId));
      const applicable = !!target && target.protocol !== 'shadowsocks';
      shieldState = { ...shieldState, manualKey: key };
      return { ...shieldState, applicable };
    },
    mockShieldBlocked: (v) => { shieldBlocked = !!v; return shieldBlocked; },

    updaterState: async () => ({ ...updateState }),
    checkForUpdates: async () => {
      patchUpdate({ status: 'checking', error: null });
      await new Promise((r) => setTimeout(r, 800));
      return patchUpdate({
        status: 'available',
        version: '2.1.0',
        size: UPDATE_SIZE,
        total: UPDATE_SIZE,
        transferred: 0,
        percent: 0,
        checkedAt: Date.now(),
        releaseDate: new Date().toISOString(),
        notes: '## تغییرات\n- بازنویسی کامل سیستم به‌روزرسانی\n- نمایش سرعت لحظه‌ای دانلود\n- نصب خودکار با امکان لغو',
      });
    },
    downloadUpdate: async () => runMockDownload(false),
    downloadAndInstall: async () => runMockDownload(true),
    installUpdate: async () => {
      if (updateState.status !== 'ready') return runMockDownload(true);
      return patchUpdate({ status: 'installing', autoInstallAt: null });
    },
    cancelUpdateDownload: async () => {
      updateCancelled = true;
      if (updateTimer) { clearInterval(updateTimer); updateTimer = null; }
      return patchUpdate({ status: 'available', bytesPerSecond: 0, etaSeconds: null });
    },
    cancelAutoInstall: async () => patchUpdate({ autoInstallAt: null }),
    openUpdateFolder: async () => updateState.folder,
    // Dev-only: drop the update panel straight into a given state. The happy
    // path is reachable by clicking through, but "you are up to date", a failed
    // download and the mid-flight verify are not -- and those are exactly the
    // states worth being able to look at while working on the panel.
    //   window.soul.mockUpdate('error') | ('not-available') | ('verifying')
    //   window.soul.mockUpdate({ status: 'ready' })   // any raw patch
    mockUpdate: (arg) => {
      if (updateTimer) { clearInterval(updateTimer); updateTimer = null; }
      updateCancelled = true;
      const presets = {
        'not-available': {
          status: 'not-available', version: null, size: null, notes: '',
          filePath: null, autoInstallAt: null, percent: 0, error: null,
          checkedAt: Date.now(),
        },
        error: {
          status: 'error', version: '2.1.0', bytesPerSecond: 0, etaSeconds: null,
          autoInstallAt: null,
          error: { message: 'اتصال در میانه‌ی دانلود قطع شد', phase: 'download' },
        },
        verifying: {
          status: 'verifying', version: '2.1.0', size: UPDATE_SIZE, total: UPDATE_SIZE,
          transferred: UPDATE_SIZE, percent: 100, bytesPerSecond: 0, etaSeconds: null,
          error: null,
        },
        ready: {
          status: 'ready', version: '2.1.0', size: UPDATE_SIZE, total: UPDATE_SIZE,
          transferred: UPDATE_SIZE, percent: 100, bytesPerSecond: 0, etaSeconds: null,
          filePath: `${updateState.folder}\\SoulConnection-Setup-2.1.0.exe`,
          autoInstallAt: null, error: null,
        },
      };
      return patchUpdate(typeof arg === 'string' ? (presets[arg] || { status: arg }) : arg);
    },
    openLogsFolder: () => {},
    openProxyFolder: () => {},

    systemProxySetDesired: async (desired) => {
      await new Promise((r) => setTimeout(r, 200));
      spDesired = !!desired;
      spError = null;
      emitState();
      const st = spStatus();
      if (st.desired && !st.active && !st.tunnelUp) {
        return { ...st, note: 'ثبت شد — به‌محض اتصال به سرور، پروکسی سیستم اعمال می‌شود' };
      }
      return st;
    },
    systemProxyGet: async () => spStatus(),
    systemProxySync: async () => {
      await new Promise((r) => setTimeout(r, 250));
      spReconcile();
      emitSystemProxy();
      return spStatus();
    },
    onSystemProxyStatus: on('systemProxy'),
    testProxyConnection: async (protocol) => {
      if (state.connectionState !== 'connected') return { ok: false, reason: 'not-running', message: 'پروکسی محلی در حال اجرا نیست' };
      await new Promise((r) => setTimeout(r, 600 + Math.random() * 600));
      const user = protocol === 'socks' ? settings.socksUsername : settings.httpUsername;
      if (user && Math.random() < 0.2) return { ok: false, reason: 'auth-failed', message: 'نام کاربری یا رمز عبور اشتباه است' };
      return { ok: true, ms: 20 + Math.round(Math.random() * 60) };
    },
    resetNetworkDefaults: async () => {
      const keys = ['socksHost', 'socksPort', 'socksUsername', 'socksPassword', 'httpHost', 'httpPort', 'httpUsername', 'httpPassword', 'customBypass'];
      const patch = {};
      for (const k of keys) patch[k] = DEFAULT_SETTINGS[k];
      settings = { ...settings, ...patch };
      return { ...settings };
    },
    getRecentProxyLogs: async () => [...proxyLogRing],
    onProxyLog: on('proxyLog'),

    // The browser preview has no real OS window chrome to control.
    windowMinimize: () => {},
    windowToggleMaximize: () => {},
    windowClose: () => {},
    windowIsMaximized: async () => false,
    onWindowState: () => () => {},

    setFavorite: async (id, favorite) => replaceProfile(id, { favorite: !!favorite }),
    testCancel: async (token) => { cancelled.add(token); },
    testPing: async (id, token) => {
      const n = natureOf(id);
      const samples = [];
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, rnd(80, 220)));
        checkCancel(token);
        const fail = n.dead || Math.random() * 100 < n.loss;
        const ms = fail ? -1 : Math.round(n.base * 0.7 + rnd(0, n.jitter * 2));
        samples.push(ms);
        emitTest({ token, type: 'sample', index: i, ms });
      }
      const ok = samples.filter((s) => s > 0);
      if (!ok.length) throw new Error('سرور به هیچ‌کدام از تست‌های پینگ پاسخ نداد');
      const avg = Math.round(ok.reduce((a, b) => a + b, 0) / ok.length);
      return {
        method: 'tcp', samples, avg, min: Math.min(...ok), max: Math.max(...ok),
        jitter: Math.round(n.jitter), loss: Math.round(((samples.length - ok.length) / samples.length) * 100),
      };
    },
    testReal: async (id, token) => {
      const n = natureOf(id);
      for (const phase of ['boot', 'reach', 'handshake', 'probe']) {
        emitTest({ token, type: 'phase', phase });
        await new Promise((r) => setTimeout(r, rnd(250, phase === 'boot' ? 900 : 500)));
        checkCancel(token);
      }
      if (n.dead) throw new Error('تانل برقرار شد ولی هیچ ترافیکی از آن عبور نکرد');
      const samples = [];
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, rnd(120, 300)));
        checkCancel(token);
        const ms = Math.round(n.base + rnd(0, n.jitter * 2));
        samples.push(ms);
        emitTest({ token, type: 'sample', index: i, ms });
      }
      const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
      return {
        bootMs: Math.round(rnd(500, 1600)), tcpMs: Math.round(n.base * 0.6),
        firstMs: Math.round(avg + rnd(200, 900)), handshakeMs: Math.round(rnd(180, 700)),
        avg, min: Math.min(...samples), max: Math.max(...samples),
        jitter: Math.round(n.jitter), loss: 0, samples,
      };
    },
    testSpeed: async (id, token) => {
      const n = natureOf(id);
      emitTest({ token, type: 'phase', phase: 'boot' });
      await new Promise((r) => setTimeout(r, rnd(400, 1000)));
      checkCancel(token);
      if (n.dead) throw new Error('تانل برقرار شد ولی ترافیک از آن عبور نکرد');
      emitTest({ token, type: 'phase', phase: 'warmup' });
      await new Promise((r) => setTimeout(r, 500));

      const run = async (dir, target, ms) => {
        emitTest({ token, type: 'phase', phase: dir === 'down' ? 'download' : 'upload' });
        const samples = [];
        let bytes = 0;
        const start = Date.now();
        while (Date.now() - start < ms) {
          await new Promise((r) => setTimeout(r, 220));
          checkCancel(token);
          const bps = target * rnd(0.6, 1.3);
          bytes += bps * 0.22;
          samples.push({ t: Date.now() - start, bps });
          emitTest({ token, type: 'speed', dir, bps, bytes, elapsed: Date.now() - start });
        }
        return { samples, bps: bytes / ((Date.now() - start) / 1000), bytes };
      };
      const down = await run('down', n.down, 4500);
      const up = await run('up', n.up, 2500);
      return {
        bootMs: Math.round(rnd(500, 1500)),
        downBps: Math.round(down.bps), downBytes: Math.round(down.bytes), downSamples: down.samples,
        upBps: Math.round(up.bps), upBytes: Math.round(up.bytes), upSamples: up.samples,
        stability: Math.round(rnd(55, 98)),
        rttAvg: Math.round(n.base), rttJitter: Math.round(n.jitter),
      };
    },
    onStateChanged: on('state'),
    onLatencyUpdate: on('latency'),
    onTrafficUpdate: on('traffic'),
    onProfilesChanged: on('profiles'),
    onOpenSettings: on('settings'),
    onUpdaterStatus: on('updater'),
    onShieldProgress: on('shield'),
    onTestEvent: on('test'),

    soulList: async (force) => {
      if (force) await new Promise((r) => setTimeout(r, 600));
      return { count: SOUL_COUNT, fetchedAt: Date.now() };
    },
    soulSetEnabled: async (enabled) => {
      soulModeEnabled = !!enabled;
      // Mirrors main: only entering pool mode while idle touches the
      // selection, and leaving it pushes no state at all.
      if (soulModeEnabled && state.connectionState === 'disconnected') {
        state = { ...state, activeProfileId: null };
        emitState();
      }
      return { soulModeEnabled };
    },
    soulCancel: async () => { soulCancelled = true; return true; },
    soulConnectBest: async () => {
      soulCancelled = false;
      const step = async (ms) => {
        await new Promise((r) => setTimeout(r, ms));
        if (soulCancelled) throw Object.assign(new Error('لغو شد'), { code: 'ABORTED' });
      };
      state = { ...state, connectionState: 'connecting' };
      emitState();
      try {
        emitSoul({ phase: 'fetching' });
        await step(400);
        for (let done = 4; done <= SOUL_COUNT; done += 4) {
          emitSoul({ phase: 'probing', done, total: SOUL_COUNT });
          await step(180);
        }
        for (let done = 1; done <= 4; done += 1) {
          emitSoul({ phase: 'testing', done, total: 4 });
          await step(500);
        }
        const winner = { id: 'soul-best', name: '[Reality-Tunnel-Google-01]', address: '141.98.118.70', port: 443, protocol: 'vless' };
        emitSoul({ phase: 'connecting', server: winner.name });
        await step(500);
        activeSoulProfile = winner;
        state = { ...state, activeProfileId: winner.id, connectionState: 'connected', connectedAt: Date.now() };
        emitState();
        startTelemetry();
        startTunnel();
        startHealth();
        emitSoul({ phase: 'done', server: winner.name, avg: 148, jitter: 12, loss: 0, tested: 4, alive: 27, total: SOUL_COUNT });
        return { connectionState: state.connectionState };
      } catch (err) {
        state = { ...state, connectionState: 'disconnected' };
        emitState();
        emitSoul({ phase: 'error', message: err.code === 'ABORTED' ? null : err.message });
        if (err.code === 'ABORTED') return { cancelled: true };
        throw err;
      }
    },
    onSoulProgress: on('soul'),
  };
}
