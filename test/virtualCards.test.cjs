'use strict';
// The one piece of arithmetic the windowed sidebar cannot get wrong.
//
// VirtualCards replaces the rows it does not mount with spacer elements. If a
// spacer is even slightly off, the group measures a different height than the
// real list would and the scrollbar drifts under the user's thumb -- and it
// drifts *more* the further they scroll, because the error compounds with the
// number of hidden rows. So the rule is exact equality with the un-virtualised
// column, in all four combinations of leading/trailing spacer.
const test = require('node:test');
const assert = require('node:assert');
// The real implementation, not a copy: src/utils/listWindow.mjs is the module
// the component itself imports, and the `.mjs` extension is what lets this
// CommonJS test load it with no build step. One definition, covered here.
let spacerHeight;
test.before(async () => {
  ({ spacerHeight } = await import('../src/utils/listWindow.mjs'));
});

const ROW = 50;
const GAP = 2;

// A flex column's height is the sum of its children plus one gap between each
// adjacent pair.
const columnHeight = (children, gap) =>
  children.reduce((a, b) => a + b, 0) + gap * Math.max(0, children.length - 1);

// What the group measures with every row mounted -- the number to match.
const fullHeight = (n) => columnHeight(new Array(n).fill(ROW), GAP);

// What it measures with only [start, end) mounted and spacers for the rest.
function windowedHeight(n, start, end) {
  const children = [];
  const above = spacerHeight(start, ROW, GAP);
  const below = spacerHeight(n - end, ROW, GAP);
  if (above > 0) children.push(above);
  for (let i = start; i < end; i++) children.push(ROW);
  if (below > 0) children.push(below);
  return columnHeight(children, GAP);
}

test('a window in the middle measures exactly what the full list does', () => {
  assert.equal(windowedHeight(1500, 400, 460), fullHeight(1500));
});

test('a window at the very top (no leading spacer) measures the same', () => {
  assert.equal(windowedHeight(1500, 0, 60), fullHeight(1500));
});

test('a window at the very bottom (no trailing spacer) measures the same', () => {
  assert.equal(windowedHeight(1500, 1440, 1500), fullHeight(1500));
});

test('a window covering everything (no spacers at all) measures the same', () => {
  assert.equal(windowedHeight(120, 0, 120), fullHeight(120));
});

test('it holds for every window position over a realistic list', () => {
  const n = 500;
  const expected = fullHeight(n);
  for (let start = 0; start <= n; start += 7) {
    for (const span of [0, 1, 30, 137]) {
      const end = Math.min(n, start + span);
      assert.equal(
        windowedHeight(n, start, end), expected,
        `window [${start}, ${end}) of ${n} measured differently`
      );
    }
  }
});

test('it holds for other row/gap metrics, since both are measured at runtime', () => {
  for (const [row, gap] of [[50, 2], [64, 0], [41.5, 6], [72, 10]]) {
    const n = 300;
    const full = n * row + gap * (n - 1);
    const start = 90;
    const end = 150;
    const children = [
      spacerHeight(start, row, gap),
      ...new Array(end - start).fill(row),
      spacerHeight(n - end, row, gap),
    ].filter((h) => h > 0);
    const windowed = children.reduce((a, b) => a + b, 0) + gap * (children.length - 1);
    assert.ok(
      Math.abs(windowed - full) < 1e-9,
      `row=${row} gap=${gap}: ${windowed} != ${full}`
    );
  }
});

test('an empty run contributes no spacer, not a zero-height element', () => {
  // A zero-height spacer would still contribute its own gap to the column,
  // which is exactly the off-by-one-gap the caller avoids by omitting it.
  assert.equal(spacerHeight(0, ROW, GAP), 0);
});
