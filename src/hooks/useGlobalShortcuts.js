import { useCallback, useEffect } from 'react';

// The app-wide keyboard shortcuts: Ctrl+K / Ctrl+F opens the Server Finder,
// Ctrl+Shift+P opens the command palette, Ctrl+V smart-adds whatever the
// clipboard holds.
//
// Every global shortcut has to answer the same question before it fires: is
// the user typing into something, or does a modal already own the screen?
// That rule was written out for Ctrl+V and not at all for Ctrl+K, which is
// why Ctrl+F inside the sidebar's own search box opened the finder, and why
// Ctrl+K could open the finder *behind* a modal that was already up.
//
// `modalOpen` is raised by ModalShell for every dialog in the app (and by
// useModalOpenFlag for the overlays that aren't dialogs), so the one flag
// answers for all of them.
const isKey = (e, letter) => e.code === `Key${letter}` || e.key.toUpperCase() === letter;

export default function useGlobalShortcuts({
  finderOpen,
  setFinderOpen,
  paletteOpen,
  setPaletteOpen,
  onAddFromClipboard,
}) {
  const shortcutBlocked = useCallback((e) => {
    const t = e.target;
    if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return true;
    return document.body.dataset.modalOpen === 'true';
  }, []);

  // Ctrl+K (or Ctrl+F) opens the server finder from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (!isKey(e, 'K') && !isKey(e, 'F')) return;
      // Closing is always allowed: the finder's own search box is an input, so
      // the guard would otherwise trap the user inside the thing they opened.
      if (!finderOpen && shortcutBlocked(e)) return;
      e.preventDefault();
      setFinderOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finderOpen, setFinderOpen, shortcutBlocked]);

  // Ctrl+Shift+P opens the command palette -- the one shortcut that is
  // deliberately reachable from INSIDE a text field. It is how someone who is
  // halfway through typing a server name reaches "disconnect" without first
  // working out where to click, and it is the editor convention every user of
  // this shortcut already has in their fingers. It still stands aside for a
  // dialog that owns the screen, so it can never open behind one.
  //
  // Matched on `code` OR `key` (isKey, like every shortcut here), and it has to
  // be both.
  //
  // `key` alone breaks for this app's own users: on a Persian layout `key` is
  // whatever that layout puts on the P key, so the shortcut
  // would simply not exist for them. `code` alone breaks anywhere the event
  // has no physical key behind it -- a synthetic event, an IME, an on-screen
  // keyboard, an automation driver -- where `code` arrives empty and the
  // shortcut silently stops working. Accepting either costs nothing: no other
  // binding in the app is Ctrl+Shift+<anything>.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return;
      if (!isKey(e, 'P')) return;
      if (!paletteOpen && document.body.dataset.modalOpen === 'true') return;
      e.preventDefault();
      setPaletteOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, setPaletteOpen]);

  // Global Ctrl+V: smart-detect clipboard content (config link vs subscription
  // URL) and add it, unless the user is pasting into a real field/modal. What
  // counts as a config lives in useLibrary, with the adders it calls, so this
  // shortcut and the palette's "افزودن از کلیپ‌بورد" cannot disagree.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || !isKey(e, 'V')) return;
      if (finderOpen || shortcutBlocked(e)) return;
      e.preventDefault();
      onAddFromClipboard();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finderOpen, shortcutBlocked, onAddFromClipboard]);
}
