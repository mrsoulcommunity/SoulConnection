'use strict';
// What the user is told when a connection fails.
//
// This is the app's most-seen error path -- a config goes stale, a server
// disappears, a port is taken -- and everything it produces is shown verbatim
// in a Persian, right-to-left UI. So what these tests pin is not the wording
// but the two properties the wording depends on: that a recognised failure
// gets its own specific answer, and that NOTHING ever reaches the user as a
// bare English exit code.
const test = require('node:test');
const assert = require('node:assert');
const { describeConnectError, lastLine } = require('../electron/vpn/connectError.cjs');

const MISSING = 'فایل xray.exe پیدا نشد';
const describe = (message, mode) => describeConnectError(new Error(message), mode || 'proxy', MISSING).message;
const FARSI = /[\u0600-\u06FF]/;

// How XrayProcess actually wraps a failure, so the fixtures are the real shape.
const xrayExit = (code, ...lines) => [`Xray exited with code ${code}:`, ...lines].join('\n');

test('a failure the app understands gets its own answer', () => {
  const cases = [
    [xrayExit(23, 'listen tcp 127.0.0.1:10808: bind: Only one usage of each socket address'), /پورت محلی/],
    [xrayExit(23, 'infra/conf: failed to parse VLESS config: invalid user id'), /کانفیگ این سرور معتبر نیست/],
    [xrayExit(23, 'REALITY: failed to parse public key'), /Reality/],
    [xrayExit(1, 'tls: failed to verify certificate: x509: unknown authority'), /TLS/],
    [xrayExit(1, 'failed to dial to tcp:1.2.3.4:443 > connect: connection refused'), /سرور پاسخ نداد/],
    [xrayExit(1, 'failed to find an available destination > context deadline exceeded'), /تمام‌وقت/],
    [xrayExit(23, 'failed to open file: geoip.dat'), /geoip/],
  ];
  for (const [input, expected] of cases) {
    assert.match(describe(input), expected, `wrong answer for: ${input}`);
  }
});

test('Reality wins over the generic parse failure it also matches', () => {
  // "REALITY: failed to parse public key" satisfies both patterns; the
  // specific one is the only one that tells the user which field to look at.
  const out = describe(xrayExit(23, 'REALITY: failed to parse public key'));
  assert.match(out, /Reality/);
  assert.doesNotMatch(out, /ساب‌اسکریپشن را به‌روزرسانی کن/);
});

test('an unrecognised failure still reads as a Persian sentence', () => {
  const out = describe(xrayExit(255, 'something nobody has ever seen before'));
  assert.ok(FARSI.test(out), 'no Persian in the message at all');
  assert.match(out, /^اتصال برقرار نشد\./);
  // The raw line is kept, because it is the only diagnostic there is.
  assert.match(out, /something nobody has ever seen before/);
});

test('a failure with no detail never surfaces the English exit line alone', () => {
  // The regression this guards: xray dying without printing a reason left
  // "Xray exited with code 255:" as the entire user-facing message.
  const out = describe('Xray exited with code 255:');
  assert.doesNotMatch(out, /Xray exited with code/);
  assert.ok(FARSI.test(out));
});

test('no output at all still produces something to read', () => {
  const out = describe('');
  assert.ok(out.length > 0);
  assert.ok(FARSI.test(out));
});

test('a message we wrote ourselves is passed through untouched', () => {
  // Persian in, Persian out, unwrapped -- otherwise our own sentences would
  // get a second heading bolted onto the front of them.
  assert.equal(describe('کانفیگ پیدا نشد'), 'کانفیگ پیدا نشد');
});

test('a tunnel adapter that cannot be made is not blamed on the config', () => {
  // What a real run printed: the first line is there on every start.
  const taken = xrayExit(23,
    '2026/01/01 10:00:00.1 [Info] infra/conf/serial: Reading config: &{Name:active-config.json Format:json}',
    'Failed to start: main: failed to create server > An attempt was made to perform an initialization operation when initialization has already been completed.');
  assert.match(describe(taken, 'tun'), /آداپتور تانل/);
  assert.doesNotMatch(describe(taken, 'tun'), /کانفیگ این سرور/);
  // An administrator can be refused too, so he is not simply told to be one.
  assert.match(describe(xrayExit(1, 'Access is denied.'), 'tun'), /اگر باز شده/);
});

test('elevation outranks whatever else xray said, but only in tunnel mode', () => {
  const denied = xrayExit(1, 'CreateFile failed: Access is denied.');
  assert.match(describe(denied, 'tun'), /Run as administrator/);
  // In proxy mode the same text is not an elevation problem.
  assert.doesNotMatch(describe(denied, 'proxy'), /administrator/);
});

test('a missing binary is reported as such, whatever the message says', () => {
  const err = Object.assign(new Error('spawn xray.exe ENOENT'), { code: 'ENOENT' });
  assert.equal(describeConnectError(err, 'proxy', MISSING).message, MISSING);
});

test('the original error is kept as `cause` for the log', () => {
  const original = new Error(xrayExit(23, 'infra/conf: bad'));
  const out = describeConnectError(original, 'proxy', MISSING);
  assert.equal(out.cause, original);
});

test('a very long detail line is truncated rather than filling the toast', () => {
  const long = 'x'.repeat(500);
  const out = describe(xrayExit(1, `connection refused ${long}`));
  assert.ok(out.length < 400, `message was ${out.length} characters`);
  assert.match(out, /…$/);
});

test('lastLine takes the final real line and skips our own wrapper', () => {
  assert.equal(lastLine(xrayExit(1, 'first', 'second', 'third')), 'third');
  assert.equal(lastLine(xrayExit(1)), '');
  assert.equal(lastLine(''), '');
  assert.equal(lastLine(null), '');
  // Trailing blank lines are common in captured stdout.
  assert.equal(lastLine(xrayExit(1, 'real line', '', '   ')), 'real line');
});
