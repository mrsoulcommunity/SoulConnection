import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Icon from './Icon.jsx';
import { formatSpeed, formatBytes } from '../utils/format.js';
import { areaPath, linePath, niceMax } from '../utils/sparkline.mjs';
import * as telemetry from '../telemetryStore.js';

// ---- The last minute of the tunnel, drawn ----
//
// The status rail already reports the current speed, and a single number
// answers "is it working" and nothing else. It cannot tell you that the
// download collapsed nine seconds ago and came back, that the line is sawing
// between 2 and 8 MB/s instead of holding, or that a server which pings well
// delivers nothing -- and those are the questions someone actually has while
// staring at a VPN client. Sixty seconds of history answers all three at a
// glance.
//
// Subscribed straight to telemetryStore, exactly like StatusBar, so the
// once-a-second tick re-renders this panel and the footer and nothing else in
// the app. The history lives in the store rather than here because a
// component accumulating its own would start empty on every mount -- switch to
// settings and back and a minute of readings the app never stopped receiving
// would be gone.
//
// WHY IT MEASURES ITSELF
// ----------------------
// The drawing width is read from the element with a ResizeObserver rather than
// left to the SVG's own scaling. A `viewBox` scales BOTH axes, so a stretched
// chart draws a 1px stroke at 1.7px on a wide window and 0.6px on a narrow
// one, and the dotted ceiling line turns into dashes of different lengths at
// different window widths. Measuring means one user unit is always one CSS
// pixel: the line keeps its weight, and widening the window reveals more of
// the minute instead of stretching what is already drawn.

// The chart's own coordinate space. The height is fixed (it is a strip, not a
// panel; on a short window CSS scales it down into a lower box) and the width is
// whatever the container measures.
const HEIGHT = 72;
// Below this, the ceiling stops following the data -- see niceMax. 64 KB/s is
// about what an idle tunnel moves keeping itself alive, and without a floor
// that noise is amplified to full height and reads as activity.
const SPEED_FLOOR = 64 * 1024;

const noopUnsub = () => {};

export default function TrafficGraph({ connectionState, visible = true }) {
  const connected = connectionState === 'connected';
  const active = connected && visible;
  const subscribeTelemetry = useCallback((fn) => (active ? telemetry.subscribe(fn) : noopUnsub), [active]);
  const { traffic, history } = useSyncExternalStore(subscribeTelemetry, telemetry.getSnapshot);
  const [width, setWidth] = useState(0);
  const hostRef = useRef(null);

  // Rounded to whole pixels: a fractional width from a percentage layout would
  // otherwise re-render this on every sub-pixel reflow.
  const measure = useCallback((node) => {
    if (!node) return;
    const next = Math.round(node.clientWidth);
    setWidth((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(() => {
    const node = hostRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    measure(node);
    const ro = new ResizeObserver(() => measure(node));
    ro.observe(node);
    return () => ro.disconnect();
  }, [measure, connectionState]);

  const chart = useMemo(() => {
    if (!active || !width || !history.length) return null;
    const down = history.map((h) => h.down);
    const up = history.map((h) => h.up);
    // ONE ceiling for both series, or the two lines are drawn to different
    // scales and an upload of 200 KB/s looks taller than a download of 5 MB/s.
    // base 1024, because this ceiling is LABELLED by formatBytes: a
    // decimal-round 5,000,000 B/s prints as "4.8 MB/s", which reads as a
    // number picked at random.
    const max = niceMax([...down, ...up], SPEED_FLOOR, { base: 1024 });
    const geo = { width, height: HEIGHT, max, capacity: telemetry.HISTORY_CAPACITY };
    return {
      max,
      downArea: areaPath(down, geo),
      downLine: linePath(down, geo),
      upLine: linePath(up, geo),
      peakDown: down.reduce((a, b) => (b > a ? b : a), 0),
      peakUp: up.reduce((a, b) => (b > a ? b : a), 0),
    };
  }, [history, width]);

  // Nothing to draw and nothing to say while there is no tunnel: the idle
  // screen stays exactly as it was, the same rule TunnelStatus follows.
  if (!connected) return null;

  const seconds = Math.min(history.length, telemetry.HISTORY_CAPACITY);

  return (
    <section className="tg" aria-label="نمودار زنده‌ی ترافیک">
      <header className="tg-head">
        <h3 className="tg-title">
          <Icon name="signal" size={14} />
          <span className="tg-title-text">ترافیک زنده</span>
        </h3>
        <div className="tg-legend">
          <span className="tg-key down">
            <Icon name="arrowDown" size={11} />
            <span className="mono">{traffic ? formatSpeed(traffic.downlinkSpeed) : '—'}</span>
          </span>
          <span className="tg-key up">
            <Icon name="arrowUp" size={11} />
            <span className="mono">{traffic ? formatSpeed(traffic.uplinkSpeed) : '—'}</span>
          </span>
          <span className="tg-key total">
            <span className="tg-key-label">نشست</span>
            <span className="mono">{traffic ? formatBytes(traffic.sessionTotal) : '—'}</span>
          </span>
        </div>
      </header>

      {/* direction: ltr in the stylesheet. Time runs left to right here the
          way it does on every other live graph, and mirroring it would make
          the newest reading -- the one being watched -- jump sides relative to
          every other traffic chart the user has ever seen. */}
      <div className="tg-canvas" ref={hostRef}>
        {chart ? (
          <svg
            className="tg-svg"
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`سرعت دانلود و آپلود در ${seconds} ثانیه‌ی گذشته`}
          >
            <defs>
              <linearGradient id="tg-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--signal)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--signal)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* The ceiling, so the shape has a scale attached to it. */}
            <line className="tg-grid" x1="0" y1="0.5" x2={width} y2="0.5" />
            <line className="tg-grid" x1="0" y1={HEIGHT / 2} x2={width} y2={HEIGHT / 2} />
            <path className="tg-area" d={chart.downArea} fill="url(#tg-fill)" />
            <path className="tg-line down" d={chart.downLine} />
            <path className="tg-line up" d={chart.upLine} />
          </svg>
        ) : (
          <p className="tg-wait">در انتظار اولین اندازه‌گیری…</p>
        )}
        {chart && <span className="tg-ceiling mono">{formatSpeed(chart.max)}</span>}
      </div>

      <footer className="tg-foot">
        <span className="tg-span">{seconds} ثانیه‌ی گذشته</span>
        <span className="tg-peaks">
          <span>
            اوج دانلود <b className="mono">{chart ? formatSpeed(chart.peakDown) : '—'}</b>
          </span>
          <span className="tg-peak-up">
            اوج آپلود <b className="mono">{chart ? formatSpeed(chart.peakUp) : '—'}</b>
          </span>
        </span>
      </footer>
    </section>
  );
}
