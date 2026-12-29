'use strict';
// What a share link asks for has to reach xray in a form xray 26 still takes.
// Two of these broke without anyone touching the app: allowInsecure turned into
// a config error on 2026-06-01, and mKCP's header and seed moved to finalmask.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseLink, parseMany } = require('../electron/lib/parsers.cjs');
const { buildXrayConfig } = require('../electron/lib/xrayConfig.cjs');
const { pinCertificate } = require('../electron/lib/certPin.cjs');

const ID = '11111111-2222-4333-8444-555555555555';
const link = (query, port = 443) => parseLink(`vless://${ID}@192.0.2.1:${port}?${query}#x`);
const streamOf = (profile) => buildXrayConfig(profile, { mode: 'proxy' }).outbounds[0].streamSettings;

test('a self-signed server is connected to by its certificate, never by allowInsecure', () => {
  const p = link('security=tls&sni=a.example&allowInsecure=1');
  assert.equal(p.allowInsecure, true);
  const stream = streamOf({ ...p, pinnedCert: 'ab12' });
  assert.equal(stream.tlsSettings.pinnedPeerCertSha256, 'ab12');
  assert.ok(!JSON.stringify(stream).includes('allowInsecure'));
});

test('mKCP carries its header and seed the way xray 26 wants them', () => {
  assert.deepEqual(streamOf(link('type=kcp&headerType=wechat-video&seed=s1')).finalmask.udp, [
    { type: 'header-wechat' }, { type: 'mkcp-aes128gcm', settings: { password: 's1' } },
  ]);
  assert.deepEqual(streamOf(link('type=kcp&headerType=none')).finalmask.udp, [{ type: 'mkcp-original' }]);
});

test('the newer fields of a link are passed on, and a broken one is left out', () => {
  const extra = { xPaddingBytes: '100-1000' };
  const x = streamOf(link(`type=xhttp&path=%2Fp&extra=${encodeURIComponent(JSON.stringify(extra))}`));
  assert.deepEqual(x.xhttpSettings.extra, extra);
  assert.equal(streamOf(link('type=xhttp&extra=%7Bbroken')).xhttpSettings.extra, undefined);
  const t = streamOf(link('security=tls&sni=a.example&ech=AEX&pcs=cd34&vcn=b.example')).tlsSettings;
  assert.deepEqual([t.echConfigList, t.pinnedPeerCertSha256, t.verifyPeerCertByName], ['AEX', 'cd34', 'b.example']);
  assert.equal(streamOf(link('security=reality&pbk=k&pqv=v')).realitySettings.mldsa65Verify, 'v');
  assert.equal(streamOf(link('type=grpc&serviceName=s&authority=c.example')).grpcSettings.authority, 'c.example');
});

test('a server that is not self-signed, or does not answer, is left as it is', async () => {
  const plain = link('security=tls&sni=a.example');
  assert.equal(await pinCertificate(plain), plain);
  const dead = { ...link('security=tls&allowInsecure=1', 9), address: '127.0.0.1' };
  assert.equal(await pinCertificate(dead), dead);
});

const xray = path.join(__dirname, '..', 'bin', 'win-x64', 'xray.exe');
test('the pin is the hash of the certificate the server really shows', { skip: !fs.existsSync(xray) }, async () => {
  const made = JSON.parse(execFileSync(xray, ['tls', 'cert', '--domain=a.example'], { encoding: 'utf8' }));
  const server = tls.createServer({ cert: made.certificate.join('\n'), key: made.key.join('\n').replace(/(BEGIN|END) \w+ PRIVATE/g, '$1 PRIVATE') }, (s) => s.on('error', () => {}));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const p = { ...link('security=tls&sni=a.example&allowInsecure=1', server.address().port), address: '127.0.0.1' };
    const der = new crypto.X509Certificate(made.certificate.join('\n')).raw;
    assert.equal((await pinCertificate(p)).pinnedCert, crypto.createHash('sha256').update(der).digest('hex'));
    await new Promise((r) => server.close(r));
    assert.ok((await pinCertificate(p)).pinnedCert, 'remembered while the server cannot be asked');
  } finally { server.close(); }
});

test('a server keeps its whole name, however the links are separated', () => {
  const at = (name) => `vless://${ID}@192.0.2.1:443?type=tcp#${name}`;
  const names = (text) => parseMany(text).map((p) => p.name);
  assert.deepEqual(names(`${at('Germany | Tunnel')}\r\n${at('آلمان ۲ | تانل')}\n`), ['Germany | Tunnel', 'آلمان ۲ | تانل']);
  assert.deepEqual(names(Buffer.from(`${at('England | Tunnel')}\n${at('US%20One')}`).toString('base64')), ['England | Tunnel', 'US One']);
  assert.deepEqual(names(`${at('A')} ${at('B b')}${at('C')}`), ['A', 'B b', 'C']);
  assert.deepEqual(names(`look: vless://${ID}@192.0.2.1:443 and that is all`).length, 1);
});
