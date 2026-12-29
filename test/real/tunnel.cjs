'use strict';
// The app's own VPN core on a real Windows machine: real xray, real wintun
// adapter, real routes, registry and firewall, checked from other processes.
//
// CHANGES THE NETWORK OF THE MACHINE IT RUNS ON, so it refuses to start outside
// a CI runner. See .github/workflows/real-tunnel.yml.
//
// Two stand-ins make every answer certain instead of likely:
//   the ISP      a network adapter ("isp") with the machine's default route, an
//                IPv6 address and a router that is also the DNS server. It
//                passes everything on to the real internet, except plain HTTP,
//                which it answers itself with the word ISP (ISP6 over IPv6).
//                Whoever gets that word left the machine outside the tunnel.
//                Like the real thing, its DNS lies about two names.
//   the server   an xray server behind that ISP, which answers plain HTTP with
//                the word SERVER. Whoever gets that came out of the tunnel.
//
// Afterwards the same on the machine's real card, with a server of the app's
// public pool. The log is public: no address of a server is printed.
if (!process.env.GITHUB_ACTIONS) {
  console.error('This changes routes, DNS, proxy and firewall. CI only.');
  process.exit(2);
}

const { spawn, execFile, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const { createVpnCore } = require('../../electron/vpn/index.cjs');
const { SoulPool } = require('../../electron/lib/soulPool.cjs');
const { parseLink } = require('../../electron/lib/parsers.cjs');
const serverTest = require('../../electron/lib/serverTest.cjs');
const card = require('../../electron/lib/card.cjs');
const { normalizeRule } = require('../../electron/lib/routing/rules.cjs');

const assets = path.join(root, 'bin');
const xrayBin = path.join(assets, 'win-x64', 'xray.exe');
const work = path.join(os.tmpdir(), 'sc-real');
const UUID = '11111111-2222-4333-8444-555555555555';
const SERVER = '93.184.216.7'; // never reached: the stand-in ISP keeps it here
const V6 = '2606:4700:4700::1111';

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

// ---- asking from another process ----

const CURL = path.join(process.env.SystemRoot, 'System32', 'curl.exe');
async function curl(...args) {
  const t = Date.now();
  const r = await run(CURL, ['-s', '--noproxy', '*', '--max-time', '15', ...args]);
  return { ok: r.ok, ms: Date.now() - t, text: r.ok ? r.out.replace(/\s+/g, ' ').slice(0, 60) : `curl exit ${r.code}` };
}
const viaV4 = () => curl('http://1.1.1.1/');
const viaName = () => curl('http://example.com/');
const viaV6 = () => curl('-g', `http://[${V6}]/`);
const https = (url = 'https://www.gstatic.com/generate_204') => curl('-o', 'NUL', '-w', '%{http_code}', url);
const expect = async (asked, word, what) => {
  const r = await asked;
  check(r.text === word, what, `${r.text} ${r.ms}ms`);
  return r;
};

// ---- the app's core, with the settings a fresh install has ----

const data = { systemProxyDesired: true };
const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
const settings = {
  socksPort: 10808, httpPort: 10809, socksHost: '127.0.0.1', httpHost: '127.0.0.1', xrayLogLevel: 'warning',
  tunDns: '1.1.1.1, 8.8.8.8', autoReconnect: true, reconnectAttempts: 5, reconnectDelayMs: 1000,
  failoverEnabled: false, failoverMode: 'balanced', backupMonitoring: false, killSwitchEnabled: false, customBypass: '',
};
const link = (name, address, port = 24443, query = '') => ({ ...parseLink(`vless://${UUID}@${address}:${port}?type=tcp${query}#${name}`), id: name });
data.profiles = [
  link('one', SERVER), link('two', SERVER), link('named', `${SERVER.replace(/\./g, '-')}.sslip.io`),
  link('self-signed', SERVER, 24444, '&security=tls&sni=server.example&allowInsecure=1&fp=chrome'),
];
const policy = { mode: 'proxy', lanDirect: true, rules: [] };
const logs = [];
let quiet = false; // with a real server: nothing that could carry its address
const makeCore = (overrides = {}) => createVpnCore({
  store, xrayBin, xrayAssetDir: assets, workDir: path.join(work, 'app'),
  getSettings: () => settings,
  findProfile: (id) => data.profiles.find((p) => p.id === id),
  getRoutingPolicy: () => policy,
  notify: (title, body) => { if (!quiet) console.log(`      notify: ${title} / ${body}`); },
  emit: () => {},
  log: (m) => logs.push(String(m)),
  ...overrides,
});

// A copy of the app that connects and then waits to be killed.
if (process.argv[2] === 'crash') {
  store.set('connectionMode', 'tun');
  makeCore().connect('one').then(() => { fs.writeFileSync(path.join(work, 'up'), ''); setInterval(() => {}, 1000); });
} else {
  process.chdir(root);
  main().catch((err) => { console.error(err); process.exit(1); });
}

async function main() {
  fs.mkdirSync(path.join(work, 'xray'), { recursive: true });
  // The stand-ins run from their own copy: the app stops an xray of its own
  // path that it finds at start-up.
  for (const f of ['xray.exe', 'wintun.dll']) fs.copyFileSync(path.join(path.dirname(xrayBin), f), path.join(work, 'xray', f));
  const standIn = path.join(work, 'xray', 'xray.exe');
  const xray = (name, config) => {
    const file = path.join(work, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(config));
    return spawn(standIn, ['run', '-c', file], { windowsHide: true, env: { ...process.env, XRAY_LOCATION_ASSET: assets }, stdio: 'ignore' });
  };
  const marker = (port, word) => new Promise((r) => { http.createServer((_q, s) => s.end(word)).listen(port, '127.0.0.1', r); });
  await marker(18080, 'SERVER');
  await marker(18084, 'ISP');
  await marker(18086, 'ISP6');

  const real = await ps('(Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1).InterfaceAlias');
  const toReal = { protocol: 'freedom', tag: 'real', streamSettings: { sockopt: { interface: real } }, settings: { domainStrategy: 'UseIPv4' } };
  const to = (tag, redirect) => ({ protocol: 'freedom', tag, settings: { redirect } });
  const cert = JSON.parse(execFileSync(standIn, ['tls', 'cert', '--domain=server.example'], { encoding: 'utf8' }));
  const inbound = (port, streamSettings) => ({
    listen: '127.0.0.1', port, protocol: 'vless', settings: { clients: [{ id: UUID }], decryption: 'none' }, streamSettings,
  });
  xray('server', {
    log: { loglevel: 'none' },
    inbounds: [inbound(24443), inbound(24444, { network: 'tcp', security: 'tls', tlsSettings: { certificates: [cert] } })],
    outbounds: [toReal, to('word', '127.0.0.1:18080')],
    routing: { rules: [{ type: 'field', port: 80, network: 'tcp', outboundTag: 'word' }] },
  });
  const ispLog = path.join(work, 'isp.log');
  const isp = xray('isp', {
    log: { loglevel: 'warning', access: ispLog },
    dns: { hosts: { 'full:www.gstatic.com': '10.10.34.34', 'full:lied.example': '10.10.34.34' }, servers: ['8.8.4.4'], queryStrategy: 'UseIPv4' },
    inbounds: [{ protocol: 'tun', tag: 'in', settings: { name: 'isp', MTU: 1500 } }],
    outbounds: [toReal, to('one', '127.0.0.1:24443'), to('two', '127.0.0.1:24444'), to('word', '127.0.0.1:18084'), to('word6', '127.0.0.1:18086'),
      { protocol: 'dns', tag: 'router' }],
    routing: {
      rules: [
        { type: 'field', inboundTag: ['in'], ip: ['192.0.2.1'], port: 53, outboundTag: 'router' },
        { type: 'field', ip: [SERVER], port: 24443, outboundTag: 'one' },
        { type: 'field', ip: [SERVER], port: 24444, outboundTag: 'two' },
        { type: 'field', ip: ['::/0'], port: 80, network: 'tcp', outboundTag: 'word6' },
        { type: 'field', port: 80, network: 'tcp', outboundTag: 'word' },
      ],
    },
  });
  await until(() => ps('(Get-NetAdapter isp -EA 0).ifIndex'));
  const lease = (ip) => ps(`Get-NetIPAddress -InterfaceAlias isp -AddressFamily IPv4 -EA 0 | Remove-NetIPAddress -Confirm:$false;
    Get-NetRoute -InterfaceAlias isp -DestinationPrefix 0.0.0.0/0 -EA 0 | Remove-NetRoute -Confirm:$false;
    New-NetIPAddress -InterfaceAlias isp -IPAddress ${ip} -PrefixLength 24 -DefaultGateway 192.0.2.1 | Out-Null;
    Set-NetIPInterface -InterfaceAlias isp -InterfaceMetric 1;
    Set-DnsClientServerAddress -InterfaceAlias isp -ServerAddresses 192.0.2.1`);
  await lease('192.0.2.2');
  await ps("New-NetIPAddress -InterfaceAlias isp -IPAddress 2001:db8:66::2 -PrefixLength 64 | Out-Null; New-NetRoute -DestinationPrefix '::/0' -InterfaceAlias isp -NextHop '::' -RouteMetric 1 | Out-Null");
  await sleep(5000);

  const dumpLogs = () => console.log(logs.splice(0).filter((l) => !/accepted|from tcp|from udp|app\/dns/.test(l)).slice(-25).map((l) => `      ${l}`).join('\n'));
  const vpn = makeCore();
  const connect = async (id, core = vpn) => {
    try { await core.connect(id); return true; } catch (e) { if (!quiet) console.log(`      connect: ${e.message}`); return false; }
  };
  const tunRoutes = () => ps("(Get-NetRoute -EA 0 | ? { $_.InterfaceAlias -like 'soulconnection*' -or $_.NextHop -eq '10.90.90.1' } | % { $_.DestinationPrefix }) -join ' '");
  const serverRoutes = () => ps(`(Get-NetRoute -DestinationPrefix ${SERVER}/32 -EA 0 | % { $_.NextHop }) -join ' '`);
  const inet = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'";
  const runOnce = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce'";
  const proxyState = () => ps(`$p=Get-ItemProperty ${inet}; "$($p.ProxyEnable)|$($p.ProxyServer)|$($p.AutoConfigURL)"`);

  section('before');
  await expect(viaV4(), 'ISP', 'IPv4 leaves through the stand-in ISP');
  await expect(viaV6(), 'ISP6', 'and so does IPv6');
  await expect(curl('http://lied.example/'), 'ISP', 'the ISP lies about a name');
  check(!(await https()).ok, 'and a site it lies about does not open');

  section('full tunnel');
  store.set('connectionMode', 'tun');
  check(await connect('one'), 'connects');
  await expect(viaV4(), 'SERVER', 'an IPv4 address, right after "connected"');
  await expect(viaV6(), 'SERVER', 'an IPv6 address');
  await expect(viaName(), 'SERVER', 'a name');
  await expect(curl('--resolve', `x.example:80:[${V6}],1.1.1.1`, 'http://x.example/'), 'SERVER', 'a name with both addresses');
  await expect(curl('http://lied.example/'), 'SERVER', 'a name the ISP lies about');
  await expect(https(), '204', 'https to a site the ISP lies about');
  await expect(https('https://gemini.google.com/robots.txt'), '200', 'https to Gemini');
  const source = await ps(`$s=New-Object Net.Sockets.Socket('InterNetworkV6','Dgram','Udp'); $s.Connect('${V6}',9); $s.LocalEndPoint.Address.ToString()`);
  check(source.startsWith('fd5c:'), 'IPv6 gets our private address, so Windows prefers IPv4', source.split(':')[0]);
  note('routes', await tunRoutes());
  dumpLogs();

  section('dns');
  const asked = () => (fs.readFileSync(ispLog, 'utf8').match(/udp:192\.0\.2\.1:53/g) || []).length;
  const before = asked();
  await ps("1..5 | % { Resolve-DnsName \"q$_-$(Get-Random).example.com\" -Type A -EA 0 -QuickTimeout | Out-Null }");
  note('of 5 new names, queries that also reached the router\'s own DNS', asked() - before);
  const txt = Date.now();
  await ps('Resolve-DnsName example.com -Type TXT -DnsOnly -EA 0 | Out-Null');
  check(Date.now() - txt < 5000, 'a query for something else than an address is answered at once', `${Date.now() - txt}ms`);

  section('measuring another server from inside the tunnel');
  const word = (options) => new Promise((resolve) => {
    http.get({ host: '1.1.1.1', timeout: 8000, ...options }, (res) => { res.on('data', (d) => resolve(String(d))); }).on('error', (e) => resolve(e.code));
  });
  note('a plain socket of the app arrives at', await word({}));
  check((await word(card.bind('1.1.1.1'))) === 'ISP', 'a measuring socket goes past the tunnel');
  const ping = await serverTest.realPing(data.profiles[1], { xrayBin, xrayAssetDir: assets, workRoot: path.join(work, 'app') }).catch((e) => e);
  check(ping.avg > 0, 'a full test of another server works', ping.avg ? `${ping.avg}ms` : ping.message);

  section('a rule: direct');
  await vpn.disconnect();
  policy.mode = 'smart';
  policy.rules = [normalizeRule({ domain: 'example.com', route: 'direct' })];
  check(await connect('one'), 'connects');
  await expect(viaName(), 'ISP', 'the direct site goes out by itself');
  await expect(viaV4(), 'SERVER', 'the rest still goes through the server');
  policy.mode = 'proxy'; policy.rules = [];

  section('other servers');
  check(await connect('named'), 'switches to a server given by name');
  await expect(viaName(), 'SERVER', 'traffic passes');
  check(await connect('self-signed'), 'switches to a server with its own certificate (allowInsecure)');
  await expect(viaName(), 'SERVER', 'traffic passes');

  section('ten connects, switches and disconnects');
  let good = 0;
  for (let i = 0; i < 10; i++) {
    const ok = await connect(i % 2 ? 'one' : 'two');
    const r = await viaV4();
    let left = 'ISP';
    if (i % 3 === 2) { await vpn.disconnect(); left = (await viaV4()).text; }
    if (ok && r.text === 'SERVER' && left === 'ISP') good++;
    else { console.log(`      round ${i + 1}: ${r.text}, after disconnect ${left}`); dumpLogs(); }
  }
  check(good === 10, 'every round', `${good} of 10`);

  section('the network changes underneath');
  if (!vpn.isConnected) await connect('one');
  let session = vpn.session;
  await lease('192.0.2.3');
  check(await until(() => vpn.session && vpn.session !== session), 'a new address on the card reopens the tunnel');
  await expect(viaV4(), 'SERVER', 'traffic passes');

  section('xray killed from outside');
  session = vpn.session;
  const appXray = () => ps(`(Get-Process xray -EA 0 | ? Path -eq '${xrayBin}').Id`);
  await run('taskkill', ['/f', '/pid', await appXray()]);
  check(await until(() => vpn.session && vpn.session !== session), 'reconnects by itself');
  await expect(viaV4(), 'SERVER', 'traffic passes');

  section('disconnect');
  await vpn.disconnect();
  check((await tunRoutes()) === '', 'no route is left', await tunRoutes());
  check((await serverRoutes()) === '', 'no route to the server is left', await serverRoutes());
  check((await ps("(Get-NetAdapter 'soulconnection*' -EA 0).Name")) === '', 'no adapter is left');
  check((await proxyState()).startsWith('0|'), 'no system proxy is left', await proxyState());
  await expect(viaV4(), 'ISP', 'IPv4 is direct again');
  await expect(viaV6(), 'ISP6', 'IPv6 is direct again');

  section('the app is killed while connected');
  const app = spawn(process.execPath, [__filename, 'crash'], { stdio: 'inherit' });
  await until(() => fs.existsSync(path.join(work, 'up')));
  await expect(viaV4(), 'SERVER', 'it was connected');
  app.kill('SIGKILL');
  await sleep(1500);
  note('its xray lives on', (await appXray()) !== '');
  const next = makeCore();
  await next.recoverFromUnclean();
  check((await tunRoutes()) === '' && (await appXray()) === '', 'the next start cleans up');
  await expect(viaV4(), 'ISP', 'the internet is back');
  check(await connect('one', next), 'and it connects again');
  await expect(viaV4(), 'SERVER', 'traffic passes');
  await next.shutdown();

  section('system proxy');
  store.set('connectionMode', 'proxy');
  const wininet = () => ps("try { ([string](Invoke-WebRequest http://example.com/ -UseBasicParsing -TimeoutSec 15).Content) } catch { \"error $_\" }");
  check((await wininet()) === 'ISP', 'without it a program is direct');
  await connect('one');
  check((await wininet()) === 'SERVER', 'a program that follows Windows goes through the server');
  // What Windows would run at the next sign-in, had it been shut down now.
  const offAtLogon = await ps(`(Get-ItemProperty ${runOnce}).SoulConnectionProxyOff`);
  vpn.systemProxy.stop();
  execFileSync('cmd.exe', ['/d', '/s', '/c', `"${offAtLogon}"`], { stdio: 'ignore', windowsVerbatimArguments: true });
  check((await proxyState()).startsWith('0|'), 'the sign-in entry switches it off', await proxyState());
  await vpn.syncSystemProxy('drift');
  await vpn.disconnect();
  check((await wininet()) === 'ISP' && (await proxyState()).startsWith('0|'), 'it is off after disconnect', await proxyState());
  check((await ps(`(Get-ItemProperty ${runOnce} -EA 0).SoulConnectionProxyOff`)) === '', 'and so is the sign-in entry');

  const pac = 'http://127.0.0.1:9/my.pac';
  await ps(`Set-ItemProperty ${inet} AutoConfigURL '${pac}'`);
  await connect('one');
  check((await proxyState()).endsWith('|'), 'a PAC script of the user steps aside', await proxyState());
  await vpn.disconnect();
  check((await proxyState()).endsWith(pac), 'and comes back', await proxyState());
  await ps(`Remove-ItemProperty ${inet} AutoConfigURL -EA 0; Set-ItemProperty ${inet} ProxyServer '127.0.0.1:10808'; Set-ItemProperty ${inet} ProxyEnable 1`);
  await vpn.syncSystemProxy('drift');
  check((await proxyState()).startsWith('1|127.0.0.1:10808'), "another program's proxy is left alone while we are idle", await proxyState());
  await ps(`Set-ItemProperty ${inet} ProxyEnable 0; Remove-ItemProperty ${inet} ProxyServer -EA 0`);

  section('kill switch');
  settings.killSwitchEnabled = true;
  await connect('one');
  await vpn.disconnect();
  check(!(await viaV4()).ok, 'traffic is blocked after disconnect');
  check(await connect('two'), 'connects to one server');
  await vpn.disconnect();
  const best = async () => (await serverTest.realPing(data.profiles[0], { xrayBin, xrayAssetDir: assets, workRoot: path.join(work, 'app') })) && 'one';
  check(await vpn.connectVia(best).then(() => true, (e) => { console.log(`      ${e.message}`); return false; }), 'and to the best one');
  settings.killSwitchEnabled = false;
  await vpn.killSwitch.onSettingChanged(false, { connected: true });
  await vpn.disconnect();
  await expect(viaV4(), 'ISP', 'the internet is back');

  section('admin check on a stripped-down Windows');
  await ps('Set-Service LanmanServer -StartupType Disabled; Stop-Service LanmanServer -Force');
  note('net session, what 1.5.2 asked', (await run('net', ['session'])).ok ? 'yes' : 'no');
  const elevated = (env) => run(process.execPath, ['-e', "require('./electron/lib/elevation.cjs').isElevated().then((v) => console.log(v))"], { env });
  check((await elevated(process.env)).out === 'true', 'an administrator is recognised without the Server service');
  check((await elevated({ SystemRoot: process.env.SystemRoot, PATH: '' })).out === 'true', 'and without a PATH');

  section('a real server on the real card');
  quiet = true;
  isp.kill();
  await sleep(4000);
  const ownIp = (await curl('https://checkip.amazonaws.com')).text;
  check(/^[\d.]+$/.test(ownIp), 'the real network works');
  const pool = new SoulPool({ store, xrayBin, xrayAssetDir: assets, workRoot: path.join(work, 'app') });
  const winner = await pool.selectBest({}).catch((e) => { note('no server of the pool answered', e.name); return null; });
  if (winner) {
    data.profiles.push(winner.profile);
    store.set('connectionMode', 'tun');
    check(await connect(winner.profile.id), 'connects in full tunnel');
    const exit = await curl('https://checkip.amazonaws.com');
    check(/^[\d.]+$/.test(exit.text) && exit.text !== ownIp, 'the exit address is not ours', `${exit.ok} ${exit.ms}ms`);
    check(!(await viaV6()).ok || !/ISP/.test((await viaV6()).text), 'nothing answers outside');
    await expect(https('https://www.google.com/generate_204'), '204', 'Google');
    note('Gemini', (await https('https://gemini.google.com/app')).text);
    await vpn.disconnect();
    store.set('connectionMode', 'proxy');
    check(await connect(winner.profile.id), 'connects with the system proxy');
    const viaProxy = await ps("(Invoke-WebRequest https://checkip.amazonaws.com -UseBasicParsing -TimeoutSec 20).Content.Trim()");
    check(/^[\d.]+$/.test(viaProxy) && viaProxy !== ownIp, 'a program that follows Windows has the server\'s address');
    await vpn.disconnect();
  }
  check((await curl('https://checkip.amazonaws.com')).text === ownIp, 'our own address is back');

  await vpn.shutdown();
  console.log(`\n${failed ? `${failed} FAILED` : 'all passed'}`);
  process.exit(failed ? 1 : 0);
}
