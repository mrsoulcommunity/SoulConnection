'use strict';
// Servers whose link says "do not check my certificate" (allowInsecure=1).
//
// xray 26 stopped accepting that switch on 2026-06-01: from that day the whole
// config is refused and every such server fails to connect. What it takes
// instead is the SHA-256 of the one certificate to accept, so the server is
// asked for its certificate first. One that is valid anyway needs no pin, and
// gets none: a CDN may show xray a different valid one than it showed us.
const tls = require('tls');
const net = require('net');
const crypto = require('crypto');
const card = require('./card.cjs');

function peerCertificate(profile, timeoutMs) {
  return new Promise((resolve) => {
    const name = profile.sni || profile.address;
    const socket = tls.connect({
      host: profile.address,
      port: profile.port,
      ...card.bind(profile.address),
      servername: net.isIP(name) ? undefined : name,
      rejectUnauthorized: false,
      timeout: timeoutMs,
    });
    const done = (value) => { socket.destroy(); resolve(value); };
    socket.once('secureConnect', () => done({ valid: socket.authorized, raw: socket.getPeerCertificate().raw }));
    socket.once('timeout', () => done(null));
    socket.once('error', () => done(null));
  });
}

// No answer leaves the profile as it is, or with the pin it had last time: the
// Kill Switch blocks this question when a dropped tunnel is being reopened.
const pins = new Map();
async function pinCertificate(profile, { timeoutMs = 4000 } = {}) {
  if (!profile || profile.security !== 'tls' || !profile.allowInsecure) return profile;
  const key = [profile.address, profile.port, profile.sni].join('|');
  const cert = await peerCertificate(profile, timeoutMs);
  if (cert && cert.valid) pins.delete(key);
  else if (cert && cert.raw) pins.set(key, crypto.createHash('sha256').update(cert.raw).digest('hex'));
  return pins.has(key) ? { ...profile, pinnedCert: pins.get(key) } : profile;
}

module.exports = { pinCertificate };
