import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

const MARGIN = 8;

function clampPosition(x, y, width, height) {
  const { innerWidth, innerHeight } = window;
  // Prefer opening to the bottom-right of the cursor; flip to whichever side
  // actually has room instead of letting the menu run off the viewport.
  const flipX = x + width > innerWidth - MARGIN;
  const flipY = y + height > innerHeight - MARGIN;
  let left = flipX ? x - width : x;
  let top = flipY ? y - height : y;
  left = Math.max(MARGIN, Math.min(left, innerWidth - width - MARGIN));
  top = Math.max(MARGIN, Math.min(top, innerHeight - height - MARGIN));
  const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`;
  return { left, top, origin };
}

// ---- The right-click menu ----
//
// items: [{ icon, label, onClick, danger?, disabled?, sepBefore? }]
//
// It used to be a `<div>` of `<button>`s with a backdrop, and that made it the
// one surface in an otherwise keyboard-driven app that a keyboard could not
// operate: opening it moved focus nowhere, so Escape worked only because a
// window listener caught it, arrow keys did nothing, and Tab walked straight
// out of the menu into the list behind it -- where Enter connects to a server,
// while a menu offering "delete permanently" was still on screen.
//
// It is a real menu now: `role="menu"` with `menuitem` children, focus moved
// onto the first item when it opens and returned to the opener when it closes,
// Up/Down/Home/End to move, Enter/Space to invoke, Escape to dismiss. Disabled
// items are skipped by the arrows rather than being dead stops.
//
// Focus is what makes all of that work, so the menu deliberately does NOT use
// the shared dialog chrome: a menu is not a dialog, it must not trap Tab (Tab
// dismisses it, as menus do), and its caller already raises the modal flag.
export default function ContextMenu({ x, y, title, items, onClose }) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y, origin: 'top left', ready: false });
  // Captured on the first render, before focus is moved inside -- the same
  // reason useDialogChrome captures it there rather than in an effect.
  const restoreRef = useRef(undefined);
  if (restoreRef.current === undefined) restoreRef.current = document.activeElement;

  const enabledItems = useCallback(
    () => [...(menuRef.current?.querySelectorAll('.ctx-item:not([disabled])') || [])],
    []
  );

  // Measure the menu after it mounts (its real size depends on the item
  // list/title) and only then place it, so it never flashes off-screen.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return undefined;
    const reposition = () => {
      // offsetWidth/offsetHeight (unlike getBoundingClientRect) ignore the
      // mount-in CSS transform (scale(0.95) -> scale(1)), so sizing here
      // isn't thrown off by measuring mid-animation.
      setPos({ ...clampPosition(x, y, el.offsetWidth, el.offsetHeight), ready: true });
    };
    reposition();
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
    // `items` is a fresh array on every render of the parent; its length is
    // what actually changes the measured height.
  }, [x, y, items.length]);

  // Focus the first item once the menu has been placed, so the viewport does
  // not jump to a menu still parked at its unclamped position.
  useEffect(() => {
    if (!pos.ready) return;
    enabledItems()[0]?.focus();
  }, [pos.ready, enabledItems]);

  useEffect(() => () => {
    const el = restoreRef.current;
    if (el && el.isConnected && typeof el.focus === 'function') el.focus();
  }, []);

  const handleKeyDown = useCallback((e) => {
    const list = enabledItems();
    const i = list.indexOf(document.activeElement);
    switch (e.key) {
      case 'Escape':
        e.stopPropagation();
        onClose();
        break;
      case 'ArrowDown':
        if (!list.length) break;
        list[(i + 1) % list.length]?.focus();
        break;
      case 'ArrowUp':
        if (!list.length) break;
        list[i <= 0 ? list.length - 1 : i - 1]?.focus();
        break;
      case 'Home':
        if (!list.length) break;
        list[0]?.focus();
        break;
      case 'End':
        if (!list.length) break;
        list[list.length - 1]?.focus();
        break;
      case 'Tab':
        // Menus close on Tab rather than cycling: the user is asking to move
        // on, and the thing they are moving on to is behind the menu.
        onClose();
        return; // not prevented -- let the focus move happen
      default:
        return;
    }
    e.preventDefault();
  }, [enabledItems, onClose]);

  return (
    <div
      className="ctx-backdrop"
      onClick={onClose}
      onContextMenu={(e) => { e.preventDefault(); onClose(); }}
      // A menu anchored to a cursor position is wrong the instant anything
      // scrolls underneath it, and it cannot follow -- so it dismisses, the
      // way every native menu does.
      onWheel={onClose}
    >
      <div
        ref={menuRef}
        className="ctx-menu"
        role="menu"
        aria-label={title || 'منو'}
        style={{ left: pos.left, top: pos.top, transformOrigin: pos.origin, visibility: pos.ready ? 'visible' : 'hidden' }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {title && <div className="ctx-title">{title}</div>}
        {items.map((item, i) => (
          <React.Fragment key={item.label ?? i}>
            {item.sepBefore && <div className="ctx-sep" role="separator" />}
            <button
              type="button"
              role="menuitem"
              className={`ctx-item ${item.danger ? 'danger' : ''}`}
              disabled={item.disabled}
              onClick={() => { item.onClick(); onClose(); }}
            >
              <Icon name={item.icon} size={13} /> {item.label}
            </button>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
