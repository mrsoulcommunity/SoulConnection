'use strict';
// The app's own VPN core on a real Windows machine: real xray, real wintun
// adapter, real routes, registry and firewall, checked from other processes.
//
// CHANGES THE NETWORK OF THE MACHINE IT RUNS ON, so it refuses to start outside
// a CI runner. See .github/workflows/real-tunnel.yml.
//
// Two stand-ins make the answers certain instead of likely:
//   the server   an xray server on this machine that answers every plain HTTP
//                request itself, with the word SERVER. Whoever gets that word
//                came out of the tunnel.
//   the ISP      a second adapter with an IPv6 default route, whose far end
//                answers ISP6. Whoever gets that word left the machine over
//                IPv6, outside the tunnel.
//
// The log is public: no address of a server is printed.
if (!process.env.GITHUB_ACTIONS) {
  console.error('This changes routes, DNS, proxy and firewall. CI only.');
  process.exit(2);
}

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const { createVpnCore } = require('../../electron/vpn/index.cjs');
const { isElevated } = require('../../electron/lib/elevation.cjs');
const { normalizeRule } = require('../../electron/lib/routing/rules.cjs');

const xrayBin = path.join(root, 'bin', 'win-x64', 'xray.exe');
const assets = path.join(root, 'bin');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-'));
const UUID = '11111111-2222-4333-8444-555555555555';
const SERVER_PORT = 24443;
const V6 = '2606:4700:4700::1111';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (file, args, timeout = 60000) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout }, (err, out, serr) => (
    resolve({ ok: !err, code: err ? err.code : 0, out: String(out).trim(), err: String(serr).trim() })));
});
const ps = async (script) => (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])).out;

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
  return { ...r, ms: Date.now() - t, text: r.ok ? r.out.slice(0, 200) : `curl exit ${r.code}` };
}
const viaV4 = () => curl('http://1.1.1.1/');
const viaName = () => curl('http://example.com/');
const viaV6 = () => curl('-g', `http://[${V6}]/`);

// ---- the two stand-ins ----

function marker(port, word) {
  return new Promise((resolve) => {
    http.createServer((_q, s) => s.end(word)).listen(port, '127.0.0.1', resolve);
  });
}
function xray(name, config) {
  const file = path.join(work, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(config));
  const p = spawn(xrayBin, ['run', '-c', file], {
    windowsHide: true, cwd: path.dirname(xrayBin), env: { ...process.env, XRAY_LOCATION_ASSET: assets }, stdio: 'ignore',
  });
  return p;
}

async function main() {
  const card = JSON.parse(await ps(
    "Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1 InterfaceAlias, ifIndex | ConvertTo-Json"
  ));
  const own = os.networkInterfaces()[card.InterfaceAlias].find((a) => a.family === 'IPv4').address;

  await marker(18080, 'SERVER');
  await marker(18086, 'ISP6');
  xray('server', {
    log: { loglevel: 'none' },
    inbounds: [{ listen: '0.0.0.0', port: SERVER_PORT, protocol: 'vless', settings: { clients: [{ id: UUID }], decryption: 'none' } }],
    outbounds: [
      { protocol: 'freedom', tag: 'net', streamSettings: { sockopt: { interface: card.InterfaceAlias } }, settings: { domainStrategy: 'UseIPv4' } },
      { protocol: 'freedom', tag: 'word', settings: { redirect: '127.0.0.1:18080' } },
    ],
    routing: { rules: [{ type: 'field', port: 80, network: 'tcp', outboundTag: 'word' }] },
  });
  xray('isp6', {
    log: { loglevel: 'none' },
    inbounds: [{ protocol: 'tun', settings: { name: 'isp6', MTU: 1500 } }],
    outbounds: [{ protocol: 'freedom', settings: { redirect: '127.0.0.1:18086' } }],
  });
  for (let i = 0; i < 40 && !(await ps('(Get-NetAdapter isp6 -EA 0).ifIndex')); i++) await sleep(500);
  await ps("New-NetIPAddress -InterfaceAlias isp6 -IPAddress 2001:db8:66::2 -PrefixLength 64 | Out-Null; New-NetRoute -DestinationPrefix '::/0' -InterfaceAlias isp6 -NextHop '::' -RouteMetric 10 | Out-Null");
  await sleep(4000);

  // ---- the app's core, with the settings a fresh install has ----
  const data = { systemProxyDesired: true };
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
  const settings = {
    socksPort: 10808, httpPort: 10809, socksHost: '127.0.0.1', httpHost: '127.0.0.1', xrayLogLevel: 'warning',
    tunDns: '1.1.1.1, 8.8.8.8', autoReconnect: true, reconnectAttempts: 5, reconnectDelayMs: 1000,
    failoverEnabled: false, failoverMode: 'balanced', backupMonitoring: false, killSwitchEnabled: false, customBypass: '',
  };
  const server = (id, address) => ({ id, name: id, protocol: 'vless', address, port: SERVER_PORT, uuid: UUID, network: 'tcp', security: 'none' });
  data.profiles = [server('one', own), server('two', own), server('named', `${own.replace(/\./g, '-')}.sslip.io`)];
  const policy = { mode: 'proxy', lanDirect: true, rules: [] };
  const logs = [];
  const make = (dir) => createVpnCore({
    store, xrayBin, xrayAssetDir: assets, workDir: path.join(work, dir),
    getSettings: () => settings,
    findProfile: (id) => data.profiles.find((p) => p.id === id),
    getRoutingPolicy: () => policy,
    notify: (title, body) => console.log(`      notify: ${title} / ${body}`),
    emit: () => {},
    log: (m) => logs.push(String(m)),
  });
  const vpn = make('app');
  const dumpLogs = () => { console.log(logs.splice(0).filter((l) => !/accepted|from tcp|from udp/.test(l)).slice(-25).map((l) => `      ${l}`).join('\n')); };
  const connect = async (id, core = vpn) => {
    try { await core.connect(id); return true; } catch (e) { console.log(`      connect: ${e.message}`); return false; }
  };
  const tunRoutes = () => ps("(Get-NetRoute -EA 0 | ? { $_.InterfaceAlias -like 'soulconnection*' -or $_.NextHop -eq '10.90.90.1' } | % { $_.DestinationPrefix }) -join ' '");
  const inetKey = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'";
  const proxyState = () => ps(`$p=Get-ItemProperty ${inetKey}; "$($p.ProxyEnable)|$($p.ProxyServer)|$($p.AutoConfigURL)"`);

  section('before');
  note('elevated', await isElevated());
  const plain4 = await viaName();
  check(plain4.ok && plain4.text !== 'SERVER', 'the internet works without the tunnel');
  check((await viaV6()).text === 'ISP6', 'the stand-in for an ISP with IPv6 works');

  section('full tunnel');
  store.set('connectionMode', 'tun');
  check(await connect('one'), 'connects');
  const a = await viaV4(); check(a.text === 'SERVER', 'an IPv4 address is reached through the server', `${a.text} ${a.ms}ms`);
  const b = await viaName(); check(b.text === 'SERVER', 'a name is reached through the server', `${b.text} ${b.ms}ms`);
  const c = await viaV6(); check(c.text !== 'ISP6', 'IPv6 does not leave outside the tunnel', `${c.text} ${c.ms}ms`);
  const d = await curl('--resolve', `x.example:80:[${V6}],1.1.1.1`, 'http://x.example/');
  check(d.text === 'SERVER', 'a name with both addresses is reached through the server', `${d.text} ${d.ms}ms`);
  const e = await curl('-o', 'NUL', '-w', '%{http_code}', 'https://www.google.com/generate_204');
  check(e.text === '204', 'https works', `${e.text} ${e.ms}ms`);
  note('routes', await tunRoutes());
  note('adapters', await ps("(Get-NetIPInterface -AddressFamily IPv4 | ? ConnectionState -eq Connected | % { \"$($_.InterfaceAlias) metric $($_.InterfaceMetric)\" }) -join ', '"));
  note('dns servers', await ps("(Get-DnsClientServerAddress -AddressFamily IPv4 | ? { $_.ServerAddresses } | % { \"$($_.InterfaceAlias)=$($_.ServerAddresses -join '+')\" }) -join ', '"));
  dumpLogs();

  section('dns');
  await run('pktmon', ['filter', 'remove']);
  await run('pktmon', ['filter', 'add', 'dns', '-p', '53']);
  await run('pktmon', ['start', '--capture', '--comp', 'nics', '--file-name', path.join(work, 'dns.etl')]);
  await ps("1..5 | % { Resolve-DnsName \"leak$_-$(Get-Random).example.com\" -Type A -EA 0 -QuickTimeout | Out-Null }");
  await run('pktmon', ['stop']);
  await run('pktmon', ['etl2txt', path.join(work, 'dns.etl'), '--out', path.join(work, 'dns.txt')]);
  const dns = fs.existsSync(path.join(work, 'dns.txt')) ? fs.readFileSync(path.join(work, 'dns.txt'), 'utf8') : '';
  note('dns names seen on network cards', [...new Set(dns.match(/leak\d/g) || [])].join(' ') || 'none');
  note('dns packet lines', dns.split('\n').filter((l) => /leak/.test(l)).length);
  const txt = Date.now();
  await ps("Resolve-DnsName example.com -Type TXT -DnsOnly -EA 0 | Out-Null");
  note('a TXT query takes', `${Date.now() - txt}ms`);

  section('a rule: direct');
  await vpn.disconnect();
  policy.mode = 'smart';
  policy.rules = [normalizeRule({ domain: 'example.com', route: 'direct' })];
  check(await connect('one'), 'connects');
  const f = await viaName(); check(f.ok && f.text !== 'SERVER', 'the direct site goes out by itself', `${f.ok} ${f.ms}ms`);
  const g = await viaV4(); check(g.text === 'SERVER', 'the rest still goes through the server', g.text);
  policy.mode = 'proxy'; policy.rules = [];

  section('server by name');
  check(await connect('named'), 'switches to it');
  const h = await viaName(); check(h.text === 'SERVER', 'traffic passes', `${h.text} ${h.ms}ms`);

  section('ten connects, switches and disconnects');
  for (let i = 0; i < 10; i++) {
    const ok = await connect(i % 2 ? 'one' : 'two');
    const r = await viaV4();
    if (!ok || r.text !== 'SERVER') { check(false, `round ${i + 1}`, r.text); dumpLogs(); }
    if (i % 3 === 2) {
      await vpn.disconnect();
      const o = await viaV4();
      if (o.text === 'SERVER') check(false, `round ${i + 1} disconnect`, o.text);
    }
  }
  check(true, 'done');

  section('xray killed from outside');
  if (!vpn.isConnected) await connect('one');
  const pid = await ps("(Get-CimInstance Win32_Process -Filter \"Name='xray.exe'\" | ? { $_.CommandLine -like '*active-config*' }).ProcessId");
  await run('taskkill', ['/f', '/pid', pid]);
  for (let i = 0; i < 40 && !vpn.isConnected; i++) await sleep(500);
  const k = await viaV4(); check(k.text === 'SERVER', 'reconnects by itself', k.text);

  section('a second copy of the app');
  const other = make('app2');
  await other.recoverFromUnclean();
  const l = await viaV4(); note('the first copy after a second one started', l.text);
  await vpn.disconnect(); await connect('one');
  note('a second copy connects as well', await connect('two', other));
  dumpLogs();
  const l2 = await viaV4(); note('then traffic goes to', l2.text);
  await other.disconnect().catch(() => {});
  const l3 = await viaV4(); note('after the second one disconnects', l3.text);

  section('disconnect');
  await vpn.disconnect();
  await sleep(1000);
  check((await tunRoutes()) === '', 'no route is left', await tunRoutes());
  check((await ps("(Get-NetAdapter 'soulconnection*' -EA 0).Name")) === '', 'no adapter is left');
  check(!/\|http=/.test(await proxyState()), 'no system proxy is left', await proxyState());
  check((await viaName()).text !== 'SERVER', 'the internet is direct again');
  check((await viaV6()).text === 'ISP6', 'IPv6 is back');

  section('system proxy');
  store.set('connectionMode', 'proxy');
  const wininet = () => ps("try { (Invoke-WebRequest http://example.com/ -UseBasicParsing -TimeoutSec 15).Content.Substring(0,6) } catch { \"error $_\" }");
  note('without it', await wininet());
  await connect('one');
  await sleep(1500);
  check((await wininet()) === 'SERVER', 'a program that follows Windows goes through the server');
  await vpn.disconnect();
  check((await wininet()) !== 'SERVER', 'and is direct after disconnect', await proxyState());
  await ps(`Set-ItemProperty ${inetKey} AutoConfigURL 'http://127.0.0.1:18080/my.pac'`);
  await connect('one');
  note('with a PAC script of the user, connected', await proxyState());
  await vpn.disconnect();
  note('with a PAC script of the user, after', await proxyState());
  await ps(`Remove-ItemProperty ${inetKey} AutoConfigURL -EA 0; Set-ItemProperty ${inetKey} ProxyServer '127.0.0.1:10808'; Set-ItemProperty ${inetKey} ProxyEnable 1`);
  await vpn.systemProxy.reconcile({ reason: 'drift' });
  note("another program's proxy on 127.0.0.1:10808 while we are off", await proxyState());
  await ps(`Set-ItemProperty ${inetKey} ProxyEnable 0; Remove-ItemProperty ${inetKey} ProxyServer -EA 0`);

  section('kill switch');
  settings.killSwitchEnabled = true;
  note('firewall profiles', await ps("(Get-NetFirewallProfile | % { \"$($_.Name) $($_.Enabled) $($_.DefaultOutboundAction)\" }) -join ', '"));
  await connect('one');
  await vpn.disconnect();
  const m = await viaV4(); check(!m.ok, 'traffic is blocked after disconnect', m.text);
  const n = await run(CURL, ['-s', '--max-time', '10', '-x', 'http://127.0.0.1:1', 'http://x/']);
  note('loopback', n.code);
  const soul = xray('probe', {
    log: { loglevel: 'none' }, inbounds: [{ listen: '127.0.0.1', port: 19999, protocol: 'http' }], outbounds: [{ protocol: 'freedom' }],
  });
  await sleep(2500);
  const o = await run(CURL, ['-s', '--noproxy', '', '-x', 'http://127.0.0.1:19999', '--max-time', '10', 'http://1.1.1.1/', '-o', 'NUL', '-w', '%{http_code}']);
  note('xray.exe itself while blocked (its own allow rule)', `${o.code} ${o.out}`);
  soul.kill();
  check(await connect('one'), 'connects again');
  settings.killSwitchEnabled = false;
  await vpn.killSwitch.onSettingChanged(false, { connected: true });
  await vpn.disconnect();
  check((await viaV4()).ok, 'the internet is back');

  section('admin check without the Server service');
  await ps('Stop-Service LanmanServer -Force');
  const probe = await run(process.execPath, ['-e', "require('./electron/lib/elevation.cjs').isElevated().then((v) => console.log(v))"]);
  note('isElevated with LanmanServer stopped', probe.out);

  await vpn.shutdown();
  console.log(`\n${failed ? `${failed} FAILED` : 'all passed'}`);
  process.exit(failed ? 1 : 0);
}

process.chdir(root);
main().catch((err) => { console.error(err); process.exit(1); });
