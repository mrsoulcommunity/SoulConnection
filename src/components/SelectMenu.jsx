import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';

const MARGIN = 8;

// Custom dropdown menu replacing native <select> across the app.
//
// Native <select> on Windows/Chromium had two real defects here: its native
// triangle arrow leaked alongside our custom chevron in RTL, and its popup
// rendered as a bright white OS menu over a dark desktop app. Rendering the
// listbox into a body portal keeps it immune to `overflow: hidden` / `contain`
// on cards and sidebars while preserving full keyboard navigation and ARIA
// combobox semantics.
export default function SelectMenu({
  id,
  value,
  options,
  onChange,
  disabled = false,
  className = '',
  ariaLabel,
  ariaDescribedBy,
  title,
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const listId = useId();

  const normalized = options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }));
  const selectedIdx = Math.max(0, normalized.findIndex((o) => String(o.value) === String(value)));
  const selected = normalized[selectedIdx];

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setPos(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const openMenu = useCallback((startIdx) => {
    if (disabled || !normalized.length) return;
    setActiveIndex(startIdx ?? selectedIdx);
    setOpen(true);
  }, [disabled, normalized.length, selectedIdx]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !listRef.current) return undefined;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = listRef.current;
      if (!rect || !menu) return;
      const menuW = Math.max(rect.width, menu.offsetWidth);
      const menuH = menu.offsetHeight;
      const spaceBelow = window.innerHeight - rect.bottom - MARGIN;
      const spaceAbove = rect.top - MARGIN;
      const flipY = spaceBelow < menuH && spaceAbove > spaceBelow;
      const top = flipY
        ? Math.max(MARGIN, rect.top - menuH - 4)
        : Math.min(window.innerHeight - menuH - MARGIN, rect.bottom + 4);
      // Align inline-start (right edge in RTL) with the trigger, clamped inside viewport.
      const isRtl = getComputedStyle(triggerRef.current).direction === 'rtl';
      let left = isRtl ? rect.right - menuW : rect.left;
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - menuW - MARGIN));
      setPos({
        top,
        left,
        minWidth: rect.width,
        origin: `${flipY ? 'bottom' : 'top'} ${isRtl ? 'right' : 'left'}`,
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, normalized.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (triggerRef.current?.contains(e.target) || listRef.current?.contains(e.target)) return;
      close(false);
    };
    const onScroll = (e) => {
      if (listRef.current?.contains(e.target)) return;
      close(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (open && pos) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [open, pos]);

  const commit = useCallback((idx) => {
    const opt = normalized[idx];
    if (!opt) return;
    if (String(opt.value) !== String(value)) onChange(opt.value);
    close(true);
  }, [normalized, value, onChange, close]);

  const handleTriggerKeyDown = useCallback((e) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openMenu(selectedIdx);
    }
  }, [disabled, openMenu, selectedIdx]);

  const handleListKeyDown = useCallback((e) => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(true);
        break;
      case 'ArrowDown':
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((i) => (i + 1) % normalized.length);
        break;
      case 'ArrowUp':
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((i) => (i - 1 + normalized.length) % normalized.length);
        break;
      case 'Home':
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(0);
        break;
      case 'End':
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(normalized.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        e.stopPropagation();
        commit(activeIndex);
        break;
      default:
        break;
    }
  }, [close, normalized.length, commit, activeIndex]);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`select-trigger ${className} ${open ? 'open' : ''}`.trim()}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        title={title}
        onClick={() => (open ? close(false) : openMenu(selectedIdx))}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="select-trigger-label">{selected?.label ?? ''}</span>
        <Icon name="chevron" size={13} className="select-trigger-chev" />
      </button>

      {open && createPortal(
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          className="select-menu"
          style={pos
            ? { top: pos.top, left: pos.left, minWidth: pos.minWidth, transformOrigin: pos.origin }
            : { top: -9999, left: -9999, visibility: 'hidden' }}
          onKeyDown={handleListKeyDown}
        >
          {normalized.map((opt, idx) => {
            const isSelected = String(opt.value) === String(value);
            const isActive = idx === activeIndex;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`select-opt ${isSelected ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => commit(idx)}
              >
                <span className="select-opt-label">{opt.label}</span>
                {isSelected && <Icon name="check" size={13} className="select-opt-check" />}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
}
