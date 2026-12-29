'use strict';
// Measuring a server while Tunnel Mode is up: past the tunnel, not through it.
const test = require('node:test');
const assert = require('node:assert');
const card = require('../electron/lib/card.cjs');

test('only a server on the internet is measured over the card, and only while it is known', (t) => {
  t.after(() => card.set(null));
  assert.deepEqual(card.bind('203.0.113.5'), {});
  card.set({ name: 'Wi-Fi', address: '192.168.1.20' });
  assert.deepEqual(card.bind('203.0.113.5'), { localAddress: '192.168.1.20', family: 4 });
  assert.deepEqual(card.bind('a.example'), { localAddress: '192.168.1.20', family: 4 });
  for (const host of ['127.0.0.1', 'localhost', '192.168.1.1', '2001:db8::1']) assert.deepEqual(card.bind(host), {}, host);
  assert.equal(card.name(), 'Wi-Fi');
  // A card without an address (cable pulled) is as good as none.
  card.set({ name: 'Wi-Fi', address: '' });
  assert.equal(card.name(), null);
});
