import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import useDialogChrome from '../hooks/useDialogChrome.js';
import { maskServerAddress } from '../utils/format.js';
import { rankMatches, matchSlice } from '../utils/commandMatch.mjs';

// ---- The command palette (Ctrl+Shift+P) ----
//
// One box that reaches everything: every action the app can take, and every
// server in the library, ranked against what you type. It exists because this
// app grew a second screen, then a third, then a finder and a routing editor,
// and "where is that toggle" became a real cost -- the settings screen already
// has a search box for exactly that reason. This is that idea applied to the
// whole app rather than to one pane of it.
//
// WHAT MAKES IT CORRECT RATHER THAN JUST PRESENT
// ----------------------------------------------
// 1. It decides nothing. useCommands builds the list from the domain hooks,
//    so a command here does precisely what the button elsewhere does. There
//    is no second implementation of "disconnect" to drift.
// 2. Every row is runnable. Commands that cannot apply right now are absent
//    rather than disabled, so arrow keys, Enter, the initial selection and
//    scroll-into-view all address the same set with no holes to skip.
// 3. The result list is capped. With a real subscription loaded the library
//    is hundreds of rows and `?bulk=20000` makes it twenty thousand; rendering
//    every match would cost more than the palette saves. What is hidden is
//    stated, never silently dropped.
// 4. The keyboard owns it. Arrow keys wrap, Home/End jump, Enter runs, Escape
//    closes (via useDialogChrome, like every other dialog in the app), and the
//    mouse is an alternative rather than the way in.
//
// Sections are ordered by how well they matched, not by a fixed rank: typing
// a server name puts servers on top, typing "kill" puts the Kill Switch on
// top. With an empty box there is nothing to rank by, so it falls back to the
// declared order -- actions first, recent servers last.

// How many rows each section may contribute. Commands are few enough that the
// cap is a formality; servers are not.
const COMMAND_LIMIT = 40;
const SERVER_LIMIT = 24;
// Servers offered with an empty query: the ones worth one keystroke.
const SUGGESTED_LIMIT = 6;

// The part of a label that matched, underlined. Falls back to the plain
// string whenever there is nothing contiguous to mark -- see matchSlice.
function Marked({ text, query }) {
  const slice = matchSlice(text, query);
  if (!slice) return <>{text}</>;
  return (
    <>
      {text.slice(0, slice.start)}
      <mark className="cp-mark">{text.slice(slice.start, slice.end)}</mark>
      {text.slice(slice.end)}
    </>
  );
}

export default function CommandPalette({
  commands, profiles, activeProfileId, connectionState, onConnectTo, onClose, onToast,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  // One command at a time. `run` is async and several of them open another
  // dialog; a second Enter arriving between the two would fire the row twice.
  const runningRef = useRef(false);
  const { boxRef, onKeyDown: chromeKeyDown, backdropProps } = useDialogChrome({ onClose });

  // Servers worth offering before anything is typed: most recently used
  // first, then favourites, then whatever the library starts with, so the
  // palette is useful on its very first keystroke and on a fresh install.
  const suggested = useMemo(() => {
    const scored = profiles
      .filter((p) => p.lastUsedAt || p.favorite)
      .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    const rest = scored.length < SUGGESTED_LIMIT
      ? profiles.filter((p) => !p.lastUsedAt && !p.favorite)
      : [];
    return [...scored, ...rest].slice(0, SUGGESTED_LIMIT);
  }, [profiles]);

  // ---- what to show, in what order ----
  const sections = useMemo(() => {
    const q = query.trim();
    const commandFields = (c) => [c.title, c.hint, c.keywords];
    const serverFields = (p) => [p.name, p.address];

    if (!q) {
      // No ranking signal, so fall back to the order useCommands declared --
      // which is the app's own idea of what matters -- with its group headers
      // intact, and the recent servers at the end.
      const out = [];
      let group = null;
      for (const cmd of commands.slice(0, COMMAND_LIMIT)) {
        if (cmd.group !== group) {
          group = cmd.group;
          out.push({ label: group, rows: [] });
        }
        out[out.length - 1].rows.push({ kind: 'command', key: cmd.id, cmd });
      }
      if (suggested.length) {
        out.push({
          label: 'سرورهای اخیر',
          rows: suggested.map((p) => ({ kind: 'server', key: p.id, profile: p })),
        });
      }
      return out;
    }

    const cmdHits = rankMatches(commands, q, commandFields, { limit: COMMAND_LIMIT });
    const srvHits = rankMatches(profiles, q, serverFields, { limit: SERVER_LIMIT });
    const out = [];
    if (cmdHits.items.length) {
      out.push({
        label: 'فرمان‌ها',
        best: cmdHits.best,
        rows: cmdHits.items.map((cmd) => ({ kind: 'command', key: cmd.id, cmd })),
      });
    }
    if (srvHits.items.length) {
      out.push({
        label: 'سرورها',
        best: srvHits.best,
        hidden: srvHits.total - srvHits.items.length,
        rows: srvHits.items.map((p) => ({ kind: 'server', key: p.id, profile: p })),
      });
    }
    // Stable, so an exact tie keeps commands above servers.
    out.sort((a, b) => (b.best || 0) - (a.best || 0));
    return out;
  }, [query, commands, profiles, suggested]);

  // The flat list the keyboard actually walks, and the one place a row's
  // position is decided. Section boundaries are a rendering detail: ↓ from
  // the last command must reach the first server. Numbering here rather than
  // while rendering is what keeps `aria-activedescendant`, the
  // scroll-into-view lookup and Enter all pointing at the same row.
  const rows = useMemo(() => {
    const flat = [];
    for (const section of sections) {
      for (const row of section.rows) {
        row.index = flat.length;
        flat.push(row);
      }
    }
    return flat;
  }, [sections]);

  // A new query means a new list, and the old index pointed into a list that
  // no longer exists. Clamped rather than merely reset so a selection made
  // with the mouse survives a list that only shrank.
  useEffect(() => {
    setActiveIndex((i) => (i < rows.length ? i : 0));
  }, [rows.length]);
  useEffect(() => { setActiveIndex(0); }, [query]);

  // `block: 'nearest'` scrolls the minimum: moving down one row nudges the
  // list by one row instead of centring it and throwing the reader's place
  // away. Queried from the DOM rather than kept in a ref array because the
  // list is capped at ~64 rows and one lookup per keypress costs nothing.
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cp-index="${activeIndex}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, rows]);

  const runRow = useCallback(async (row) => {
    if (!row || runningRef.current) return;
    runningRef.current = true;
    // Closed BEFORE the action runs, for two reasons: several commands open a
    // dialog of their own (add config, backup) and would otherwise open behind
    // this one, and focus has to return to the opener while the element that
    // opened it still exists.
    onClose();
    try {
      if (row.kind === 'server') await onConnectTo(row.profile.id);
      else await row.cmd.run();
    } catch (err) {
      onToast(err.message || 'اجرای فرمان ناموفق بود', 'error');
    } finally {
      runningRef.current = false;
    }
  }, [onClose, onConnectTo, onToast]);

  const onKeyDown = useCallback((e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      // Wraps on purpose: the list is short and the user is holding a key --
      // stopping dead at the end is how you end up pressing ↓ four more times
      // before looking.
      setActiveIndex((i) => (i + step + rows.length) % rows.length);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActiveIndex(e.key === 'Home' ? 0 : Math.max(0, rows.length - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      runRow(rows[activeIndex]);
      return;
    }
    // Everything else -- Escape, the Tab trap -- belongs to the shared dialog
    // chrome, which is why this is layered on top of it rather than replacing
    // it.
    chromeKeyDown(e);
  }, [rows, activeIndex, runRow, chromeKeyDown]);

  return (
    <div className="overlay cp-overlay" {...backdropProps}>
      <div
        ref={boxRef}
        className="cp"
        role="dialog"
        aria-modal="true"
        aria-label="پالت فرمان"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="cp-search">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            className="cp-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="cp-list"
            aria-activedescendant={rows.length ? `cp-row-${activeIndex}` : undefined}
            aria-autocomplete="list"
            placeholder="یک فرمان یا نام سرور بنویس…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              className="icon-btn ghost cp-clear"
              aria-label="پاک‌کردن جستجو"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>

        <div className="cp-list" id="cp-list" role="listbox" aria-label="نتایج" ref={listRef}>
          {!rows.length && (
            <p className="cp-empty">
              چیزی با «{query.trim()}» پیدا نشد — نام سرور، نام فرمان یا معادل انگلیسی‌اش را امتحان کن.
            </p>
          )}

          {sections.map((section) => (
            <div className="cp-group" key={section.label}>
              <div className="cp-group-head" aria-hidden="true">
                <span>{section.label}</span>
                {section.hidden > 0 && <span className="cp-group-more">{section.hidden} مورد دیگر</span>}
              </div>
              {section.rows.map((row) => {
                const i = row.index;
                const active = i === activeIndex;
                const isServer = row.kind === 'server';
                const live = isServer
                  && row.profile.id === activeProfileId
                  && connectionState === 'connected';
                return (
                  <div
                    key={row.key}
                    id={`cp-row-${i}`}
                    data-cp-index={i}
                    role="option"
                    aria-selected={active}
                    className={`cp-row ${active ? 'active' : ''} ${!isServer && row.cmd.danger ? 'danger' : ''}`}
                    onMouseMove={() => setActiveIndex((cur) => (cur === i ? cur : i))}
                    onClick={() => runRow(row)}
                  >
                    <span className="cp-row-icon">
                      <Icon name={isServer ? 'globe' : row.cmd.icon} size={15} />
                    </span>
                    <span className="cp-row-text">
                      <span className="cp-row-title">
                        <Marked text={isServer ? (row.profile.name || maskServerAddress(row.profile.address)) : row.cmd.title} query={query} />
                        {live && <span className="cp-row-live">متصل</span>}
                      </span>
                      {isServer ? (
                        <span className="cp-row-hint mono">{maskServerAddress(row.profile.address, row.profile.port)}</span>
                      ) : row.cmd.hint ? (
                        <span className="cp-row-hint">{row.cmd.hint}</span>
                      ) : null}
                    </span>
                    {isServer ? (
                      <span className="cp-row-tag">{row.profile.protocol}</span>
                    ) : row.cmd.shortcut ? (
                      <span className="cp-row-tag mono">{row.cmd.shortcut}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <footer className="cp-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> حرکت</span>
          <span><kbd>Enter</kbd> اجرا</span>
          <span><kbd>Esc</kbd> بستن</span>
          <span className="cp-foot-spacer" />
          <span className="cp-foot-hint">Ctrl+Shift+P</span>
        </footer>
      </div>
    </div>
  );
}
