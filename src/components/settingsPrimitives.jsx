import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import SelectMenu from './SelectMenu.jsx';
import { normalizeSearch } from '../utils/searchText.mjs';

// Shared building blocks for the Settings screens (SettingsView.jsx,
// NetworkSettings.jsx) -- kept in one file so the two sibling views don't
// need to import from each other.

// ---- Search ----
//
// Settings is fifteen cards and five screens of scrolling, which is fine to
// read once and hopeless to navigate afterwards: finding "the DNS one" meant
// scrolling past everything else looking for it.
//
// The filter is a context rather than a prop threaded through every component,
// because the cards are spread across four files and none of them should have
// to know a search box exists. A Section matches when the query appears
// anywhere in the text it renders -- title, description, labels, hints -- which
// is what someone typing "kill" or "پورت" actually means, and it keeps working
// for cards added later without anyone maintaining a keyword list.
//
// The provider also owns the "N of M sections" readout, and that is not
// incidental. It used to be counted by SettingsView scanning the DOM for
// `.settings-card:not([hidden])` in an effect with no dependencies -- and the
// number it produced was always one query behind, because hiding a card is a
// Section's own state: a keystroke re-renders SettingsView, then each Section
// re-renders itself to hide, and SettingsView is not re-rendered by that
// second pass, so its effect never ran against the DOM it was describing.
// Typing a query that matched nothing therefore reported the *previous*
// query's hit count and never once said "چیزی پیدا نشد".
//
// Counting from the same decision that hides the card makes the two incapable
// of disagreeing.
const SettingsFilterContext = createContext({ query: '', category: 'all', report: () => {} });
const CategoryContext = createContext('all');

export function CategoryGroup({ category, label, children }) {
  const { query, category: activeCategory } = useContext(SettingsFilterContext);
  const showLabel = label && !normalizeSearch(query) && activeCategory === 'all';
  return (
    <CategoryContext.Provider value={category}>
      {showLabel && <div className="settings-group-label">{label}</div>}
      {children}
    </CategoryContext.Provider>
  );
}

export function SettingsFilterProvider({ query, category = 'all', onCounts, children }) {
  // Which sections currently match, by id. A ref because it is written from a
  // layout effect during a commit; the derived counts are what become state.
  const matchesRef = useRef(new Map());

  const publish = useCallback(() => {
    if (!onCounts) return;
    const all = [...matchesRef.current.values()];
    onCounts({ hits: all.filter(Boolean).length, total: all.length });
  }, [onCounts]);

  const report = useCallback((id, matched) => {
    if (matched === null) matchesRef.current.delete(id);
    else if (matchesRef.current.get(id) === matched) return;
    else matchesRef.current.set(id, matched);
    publish();
  }, [publish]);

  const value = useMemo(() => ({ query: query || '', category, report }), [query, category, report]);

  return (
    <SettingsFilterContext.Provider value={value}>
      {children}
    </SettingsFilterContext.Provider>
  );
}

// The Persian/Arabic spelling and digit folding every search box in the app
// shares -- see utils/searchText.mjs. Re-exported here because this module is
// where the settings filter has always imported it from, and because a second
// copy of the rule is how two search boxes come to disagree about whether ک
// and ك are the same letter.
export { normalizeSearch };

// What a card can be found by. `textContent` alone misses the thing people
// most often search a settings screen for -- the value in the box, like the
// port number they are trying to locate -- so field values and placeholders
// count too. Passwords never do: a secret must not become discoverable by
// typing it into an unrelated search box.
function searchableText(node) {
  if (!node) return '';
  const parts = [node.textContent];
  for (const el of node.querySelectorAll('input, textarea')) {
    if (el.type === 'password') continue;
    parts.push(el.value, el.placeholder);
  }
  return parts.filter(Boolean).join(' ');
}

export function Section({ title, icon, description, category: propCategory, children }) {
  const { query: rawQuery, category: activeCategory, report } = useContext(SettingsFilterContext);
  const groupCategory = useContext(CategoryContext);
  const sectionCategory = propCategory || groupCategory;
  const query = normalizeSearch(rawQuery);
  const ref = useRef(null);
  const id = useId();
  const [hidden, setHidden] = useState(false);

  // When searching, match across every section regardless of active category tab.
  // When not searching, skip the expensive DOM text scan completely and filter by category.
  useLayoutEffect(() => {
    const matched = query
      ? normalizeSearch(searchableText(ref.current)).includes(query)
      : (activeCategory === 'all' || sectionCategory === 'all' || sectionCategory === activeCategory);
    setHidden((prev) => (prev === !matched ? prev : !matched));
    report(id, matched);
  }, [query, activeCategory, sectionCategory, id, report]);

  // A card that unmounts must stop being counted.
  useEffect(() => () => report(id, null), [id, report]);

  return (
    <section className="settings-card" ref={ref} hidden={hidden || undefined}>
      <header className="settings-card-head">
        <span className="settings-card-icon"><Icon name={icon} size={16} /></span>
        <div className="settings-card-heading">
          <h2 className="settings-section-title">{title}</h2>
          {description && <p className="settings-card-desc">{description}</p>}
        </div>
      </header>
      <div className="settings-card-body">{children}</div>
    </section>
  );
}

// The row used to be a <label> wrapping a <button role="switch">, which looks
// right and is wrong twice over: a <label> only names real form controls, so
// the switch announced itself as an unnamed "switch, off", and a <label> only
// forwards clicks to a real form control, so the whole wide row -- the obvious
// thing to click -- was dead and the 40px switch was the only target. Naming
// the button from the label's own id fixes the first; making the row a plain
// clickable div fixes the second, without either of them needing a hidden
// checkbox and a second set of CSS states.
export function Toggle({ checked, onChange, label, hint, disabled, child }) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;

  return (
    <div
      className={`setting-row toggle-row ${child ? 'child' : ''} ${disabled ? 'disabled' : ''}`.trim()}
      onClick={(e) => {
        // The switch handles its own click; anywhere else in the row counts.
        if (disabled || e.target.closest('.switch')) return;
        onChange(!checked);
      }}
    >
      <div className="setting-text">
        <span className="setting-label" id={labelId}>{label}</span>
        {hint && <span className="setting-hint" id={hintId}>{hint}</span>}
      </div>
      <button
        className={`switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        type="button"
      >
        <span className="knob" />
      </button>
    </div>
  );
}

// A labelled dropdown. The same row markup was being written out by hand at
// every call site, which is how two of them ended up without a hint and one
// without a disabled state.
export function SelectField({ label, hint, value, options, onChange, disabled, child }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={`setting-row ${child ? 'child' : ''} ${disabled ? 'disabled' : ''}`.trim()}>
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>{label}</label>
        {hint && <span className="setting-hint" id={hintId}>{hint}</span>}
      </div>
      <SelectMenu
        className="setting-select"
        id={id}
        ariaLabel={label}
        ariaDescribedBy={hint ? hintId : undefined}
        value={value}
        options={options}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

// Mirrors its own draft while typing, but always re-syncs to the real,
// backend-confirmed value once a commit attempt settles -- whether it
// succeeded or was rejected (e.g. SOCKS/HTTP port collision) -- so the field
// never keeps showing a value that was never actually applied.
export function PortField({ label, value, onCommit, disabled }) {
  const id = useId();
  const errId = `${id}-err`;
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState('');

  useEffect(() => { setDraft(String(value)); }, [value]);

  async function commit() {
    const n = Number(draft);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      setError('بین 1024 تا 65535');
      setDraft(String(value));
      return;
    }
    setError('');
    if (n === value) return;
    try {
      await onCommit(n);
    } catch (err) {
      setDraft(String(value));
      setError(err.message || 'ذخیره نشد');
    }
  }

  return (
    <div className="setting-row">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>{label}</label>
        {/* role="alert" because the error appears after the field has already
            lost focus -- nothing else on the screen would ever announce it. */}
        {error && <span className="setting-hint error" id={errId} role="alert">{error}</span>}
      </div>
      <input
        className="setting-select port-input mono"
        id={id}
        type="number"
        min={1024}
        max={65535}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </div>
  );
}

export function BypassField({ value, onCommit }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const [draft, setDraft] = useState(value || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setDraft(value || ''); }, [value]);

  async function commit() {
    if (draft === (value || '')) return;
    setSaving(true);
    try {
      await onCommit(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setting-row column">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>لیست bypass سفارشی</label>
        <span className="setting-hint" id={hintId}>آدرس‌ها یا الگوهایی که باید همیشه مستقیم (بدون پروکسی) باز شوند؛ با ; یا خط جدید جدا کن. مثال: <bdi dir="ltr">example.com;10.20.*</bdi></span>
      </div>
      <textarea
        className="mono bypass-textarea"
        dir="ltr"
        id={id}
        aria-describedby={hintId}
        value={draft}
        placeholder="example.com;*.internal.local"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        disabled={saving}
      />
    </div>
  );
}

// Renderer-side mirror of the same validation electron/main.cjs applies --
// fails fast in the UI instead of round-tripping to the main process first.
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
export function isValidHost(v) {
  if (typeof v !== 'string' || !v.trim()) return false;
  const m = v.match(IPV4_RE);
  if (m) return m.slice(1).every((o) => Number(o) >= 0 && Number(o) <= 255);
  return HOSTNAME_RE.test(v);
}

// Generic single-line text field with the same draft/commit/error shape as
// PortField, reused for Host and Username inputs.
export function TextField({ label, value, onCommit, disabled, placeholder, hint, validate }) {
  const id = useId();
  const noteId = `${id}-note`;
  const [draft, setDraft] = useState(value || '');
  const [error, setError] = useState('');

  useEffect(() => { setDraft(value || ''); }, [value]);

  async function commit() {
    const v = draft.trim();
    if (validate) {
      const msg = validate(v);
      if (msg) {
        setError(msg);
        setDraft(value || '');
        return;
      }
    }
    setError('');
    if (v === (value || '')) return;
    try {
      await onCommit(v);
    } catch (err) {
      setDraft(value || '');
      setError(err.message || 'ذخیره نشد');
    }
  }

  return (
    <div className="setting-row">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>{label}</label>
        {error
          ? <span className="setting-hint error" id={noteId} role="alert">{error}</span>
          : hint ? <span className="setting-hint" id={noteId}>{hint}</span> : null}
      </div>
      <input
        className="setting-select mono"
        id={id}
        type="text"
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </div>
  );
}

// Same shape as TextField, plus a show/hide toggle. Optional field -- an
// empty value is always valid (no username/password required).
export function PasswordField({ label, value, onCommit, disabled, hint }) {
  const id = useId();
  const noteId = `${id}-note`;
  const [draft, setDraft] = useState(value || '');
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);

  useEffect(() => { setDraft(value || ''); }, [value]);

  async function commit() {
    setError('');
    if (draft === (value || '')) return;
    try {
      await onCommit(draft);
    } catch (err) {
      setDraft(value || '');
      setError(err.message || 'ذخیره نشد');
    }
  }

  return (
    <div className="setting-row">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>{label}</label>
        {error
          ? <span className="setting-hint error" id={noteId} role="alert">{error}</span>
          : hint ? <span className="setting-hint" id={noteId}>{hint}</span> : null}
      </div>
      <div className="password-field-wrap">
        <input
          className="setting-select mono"
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete="current-password"
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? noteId : undefined}
          value={draft}
          disabled={disabled}
          placeholder="—"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
        {/* Was tabIndex={-1}, which excluded exactly the people who cannot
            fall back to "just look at the dots": someone typing a proxy
            password without a mouse had no way to check what they typed. It
            is a real control, so it takes a real tab stop and reports state. */}
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-label={visible ? 'پنهان کردن رمز' : 'نمایش رمز'}
          title={visible ? 'پنهان کردن رمز' : 'نمایش رمز'}
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} size={13} />
        </button>
      </div>
    </div>
  );
}
