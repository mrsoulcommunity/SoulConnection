'use strict';
// The OS half of Tunnel Mode.
//
// WHY THIS EXISTS
// ---------------
// Xray's `tun` inbound is a low-level primitive: its entire config schema is
// {name, MTU, user_level} (verified against the protobuf descriptor embedded in
// the shipped binary), and the binary contains WintunCreateAdapter but *no*
// route, address or DNS APIs at all. It creates a Wintun adapter, reads packets
// off it, and nothing else.
//
// Everything that makes those packets actually arrive -- giving the adapter an
// address, installing routes, pointing DNS at it, and keeping the tunnel's own
// connection to the server outside the tunnel -- is the application's job. That
// work was never written, which is why Tunnel Mode created an adapter that
// Windows had no reason to send anything to: apps set to "Direct" simply used
// the physical NIC, unproxied.
//
// HOW THE ROUTING WORKS
// ---------------------
// Rather than replacing the system default route (destructive, and awkward to
// put back), this installs the two halves of the address space as /1 routes:
//
//     0.0.0.0/1    -> tun gateway
//     128.0.0.0/1  -> tun gateway
//
// Together they cover everything, and both are strictly more specific than the
// real 0.0.0.0/0, so they win on longest-prefix match while the original
// default route stays untouched underneath. Removing them restores normal
// routing exactly, with no need to remember what was there before.
//
// The one thing that must NOT go through the tunnel is xray's own connection to
// the proxy server -- that would be a routing loop. A host route for each
// server IP, pointed at the real gateway, is pinned before the /1 routes go in.
//
// IPv6 IS CAPTURED THE SAME WAY
// -----------------------------
// ::/1 and 8000::/1, on an address of our own. Without them everything that has
// an IPv6 address left the machine around the tunnel, so on a line with IPv6
// Gemini saw Iran and "what is my IP" showed the old address while the app said
// "connected". Captured and not blocked in the firewall, for three reasons:
// the routes live on the adapter and vanish with it, so a crash leaves nothing
// behind; sniffing recovers the site's name, so a site reached over IPv6 also
// works through a server that has none; and a private (fd00::/8) source address
// makes Windows prefer IPv4 for a name that has both. A machine that refuses
// the routes and yet has IPv6 is told so (`v6Leaks`), not refused: its IPv4
// is in the tunnel.
//
// WHY THE ADDRESS STEP IS NOT JUST ONE netsh CALL
// -----------------------------------------------
// It used to be `netsh interface ip set address`, by ifIndex and then by name.
// On a number of Windows 10 machines both failed, and the user was shown
// nothing but an echo of our own command line. Three separate things were
// going on:
//
//   * netsh writes its errors to STDOUT, while execFile's err.message is only
//     "Command failed: <argv>". Preferring err.message over stdout threw the
//     actual reason away. detailOf() now picks the text that says something.
//   * `set address ... static` goes through the DHCP client to turn DHCP off on
//     the interface. With the "DHCP Client" service disabled -- common on
//     "debloated" Windows 10 installs -- it refuses outright. New-NetIPAddress
//     talks to the IP stack directly and does not care, so it goes first and
//     netsh is the fallback.
//   * A Wintun adapter that has just appeared is not always ready to take an
//     address yet, and netsh sometimes reports failure for an address it did
//     in fact apply. So success is judged by asking the stack whether the
//     address is there, and the whole sequence is retried a few times before
//     giving up.
//
// WHY THE ROUTES ARE CHECKED AFTERWARDS
// -------------------------------------
// route.exe exits 0 when an add is refused: it prints "The route addition
// failed: ..." and returns success (only a missing elevation exits 1). Its exit
// code was the only thing looked at, so a refused route left the app saying
// "connected" with every program still on the physical NIC -- and the exit-IP
// panel, which asks through the local proxy port, agreed. So the stack is asked
// whether the routes are there, and New-NetRoute gets a try at a missing one.
// A missing /1 route is fatal. A missing server host route is only logged: xray
// names the network card itself (see onCard in xrayConfig.cjs), so the tunnel
// works without it, and for a server on 127.0.0.1 Windows refuses it rightly.
const { execFile } = require('child_process');
const net = require('net');
const dns = require('dns');
const os = require('os');
const card = require('./card.cjs');

const ADDRESS_V6 = 'fd5c:90:90::2';

const ADAPTER_WAIT_MS = 15000;
const ADAPTER_POLL_MS = 250;
const ADDRESS_ATTEMPTS = 3;
const ADDRESS_RETRY_MS = 1000;

function run(file, args, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err ? (err.code ?? 1) : 0,
        out: (stdout || '').toString(),
        err: ((stderr || '') + (err && !stderr ? err.message : '')).toString(),
      });
    });
  });
}

// The text worth showing a user from a failed command. netsh reports its
// failures on stdout, and when stderr is empty `err` is execFile's
// "Command failed: <argv>", which only repeats what we ran -- so that loses to
// real output, never the other way round.
function detailOf(r) {
  if (!r) return '';
  const err = String(r.err || '').trim();
  const out = String(r.out || '').trim();
  const text = (err && !/^Command failed:/i.test(err)) ? err : (out || err);
  return text.replace(/\s+/g, ' ').trim();
}

// PowerShell is used for the queries that have no reasonable netsh equivalent
// (interface index lookup, best-route discovery). Output is JSON so nothing
// depends on locale-specific table formatting -- `route print` and `netsh`
// output are translated on non-English Windows and cannot be parsed safely.
function makeShell(exec) {
  const ps = (script) => exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
  ]);
  const psJson = async (script) => {
    const r = await ps(`$ErrorActionPreference='Stop'; ${script} | ConvertTo-Json -Compress -Depth 4`);
    if (!r.ok) return null;
    const text = r.out.trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  return { ps, psJson };
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Both arrive here already checked (an integer index, a literal IPv4 address,
// a numeric prefix), which is what makes interpolating them into a script safe.
// The failure is written to stdout as the bare exception message: PowerShell's
// own error rendering on stderr is several lines of position markers that would
// bury it.
function assignAddressScript(ifIndex, address, prefixLength) {
  return "$ErrorActionPreference='Stop'; try { "
    + `$i=${ifIndex}; `
    + '$have=@(Get-NetIPAddress -InterfaceIndex $i -AddressFamily IPv4 -ErrorAction SilentlyContinue); '
    + `if (-not ($have | Where-Object { $_.IPAddress -eq '${address}' -and $_.PrefixLength -eq ${prefixLength} })) { `
    // No duplicate check on an adapter with nobody else on it: until it ends (up
    // to three seconds) the address cannot be used, though we say "connected".
    + 'Set-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -Dhcp Disabled -DadTransmits 0 -ErrorAction SilentlyContinue; '
    + '$have | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue; '
    + `New-NetIPAddress -InterfaceIndex $i -AddressFamily IPv4 -IPAddress '${address}' -PrefixLength ${prefixLength} | Out-Null `
    + "}; 'ok' } catch { [Console]::Out.Write($_.Exception.Message); exit 1 }";
}

// Leaves a route that is already there alone.
const ensure = (r) => `if (-not (Get-NetRoute -DestinationPrefix '${r.prefix}' -InterfaceIndex ${r.ifIndex} -ErrorAction SilentlyContinue)) { `
  + `New-NetRoute -DestinationPrefix '${r.prefix}' -InterfaceIndex ${r.ifIndex} -NextHop '${r.nextHop}' -RouteMetric ${r.metric} -PolicyStore ActiveStore | Out-Null }; `;

// Exit 0 means every `capture` route is in place; a refused `pins` route is a
// line of output.
function ensureRoutesScript({ pins, capture }) {
  return "$ErrorActionPreference='Stop'; "
    + pins.map((r) => `try { ${ensure(r)}} catch { [Console]::Out.WriteLine('${r.prefix}: ' + $_.Exception.Message) }; `).join('')
    + `try { ${capture.map(ensure).join('')}} catch { [Console]::Out.Write($_.Exception.Message); exit 1 }`;
}

// A failure counts (exit 1) only on a machine that has an IPv6 way out.
function captureV6Script(ifIndex, metric) {
  return "$ErrorActionPreference='Stop'; try { "
    + `Set-NetIPInterface -InterfaceIndex ${ifIndex} -AddressFamily IPv6 -DadTransmits 0 -ErrorAction SilentlyContinue; `
    + `if (-not (Get-NetIPAddress -InterfaceIndex ${ifIndex} -IPAddress '${ADDRESS_V6}' -ErrorAction SilentlyContinue)) { `
    + `New-NetIPAddress -InterfaceIndex ${ifIndex} -AddressFamily IPv6 -IPAddress '${ADDRESS_V6}' -PrefixLength 64 -PolicyStore ActiveStore | Out-Null }; `
    + ['::/1', '8000::/1'].map((prefix) => ensure({ prefix, ifIndex, nextHop: '::', metric })).join('')
    + "} catch { [Console]::Out.Write($_.Exception.Message); if (Get-NetRoute -DestinationPrefix '::/0' -ErrorAction SilentlyContinue) { exit 1 } }";
}

function hasAddressScript(ifIndex, address) {
  return `@(Get-NetIPAddress -InterfaceIndex ${ifIndex} -AddressFamily IPv4 -IPAddress '${address}' -ErrorAction SilentlyContinue).Count`;
}

// Resolve the server address to every IP we might dial, so each can be pinned
// outside the tunnel. An address that is already an IP needs no lookup.
async function resolveServerIps(address) {
  if (!address) return [];
  const clean = String(address).replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) return [clean];
  if (net.isIP(clean)) return [];
  try {
    const res = await dns.promises.lookup(clean, { all: true, verbatim: false });
    return res.map((r) => r.address).filter((ip) => net.isIPv4(ip));
  } catch {
    return [];
  }
}

class TunNetwork {
  /**
   * @param {object}   [opts]
   * @param {Function} [opts.log]
   * @param {Function} [opts.exec]   (file, args) -> {ok, code, out, err}; the real
   *                                 one spawns, tests pass a fake
   * @param {Function} [opts.sleep]  ms -> Promise
   */
  constructor({ log = () => {}, exec = run, sleep = defaultSleep } = {}) {
    this.log = log;
    this.exec = exec;
    this.sleep = sleep;
    const { ps, psJson } = makeShell(exec);
    this.ps = ps;
    this.psJson = psJson;
    this.applied = null; // { adapterName, ifIndex, serverIps, gatewayIfIndex, gatewayNextHop }
  }

  /**
   * Wait for the Wintun adapter xray creates to show up, and return its
   * ifIndex. Creation is asynchronous with respect to xray reporting "started",
   * so this has to poll rather than assume.
   */
  async waitForAdapter(name, timeoutMs = ADAPTER_WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const info = await this.psJson(
        `Get-NetAdapter -Name '${name.replace(/'/g, "''")}' -ErrorAction SilentlyContinue `
        + '| Select-Object -First 1 ifIndex, Name, Status'
      );
      if (info && Number.isInteger(info.ifIndex) && info.ifIndex > 0) return info;
      if (Date.now() > deadline) return null;
      await this.sleep(ADAPTER_POLL_MS);
    }
  }

  /**
   * The route the machine uses to reach the internet right now, captured BEFORE
   * our own routes go in. Needed to pin the server host-route to the real path.
   */
  async currentDefaultRoute() {
    // UTF-8, because the card's name comes back too and may well be Persian.
    // Windows ranks routes by the SUM of the two metrics, so this does as well.
    // (`ifMetric` is only a column header: sorting by it ranks nothing.)
    const r = await this.psJson(
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; '
      + 'Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction SilentlyContinue '
      + '| Sort-Object -Property { $_.RouteMetric + $_.InterfaceMetric } '
      + '| Select-Object -First 1 ifIndex, NextHop, InterfaceAlias'
    );
    if (!r || !r.ifIndex) return null;
    return { ifIndex: r.ifIndex, nextHop: r.NextHop, name: r.InterfaceAlias || null };
  }

  /** The IPv4 address(es) a card holds right now; '' while it is down or gone. */
  cardAddress(name) {
    return (os.networkInterfaces()[name] || [])
      .filter((a) => a.family === 'IPv4').map((a) => a.address).join(',');
  }

  async hasAddress(ifIndex, address) {
    const r = await this.ps(hasAddressScript(ifIndex, address));
    return r.ok && parseInt(String(r.out).trim(), 10) > 0;
  }

  /**
   * Put `address/prefixLength` on the tunnel adapter, by whichever mechanism
   * this Windows accepts (see the header for why there are three). Returns the
   * interface identifier netsh should use from here on, or throws with the most
   * informative failure text collected.
   */
  async assignAddress({ ifIndex, adapterName, address, prefixLength }) {
    const mask = maskFromPrefix(prefixLength);
    const strategies = [
      {
        label: 'New-NetIPAddress',
        iface: String(ifIndex),
        run: () => this.ps(assignAddressScript(ifIndex, address, prefixLength)),
      },
      {
        label: 'netsh by index',
        iface: String(ifIndex),
        run: () => this.exec('netsh', ['interface', 'ip', 'set', 'address', `name=${ifIndex}`, 'static', address, mask]),
      },
      {
        // Some Windows builds reject `name=<index>`; the literal name is then
        // what DNS and teardown must use too, so both halves agree.
        label: 'netsh by name',
        iface: adapterName,
        run: () => this.exec('netsh', ['interface', 'ip', 'set', 'address', `name=${adapterName}`, 'static', address, mask]),
      },
    ];

    const failures = new Map();
    for (let attempt = 1; attempt <= ADDRESS_ATTEMPTS; attempt++) {
      for (const s of strategies) {
        const r = await s.run();
        if (r.ok) return s.iface;
        // A non-zero exit is not proof of failure: check what the stack holds.
        if (await this.hasAddress(ifIndex, address)) {
          this.log(`[tun] ${s.label} reported failure but the address is in place`);
          return s.iface;
        }
        const detail = detailOf(r);
        if (detail) failures.set(s.label, detail);
        this.log(`[tun] ${s.label} failed (attempt ${attempt}/${ADDRESS_ATTEMPTS}): ${detail}`);
      }
      if (attempt < ADDRESS_ATTEMPTS) await this.sleep(ADDRESS_RETRY_MS);
    }
    const summary = [...failures.values()].join(' / ').slice(0, 300) || 'خطای نامشخص';
    throw new Error(`تنظیم آدرس روی آداپتور تانل ناموفق بود: ${summary}`);
  }

  // Best effort, like it always was: an adapter with no DNS of its own still
  // works through the physical NIC's resolver, it just loses the hijack.
  async setDns(ifIndex, ifaceName, dnsServers) {
    const list = (Array.isArray(dnsServers) ? dnsServers : []).filter((ip) => net.isIP(ip));
    if (!list.length) return;
    const r = await this.ps(
      `Set-DnsClientServerAddress -InterfaceIndex ${ifIndex} `
      + `-ServerAddresses ${list.map((ip) => `'${ip}'`).join(',')} -ErrorAction Stop`
    );
    if (r.ok) return;
    await this.exec('netsh', ['interface', 'ip', 'set', 'dnsservers', `name=${ifaceName}`, 'static', list[0], 'primary', 'validate=no']);
    for (let i = 1; i < list.length; i++) {
      await this.exec('netsh', ['interface', 'ip', 'add', 'dnsservers', `name=${ifaceName}`, list[i], `index=${i + 1}`, 'validate=no']);
    }
  }

  get isApplied() {
    return !!this.applied;
  }

  /**
   * Bring the adapter into service: address, DNS, server pin-routes, then the
   * two /1 routes that actually capture the machine's traffic.
   *
   * Order matters. The server pin-routes go in BEFORE the /1 routes, so there
   * is never a window where xray's own connection to the server could be
   * captured by the tunnel it is building.
   */
  async apply({
    adapterName,
    address = '10.90.90.2',
    prefixLength = 24,
    gateway = '10.90.90.1',
    dnsServers = ['1.1.1.1', '8.8.8.8'],
    serverAddress = null,
    defaultRoute = null,
    metric = 1,
  }) {
    if (!net.isIPv4(address) || !Number.isInteger(prefixLength) || prefixLength < 1 || prefixLength > 32) {
      throw new Error('آدرس آداپتور تانل نامعتبر است.');
    }
    const adapter = await this.waitForAdapter(adapterName);
    if (!adapter) {
      throw new Error(
        `آداپتور تانل («${adapterName}») ساخته نشد. VPNهای دیگر را ببند و یک بار ویندوز را ری‌استارت کن.`
      );
    }
    const ifIndex = adapter.ifIndex;
    this.log(`[tun] adapter ${adapterName} is ifIndex ${ifIndex}`);

    // Captured before we touch the table, so cleanup and pinning both refer to
    // the machine's real path to the internet.
    const def = defaultRoute || await this.currentDefaultRoute();
    const serverIps = await resolveServerIps(serverAddress);
    this.log(`[tun] default via ${def ? def.nextHop + ' if' + def.ifIndex : 'unknown'}; server ips ${serverIps.join(',') || 'none'}`);

    // Record what we are about to do BEFORE doing it: a failure halfway through
    // still has to be fully undoable.
    this.applied = {
      adapterName, ifIndex, ifaceName: String(ifIndex), serverIps,
      gatewayIfIndex: def ? def.ifIndex : null,
      gatewayNextHop: def ? def.nextHop : null,
      gateway,
      dnsServers,
    };

    // 1. Address on the tunnel adapter.
    let ifaceName;
    try {
      ifaceName = await this.assignAddress({ ifIndex, adapterName, address, prefixLength });
    } catch (e) {
      await this.teardown();
      throw e;
    }
    this.applied.ifaceName = ifaceName;

    // 2. DNS on the tunnel adapter. Queries are hijacked by xray's routing
    //    (port 53 -> dns outbound) so these addresses never have to be
    //    reachable as such -- they only have to be what Windows hands to apps.
    await this.setDns(ifIndex, ifaceName, dnsServers);

    // 3. Pin the proxy server outside the tunnel. Without this the outbound
    //    connection to the server is itself captured -> immediate loop.
    const pins = [];
    if (def && def.nextHop && def.nextHop !== '0.0.0.0') {
      for (const ip of serverIps) {
        pins.push({ prefix: `${ip}/32`, nextHop: def.nextHop, ifIndex: def.ifIndex, metric: 1 });
        // One left by a crashed run may lead to the router of another network.
        await this.exec('route', ['delete', ip, 'mask', '255.255.255.255']);
        await this.exec('route', ['add', ip, 'mask', '255.255.255.255', def.nextHop, 'metric', '1', 'if', String(def.ifIndex)]);
      }
    } else if (serverIps.length) {
      this.log('[tun] no usable default gateway found; server pin-routes skipped');
    }

    // 4. The two halves of the address space. More specific than 0.0.0.0/0, so
    //    they take precedence without disturbing it.
    for (const [dest, mask] of [['0.0.0.0', '128.0.0.0'], ['128.0.0.0', '128.0.0.0']]) {
      await this.exec('route', ['add', dest, 'mask', mask, gateway, 'metric', String(metric), 'if', String(ifIndex)]);
    }
    const rr = await this.ps(ensureRoutesScript({
      pins,
      capture: ['0.0.0.0/1', '128.0.0.0/1'].map((prefix) => ({ prefix, nextHop: gateway, ifIndex, metric })),
    }));
    if (!rr.ok) {
      await this.teardown();
      throw new Error(`افزودن مسیر تانل ناموفق بود: ${detailOf(rr).slice(0, 200)}`);
    }
    if (rr.out.trim()) this.log(`[tun] server route refused: ${rr.out.trim()}`);

    // 5. The same for IPv6.
    const v6 = await this.ps(captureV6Script(ifIndex, metric));
    if (detailOf(v6)) this.log(`[tun] IPv6 not captured: ${detailOf(v6)}`);

    // 6. Flush the resolver so nothing keeps answering from a pre-tunnel cache.
    await this.exec('ipconfig', ['/flushdns']);

    if (def && def.name) card.set({ name: def.name, address: this.cardAddress(def.name).split(',')[0] });
    this.log('[tun] routes installed');
    return { ifIndex, serverIps, v6Leaks: !v6.ok };
  }

  /**
   * Undo everything apply() did. Safe to call at any time, including when
   * nothing was applied, and deliberately best-effort per step: one failing
   * command must not strand the rest of the cleanup, because what is left
   * behind is the user's internet connection.
   */
  async teardown() {
    const state = this.applied;
    this.applied = null;
    card.set(null);
    if (!state) return;

    // By gateway: another VPN may have the same pair of its own.
    for (const [dest, mask] of [['0.0.0.0', '128.0.0.0'], ['128.0.0.0', '128.0.0.0']]) {
      await this.exec('route', ['delete', dest, 'mask', mask, state.gateway]);
    }
    for (const ip of state.serverIps || []) {
      await this.exec('route', ['delete', ip, 'mask', '255.255.255.255']);
    }
    if (state.ifIndex) {
      const r = await this.ps(`Set-DnsClientServerAddress -InterfaceIndex ${state.ifIndex} -ResetServerAddresses -ErrorAction Stop`);
      if (!r.ok) {
        await this.exec('netsh', ['interface', 'ip', 'set', 'dnsservers', `name=${state.ifaceName || state.ifIndex}`, 'dhcp']);
      }
    }
    await this.exec('ipconfig', ['/flushdns']);
    this.log('[tun] routes removed');
  }

  /**
   * Remove any tunnel routes left behind by a previous run that died without
   * cleaning up. Matched by the tunnel gateway address, so a route belonging to
   * anything else is never touched. Runs at startup, like the system-proxy
   * reconcile, because a stranded /1 pair means no internet at all.
   */
  static async reconcileStale(gateway = '10.90.90.1', exec = run) {
    const { ps, psJson } = makeShell(exec);
    const rows = await psJson(
      'Get-NetRoute -ErrorAction SilentlyContinue '
      + `| Where-Object { $_.NextHop -eq '${gateway}' } `
      + '| Select-Object DestinationPrefix, ifIndex'
    );
    if (!rows) return 0;
    const list = Array.isArray(rows) ? rows : [rows];
    if (!list.length) return 0;
    for (const row of list) {
      if (!row || !row.DestinationPrefix) continue;
      await ps(
        `Remove-NetRoute -DestinationPrefix '${row.DestinationPrefix}' `
        + `-NextHop '${gateway}' -Confirm:$false -ErrorAction SilentlyContinue`
      );
    }
    return list.length;
  }
}

function maskFromPrefix(prefix) {
  if (prefix <= 0) return '0.0.0.0';
  if (prefix >= 32) return '255.255.255.255';
  const bits = ~((1 << (32 - prefix)) - 1) >>> 0;
  return [bits >>> 24, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255].join('.');
}

module.exports = { TunNetwork, maskFromPrefix, detailOf };
