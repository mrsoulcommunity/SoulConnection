import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// ---- The sidebar's width ----
//
// It used to be a hard 296px in the stylesheet, and that one number was the
// app's most visible defect: after the row's padding, the 9px gaps, the 54px
// ping pill and the 26px delete button, a server card had 139px left for the
// thing that identifies it. Every name and every address ellipsized -- not
// only long ones, `fi1.soulnet.dev:443` needs 159px -- and maximising the
// window changed nothing, because the sidebar kept its 296px while the hero
// grew to fill an extra thousand pixels of empty space.
//
// So the width is a preference now: dragged from the sidebar's inner edge,
// remembered across launches, double-click to return to the default. The value
// lives on `.app-shell` as a custom property rather than as an inline style on
// the aside, because the stylesheet needs it in more than one place (the
// resizer's own hit area sits outside the sidebar's box).
//
// Bounds are computed against the live workspace rather than fixed: MIN is
// what the toolbar row needs before its controls start colliding, and the
// ceiling is whichever is smaller of MAX and "leave the connect stage enough
// room to still be the main thing on screen". On a small window that ceiling
// is the binding one, which is why a stored width is re-clamped on every
// resize instead of only while dragging.

const KEY = 'soul.sidebar.width.v1';
export const SIDEBAR_DEFAULT = 350;
const MIN = 276;
const MAX = 560;
const MAIN_MIN = 420;

function clamp(width, workspaceWidth) {
  const ceiling = workspaceWidth > 0
    ? Math.max(MIN, Math.min(MAX, workspaceWidth - MAIN_MIN))
    : MAX;
  return Math.round(Math.max(MIN, Math.min(ceiling, width)));
}

function load() {
  try {
    const raw = Number(localStorage.getItem(KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

function save(width) {
  try {
    localStorage.setItem(KEY, String(width));
  } catch { /* private mode -- the width just won't survive a restart */ }
}

export default function useSidebarWidth() {
  const [width, setWidth] = useState(load);
  const [dragging, setDragging] = useState(false);
  const shellRef = useRef(null);
  // The live width during a drag. State is committed once when the gesture
  // ends so dragging never forces a full-app React reconciliation on every
  // pointermove frame.
  const widthRef = useRef(width);

  const workspaceWidth = useCallback(
    () => shellRef.current?.querySelector('.workspace')?.getBoundingClientRect().width || 0,
    []
  );

  useLayoutEffect(() => {
    widthRef.current = width;
    shellRef.current?.style.setProperty('--sidebar-w', `${width}px`);
  }, [width]);

  const apply = useCallback((next, { persist = true } = {}) => {
    const clamped = clamp(next, workspaceWidth());
    widthRef.current = clamped;
    shellRef.current?.style.setProperty('--sidebar-w', `${clamped}px`);
    setWidth(clamped);
    if (persist) save(clamped);
  }, [workspaceWidth]);

  // A stored width that no longer fits (the window was shrunk, or the file
  // came from a bigger screen) is re-clamped rather than left to squeeze the
  // stage out of existence. Not persisted: shrinking the window must not
  // permanently forget the width the user chose on a large one.
  useEffect(() => {
    let raf = 0;
    const clampToWindow = () => {
      const fitted = clamp(widthRef.current, workspaceWidth());
      if (fitted !== widthRef.current) {
        widthRef.current = fitted;
        shellRef.current?.style.setProperty('--sidebar-w', `${fitted}px`);
        setWidth(fitted);
      }
    };
    clampToWindow();
    const onResize = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        clampToWindow();
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [workspaceWidth]);

  // Measured from the sidebar's own outer edge rather than from a delta against
  // where the drag started, so the handle cannot drift away from the cursor
  // over a long drag -- and so the arithmetic is the same in RTL as in LTR,
  // which a signed delta is not.
  const onPointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    const shell = shellRef.current;
    const sidebar = shell?.querySelector('.sidebar');
    if (!shell || !sidebar) return;
    e.preventDefault();
    const rect = sidebar.getBoundingClientRect();
    const wsWidth = workspaceWidth();
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    const anchor = rtl ? rect.right : rect.left;
    const sign = rtl ? 1 : -1;
    const separator = e.currentTarget;

    setDragging(true);
    let raf = 0;
    let latestClientX = e.clientX;

    const commitFrame = () => {
      raf = 0;
      const clamped = clamp(sign * (anchor - latestClientX), wsWidth);
      if (clamped !== widthRef.current) {
        widthRef.current = clamped;
        shell.style.setProperty('--sidebar-w', `${clamped}px`);
        separator?.setAttribute('aria-valuenow', String(clamped));
      }
    };

    const move = (ev) => {
      latestClientX = ev.clientX;
      if (!raf) raf = requestAnimationFrame(commitFrame);
    };

    const up = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        commitFrame();
      }
      setDragging(false);
      setWidth(widthRef.current);
      save(widthRef.current);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [workspaceWidth]);

  // The handle is a real separator, so it answers the keys a separator is
  // expected to answer. Without this the only way to widen the sidebar would
  // be a mouse -- in an app whose every other flow works from the keyboard.
  const onKeyDown = useCallback((e) => {
    const step = e.shiftKey ? 32 : 8;
    // Physical arrows, mapped through the document direction: in RTL the
    // sidebar sits on the right, so ArrowLeft grows it.
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    if (e.key === 'ArrowLeft') apply(widthRef.current + (rtl ? step : -step));
    else if (e.key === 'ArrowRight') apply(widthRef.current + (rtl ? -step : step));
    else if (e.key === 'Home') apply(MIN);
    else if (e.key === 'End') apply(MAX);
    else if (e.key === 'Enter' || e.key === ' ') apply(SIDEBAR_DEFAULT);
    else return;
    e.preventDefault();
  }, [apply]);

  const reset = useCallback(() => apply(SIDEBAR_DEFAULT), [apply]);

  return { width, dragging, shellRef, onPointerDown, onKeyDown, reset, min: MIN, max: MAX };
}
