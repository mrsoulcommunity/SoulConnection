import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { spacerHeight } from '../utils/listWindow.mjs';

// ---- Windowed rendering for a long server group ----
//
// A subscription in this domain is routinely several hundred entries and not
// unusually a few thousand, and the sidebar rendered every one of them. The
// stylesheet's `content-visibility: auto` keeps the browser from *painting*
// rows that are off screen, which is real and worth having -- but it does
// nothing about the DOM nodes existing or about React reconciling them, and
// that is where the cost actually was. Measured against 1500 servers: a
// keystroke in the search box cost ~29ms, and clearing the search -- which
// re-mounts the whole list -- froze the UI for 283ms.
//
// So a group past a threshold renders only the slice that can be seen, with a
// spacer above and below standing in for the rest. Everything smaller renders
// exactly as it always did: the common case (a handful of local configs, a
// fifty-server subscription) never reaches this code, which is the point --
// virtualisation earns its keep on the big lists and has no business adding a
// class of bug to the small ones.
//
// What this deliberately preserves:
//   * the scrollbar. The spacers are sized so the group measures exactly what
//     it measured before, to the pixel, so the thumb never crawls or jumps as
//     rows are realised under it. That arithmetic is the one thing here that
//     cannot be approximately right -- see utils/listWindow.mjs, which is
//     covered by test/virtualCards.test.cjs.
//   * card identity. `renderItem` receives the real item and returns the
//     caller's keyed element, so React.memo on the card still holds.
//   * the surrounding layout. Two shapes exist, because the two long lists in
//     this app are built differently:
//       host="wrapper"  (the sidebar) the scroller holds several groups, so
//         the rows go in a `.vc-host` column of their own that reproduces the
//         group's gap.
//       host="scroller" (the Server Finder) the scroller IS the row column,
//         and it is a `role="listbox"` whose children are the `role="option"`
//         cards. Wrapping them in a div would break that relationship, so
//         nothing is wrapped: the spacers become siblings of the cards and the
//         scroller itself is measured.

// Below this, render everything. A hundred rows is well inside what the DOM
// and React handle without complaint.
export const VIRTUALIZE_ABOVE = 100;

// Used only for the first paint, before a real row has been measured. Kept in
// step with `.server-card` / `.vc-host` in index.css.
const FALLBACK_ROW = 64;
const FALLBACK_GAP = 6;
// Rows kept mounted beyond each edge of the viewport. Enough margin that a
// fast flick lands on real rows rather than on a blank band waiting for the
// next scroll event.
const OVERSCAN = 12;

export default function VirtualCards({
  items, scrollRef, renderItem, rowSelector = '.server-card', hostMode = 'wrapper',
}) {
  const wrapperRef = useRef(null);
  // In "scroller" mode the element that holds the rows is the scroller itself.
  const hostRef = hostMode === 'scroller' ? scrollRef : wrapperRef;
  const metricsRef = useRef({ row: FALLBACK_ROW, gap: FALLBACK_GAP, paddingTop: 0 });
  // Seeded with a screenful rather than zero: the first paint has to show
  // something, and it also has to contain a real card for `measure` to read.
  const [range, setRange] = useState(() => ({ start: 0, end: Math.min(items.length, 40) }));

  // Bumped whenever the measured metrics actually change, purely to force the
  // re-render that repaints the spacers.
  //
  // The metrics have to live in a ref because `recompute` reads them from a
  // scroll handler, but a ref alone was a real bug: the first paint used the
  // fallback constants, the layout effect then measured the true row height
  // into the ref -- and if the visible range happened not to change, nothing
  // re-rendered and the spacers kept their fallback heights forever. The
  // scroll extent was then wrong by (real - fallback) x the hidden row count,
  // which on the Server Finder's 56px rows meant a list reporting 79k pixels
  // of scroll where it had 95k.
  const [, setMetricsVersion] = useState(0);

  const measure = useCallback(() => {
    const host = hostRef.current;
    const scroller = scrollRef && scrollRef.current;
    const card = host && host.querySelector(rowSelector);
    if (!card) return;
    const h = card.getBoundingClientRect().height;
    const cs = getComputedStyle(host);
    const g = parseFloat(cs.rowGap || cs.gap);
    const paddingTop = hostMode === 'scroller' && scroller
      ? (parseFloat(getComputedStyle(scroller).paddingTop) || 0)
      : 0;
    if (!(h > 0)) return;
    // Measured rather than hard-coded so a change to the row's padding or to
    // the type scale cannot silently desynchronise the spacers from reality --
    // which shows up as a scrollbar that drifts while you drag it.
    const next = { row: h, gap: Number.isFinite(g) ? g : FALLBACK_GAP, paddingTop };
    const cur = metricsRef.current;
    if (cur.row === next.row && cur.gap === next.gap && cur.paddingTop === next.paddingTop) return;
    metricsRef.current = next;
    setMetricsVersion((v) => v + 1);
  }, [rowSelector, hostRef, scrollRef, hostMode]);

  const recompute = useCallback(() => {
    const host = hostRef.current;
    const scroller = scrollRef && scrollRef.current;
    if (!host || !scroller) return;
    const { row, gap, paddingTop } = metricsRef.current;
    const stride = row + gap;
    // Where the row column starts inside the scroller's content box.
    //
    // The two modes need different arithmetic, and getting this wrong is
    // silent: a child's client rect moves as the scroller scrolls, so
    // `childTop - scrollerTop + scrollTop` is its fixed content offset -- but
    // the scroller's OWN rect does not move, so the same expression evaluates
    // to `scrollTop` for it and the window would be pinned to the top forever.
    // When the scroller is the host, the rows begin at its content edge.
    const hostTop = hostMode === 'scroller'
      ? paddingTop
      : host.getBoundingClientRect().top
        - scroller.getBoundingClientRect().top
        + scroller.scrollTop;
    const viewTop = scroller.scrollTop - hostTop;
    const viewBottom = viewTop + scroller.clientHeight;

    const n = items.length;
    const start = Math.max(0, Math.min(n, Math.floor(viewTop / stride) - OVERSCAN));
    const end = Math.max(start, Math.min(n, Math.ceil(viewBottom / stride) + OVERSCAN));
    setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [items.length, scrollRef, hostRef, hostMode]);

  // Layout effect, so the slice is right before the frame is shown -- a list
  // that opens mid-scroll must not paint its top rows and then jump.
  useLayoutEffect(() => {
    measure();
    recompute();
  }, [measure, recompute]);

  // ...and again as a passive effect, which is not redundant.
  //
  // React attaches refs depth-first, so a child's layout effect runs BEFORE the
  // ref on an ancestor host element has been set. In `hostMode="scroller"` both
  // the host and the scroller ARE that ancestor, so on the very first mount the
  // layout effect above finds `scrollRef.current === null`, returns from both
  // calls, and -- because `measure` and `recompute` are identity-stable -- never
  // runs again. The Server Finder therefore kept the fallback row height for
  // the life of the overlay and reported a scroll extent 16,000 pixels short of
  // the real one. Passive effects run after the whole commit, when every ref is
  // attached, so this is the pass that actually lands on first mount.
  useEffect(() => {
    measure();
    recompute();
  }, [measure, recompute]);

  useEffect(() => {
    const scroller = scrollRef && scrollRef.current;
    if (!scroller) return undefined;
    // Computed straight from the scroll event rather than deferred to an
    // animation frame: it is a dozen arithmetic operations, the browser already
    // delivers scroll at frame rate, and a deferred version would have to
    // survive being scheduled in a window that has stopped painting (minimised
    // to tray), where rAF never fires at all.
    const onScroll = () => recompute();
    // A resize can change the row height itself (the sidebar is user-resizable,
    // and a longer name wraps differently at a different width), so that path
    // re-measures rather than only recomputing the window.
    const onResize = () => { measure(); recompute(); };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize);
      ro.observe(scroller);
      if (wrapperRef.current) ro.observe(wrapperRef.current);
    }
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (ro) ro.disconnect();
    };
  }, [measure, recompute, scrollRef]);

  const { row, gap } = metricsRef.current;
  const { start, end } = range;
  const above = spacerHeight(start, row, gap);
  const below = spacerHeight(items.length - end, row, gap);

  const rows = (
    <>
      {above > 0 && <div className="vc-spacer" style={{ height: above }} aria-hidden="true" />}
      {items.slice(start, end).map(renderItem)}
      {below > 0 && <div className="vc-spacer" style={{ height: below }} aria-hidden="true" />}
    </>
  );

  // `.vc-host` reproduces the group's own column, so the mounted cards sit in
  // an identical layout context -- same direction, same gap -- and so the gap
  // can be measured from an element that genuinely has it.
  return hostMode === 'scroller'
    ? rows
    : <div className="vc-host" ref={wrapperRef}>{rows}</div>;
}

/**
 * The distance from one row's top to the next, measured from whatever is
 * currently mounted. Callers that move a selection by index need it to work
 * out where an un-mounted row *would* be, since it has no element to scroll to.
 */
export function rowStride(scroller, rowSelector = '.server-card', fallback = FALLBACK_ROW + FALLBACK_GAP) {
  const card = scroller && scroller.querySelector(rowSelector);
  if (!card) return fallback;
  const h = card.getBoundingClientRect().height;
  const parent = card.parentElement;
  const cs = parent ? getComputedStyle(parent) : null;
  const g = cs ? parseFloat(cs.rowGap || cs.gap) : NaN;
  return h > 0 ? h + (Number.isFinite(g) ? g : FALLBACK_GAP) : fallback;
}
