import React from 'react';
import Icon from '../Icon.jsx';
import SelectMenu from '../SelectMenu.jsx';
import * as engine from '../../finder/testEngine.js';
import { MODES, SORTS, fmtEta } from './finderShared.js';
import { PRIORITIES } from '../../utils/score.js';

// Minimal two-row header for the Server Finder:
//   Row 1: Search bar + Esc close
//   Row 2: Quick filter pills, sort, filter popover toggle, and test launcher
// Secondary facets (protocol, subscription, country, network, security,
// scoring priority) live inside the collapsible filter drawer so the main bar
// stays calm and fits on one line.
export default function FinderToolbar({
  searchRef,
  query, onQueryChange, onQueryCommit,
  searchFocused, onSearchFocus, onSearchBlur,
  recent, onPickRecent, onClearRecent,
  profilesCount, filteredCount,
  chips, onChipsChange,
  facets, subscriptions,
  advOpen, onToggleAdv, adv, onAdvChange,
  sortBy, onSortChange,
  t, running, mode, onModeChange, priority, onPriorityChange,
  onStart, eta, onOpenDash,
  onClose,
}) {
  const quickActive = chips.fav || chips.tested;
  const advCount = ['sub', 'country', 'network', 'security'].filter((k) => adv[k]).length
    + (chips.protocols.length > 0 ? 1 : 0);

  return (
    <div className="sf-top">
      <div className="sf-head">
        <div className="sf-search">
          <Icon name="search" size={16} className="sf-search-icon" />
          <input
            ref={searchRef}
            autoFocus
            value={query}
            aria-label="جستجوی سرور"
            placeholder={`جستجو در میان ${profilesCount} سرور (نام، کشور، پروتکل…)`}
            onChange={(e) => onQueryChange(e.target.value)}
            onFocus={onSearchFocus}
            onBlur={onSearchBlur}
            onKeyDown={(e) => { if (e.key === 'Enter') { onQueryCommit(); e.target.blur(); } }}
          />
          {query && (
            <button
              type="button"
              className="sf-clear"
              onClick={() => { onQueryChange(''); searchRef?.current?.focus(); }}
              title="پاک کردن"
              aria-label="پاک کردن جستجو"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="icon-btn ghost sf-close"
          onClick={onClose}
          title="بستن (Esc)"
          aria-label="بستن سرور یاب"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      {searchFocused && !query && recent.length > 0 && (
        <div className="sf-recent">
          <Icon name="history" size={12} />
          {recent.map((r) => (
            <button key={r} type="button" className="sf-recent-chip" onMouseDown={() => onPickRecent(r)}>{r}</button>
          ))}
          <button type="button" className="sf-recent-clear" onMouseDown={onClearRecent}>پاک کردن</button>
        </div>
      )}

      <div className="sf-bar">
        <div className="sf-bar-filters">
          <div className="sf-seg" role="group" aria-label="فیلتر سریع">
            <button
              type="button"
              className={`sf-seg-btn ${!quickActive ? 'on' : ''}`}
              onClick={() => onChipsChange({ ...chips, fav: false, tested: false })}
            >
              همه
            </button>
            <button
              type="button"
              className={`sf-seg-btn ${chips.fav ? 'on' : ''}`}
              aria-pressed={chips.fav}
              onClick={() => onChipsChange({ ...chips, fav: !chips.fav })}
            >
              موردعلاقه
            </button>
            <button
              type="button"
              className={`sf-seg-btn ${chips.tested ? 'on' : ''}`}
              aria-pressed={chips.tested}
              onClick={() => onChipsChange({ ...chips, tested: !chips.tested })}
            >
              تست‌شده
            </button>
          </div>

          <button
            type="button"
            className={`sf-pill-btn ${advOpen || advCount ? 'on' : ''}`}
            aria-expanded={advOpen}
            onClick={onToggleAdv}
            title="فیلترهای پیشرفته و اولویت امتیازدهی"
          >
            <Icon name="filter" size={13} />
            <span>فیلتر</span>
            {advCount > 0 && <span className="sf-badge mono">{advCount}</span>}
          </button>

          <SelectMenu
            className="sf-select"
            value={sortBy}
            ariaLabel="مرتب‌سازی نتایج"
            title="مرتب‌سازی نتایج"
            options={SORTS.map(([k, l]) => ({ value: k, label: l }))}
            onChange={onSortChange}
          />
        </div>

        <div className="sf-bar-test">
          {!running ? (
            <>
              <div className="sf-seg" role="radiogroup" aria-label="روش تست">
                {MODES.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    role="radio"
                    aria-checked={mode === m.key}
                    aria-label={m.desc}
                    title={m.desc}
                    className={`sf-seg-btn ${mode === m.key ? 'on' : ''}`}
                    onClick={() => onModeChange(m.key)}
                  >
                    {m.key === 'ping' ? 'پینگ' : m.key === 'real' ? 'واقعی' : 'سرعت'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn primary sf-run-btn"
                onClick={onStart}
                disabled={!filteredCount}
              >
                <Icon name="play" size={12} />
                <span>تست {filteredCount}</span>
              </button>
            </>
          ) : (
            <div className="sf-running-pill">
              <button type="button" className="sf-running-dash" onClick={onOpenDash} title="مشاهده وضعیت زنده">
                <span className="spin" aria-hidden="true" />
                <span className="mono">{t.done}/{t.total}</span>
                {t.status === 'paused'
                  ? <span className="sf-running-eta">متوقف</span>
                  : eta != null && <span className="sf-running-eta">{fmtEta(eta)}</span>}
              </button>
              {t.status === 'paused' ? (
                <button type="button" className="icon-btn ghost" onClick={engine.resume} title="ادامه" aria-label="ادامه‌ی تست">
                  <Icon name="play" size={13} />
                </button>
              ) : (
                <button type="button" className="icon-btn ghost" onClick={engine.pause} title="توقف موقت" aria-label="توقف موقت تست">
                  <Icon name="pause" size={13} />
                </button>
              )}
              <button type="button" className="icon-btn ghost" onClick={engine.cancelAll} title="لغو تست" aria-label="لغو تست">
                <Icon name="stop" size={12} />
              </button>
            </div>
          )}
        </div>
      </div>

      {advOpen && (
        <div className="sf-drawer">
          {facets.protocols.length > 1 && (
            <div className="sf-drawer-protos">
              <span className="sf-drawer-label">پروتکل</span>
              <div className="sf-proto-pills">
                {facets.protocols.map(([proto, n]) => {
                  const active = chips.protocols.includes(proto);
                  return (
                    <button
                      key={proto}
                      type="button"
                      className={`sf-proto-chip mono ${active ? 'on' : ''}`}
                      aria-pressed={active}
                      onClick={() => onChipsChange({
                        ...chips,
                        protocols: active
                          ? chips.protocols.filter((x) => x !== proto)
                          : [...chips.protocols, proto],
                      })}
                    >
                      {proto === 'shadowsocks' ? 'ss' : proto}
                      <span>{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="sf-drawer-grid">
            <label>
              <span>ساب‌اسکریپشن</span>
              <SelectMenu
                className="sf-select full"
                ariaLabel="ساب‌اسکریپشن"
                value={adv.sub}
                options={[{ value: '', label: 'همه' }, ...subscriptions.map((s) => ({ value: s.id, label: s.name }))]}
                onChange={(val) => onAdvChange({ ...adv, sub: val })}
              />
            </label>
            <label>
              <span>کشور</span>
              <SelectMenu
                className="sf-select full"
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
                  className="sf-select full"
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
                  className="sf-select full"
                  ariaLabel="امنیت"
                  value={adv.security}
                  options={[{ value: '', label: 'همه' }, ...facets.securities.map((s) => ({ value: s, label: s }))]}
                  onChange={(val) => onAdvChange({ ...adv, security: val })}
                />
              </label>
            )}
            <label>
              <span>اولویت امتیازدهی</span>
              <SelectMenu
                className="sf-select full"
                ariaLabel="اولویت پیشنهاد و امتیازدهی"
                value={priority}
                options={PRIORITIES.map((p) => ({ value: p.key, label: p.label }))}
                onChange={onPriorityChange}
              />
            </label>
            {advCount > 0 && (
              <button
                type="button"
                className="btn mini sf-drawer-reset"
                onClick={() => {
                  onChipsChange({ ...chips, protocols: [] });
                  onAdvChange({ sub: '', country: '', network: '', security: '' });
                }}
              >
                پاک‌کردن فیلترها
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
