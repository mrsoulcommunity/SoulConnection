import { useCallback, useEffect, useRef } from 'react';

// ---- What every dialog in the app owes the keyboard ----
//
// Four behaviours, and they belong together because a dialog that has three of
// them is still broken in the way the missing one describes:
//
//   modal flag    raises document.body.dataset.modalOpen through ONE counter,
//                 so the app's global shortcuts (Ctrl+K, Ctrl+V) stay out
//                 while a dialog owns the screen -- and so an inner dialog
//                 closing cannot clear the flag out from under an outer one.
//   focus return  hands focus back to whatever opened the dialog. Captured
//                 during the first render, NOT in an effect: React commits a
//                 child's `autoFocus` before any effect runs, so by then
//                 `document.activeElement` is already the dialog's own field.
//   initial focus gives the trap a starting point for the dialogs that have no
//                 field to autofocus (a confirmation, a live dashboard).
//   Tab trap      keeps Tab inside. Without it Tab walks out into the sidebar
//                 behind the dialog, where Enter connects to a server --
//                 reachable while a "delete this permanently?" prompt is up.
//
// This existed twice (ModalShell, ServerFinder) and not at all in the third
// place that needed it (SubTestModal, which runs a live test batch over a
// whole subscription behind a backdrop and answered neither Escape nor Tab).
// One implementation is the only way those three stay in agreement.

let openCount = 0;

function markOpen() {
  openCount += 1;
  document.body.dataset.modalOpen = 'true';
}

function markClosed() {
  openCount = Math.max(0, openCount - 1);
  if (openCount === 0) document.body.dataset.modalOpen = 'false';
}

// ---- Escape has to work even when focus has left the dialog ----
//
// The keydown handler below is on the dialog box, so it only ever sees the key
// when focus is inside it. That is true when a dialog opens -- the shell puts
// focus there -- and it stays true right up until something removes the
// focused element: switching the add-config dialog to its "manual" tab
// unmounts the textarea the user was typing in, focus falls to <body>, and
// from that moment Escape did nothing. The dialog could still be dismissed by
// clicking the backdrop, which is exactly the mouse-only trap the shell exists
// to eliminate.
//
// So the topmost dialog also listens at the window. A stack rather than a flag
// because dialogs genuinely stack (a confirmation raised from a details sheet)
// and only the innermost may close on a press. Bubble phase, deliberately:
// anything that handles Escape itself and calls stopPropagation -- the context
// menu, which is not a dialog but does own the screen -- is then never
// second-guessed by this.
const escapeStack = [];
let escapeListening = false;

function onWindowEscape(e) {
  if (e.key !== 'Escape' || !escapeStack.length) return;
  escapeStack[escapeStack.length - 1]();
}

function pushEscape(handler) {
  escapeStack.push(handler);
  if (!escapeListening) {
    escapeListening = true;
    window.addEventListener('keydown', onWindowEscape);
  }
  return () => {
    const i = escapeStack.indexOf(handler);
    if (i >= 0) escapeStack.splice(i, 1);
    if (!escapeStack.length && escapeListening) {
      escapeListening = false;
      window.removeEventListener('keydown', onWindowEscape);
    }
  };
}

// For the overlays that are NOT dialogs but still own the screen -- the
// context menu, chiefly. They need the flag for the same reason, and must go
// through the same counter or their cleanup would clear it while a dialog is
// still open.
export function useModalOpenFlag(active) {
  useEffect(() => {
    if (!active) return undefined;
    markOpen();
    return markClosed;
  }, [active]);
}

// Everything Tab can land on, minus what it deliberately skips: disabled
// controls, and anything parked at `tabindex="-1"` (which includes the dialog
// container itself, so the trap never counts its own box as a stop).
export const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function tabbable(box) {
  // `offsetParent === null` catches anything hidden by an ancestor, which is
  // how a dialog with a collapsed section would otherwise trap Tab on a
  // control nobody can see. `inert` subtrees are excluded for the same reason:
  // TunnelStatus and the finder keep collapsed content mounted.
  return [...box.querySelectorAll(FOCUSABLE)].filter(
    (el) => (el.offsetParent !== null || el === document.activeElement) && !el.closest('[inert]')
  );
}

/**
 * @param {object} opts
 * @param {function} opts.onClose        what Escape (and the backdrop) does
 * @param {boolean}  [opts.escape=true]  false when the dialog answers Escape
 *                                       itself (the finder layers it)
 * @param {any}      [opts.refocusKey]   re-seed focus when this changes, for
 *                                       dialogs that swap their whole body
 */
export default function useDialogChrome({ onClose, escape = true, refocusKey } = {}) {
  const boxRef = useRef(null);
  const restoreRef = useRef(undefined);
  if (restoreRef.current === undefined) restoreRef.current = document.activeElement;
  // Whether the press that is about to become a click STARTED on the backdrop.
  // Without this, selecting text in a field and releasing the mouse past the
  // dialog's edge counts as a backdrop click and throws the edit away.
  const backdropPressRef = useRef(false);

  // Kept in a ref so the window-level listener always calls the current one
  // without having to be torn down and re-registered on every render.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!escape) return undefined;
    return pushEscape(() => closeRef.current());
  }, [escape]);

  useEffect(() => {
    markOpen();
    return () => {
      markClosed();
      // Only if the opener still exists: a rename dialog routinely outlives the
      // row it was opened from, and focusing a detached node quietly focuses
      // <body> instead.
      const el = restoreRef.current;
      if (el && el.isConnected && typeof el.focus === 'function') el.focus();
    };
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || box.contains(document.activeElement)) return;
    (tabbable(box)[0] || box).focus();
  }, [refocusKey]);

  const onKeyDown = useCallback((e) => {
    // Escape is handled by the window-level stack above, which is correct
    // whether or not focus is still inside this dialog. Stopped here so the
    // stack sees exactly one press per keystroke and closes one layer.
    if (escape && e.key === 'Escape') {
      e.stopPropagation();
      closeRef.current();
      return;
    }
    if (e.key !== 'Tab') return;
    const box = boxRef.current;
    if (!box) return;
    const items = tabbable(box);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }, [escape]);

  // Spread onto the backdrop element. Closes only on a press that both started
  // and ended on the backdrop itself.
  const backdropProps = {
    onMouseDown: (e) => { backdropPressRef.current = e.target === e.currentTarget; },
    onClick: (e) => {
      if (e.target === e.currentTarget && backdropPressRef.current) onClose();
      backdropPressRef.current = false;
    },
  };

  return { boxRef, onKeyDown, backdropProps };
}
