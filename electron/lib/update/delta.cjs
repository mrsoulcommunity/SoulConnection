'use strict';
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const { openStream } = require('./http.cjs');

// ---------------------------------------------------------------------------
// Differential (blockmap) updates.
//
// electron-builder ships `<asset>.blockmap` next to every NSIS installer: a
// gzipped JSON table of content-defined chunks (size + base64 SHA-256). When
// the previous version's installer and blockmap are available, we copy every
// unchanged chunk straight from disk and fetch only the changed byte ranges
// via HTTP Range requests, then verify the final file's SHA-512 against
// latest.yml. Anything unexpected falls back cleanly to a full download.
// ---------------------------------------------------------------------------

const MIN_REUSE_RATIO = 0.15;
// Merge fetch ranges separated by a tiny gap so we don't pay a full HTTP
// round-trip to skip a few hundred bytes.
const MAX_GAP_BYTES = 4096;
const COPY_CHUNK_BYTES = 256 * 1024;
const RANGE_TIMEOUT_MS = 25000;

function parseBlockmap(buf) {
  const raw = zlib.gunzipSync(buf);
  const data = JSON.parse(raw.toString('utf8'));
  const file = data && Array.isArray(data.files) && data.files[0];
  if (!file || !Array.isArray(file.sizes) || !Array.isArray(file.checksums)) {
    throw new Error('Invalid blockmap structure');
  }
  if (file.sizes.length !== file.checksums.length) {
    throw new Error('Mismatched blockmap arrays');
  }
  const blocks = [];
  let offset = file.offset || 0;
  for (let i = 0; i < file.sizes.length; i += 1) {
    const size = Number(file.sizes[i]);
    const checksum = String(file.checksums[i] || '');
    if (!Number.isFinite(size) || size <= 0 || !checksum) {
      throw new Error('Invalid blockmap entry');
    }
    blocks.push({ offset, size, checksum });
    offset += size;
  }
  return { totalSize: offset, blocks };
}

/**
 * Compute a copy/fetch plan from `oldBm` -> `newBm`.
 * Adjacent fetch blocks (and tiny gaps <= MAX_GAP_BYTES) are coalesced.
 */
function planDelta(oldBm, newBm) {
  const oldIndex = new Map();
  for (const b of oldBm.blocks) {
    const key = `${b.size}:${b.checksum}`;
    if (!oldIndex.has(key)) oldIndex.set(key, b.offset);
  }

  const rawOps = [];
  let reusedBytes = 0;
  let fetchBytes = 0;

  for (const b of newBm.blocks) {
    const key = `${b.size}:${b.checksum}`;
    const oldOffset = oldIndex.get(key);
    if (oldOffset !== undefined) {
      rawOps.push({ type: 'copy', oldOffset, newOffset: b.offset, size: b.size });
      reusedBytes += b.size;
    } else {
      rawOps.push({ type: 'fetch', newOffset: b.offset, size: b.size });
      fetchBytes += b.size;
    }
  }

  // Coalesce consecutive copies (when contiguous in both files) and consecutive
  // fetches (including tiny gaps) to minimize syscalls and HTTP requests.
  const ops = [];
  for (const op of rawOps) {
    const prev = ops[ops.length - 1];
    if (
      prev &&
      prev.type === 'copy' &&
      op.type === 'copy' &&
      prev.oldOffset + prev.size === op.oldOffset &&
      prev.newOffset + prev.size === op.newOffset
    ) {
      prev.size += op.size;
      continue;
    }
    if (prev && prev.type === 'fetch' && op.type === 'fetch') {
      prev.size += op.size;
      continue;
    }
    // Bridge a tiny copy between two fetches so we make one Range request.
    if (
      ops.length >= 2 &&
      prev &&
      prev.type === 'copy' &&
      prev.size <= MAX_GAP_BYTES &&
      ops[ops.length - 2].type === 'fetch' &&
      op.type === 'fetch'
    ) {
      const earlierFetch = ops[ops.length - 2];
      earlierFetch.size += prev.size + op.size;
      reusedBytes -= prev.size;
      fetchBytes += prev.size;
      ops.pop();
      continue;
    }
    ops.push({ ...op });
  }

  return {
    ops,
    totalSize: newBm.totalSize,
    reusedBytes,
    fetchBytes,
    reuseRatio: newBm.totalSize > 0 ? reusedBytes / newBm.totalSize : 0,
  };
}

function copyRange(fdIn, fdOut, oldOffset, size, onBytes) {
  const buf = Buffer.allocUnsafe(Math.min(size, COPY_CHUNK_BYTES));
  let remaining = size;
  let pos = oldOffset;
  while (remaining > 0) {
    const toRead = Math.min(remaining, buf.length);
    const read = fs.readSync(fdIn, buf, 0, toRead, pos);
    if (read <= 0) throw new Error('Unexpected EOF reading previous installer');
    let written = 0;
    while (written < read) {
      written += fs.writeSync(fdOut, buf, written, read - written);
    }
    pos += read;
    remaining -= read;
    if (onBytes) onBytes(read);
  }
}

async function fetchRange(url, start, end, fdOut, { isCancelled, onRequest, onBytes }) {
  const { res, status } = await openStream(url, {
    headers: { Range: `bytes=${start}-${end}` },
    timeoutMs: RANGE_TIMEOUT_MS,
    onRequest,
  });

  if (status !== 206) {
    res.destroy();
    throw Object.assign(new Error('Server ignored Range request'), { noRange: true });
  }

  const expected = end - start + 1;
  return new Promise((resolve, reject) => {
    let received = 0;
    res.on('data', (chunk) => {
      if (isCancelled && isCancelled()) {
        res.destroy();
        return;
      }
      received += chunk.length;
      try {
        let written = 0;
        while (written < chunk.length) {
          written += fs.writeSync(fdOut, chunk, written, chunk.length - written);
        }
      } catch (err) {
        res.destroy();
        return reject(err);
      }
      if (onBytes) onBytes(chunk.length);
    });
    res.on('error', reject);
    res.on('close', () => {
      if (isCancelled && isCancelled()) {
        return reject(Object.assign(new Error('لغو شد'), { cancelled: true }));
      }
      if (received !== expected) {
        return reject(new Error(`Incomplete range (${received}/${expected})`));
      }
      resolve();
    });
    res.on('end', () => {
      if (isCancelled && isCancelled()) {
        return reject(Object.assign(new Error('لغو شد'), { cancelled: true }));
      }
      if (received !== expected) {
        return reject(new Error(`Incomplete range (${received}/${expected})`));
      }
      resolve();
    });
  });
}

function hashFileSha512(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (c) => hash.update(c));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

async function applyDelta({
  oldExePath,
  oldBlockmapBuf,
  newBlockmapBuf,
  newUrl,
  partPath,
  destPath,
  expectedSize,
  sha512,
  isCancelled,
  onRequest,
  onProgress,
  onVerifying,
}) {
  const oldStat = fs.statSync(oldExePath);
  const oldBm = parseBlockmap(oldBlockmapBuf);
  if (oldStat.size !== oldBm.totalSize) {
    return { fallback: true, reason: 'old-size-mismatch' };
  }

  const newBm = parseBlockmap(newBlockmapBuf);
  if (expectedSize && newBm.totalSize !== expectedSize) {
    return { fallback: true, reason: 'new-size-mismatch' };
  }

  const plan = planDelta(oldBm, newBm);
  if (plan.reuseRatio < MIN_REUSE_RATIO) {
    return { fallback: true, reason: 'low-reuse' };
  }

  let transferred = 0;
  const report = (bytes) => {
    transferred += bytes;
    if (onProgress) onProgress(transferred, plan.totalSize);
  };

  let fdIn = null;
  let fdOut = null;
  try {
    fdIn = fs.openSync(oldExePath, 'r');
    fdOut = fs.openSync(partPath, 'w');

    for (const op of plan.ops) {
      if (isCancelled && isCancelled()) {
        throw Object.assign(new Error('لغو شد'), { cancelled: true });
      }
      if (op.type === 'copy') {
        copyRange(fdIn, fdOut, op.oldOffset, op.size, report);
      } else {
        await fetchRange(newUrl, op.newOffset, op.newOffset + op.size - 1, fdOut, {
          isCancelled,
          onRequest,
          onBytes: report,
        });
      }
    }
  } finally {
    if (fdIn !== null) try { fs.closeSync(fdIn); } catch {}
    if (fdOut !== null) try { fs.closeSync(fdOut); } catch {}
  }

  if (onVerifying) onVerifying();

  const writtenSize = fs.statSync(partPath).size;
  if (expectedSize && writtenSize !== expectedSize) {
    try { fs.unlinkSync(partPath); } catch {}
    return { fallback: true, reason: 'assembled-size-mismatch' };
  }

  if (sha512) {
    const digest = await hashFileSha512(partPath);
    if (digest !== sha512) {
      try { fs.unlinkSync(partPath); } catch {}
      return { fallback: true, reason: 'sha512-mismatch' };
    }
  }

  try { fs.unlinkSync(destPath); } catch {}
  fs.renameSync(partPath, destPath);
  return {
    fallback: false,
    path: destPath,
    reusedBytes: plan.reusedBytes,
    fetchedBytes: plan.fetchBytes,
  };
}

module.exports = {
  parseBlockmap,
  planDelta,
  applyDelta,
};
