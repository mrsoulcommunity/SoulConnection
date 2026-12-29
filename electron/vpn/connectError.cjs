'use strict';
// ---- Why the connection failed, in words the user can act on ----
//
// A connect failure arrives as whatever xray printed before it exited, and
// everything except elevation and a missing binary used to be handed to the
// renderer untouched. That meant the most common failure in this app -- a
// config that is wrong, or a server that has gone away -- surfaced in a
// Persian, right-to-left UI as
//
//     Xray exited with code 23:
//     2024/01/01 12:00:00 [Warning] infra/conf: failed to parse VLESS config
//
// stack-shaped English with raw log lines in it, inside a toast.
//
// The patterns below cover the failures that actually occur, each mapped to a
// sentence that says what to do next. Anything unrecognised still gets a
// Persian sentence, with xray's own last line kept after it so nothing
// diagnostic is lost -- and the full log is one click away in Settings either
// way.
//
// Pure and dependency-free so the mapping can be tested without Windows, xray
// or a network. See test/connectError.test.cjs.

// Ordered most-specific first, because these overlap: "REALITY: failed to
// parse public key" satisfies the generic config pattern too, and the specific
// answer is the one worth giving.
const XRAY_FAILURES = [
  [/address already in use|bind: |listen tcp.*in use/i,
    'پورت محلی در دسترس نیست — برنامه‌ی دیگری آن را گرفته است. پورت SOCKS یا HTTP را در «تنظیمات ← وضعیت شبکه» عوض کن.'],
  [/reality/i,
    'تنظیمات Reality این کانفیگ پذیرفته نشد — کلید عمومی، Short ID یا SNI را بررسی کن.'],
  [/geoip|geosite|GEOIP_CODE/i,
    'فایل‌های مسیریابی Xray (geoip/geosite) پیدا نشدند. برنامه را دوباره نصب کن.'],
  [/infra.conf|failed to parse|invalid .*config|cannot unmarshal|json: /i,
    'کانفیگ این سرور معتبر نیست یا فیلدی از آن ناقص است. لینک را دوباره کپی کن یا ساب‌اسکریپشن را به‌روزرسانی کن.'],
  [/tls|handshake|certificate|x509/i,
    'دست‌دادن TLS با سرور انجام نشد. SNI یا گواهی این کانفیگ درست نیست.'],
  [/failed to (dial|connect)|connection refused|no route to host|network is unreachable/i,
    'سرور پاسخ نداد. ممکن است خاموش باشد یا اینترنت دستگاه قطع باشد.'],
  [/i.o timeout|context deadline exceeded|timeout/i,
    'اتصال به سرور تمام‌وقت شد. سرور کند است یا مسیر رسیدن به آن مسدود شده.'],
  [/unsupported|unknown (protocol|method|cipher)/i,
    'این کانفیگ از قابلیتی استفاده می‌کند که نسخه‌ی فعلی Xray پشتیبانی نمی‌کند.'],
];

// Creating the tunnel adapter. "already been completed" is another program
// holding an adapter of that name. Windows also says "access is denied" to an
// administrator (an antivirus, a driver policy), so the sentence covers both.
const NO_ADAPTER = /wintun|initialization has already been completed|access is denied/i;
const NO_ADAPTER_TEXT = 'ویندوز اجازه نداد آداپتور تانل ساخته شود. برنامه باید با «Run as administrator» باز شده باشد. '
  + 'اگر باز شده، VPNهای دیگر را ببند و یک بار ویندوز را ری‌استارت کن.';

const MAX_DETAIL = 180;

// The last non-empty line of xray's output is the one that says what went
// wrong; everything before it is startup noise, and a toast is no place for
// twenty lines of it.
function lastLine(message) {
  const lines = String(message || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    // XrayProcess's own wrapper. That line is our sentence, not xray's, and
    // quoting it back as "the detail" is how an English exit code ended up
    // being the only thing under a Persian heading when xray died quietly.
    .filter((l) => l && !/^Xray exited with (code|signal)/i.test(l));
  const line = lines[lines.length - 1] || '';
  return line.length > MAX_DETAIL ? `${line.slice(0, MAX_DETAIL)}…` : line;
}

/**
 * @param {Error}  err              whatever the tunnel threw
 * @param {string} mode             'proxy' | 'tun'
 * @param {string} missingBinaryMsg what to say when xray.exe is absent
 * @returns {Error} an error whose message is safe to show the user verbatim
 */
function describeConnectError(err, mode, missingBinaryMsg) {
  const message = (err && err.message) || '';
  if (err && err.code === 'ENOENT') return new Error(missingBinaryMsg);
  // Already Persian means it came from our own code and is already the
  // sentence we want to show.
  if (/[\u0600-\u06FF]/.test(message)) return err;

  const detail = lastLine(message);
  // Without xray's progress lines: every start prints "[Info] infra/conf/serial:
  // Reading config", and with it every failure read as "this config is invalid".
  const said = message.split('\n').filter((l) => !/\[(Info|Debug)\]/.test(l)).join('\n');
  const matched = XRAY_FAILURES.find(([pattern]) => pattern.test(said));
  const noAdapter = mode === 'tun' && NO_ADAPTER.test(said);
  const text = noAdapter ? NO_ADAPTER_TEXT : (matched ? matched[1] : 'اتصال برقرار نشد.');
  const out = new Error(detail ? `${text}\n${detail}` : text);
  // Kept so the original is still reachable from a log or a crash report,
  // without it being what the user reads.
  out.cause = err;
  return out;
}

module.exports = { describeConnectError, lastLine, XRAY_FAILURES };
