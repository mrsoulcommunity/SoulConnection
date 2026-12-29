'use strict';
// Only an answer from the far end is a ping. xray answers a request it could
// not get through to the server itself, with 503, and quickly.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { proxyPing } = require('../electron/lib/proxyPing.cjs');

test('a refusal by the local proxy is not a ping', async () => {
  let status = 204;
  const proxy = http.createServer((_req, res) => { res.statusCode = status; res.end(); });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const { port } = proxy.address();
  try {
    assert.ok(await proxyPing({ port }, 2000) >= 0);
    for (status of [403, 407, 502, 503]) assert.equal(await proxyPing({ port }, 2000), -1, String(status));
    assert.equal(await proxyPing({ port, signal: AbortSignal.abort() }, 2000), -1);
  } finally { proxy.close(); }
});
