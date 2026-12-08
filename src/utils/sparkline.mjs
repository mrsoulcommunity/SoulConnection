// ---- The geometry behind the live traffic graph ----
//
// Pure arithmetic, deliberately separated from the component that draws it,
// for the reason CLAUDE.md gives for listWindow.mjs: a renderer decision that
// is really a formula is worth pinning, and a second copy of it in a test
// helper drifts the first time either changes. Everything here is exercised
// from test/sparkline.test.cjs through the same module the component imports.
//
// THE THREE THINGS A LIVE GRAPH GETS WRONG
// ----------------------------------------
// 1. It rescales on every tick. The natural implementation sets the top of
//    the chart to the largest sample in the window, so a single spike shrinks
//    everything drawn before it and the whole graph twitches once a second.
//    `niceMax` quantises the ceiling to 1/2/5 x 10^k, so it changes in visible
//    steps and then holds -- and a floor stops an idle tunnel's few hundred
//    bytes per second from being amplified into a mountain range.
// 2. It grows from the left. A window that is not full yet gets drawn
//    starting at x=0 and stretched to fit, so the newest sample slides
//    leftwards as the buffer fills -- motion in the wrong direction, from data
//    that never moved. `xAt` pins the newest sample to the right edge and lets
//    the unfilled part of the window stay empty, which is what a buffer
//    filling up actually looks like.
// 3. It cannot draw one sample. The first tick after connecting has a single
//    reading and a naive path builder emits a zero-length line, so the graph
//    stays blank for a second and looks broken. One sample is drawn as a short
//    flat segment: it is what that sample means.

/**
 * The chart's ceiling: the smallest "round" number at or above the largest
 * sample, never below `floor`.
 *
 * Round means 1, 2 or 5 times a power of `base` -- the same set an axis would
 * normally be labelled with -- so the ceiling moves in a handful of visible
 * steps rather than tracking the data continuously.
 *
 * `base` exists because round in the arithmetic and round on the LABEL are
 * not the same thing. The traffic graph's ceiling is printed by formatBytes,
 * which divides by 1024: a decimal-round 5,000,000 B/s is labelled
 * "4.8 MB/s", which reads as an arbitrary number and defeats the point of
 * quantising at all. Passing base: 1024 makes the ceiling round where the
 * user reads it.
 *
 * @param {number[]} values
 * @param {number} floor  the smallest ceiling worth drawing, in the values'
 *                        own unit (bytes/second for the traffic graph)
 * @param {object} [opts]
 * @param {number} [opts.base=10]  10 for decimal axes, 1024 for byte ones
 * @returns {number}
 */
export function niceMax(values, floor = 1, { base = 10 } = {}) {
  let peak = 0;
  for (const v of values) {
    if (Number.isFinite(v) && v > peak) peak = v;
  }
  if (!(peak > 0)) return floor;
  const magnitude = base ** Math.floor(Math.log(peak) / Math.log(base));
  // Compare against the scaled steps rather than dividing, so a value that is
  // exactly 2 x 10^k keeps 2 x 10^k as its ceiling instead of floating up to 5.
  let ceiling = base * magnitude;
  for (const step of [1, 2, 5]) {
    if (peak <= step * magnitude) { ceiling = step * magnitude; break; }
  }
  // The floor is applied LAST, and is returned unrounded. It is already a
  // chosen ceiling, not a measurement: quantising it would turn a deliberate
  // 64 KB/s minimum into 100 KB/s and make the graph read low for no reason.
  return Math.max(floor, ceiling);
}

/**
 * Where sample `i` of `count` sits horizontally.
 *
 * The newest sample (i === count - 1) is always at `width`, and each older one
 * is one step to its left, whether or not the window is full. A window with
 * three samples in a sixty-slot buffer therefore draws three points hugging
 * the right edge, not three points spread across the whole chart.
 *
 * @param {number} i         index into the sample window, oldest first
 * @param {number} count     how many samples there are
 * @param {number} width     the drawing width
 * @param {number} capacity  how many samples the window holds when full
 */
export function xAt(i, count, width, capacity) {
  const step = capacity > 1 ? width / (capacity - 1) : width;
  return width - (count - 1 - i) * step;
}

function yAt(value, height, max) {
  if (!(max > 0)) return height;
  const clamped = Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), max);
  return height - (clamped / max) * height;
}

// Two decimal places is well under a device pixel at these sizes and keeps the
// `d` attribute -- rebuilt once a second -- from being a 2KB string.
const round = (n) => Math.round(n * 100) / 100;

/**
 * The points of the series, as [x, y] pairs in SVG user units.
 *
 * A single sample is returned as two points one step apart, so it draws as a
 * short flat segment rather than as nothing at all.
 *
 * @param {number[]} values  oldest first
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} opts.max       the value at the top of the chart
 * @param {number} opts.capacity  the window size
 * @returns {Array<[number, number]>}
 */
export function seriesPoints(values, { width, height, max, capacity }) {
  const n = values.length;
  if (!n) return [];
  const points = [];
  if (n === 1) {
    const y = round(yAt(values[0], height, max));
    const step = capacity > 1 ? width / (capacity - 1) : width;
    points.push([round(width - step), y], [round(width), y]);
    return points;
  }
  for (let i = 0; i < n; i++) {
    points.push([round(xAt(i, n, width, capacity)), round(yAt(values[i], height, max))]);
  }
  return points;
}

/**
 * The series as an open polyline -- what to stroke.
 * @returns {string} empty when there is nothing to draw
 */
export function linePath(values, opts) {
  const points = seriesPoints(values, opts);
  if (!points.length) return '';
  return points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
}

/**
 * The series closed down to the baseline -- what to fill.
 *
 * Closed along the bottom rather than straight back to the start, so the fill
 * is the area under the curve and not the polygon between its ends.
 * @returns {string} empty when there is nothing to draw
 */
export function areaPath(values, opts) {
  const points = seriesPoints(values, opts);
  if (!points.length) return '';
  const { height } = opts;
  const first = points[0];
  const last = points[points.length - 1];
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
  return `${line} L${last[0]} ${height} L${first[0]} ${height} Z`;
}
