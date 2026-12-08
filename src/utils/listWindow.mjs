// The arithmetic that keeps the windowed sidebar's scrollbar honest.
//
// `.mjs`, not `.js`, for one specific reason: the test suite runs on Node's
// built-in runner in CommonJS with no bundler, and this package has no
// `"type": "module"`, so a plain `.js` file using `export` cannot be loaded
// there at all. The extension is what lets `test/virtualCards.test.cjs` pull
// in the real implementation via `await import()` instead of keeping a second
// copy of the formula that would drift the first time either changed. Vite
// treats `.mjs` no differently from `.js`.

/**
 * The height a spacer must have to stand in for `k` un-mounted rows inside a
 * flex column whose children are `row` tall with `gap` between them.
 *
 * A run of k rows occupies `k*row + (k-1)*gap` and is separated from its
 * neighbour by one more gap. The single spacer that replaces the run also
 * contributes one gap to its neighbour, so it must absorb the k-1 internal
 * gaps and nothing else -- which lands on `k*(row + gap) - gap`.
 *
 * `k === 0` returns 0 and the caller must then omit the element entirely: a
 * zero-height spacer would still contribute a gap of its own, and that lone
 * extra gap is precisely the drift this function exists to avoid.
 */
export function spacerHeight(k, row, gap) {
  return k > 0 ? k * (row + gap) - gap : 0;
}
