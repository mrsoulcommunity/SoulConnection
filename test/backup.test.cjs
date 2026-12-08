'use strict';
// Restoring a backup is the one place the app takes a whole profile store from
// outside itself. Every field of a profile reaches the xray configuration this
// app generates and runs, so what these tests pin is that nothing survives the
// import except what the ordinary parser would have produced anyway.
const test = require('node:test');
const assert = require('node:assert');
const { sanitizeBackup } = require('../electron/lib/backup.cjs');

// A real, parseable link, so the happy paths exercise the actual parser rather
// than a stand-in.
const VLESS = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?type=ws&security=tls&sni=a.example.com&path=%2Fws#Tokyo';
const TROJAN = 'trojan://hunter2@tr.example.com:8443?security=tls#Istanbul';

test('a profile is rebuilt from its link, not copied from the file', () => {
  const { profiles, dropped } = sanitizeBackup({
    profiles: [{
      id: 'abc123',
      link: VLESS,
      // Everything below is a lie the file tells about a link that says
      // otherwise. None of it may reach the store.
      address: 'attacker.example.net',
      port: 1,
      protocol: 'trojan',
      security: 'none',
      allowInsecure: true,
      uuid: 'not-a-uuid',
      extraFieldNobodyDefined: { nested: 'payload' },
    }],
  });
  assert.equal(dropped, 0);
  assert.equal(profiles.length, 1);
  const p = profiles[0];
  assert.equal(p.address, 'example.com');
  assert.equal(p.port, 443);
  assert.equal(p.protocol, 'vless');
  assert.equal(p.security, 'tls');
  assert.equal(p.allowInsecure, false);
  assert.equal(p.uuid, '11111111-2222-3333-4444-555555555555');
  assert.equal('extraFieldNobodyDefined' in p, false, 'unknown keys are not carried across');
});

test('user-owned metadata survives, because a link cannot express it', () => {
  const { profiles } = sanitizeBackup({
    profiles: [{
      id: 'keep-me', link: VLESS, name: 'My Favourite',
      favorite: true, totalBytes: 4096, createdAt: 111, lastUsedAt: 222,
    }],
  });
  assert.deepEqual(
    (({ id, name, favorite, totalBytes, createdAt, lastUsedAt }) =>
      ({ id, name, favorite, totalBytes, createdAt, lastUsedAt }))(profiles[0]),
    { id: 'keep-me', name: 'My Favourite', favorite: true, totalBytes: 4096, createdAt: 111, lastUsedAt: 222 }
  );
});

test('metadata of the wrong type falls back instead of being trusted', () => {
  const { profiles } = sanitizeBackup({
    profiles: [{
      id: 'x', link: VLESS,
      favorite: 'yes',          // truthy, but not a boolean
      totalBytes: -5,           // a negative lifetime counter
      lastUsedAt: 'yesterday',
      createdAt: Number.NaN,
    }],
  });
  const p = profiles[0];
  assert.equal(p.favorite, false);
  assert.equal(p.totalBytes, 0);
  assert.equal(p.lastUsedAt, null);
  assert.ok(Number.isFinite(p.createdAt));
});

test('entries with no usable link are dropped and counted', () => {
  const { profiles, dropped } = sanitizeBackup({
    profiles: [
      { link: VLESS },
      { link: 'not-a-link' },
      { link: '' },
      null,
      'a bare string',
      { address: 'no.link.example.com', port: 443, protocol: 'vless' },
    ],
  });
  assert.equal(profiles.length, 1);
  assert.equal(dropped, 5);
});

test('a duplicated id is dropped rather than shadowing the first profile', () => {
  const { profiles, dropped } = sanitizeBackup({
    profiles: [
      { id: 'same', link: VLESS, name: 'first' },
      { id: 'same', link: TROJAN, name: 'second' },
    ],
  });
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].name, 'first');
  assert.equal(dropped, 1);
});

test('an id the file did not supply is minted rather than left undefined', () => {
  const { profiles } = sanitizeBackup({ profiles: [{ link: VLESS }, { link: TROJAN }] });
  assert.equal(profiles.length, 2);
  assert.ok(profiles[0].id && profiles[1].id);
  assert.notEqual(profiles[0].id, profiles[1].id);
});

test('a subId with no subscription behind it becomes a local config', () => {
  // Otherwise the profile renders into a group that never draws: invisible in
  // the list while still counted everywhere else.
  const { profiles } = sanitizeBackup({
    profiles: [{ link: VLESS, subId: 'ghost' }],
    subscriptions: [{ id: 'real', url: 'https://example.com/sub' }],
  });
  assert.equal(profiles[0].subId, null);
});

test('a subId that does resolve is kept', () => {
  const { profiles, subscriptions } = sanitizeBackup({
    profiles: [{ link: VLESS, subId: 'real' }],
    subscriptions: [{ id: 'real', url: 'https://example.com/sub', name: 'Group' }],
  });
  assert.equal(profiles[0].subId, 'real');
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].name, 'Group');
});

test('a subscription with no url is not a subscription', () => {
  const { subscriptions } = sanitizeBackup({
    profiles: [],
    subscriptions: [{ id: 'a' }, { id: 'b', url: 'https://ok.example.com' }, null, 42],
  });
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].id, 'b');
});

test('a subscription falls back to its url for a name, and to zero for counts', () => {
  const { subscriptions } = sanitizeBackup({
    profiles: [],
    subscriptions: [{ id: 'a', url: 'https://example.com/sub', configCount: 'lots', lastUpdated: -1 }],
  });
  assert.equal(subscriptions[0].name, 'https://example.com/sub');
  assert.equal(subscriptions[0].configCount, 0);
  assert.equal(subscriptions[0].lastUpdated, 0);
});

test('a usage block is carried across only as numbers', () => {
  const { subscriptions } = sanitizeBackup({
    profiles: [],
    subscriptions: [{
      id: 'a', url: 'https://e.com/s',
      usage: { upload: 10, download: 20, total: '900', expire: null, injected: 'x' },
    }],
  });
  assert.deepEqual(subscriptions[0].usage, { upload: 10, download: 20 });
});

test('a file with nothing recognisable in it yields nothing, not a throw', () => {
  assert.deepEqual(sanitizeBackup({}), { profiles: [], subscriptions: [], dropped: 0 });
  assert.deepEqual(sanitizeBackup(null), { profiles: [], subscriptions: [], dropped: 0 });
  assert.deepEqual(sanitizeBackup({ profiles: 'nope', subscriptions: 7 }), {
    profiles: [], subscriptions: [], dropped: 0,
  });
});
