'use strict';
// The network card behind the tunnel, for measuring other servers past it.
//
// While Tunnel Mode is up, every socket this machine opens goes into the
// tunnel, and xray completes the TCP handshake itself before it knows where the
// connection should go. So any address "answered" within a millisecond, dead
// servers included, and the pings in the list, the best-server choice and the
// failover candidates all read that. A socket bound to the card's own address
// is only routed over that card, whatever the routes say.
const net = require('net');
const { isLocalTarget } = require('./routing/rules.cjs');

let card = null; // { name, address } while Tunnel Mode is up

module.exports = {
  set(value) { card = value && value.name && value.address ? value : null; },
  name: () => (card ? card.name : null),
  /** Extra net.connect() options for reaching `host` over the card. */
  bind: (host) => (card && !net.isIPv6(host) && !isLocalTarget(host) ? { localAddress: card.address, family: 4 } : {}),
};
