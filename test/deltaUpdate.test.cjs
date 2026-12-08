'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const http = require('node:http');

const { parseBlockmap, planDelta, applyDelta } = require('../electron/lib/update/delta.cjs');

function makeBlockmap(chunks) {
  const sizes = chunks.map((c) => c.length);
  const checksums = chunks.map((c) => crypto.createHash('sha256').update(c).digest('base64'));
  return zlib.gzipSync(JSON.stringify({
    version: '2',
    files: [{ name: 'file', offset: 0, sizes, checksums }],
  }));
}

function sha512Base64(buf) {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

function startRangeServer(payload, { honorRange = true } = {}) {
  let rangeRequests = 0;
  let bytesServed = 0;
  const server = http.createServer((req, res) => {
    const range = req.headers.range;
    if (honorRange && range && /^bytes=(\d+)-(\d+)$/.test(range)) {
      const m = range.match(/^bytes=(\d+)-(\d+)$/);
      const start = Number(m[1]);
      const end = Number(m[2]);
      const slice = payload.subarray(start, end + 1);
      rangeRequests += 1;
      bytesServed += slice.length;
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Content-Length': String(slice.length),
      });
      res.end(slice);
      return;
    }
    bytesServed += payload.length;
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(payload.length),
    });
    res.end(payload);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/setup.exe`,
        stats: () => ({ rangeRequests, bytesServed }),
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('planDelta coalesces contiguous copies and fetches', () => {
  const b1 = Buffer.alloc(16384, 1);
  const b2 = Buffer.alloc(16384, 2);
  const b3 = Buffer.alloc(16384, 3);
  const b4 = Buffer.alloc(16384, 4);
  const bNew = Buffer.alloc(16384, 9);

  const oldBm = parseBlockmap(makeBlockmap([b1, b2, b3, b4]));
  const newBm = parseBlockmap(makeBlockmap([b1, b2, bNew, b4]));
  const plan = planDelta(oldBm, newBm);

  assert.equal(plan.reusedBytes, 3 * 16384);
  assert.equal(plan.fetchBytes, 16384);
  assert.equal(plan.ops.length, 3);
  assert.equal(plan.ops[0].type, 'copy');
  assert.equal(plan.ops[0].size, 2 * 16384);
  assert.equal(plan.ops[1].type, 'fetch');
  assert.equal(plan.ops[1].size, 16384);
  assert.equal(plan.ops[2].type, 'copy');
  assert.equal(plan.ops[2].size, 16384);
});

test('applyDelta assembles a verified installer while downloading only changed blocks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-delta-'));
  try {
    const oldChunks = Array.from({ length: 10 }, (_, i) => Buffer.alloc(32768, i + 1));
    const newChunks = [...oldChunks];
    newChunks[4] = Buffer.alloc(32768, 99);

    const oldBuf = Buffer.concat(oldChunks);
    const newBuf = Buffer.concat(newChunks);
    const oldExe = path.join(dir, 'old.exe');
    const partPath = path.join(dir, 'new.exe.part');
    const destPath = path.join(dir, 'new.exe');
    fs.writeFileSync(oldExe, oldBuf);

    const srv = await startRangeServer(newBuf);
    try {
      const res = await applyDelta({
        oldExePath: oldExe,
        oldBlockmapBuf: makeBlockmap(oldChunks),
        newBlockmapBuf: makeBlockmap(newChunks),
        newUrl: srv.url,
        partPath,
        destPath,
        expectedSize: newBuf.length,
        sha512: sha512Base64(newBuf),
      });

      assert.equal(res.fallback, false);
      assert.equal(res.reusedBytes, 9 * 32768);
      assert.equal(res.fetchedBytes, 32768);
      assert.equal(srv.stats().rangeRequests, 1);
      assert.equal(srv.stats().bytesServed, 32768);
      assert.deepEqual(fs.readFileSync(destPath), newBuf);
    } finally {
      await srv.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('applyDelta falls back cleanly when SHA-512 mismatches', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-delta-bad-'));
  try {
    const oldChunks = Array.from({ length: 6 }, (_, i) => Buffer.alloc(16384, i + 1));
    const newChunks = [...oldChunks];
    newChunks[2] = Buffer.alloc(16384, 77);

    const oldExe = path.join(dir, 'old.exe');
    const partPath = path.join(dir, 'new.exe.part');
    const destPath = path.join(dir, 'new.exe');
    fs.writeFileSync(oldExe, Buffer.concat(oldChunks));

    const newBuf = Buffer.concat(newChunks);
    const srv = await startRangeServer(newBuf);
    try {
      const res = await applyDelta({
        oldExePath: oldExe,
        oldBlockmapBuf: makeBlockmap(oldChunks),
        newBlockmapBuf: makeBlockmap(newChunks),
        newUrl: srv.url,
        partPath,
        destPath,
        expectedSize: newBuf.length,
        sha512: 'not-the-real-hash',
      });

      assert.equal(res.fallback, true);
      assert.equal(res.reason, 'sha512-mismatch');
      assert.equal(fs.existsSync(destPath), false);
      assert.equal(fs.existsSync(partPath), false);
    } finally {
      await srv.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
