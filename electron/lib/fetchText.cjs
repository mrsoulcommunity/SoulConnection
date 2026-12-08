'use strict';
const http = require('http');
const https = require('https');

// A subscription body is a list of config links. Even a very generous provider
// is a few hundred kilobytes; anything past this is either a mistake or a
// server feeding us something else entirely. Without a cap the response is
// concatenated into memory unbounded -- one wrong URL (a video, a log stream,
// a `/dev/urandom` endpoint) and the main process dies with an allocation
// failure, taking a live tunnel down with it. Enforced as the bytes arrive,
// not after, which is the only point at which it is still a limit.
const MAX_BYTES = 8 * 1024 * 1024;

// Everything thrown here reaches the renderer through a rejected invoke() and
// is shown to the user verbatim, so it is written in the language the UI is
// written in. These used to be English and were displayed as-is in a Persian
// dialog.
function fetchText(url, timeoutMs = 15000, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      return reject(new Error('آدرس ساب‌اسکریپشن معتبر نیست'));
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return reject(new Error('فقط آدرس‌های http و https پشتیبانی می‌شوند'));
    }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.get(target, { timeout: timeoutMs, headers: { 'User-Agent': 'SoulConnection/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        let next;
        try {
          next = new URL(res.headers.location, target);
        } catch {
          return reject(new Error('آدرس ساب‌اسکریپشن معتبر نیست'));
        }
        // A redirect is chosen by the server, not the user, so it gets checked
        // like any other untrusted input: without this an http(s) URL could
        // hand us a `file://` target and we would follow it.
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
          return reject(new Error('فقط آدرس‌های http و https پشتیبانی می‌شوند'));
        }
        fetchText(next.toString(), timeoutMs, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`دریافت ساب‌اسکریپشن ناموفق بود (کد ${res.statusCode})`));
      }

      // Refuse before reading a byte when the server has told us how big it is.
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > MAX_BYTES) {
        res.resume();
        return reject(new Error('پاسخ ساب‌اسکریپشن بیش از حد بزرگ است'));
      }

      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) {
          // destroy() ends the socket; the 'error' handler below would then
          // report the abort, so settle first and let the rejection stand.
          res.destroy();
          req.destroy();
          reject(new Error('پاسخ ساب‌اسکریپشن بیش از حد بزرگ است'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
      res.on('error', () => reject(new Error('ارتباط با سرور ساب‌اسکریپشن قطع شد')));
    });
    req.on('timeout', () => req.destroy(new Error('زمان درخواست ساب‌اسکریپشن تمام شد')));
    req.on('error', (err) => reject(new Error(err.message === 'زمان درخواست ساب‌اسکریپشن تمام شد'
      ? err.message
      : 'اتصال به سرور ساب‌اسکریپشن برقرار نشد')));
  });
}

module.exports = { fetchText, MAX_BYTES };
