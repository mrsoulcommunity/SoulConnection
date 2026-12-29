'use strict';
// Tunnel-mode DNS. Two things read this setting -- the Windows adapter (via
// vpn/tunnel.cjs) and xray's own resolver -- and they have to agree, or the
// adapter advertises a server whose answers never arrive.
const test = require('node:test');
const assert = require('node:assert');
const { buildXrayConfig, TUN_DNS } = require('../electron/lib/xrayConfig.cjs');
const { compileRoutingRules } = require('../electron/lib/routing/xrayRouting.cjs');

const profile = {
  id: 'p1', name: 'Tokyo', address: 'jp.example.net', port: 443,
  protocol: 'vless', uuid: '11111111-2222-3333-4444-555555555555',
};

const dohFor = (config) => config.dns.servers.filter((s) => typeof s === 'string');
const pinnedResolver = (config) => config.dns.servers.find((s) => typeof s === 'object');

test('proxy mode carries no DNS block at all', () => {
  const config = buildXrayConfig(profile, { mode: 'proxy' });
  assert.equal(config.dns, undefined, 'apps use the system resolver; nothing is hijacked');
});

test('tunnel mode re-issues the configured resolvers over DoH', () => {
  const config = buildXrayConfig(profile, { mode: 'tun', dnsServers: ['9.9.9.9', '1.0.0.1'] });
  // DoH, not UDP: plenty of servers (and CDN-fronted WebSocket setups) do not
  // relay UDP, and when they don't, nothing resolves and every app looks broken.
  assert.deepEqual(dohFor(config), ['https://9.9.9.9/dns-query', 'https://1.0.0.1/dns-query']);
});

test('the server hostname is pinned to the first configured resolver', () => {
  // The one name that cannot be resolved through the tunnel: the tunnel does
  // not exist yet. It gets a plain resolver, pinned direct by a routing rule.
  const config = buildXrayConfig(profile, { mode: 'tun', dnsServers: ['9.9.9.9'] });
  const pinned = pinnedResolver(config);
  assert.equal(pinned.address, '9.9.9.9');
  assert.deepEqual(pinned.domains, ['full:jp.example.net']);
  assert.equal(pinned.skipFallback, true);
});

test('no configured resolvers falls back to the built-in defaults', () => {
  for (const opts of [{ mode: 'tun' }, { mode: 'tun', dnsServers: [] }, { mode: 'tun', dnsServers: null }]) {
    const config = buildXrayConfig(profile, opts);
    assert.deepEqual(dohFor(config), TUN_DNS.map((ip) => `https://${ip}/dns-query`));
  }
});

test('an IP-literal server needs no pinned resolver', () => {
  const config = buildXrayConfig({ ...profile, address: '203.0.113.7' }, { mode: 'tun' });
  assert.equal(pinnedResolver(config), undefined);
});

test('tunnel mode keeps withholding AAAA answers', () => {
  // Only 0.0.0.0/1 and 128.0.0.0/1 are captured, so any IPv6 an app obtained
  // would leave the machine outside the tunnel.
  const config = buildXrayConfig(profile, { mode: 'tun', dnsServers: ['9.9.9.9'] });
  assert.equal(config.dns.queryStrategy, 'UseIPv4');
});

// ---- xray's own sockets in tunnel mode ----

const cardOf = (config, tag) => {
  const o = config.outbounds.find((x) => x.tag === tag);
  return o && o.streamSettings && o.streamSettings.sockopt && o.streamSettings.sockopt.interface;
};
const lanPolicy = compileRoutingRules({ mode: 'proxy', lanDirect: true });

test('in tunnel mode every exit of xray itself names the network card', () => {
  const config = buildXrayConfig(profile, { mode: 'tun', outboundInterface: 'وای‌فای', shield: 'stream', routingRules: lanPolicy });
  for (const tag of ['proxy', 'direct', 'shield-dialer']) assert.equal(cardOf(config, tag), 'وای‌فای', tag);
  assert.equal(config.outbounds[0].tag, 'proxy', 'xray falls through to the first outbound');
  assert.equal(config.outbounds[0].streamSettings.sockopt.dialerProxy, 'shield-dialer', 'the shield is kept');
});

test('without a known card, and in proxy mode, nothing is bound', () => {
  for (const opts of [{ mode: 'tun', outboundInterface: null }, { mode: 'proxy', outboundInterface: 'Wi-Fi' }]) {
    const config = buildXrayConfig(profile, { ...opts, routingRules: lanPolicy });
    assert.ok(!JSON.stringify(config).includes('"interface"'));
    assert.ok(!JSON.stringify(config).includes('direct-lan'));
  }
});

test('a server on this machine or its LAN is not tied to the card', () => {
  const config = buildXrayConfig({ ...profile, address: '127.0.0.1' }, { mode: 'tun', outboundInterface: 'Wi-Fi' });
  assert.equal(cardOf(config, 'proxy'), undefined);
  assert.equal(cardOf(config, 'direct'), 'Wi-Fi');
});

test('LAN asked for on the local proxy ports keeps an unbound exit, the tunnel adapter does not', () => {
  const config = buildXrayConfig(profile, { mode: 'tun', outboundInterface: 'Wi-Fi', routingRules: lanPolicy });
  assert.equal(cardOf(config, 'direct-lan'), undefined);
  const lan = config.routing.rules.filter((r) => (r.ip || []).includes('geoip:private'));
  assert.deepEqual(lan.map((r) => [r.inboundTag, r.outboundTag]), [
    [['socks-in', 'http-in'], 'direct-lan'], [undefined, 'direct'],
  ]);
});
