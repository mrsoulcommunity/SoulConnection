'use strict';
// The live traffic graph's geometry -- the part that can be quietly wrong.
//
// A chart that draws *something* looks fine in a screenshot and is still
// broken in the three ways its module header describes: a ceiling that tracks
// the data continuously makes the whole graph twitch once a second, a window
// that is not full yet slides its newest sample leftwards as it fills, and a
// single sample draws as nothing. None of those are visible in a static
// review and all three are arithmetic, so they are pinned here.
//
// The real module, not a copy: src/utils/sparkline.mjs is what the component
// imports, and the `.mjs` extension is what lets this CommonJS test load it
// with no build step.
const test = require('node:test');
const assert = require('node:assert');

let niceMax;
let xAt;
let seriesPoints;
let linePath;
let areaPath;
test.before(async () => {
  ({ niceMax, xAt, seriesPoints, linePath, areaPath } = await import('../src/utils/sparkline.mjs'));
});

// ---- the ceiling ----

test('niceMax rounds up to 1, 2 or 5 times a power of ten', () => {
  assert.equal(niceMax([0.9], 0.001), 1);
  assert.equal(niceMax([1.1], 0.001), 2);
  assert.equal(niceMax([2.1], 0.001), 5);
  assert.equal(niceMax([5.1], 0.001), 10);
  assert.equal(niceMax([310], 1), 500);
  assert.equal(niceMax([1_600_000], 1), 2_000_000);
});

test('niceMax leaves an exact step alone rather than floating it up', () => {
  // 2 MB/s must stay 2 MB/s: a sustained transfer that sits exactly on a step
  // would otherwise keep the graph permanently at 40% height.
  assert.equal(niceMax([2_000_000], 1), 2_000_000);
  assert.equal(niceMax([500], 1), 500);
});

test('a byte axis rounds where it is READ, not where it is computed', () => {
  // formatBytes divides by 1024, so a decimal-round ceiling is labelled with
  // an arbitrary-looking number: 5,000,000 B/s prints as "4.8 MB/s". base 1024
  // puts the ceiling on a boundary the label agrees with.
  const MiB = 1024 * 1024;
  assert.equal(niceMax([2.7e6], 1, { base: 1024 }), 5 * MiB);
  assert.equal(niceMax([1.1 * MiB], 1, { base: 1024 }), 2 * MiB);
  assert.equal(niceMax([900 * 1024], 1, { base: 1024 }), 1 * MiB);
  assert.equal(niceMax([2 * MiB], 1, { base: 1024 }), 2 * MiB, 'an exact step stays put');
  // And the decimal default is untouched.
  assert.equal(niceMax([2.7e6], 1), 5e6);
});

test('niceMax never goes below the floor', () => {
  // An idle tunnel moves a few hundred bytes a second. Without a floor the
  // graph amplifies that noise to full height and reports a mountain range.
  const FLOOR = 64 * 1024;
  assert.equal(niceMax([120, 80, 200], FLOOR), FLOOR);
  assert.equal(niceMax([], FLOOR), FLOOR);
  assert.equal(niceMax([0, 0, 0], FLOOR), FLOOR);
});

test('niceMax ignores samples that are not real numbers', () => {
  assert.equal(niceMax([NaN, undefined, null, 310], 1), 500);
});

test('niceMax holds steady while the data wanders inside a step', () => {
  // The whole point: the ceiling must not move for every tick, or the graph
  // rescales once a second and nothing drawn can be compared with anything
  // drawn before it.
  const ceilings = [1.1e6, 1.4e6, 1.9e6, 1.2e6].map((v) => niceMax([v], 1));
  assert.deepEqual(ceilings, [2e6, 2e6, 2e6, 2e6]);
});

// ---- the horizontal axis ----

const GEO = { width: 300, height: 60, max: 100, capacity: 61 };

test('the newest sample always sits on the right edge', () => {
  for (const count of [1, 2, 7, 61]) {
    assert.equal(xAt(count - 1, count, 300, 61), 300, `count ${count}`);
  }
});

test('a partly filled window keeps its spacing and leaves the left empty', () => {
  // Three samples in a sixty-slot window occupy the last three slots -- they
  // are NOT stretched across the whole chart, which would slide the newest
  // reading leftwards as the buffer fills.
  const step = 300 / 60;
  assert.equal(xAt(2, 3, 300, 61), 300);
  assert.equal(xAt(1, 3, 300, 61), 300 - step);
  assert.equal(xAt(0, 3, 300, 61), 300 - 2 * step);
});

test('a full window starts at the left edge', () => {
  assert.equal(xAt(0, 61, 300, 61), 0);
});

// ---- the vertical axis ----

test('a sample at the ceiling touches the top, zero sits on the baseline', () => {
  const [[, top], [, bottom]] = seriesPoints([100, 0], GEO);
  assert.equal(top, 0);
  assert.equal(bottom, 60);
});

test('a sample above the ceiling is clamped rather than drawn outside the box', () => {
  // The ceiling is quantised, so a spike can legitimately exceed it for one
  // tick between rescales. It must clip to the top, not overshoot the SVG.
  const [[, y]] = seriesPoints([400], GEO);
  assert.equal(y, 0);
});

test('a zero ceiling puts everything on the baseline instead of dividing by it', () => {
  const points = seriesPoints([0, 0], { ...GEO, max: 0 });
  assert.deepEqual(points.map(([, y]) => y), [60, 60]);
});

// ---- the paths ----

test('one sample draws as a short flat segment, not as nothing', () => {
  const points = seriesPoints([50], GEO);
  assert.equal(points.length, 2);
  assert.equal(points[0][1], points[1][1], 'flat');
  assert.equal(points[1][0], 300, 'ending on the right edge');
  assert.ok(points[0][0] < points[1][0], 'and with actual width');
  assert.ok(linePath([50], GEO).length > 0);
});

test('no samples draw nothing at all', () => {
  assert.equal(linePath([], GEO), '');
  assert.equal(areaPath([], GEO), '');
  assert.deepEqual(seriesPoints([], GEO), []);
});

test('the line is an open polyline through every sample', () => {
  const d = linePath([0, 50, 100], GEO);
  assert.match(d, /^M/);
  assert.equal((d.match(/L/g) || []).length, 2);
  assert.ok(!d.includes('Z'), 'a stroked line is never closed');
});

test('the area closes along the baseline, so the fill is the area under the curve', () => {
  const d = areaPath([0, 50, 100], GEO);
  assert.ok(d.endsWith('Z'));
  // ...L<lastX> 60 L<firstX> 60 Z -- both corners on the baseline.
  const tail = d.slice(d.indexOf('L', d.lastIndexOf('L', d.length - 3) - 1));
  assert.match(d, /L300 60 L\S+ 60 Z$/, `closed along y=height, got: ${tail}`);
});

test('coordinates stay short enough to rebuild once a second', () => {
  const values = Array.from({ length: 61 }, (_, i) => (i * 7919) % 100);
  const d = areaPath(values, GEO);
  assert.ok(!/\d\.\d{3}/.test(d), 'no more than two decimal places');
});
