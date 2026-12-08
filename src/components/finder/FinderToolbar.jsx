import React from 'react';
import Icon from '../Icon.jsx';
import SelectMenu from '../SelectMenu.jsx';
import { SORTS } from './finderShared.js';

// The finder's filtering surface: search box with recent queries, the quick
// filter chips, the advanced panel, and the sort axis. Fully presentational
// -- every piece of state lives in ServerFinder and arrives as props, so this
// file is only about layout.
export default function FinderToolbar({
  searchRef,
  query, onQueryChange, onQueryCommit,
  searchFocused, onSearchFocus, onSearchBlur,
  recent, onPickRecent, onClearRecent,
  profilesCount,
  chips, onChipsChange,
  facets, subscriptions,
  advOpen, onToggleAdv, adv, onAdvChange,
  sortBy, onSortChange,
  onClose,
}) {
  const activeChips = chips.fav || chips.tested || chips.protocols.length > 0;
  const advCount = ['sub', 'country', 'network', 'security'].filter((k) => adv[k]).length;

  return (
    <>
      {/* ---- search head ---- */}
      <div className="finder-head">
        <div className="finder-brand" aria-hidden="true">
          <Icon name="radar" size={16} />
          <span>سرور یاب</span>
        </div>
        <div className="finder-search">
          <Icon name="search" size={17} className="fs-icon" />
          <input
            ref={searchRef}
            autoFocus
            value={query}
            aria-label="جستجوی سرور"
            placeholder="جستجوی نام، کشور، شهر، پروتکل، ساب‌اسکریپشن…"
            onChange={(e) => onQueryChange(e.target.value)}
            onFocus={onSearchFocus}
            onBlur={onSearchBlur}
            onKeyDown={(e) => { if (e.key === 'Enter') { onQueryCommit(); e.target.blur(); } }}
          />
          {query && (
            <button className="fs-clear" onClick={() => onQueryChange('')} title="پاک کردن" aria-label="پاک کردن جستجو">
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <button className="icon-btn ghost finder-close" onClick={onClose} title="بستن (Esc)" aria-label="بستن سرور یاب">
          <Icon name="close" size={16} />
        </button>
      </div>

      {searchFocused && !query && recent.length > 0 && (
        <div className="recent-row">
          <Icon name="history" size={12} />
          {recent.map((r) => (
            <button key={r} className="recent-chip" onMouseDown={() => onPickRecent(r)}>{r}</button>
          ))}
          <button className="recent-clear" onMouseDown={onClearRecent}>پاک کردن</button>
        </div>
      )}

      {/* ---- quick filters + sort ---- */}
      <div className="chip-row">
        <button
          className={`chip ${!activeChips ? 'on' : ''}`}
          onClick={() => onChipsChange({ fav: false, tested: false, protocols: [] })}
        >
          همه <span className="chip-n mono">{profilesCount}</span>
        </button>
        <button
          className={`chip ${chips.fav ? 'on' : ''}`}
          aria-pressed={chips.fav}
          onClick={() => onChipsChange({ ...chips, fav: !chips.fav })}
        >
          <Icon name="star" size={12} /> موردعلاقه
        </button>
        <button
          className={`chip ${chips.tested ? 'on' : ''}`}
          aria-pressed={chips.tested}
          onClick={() => onChipsChange({ ...chips, tested: !chips.tested })}
        >
          <Icon name="check" size={12} /> تست‌شده
        </button>
        {facets.protocols.slice(0, 4).map(([proto, n]) => (
          <button
            key={proto}
            className={`chip mono ${chips.protocols.includes(proto) ? 'on' : ''}`}
            aria-pressed={chips.protocols.includes(proto)}
            onClick={() => onChipsChange({
              ...chips,
              protocols: chips.protocols.includes(proto)
                ? chips.protocols.filter((x) => x !== proto)
                : [...chips.protocols, proto],
            })}
          >
            {proto} <span className="chip-n mono">{n}</span>
          </button>
        ))}

        <div className="chip-row-end">
          <SelectMenu
            className="finder-select sort-axis"
            value={sortBy}
            ariaLabel="مرتب‌سازی نتایج"
            title="مرتب‌سازی نتایج"
            options={SORTS.map(([k, l]) => ({ value: k, label: `ترتیب: ${l}` }))}
            onChange={onSortChange}
          />
          <button
            className={`chip adv-toggle ${advOpen || advCount ? 'on' : ''}`}
            aria-expanded={advOpen}
            onClick={onToggleAdv}
          >
            <Icon name="filter" size={12} /> فیلتر پیشرفته
            {advCount > 0 && <span className="chip-n mono">{advCount}</span>}
            <Icon name="chevron" size={11} className={advOpen ? 'flip' : ''} />
          </button>
        </div>
      </div>

      {/* ---- advanced filters ---- */}
      {advOpen && (
        <div className="adv-panel">
          <label>
            <span>ساب‌اسکریپشن</span>
            <SelectMenu
              className="finder-select"
              ariaLabel="ساب‌اسکریپشن"
              value={adv.sub}
              options={[{ value: '', label: 'همه' }, ...subscriptions.map((s) => ({ value: s.id, label: s.name }))]}
              onChange={(val) => onAdvChange({ ...adv, sub: val })}
            />
          </label>
          <label>
            <span>کشور</span>
            <SelectMenu
              className="finder-select"
              ariaLabel="کشور"
              value={adv.country}
              options={[{ value: '', label: 'همه' }, ...facets.countries.map((c) => ({ value: c.iso, label: `${c.iso} · ${c.label}` }))]}
              onChange={(val) => onAdvChange({ ...adv, country: val })}
            />
          </label>
          {facets.networks.length > 1 && (
            <label>
              <span>شبکه</span>
              <SelectMenu
                className="finder-select"
                ariaLabel="شبکه"
                value={adv.network}
                options={[{ value: '', label: 'همه' }, ...facets.networks.map((n) => ({ value: n, label: n }))]}
                onChange={(val) => onAdvChange({ ...adv, network: val })}
              />
            </label>
          )}
          {facets.securities.length > 1 && (
            <label>
              <span>امنیت</span>
              <SelectMenu
                className="finder-select"
                ariaLabel="امنیت"
                value={adv.security}
                options={[{ value: '', label: 'همه' }, ...facets.securities.map((s) => ({ value: s, label: s }))]}
                onChange={(val) => onAdvChange({ ...adv, security: val })}
              />
            </label>
          )}
          {advCount > 0 && (
            <button
              className="btn mini adv-reset"
              onClick={() => onAdvChange({ sub: '', country: '', network: '', security: '' })}
            >
              حذف فیلترها
            </button>
          )}
        </div>
      )}
    </>
  );
}
