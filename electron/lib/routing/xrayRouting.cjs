'use strict';
// Compiles a Smart Routing rule set into xray's own routing rules.
//
// Domain rules are handled natively here rather than in the dispatcher: xray
// matches them in Go, on the data path it already owns, for free. The
// dispatcher only exists for the one thing xray cannot express -- "which
// process opened this connection" -- so the less it has to touch, the better.
//
// Two shapes come out of this file:
//
//   dispatcher OFF  the rules describe the whole policy (LAN, then domains,
//                   then the mode default).
//   dispatcher ON   the dispatcher has already decided, per connection, and
//                   encodes its decision by picking which inbound to hand the
//                   bytes to -- so the rules degenerate to "this inbound goes
//                   to proxy, that one goes to direct" and nothing else may
//                   second-guess it.

const net = require('net');
const { specificity } = require('./rules.cjs');

// Inbound tags the dispatcher forwards into. Named (not derived from ports) so
// the routing rules stay stable no matter which ports we end up binding.
const DISPATCH_TAGS = {
  proxy: { socks: 'smart-proxy-socks', http: 'smart-proxy-http' },
  direct: { socks: 'smart-direct-socks', http: 'smart-direct-http' },
};

// Hostnames that must never leave the machine. geoip:private covers the IP
// side; these cover the name side, before any DNS lookup happens.
const LOCAL_DOMAIN_RULES = [
  'domain:localhost',
  'domain:local',
  'domain:lan',
  'domain:home',
  'domain:internal',
  'domain:intranet',
  'domain:corp',
  'domain:home.arpa',
];

function isIpOrCidr(value) {
  const s = String(value || '');
  if (net.isIP(s) !== 0) return true;
  const slash = s.indexOf('/');
  if (slash <= 0) return false;
  const ip = s.slice(0, slash);
  const prefix = s.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const n = Number(prefix);
  if (net.isIPv4(ip)) return n >= 0 && n <= 32;
  if (net.isIPv6(ip)) return n >= 0 && n <= 128;
  return false;
}

// Emits a list of { kind, value, route } items as xray field rules, coalescing
// consecutive entries with the same route into one rule while preserving order
// across route boundaries (which is how xray matches rules.cjs's specificity).
function emitTier(items) {
  const out = [];
  for (const item of items) {
    const isIp = item.kind === 'exact' && isIpOrCidr(item.value);
    const key = isIp ? 'ip' : 'domain';
    const token = isIp
      ? item.value
      : (item.kind === 'exact' ? `full:${item.value}` : `domain:${item.value}`);
    const prev = out[out.length - 1];
    if (prev && prev.outboundTag === item.route) {
      if (!prev[key]) prev[key] = [];
      if (!prev[key].includes(token)) prev[key].push(token);
    } else {
      out.push({ type: 'field', [key]: [token], outboundTag: item.route });
    }
  }
  return out;
}

// Domain/IP tiers ordered to match rules.cjs's specificity:
//   1. exact rules (score >= 61, beating LAN_SPECIFICITY = 50, including any
//      explicit local override such as nas.local -> proxy or 192.168.1.50 -> proxy)
//   2. built-in LAN rules (score 50)
//   3. wildcard suffix rules (score 41..49, deeper subdomains before shallower)
function compileSmartTiers(rules) {
  const active = (Array.isArray(rules) ? rules : [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r && r.enabled && (r.domainKind === 'exact' || r.domainKind === 'suffix') && r.domainValue);

  const exactItems = active
    .filter(({ r }) => r.domainKind === 'exact')
    .sort((a, b) => specificity(b.r) - specificity(a.r) || a.i - b.i)
    .map(({ r }) => ({ kind: 'exact', value: r.domainValue, route: r.route }));

  const suffixItems = active
    .filter(({ r }) => r.domainKind === 'suffix')
    .sort((a, b) => specificity(b.r) - specificity(a.r) || a.i - b.i)
    .map(({ r }) => ({ kind: 'suffix', value: r.domainValue, route: r.route }));

  return {
    exact: emitTier(exactItems),
    suffix: emitTier(suffixItems),
  };
}

function lanRules() {
  return [
    { type: 'field', domain: LOCAL_DOMAIN_RULES, outboundTag: 'direct' },
    { type: 'field', ip: ['geoip:private'], outboundTag: 'direct' },
  ];
}

// mode: 'proxy' | 'direct' | 'smart'
function compileRoutingRules({ mode = 'proxy', rules = [], lanDirect = true, dispatcher = false } = {}) {
  if (dispatcher) {
    // The dispatcher owns the decision entirely. No LAN rule, no domain rule:
    // it already applied both (via the same rules.cjs matcher) before choosing
    // the inbound, and a second opinion here could only contradict it.
    return [
      {
        type: 'field',
        inboundTag: [DISPATCH_TAGS.direct.socks, DISPATCH_TAGS.direct.http],
        outboundTag: 'direct',
      },
      {
        type: 'field',
        inboundTag: [DISPATCH_TAGS.proxy.socks, DISPATCH_TAGS.proxy.http],
        outboundTag: 'proxy',
      },
    ];
  }

  const out = [];
  const tiers = mode === 'smart' ? compileSmartTiers(rules) : null;
  if (tiers) out.push(...tiers.exact);
  if (lanDirect) out.push(...lanRules());
  if (tiers) out.push(...tiers.suffix);
  // 'proxy' needs no trailing rule: the proxy outbound is first in the list and
  // xray falls through to it. 'direct' has to say so explicitly.
  if (mode === 'direct') out.push({ type: 'field', network: 'tcp,udp', outboundTag: 'direct' });
  return out;
}

module.exports = { compileRoutingRules, DISPATCH_TAGS, LOCAL_DOMAIN_RULES };
