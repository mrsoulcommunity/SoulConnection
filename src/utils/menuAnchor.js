// Where a context menu should open.
//
// A `contextmenu` event does not always come from a cursor. Windows raises the
// same event for Shift+F10 and for the dedicated Menu key, and Chromium
// synthesises those with `clientX`/`clientY` of 0 -- so a menu placed at the
// event's coordinates opens in the corner of the screen, nowhere near the row
// the user was actually on. That is the difference between a menu a keyboard
// can reach and one it can only technically trigger.
//
// So: use the pointer position when there is one, and otherwise anchor to the
// element the event came from, at its near edge, in whichever direction the
// document is written. `detail === 0` is the reliable tell -- a real click
// carries a click count, a synthesised one does not -- with the zeroed
// coordinates as a second check so a genuine click at the very origin of the
// viewport is still treated as a click.
export function menuAnchor(e) {
  const keyboard = e.detail === 0 && e.clientX === 0 && e.clientY === 0;
  if (!keyboard) return { x: e.clientX, y: e.clientY };

  const rect = (e.currentTarget || e.target).getBoundingClientRect();
  const rtl = typeof document !== 'undefined'
    && getComputedStyle(document.documentElement).direction === 'rtl';
  return {
    // Just inside the row's leading edge, so the menu reads as belonging to it
    // rather than floating beside it.
    x: rtl ? rect.right - 12 : rect.left + 12,
    y: Math.round(rect.bottom - rect.height / 3),
  };
}

export default menuAnchor;
