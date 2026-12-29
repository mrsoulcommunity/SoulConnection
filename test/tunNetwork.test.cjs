'use strict';
// Putting an address on the Wintun adapter, against a fake command runner.
// What is pinned here is the Windows 10 failure: netsh refused (DHCP Client
// service disabled, adapter not ready yet, or a false failure exit), and the
// user was shown an echo of our own command line instead of the reason.
const test = require('node:test');
const assert = require('node:assert');
const { TunNetwork, detailOf } = require('../electron/lib/tunNetwork.cjs');

const IF_INDEX = 23;
const ADAPTER = 'soulconnection-tun';

// `behave` maps a step to a result; anything unlisted succeeds quietly.
function makeExec(behave = {}) {
  const calls = [];
  const state = { addressSet: false };
  const ok = (out = '') => ({ ok: true, code: 0, out, err: '' });
  const fail = (out, err = '') => ({ ok: false, code: 1, out, err });

  const exec = async (file, args) => {
    const script = file === 'powershell.exe' ? args[args.length - 1] : '';
    if (file === 'powershell.exe') {
      if (script.includes('Get-NetAdapter')) {
        calls.push('ps:adapter');
        return ok(JSON.stringify({ ifIndex: IF_INDEX, Name: ADAPTER, Status: 'Up' }));
      }
      if (script.includes("'::/1'")) {
        calls.push('ps:captureV6');
        return behave.captureV6 ? behave.captureV6(script) : ok();
      }
      if (script.includes('New-NetRoute')) {
        calls.push('ps:ensureRoutes');
        return behave.ensureRoutes ? behave.ensureRoutes(script) : ok();
      }
      if (script.includes('Get-NetRoute')) {
        calls.push('ps:defaultRoute');
        return ok(JSON.stringify({ ifIndex: 7, NextHop: '192.168.1.1', RouteMetric: 0 }));
      }
      if (script.includes('New-NetIPAddress')) {
        calls.push('ps:assign');
        const r = behave.psAssign ? behave.psAssign() : ok('ok');
        if (r.ok) state.addressSet = true;
        return r;
      }
      if (script.includes('Get-NetIPAddress')) {
        calls.push('ps:hasAddress');
        return ok(state.addressSet ? '1' : '0');
      }
      if (script.includes('Set-DnsClientServerAddress')) {
        calls.push(script.includes('-ResetServerAddresses') ? 'ps:dnsReset' : 'ps:dns');
        return ok();
      }
      calls.push('ps:other');
      return ok();
    }
    if (file === 'netsh' && args.includes('address')) {
      const by = args.find((a) => a.startsWith('name=')).slice(5) === String(IF_INDEX) ? 'index' : 'name';
      calls.push(`netsh:address:${by}`);
      const r = behave[`netsh_${by}`] ? behave[`netsh_${by}`](state) : ok();
      if (r.ok) state.addressSet = true;
      return r;
    }
    calls.push(`${file}:${args[0] || ''}`);
    return ok();
  };
  return { exec, calls, state, fail, ok };
}

function makeTun(exec) {
  return new TunNetwork({ exec, sleep: async () => {} });
}

const APPLY = {
  adapterName: ADAPTER,
  address: '10.90.90.2',
  prefixLength: 24,
  gateway: '10.90.90.1',
  dnsServers: ['1.1.1.1', '8.8.8.8'],
  serverAddress: '203.0.113.5',
};

test('detailOf prefers real output over execFile\'s "Command failed" echo', () => {
  const r = {
    ok: false,
    out: '\r\nThe DHCP Client service is not running.\r\n\r\n',
    err: 'Command failed: netsh interface ip set address name=soulconnection-tun static 10.90.90.2 255.255.255.0\n',
  };
  assert.equal(detailOf(r), 'The DHCP Client service is not running.');
  assert.equal(detailOf({ ok: false, out: 'x', err: 'real stderr' }), 'real stderr');
  assert.match(detailOf({ ok: false, out: '', err: 'Command failed: netsh' }), /Command failed/);
});

test('the address goes on through New-NetIPAddress first, without touching netsh', async () => {
  const f = makeExec();
  const tun = makeTun(f.exec);
  await tun.apply(APPLY);
  assert.ok(f.calls.includes('ps:assign'));
  assert.ok(!f.calls.some((c) => c.startsWith('netsh:address')));
  assert.equal(tun.applied.ifaceName, String(IF_INDEX));
  // address before DNS, DNS before the routes that capture traffic
  assert.ok(f.calls.indexOf('ps:assign') < f.calls.indexOf('ps:dns'));
  assert.ok(f.calls.indexOf('ps:dns') < f.calls.indexOf('route:add'));
});

test('when PowerShell fails, netsh by name is tried and its name is kept for later steps', async () => {
  const f = makeExec({
    psAssign: () => f.fail('Access is denied.'),
    netsh_index: () => f.fail('The filename, directory name, or volume label syntax is incorrect.'),
  });
  const tun = makeTun(f.exec);
  await tun.apply(APPLY);
  assert.deepEqual(
    f.calls.filter((c) => c === 'ps:assign' || c.startsWith('netsh:address')),
    ['ps:assign', 'netsh:address:index', 'netsh:address:name'],
  );
  assert.equal(tun.applied.ifaceName, ADAPTER);
});

test('a netsh failure exit is ignored when the address is in fact on the adapter', async () => {
  const f = makeExec({
    psAssign: () => f.fail('Access is denied.'),
    netsh_index: (state) => { state.addressSet = true; return f.fail('Element not found.'); },
  });
  const tun = makeTun(f.exec);
  await tun.apply(APPLY);
  assert.ok(!f.calls.includes('netsh:address:name'));
  assert.equal(tun.applied.ifaceName, String(IF_INDEX));
});

test('an adapter that is not ready on the first round is retried, not abandoned', async () => {
  let n = 0;
  const notFound = () => f.fail('The system cannot find the file specified.');
  const f = makeExec({
    psAssign: () => (++n < 3 ? f.fail('The object is not ready.') : f.ok('ok')),
    netsh_index: notFound,
    netsh_name: notFound,
  });
  const tun = makeTun(f.exec);
  await tun.apply(APPLY);
  assert.equal(f.calls.filter((c) => c === 'ps:assign').length, 3);
  assert.ok(tun.isApplied);
});

test('when every way fails, the user sees the real reasons and nothing is left behind', async () => {
  const f = makeExec({
    psAssign: () => f.fail('Access is denied.'),
    netsh_index: () => f.fail('\r\nThe DHCP Client service is not running.\r\n', 'Command failed: netsh ...'),
    netsh_name: () => f.fail('\r\nThe DHCP Client service is not running.\r\n', 'Command failed: netsh ...'),
  });
  const tun = makeTun(f.exec);
  await assert.rejects(tun.apply(APPLY), (e) => {
    assert.match(e.message, /تنظیم آدرس روی آداپتور تانل ناموفق بود/);
    assert.match(e.message, /Access is denied/);
    assert.match(e.message, /DHCP Client service is not running/);
    assert.doesNotMatch(e.message, /Command failed/);
    return true;
  });
  assert.equal(f.calls.filter((c) => c === 'ps:assign').length, 3);
  assert.ok(!f.calls.includes('route:add'), 'no capture routes without an address');
  assert.ok(f.calls.includes('ps:dnsReset'), 'teardown ran');
  assert.equal(tun.isApplied, false);
});

test('a capture route Windows refused is not reported as a connection', async () => {
  // route.exe exits 0 even when it prints "The route addition failed", which is
  // what the fake's `route` does here too: only asking the stack can tell.
  const f = makeExec({ ensureRoutes: () => f.fail('The parameter is incorrect.') });
  const tun = makeTun(f.exec);
  await assert.rejects(tun.apply(APPLY), /افزودن مسیر تانل ناموفق بود: The parameter is incorrect/);
  assert.ok(f.calls.includes('ps:ensureRoutes'));
  assert.ok(f.calls.includes('route:delete'), 'teardown ran');
  assert.equal(tun.isApplied, false);
});

test('the capture routes are checked after route.exe has had its go', async () => {
  const f = makeExec();
  const tun = makeTun(f.exec);
  await tun.apply(APPLY);
  assert.ok(f.calls.indexOf('ps:ensureRoutes') > f.calls.lastIndexOf('route:add'));
  assert.ok(tun.isApplied);
});

test('the server route is checked too, but a refusal does not end the connection', async () => {
  let script = '';
  const f = makeExec({ ensureRoutes: (s) => { script = s; return f.ok('203.0.113.5/32: The parameter is incorrect.'); } });
  const logged = [];
  const tun = new TunNetwork({ exec: f.exec, sleep: async () => {}, log: (m) => logged.push(m) });
  await tun.apply(APPLY);
  assert.match(script, /'203\.0\.113\.5\/32' -InterfaceIndex 7 -NextHop '192\.168\.1\.1'/);
  assert.ok(script.indexOf('203.0.113.5/32') < script.indexOf('0.0.0.0/1'), 'pinned before anything is captured');
  assert.ok(logged.some((m) => /server route refused.*203\.0\.113\.5/.test(m)));
  assert.ok(tun.isApplied);
});

test('IPv6 goes into the tunnel as well, and a leak is reported but not fatal', async () => {
  let script = '';
  const f = makeExec({ captureV6: (s) => { script = s; return f.ok(); } });
  assert.equal((await makeTun(f.exec).apply(APPLY)).v6Leaks, false);
  for (const prefix of ['::/1', '8000::/1']) {
    assert.ok(script.includes(`New-NetRoute -DestinationPrefix '${prefix}' -InterfaceIndex ${IF_INDEX} -NextHop '::'`), prefix);
  }
  // A private source address, so Windows prefers IPv4 for a name that has both.
  assert.match(script, /New-NetIPAddress .*-IPAddress 'fd/);

  const g = makeExec({ captureV6: () => g.fail('Element not found.') });
  const tun = makeTun(g.exec);
  assert.equal((await tun.apply(APPLY)).v6Leaks, true);
  assert.ok(tun.isApplied);
});

test('only our own routes are removed', async () => {
  const deleted = [];
  const f = makeExec();
  const tun = makeTun(async (file, args) => {
    if (file === 'route' && args[0] === 'delete') deleted.push(args.slice(1).join(' '));
    return f.exec(file, args);
  });
  await tun.apply(APPLY);
  deleted.length = 0;
  await tun.teardown();
  assert.deepEqual(deleted, [
    '0.0.0.0 mask 128.0.0.0 10.90.90.1', '128.0.0.0 mask 128.0.0.0 10.90.90.1', '203.0.113.5 mask 255.255.255.255',
  ]);
});
