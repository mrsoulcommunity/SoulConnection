import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../Icon.jsx';
import ContextMenu from '../ContextMenu.jsx';
import useDialogChrome from '../../hooks/useDialogChrome.js';
import * as engine from '../../finder/testEngine.js';
import { countryOf } from '../../utils/geo.js';
import { menuAnchor } from '../../utils/menuAnchor.js';
import { normalizeSearch } from '../../utils/searchText.mjs';
import { healthScore, extractMetrics, recommend } from '../../utils/score.js';
import { MODES, loadPrefs, savePrefs, loadRecent, saveRecent } from './finderShared.js';
import FinderToolbar from './FinderToolbar.jsx';
import FinderCard from './FinderCard.jsx';
import VirtualCards, { VIRTUALIZE_ABOVE, rowStride } from '../VirtualCards.jsx';
import TestDashboard from './TestDashboard.jsx';

export default function ServerFinder({ profiles, subscriptions, activeProfileId, connectionState, onClose, onConnect, onToggleFavorite }) {
  const t = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const prefsRef = useRef(null);
  if (prefsRef.current === null) prefsRef.current = loadPrefs();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [searchFocused, setSearchFocused] = useState(false);
  const [recent, setRecent] = useState(loadRecent);
  const [chips, setChips] = useState({ fav: false, tested: false, protocols: [] });
  const [advOpen, setAdvOpen] = useState(false);
  const [adv, setAdv] = useState({ sub: '', country: '', network: '', security: '' });
  const [sortBy, setSortBy] = useState(prefsRef.current.sortBy);
  const [mode, setMode] = useState(prefsRef.current.mode);
  const [priority, setPriority] = useState(prefsRef.current.priority);
  const [selectedId, setSelectedId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [view, setView] = useState(() => (engine.getSnapshot().status !== 'idle' ? 'dash' : 'list'));
  const [ctxMenu, setCtxMenu] = useState(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);

  const { boxRef: dialogRef, onKeyDown: handleTrapKeyDown, backdropProps } = useDialogChrome({
    onClose,
    escape: false,
    refocusKey: view,
  });

  useEffect(() => {
    savePrefs({ mode, priority, sortBy });
  }, [mode, priority, sortBy]);

  const subsById = useMemo(() => Object.fromEntries(subscriptions.map((s) => [s.id, s])), [subscriptions]);
  const running = t.status === 'running' || t.status === 'paused' || t.status === 'stopping';

  useEffect(() => {
    engine.setProfileNames(Object.fromEntries(profiles.map((p) => [p.id, p.name || p.address])));
  }, [profiles]);

  const indexed = useMemo(() => profiles.map((p) => {
    const geo = countryOf(p);
    const sub = subsById[p.subId];
    const hay = normalizeSearch([p.name, p.address, p.protocol, p.network, p.security, sub?.name, geo?.label, geo?.iso]
      .filter(Boolean).join(' '));
    return { profile: p, geo, hay };
  }), [profiles, subsById]);

  const facets = useMemo(() => {
    const protocols = new Map();
    const countries = new Map();
    const networks = new Set();
    const securities = new Set();
    for (const { profile: p, geo } of indexed) {
      protocols.set(p.protocol, (protocols.get(p.protocol) || 0) + 1);
      if (geo) countries.set(geo.iso, geo);
      if (p.network) networks.add(p.network);
      if (p.security) securities.add(p.security);
    }
    return {
      protocols: [...protocols.entries()].sort((a, b) => b[1] - a[1]),
      countries: [...countries.values()].sort((a, b) => a.label.localeCompare(b.label, 'fa')),
      networks: [...networks],
      securities: [...securities],
    };
  }, [indexed]);

  const filtered = useMemo(() => {
    // While the live dashboard is showing, the list isn't mounted -- don't pay
    // to re-filter and re-sort thousands of rows on every test frame.
    if (view !== 'list') return [];
    const tokens = normalizeSearch(deferredQuery).split(' ').filter(Boolean);
    const matched = [];
    for (const item of indexed) {
      const { profile: p, geo, hay } = item;
      if (chips.fav && !p.favorite) continue;
      if (chips.tested && t.results[p.id]?.status !== 'ok') continue;
      if (chips.protocols.length && !chips.protocols.includes(p.protocol)) continue;
      if (adv.sub && p.subId !== adv.sub) continue;
      if (adv.network && p.network !== adv.network) continue;
      if (adv.security && p.security !== adv.security) continue;
      if (adv.country && geo?.iso !== adv.country) continue;
      if (tokens.length && !tokens.every((tk) => hay.includes(tk))) continue;
      matched.push(item);
    }

    const val = (p) => {
      const r = t.results[p.id];
      const m = extractMetrics(r);
      switch (sortBy) {
        case 'score': { const s = healthScore(r, priority); return s == null ? 1e9 : -s; }
        case 'ping': return r?.ping?.avg ?? m.latency ?? 1e9;
        case 'real': return r?.real?.avg ?? 1e9;
        case 'down': return m.down == null ? 1e9 : -m.down;
        case 'loss': return m.loss ?? 1e9;
        case 'stability': return m.stability == null ? 1e9 : -m.stability;
        case 'boot': return m.boot ?? 1e9;
        case 'fav': return p.favorite ? 0 : 1;
        case 'recent': return p.lastUsedAt ? -p.lastUsedAt : 1e15;
        default: return 0;
      }
    };
    if (sortBy === 'name') {
      matched.sort((a, b) => (a.profile.name || '').localeCompare(b.profile.name || '', 'fa'));
    } else if (sortBy === 'country') {
      matched.sort((a, b) => (a.geo?.label || '～').localeCompare(b.geo?.label || '～', 'fa'));
    } else if (sortBy !== 'default') {
      matched.sort((a, b) => val(a.profile) - val(b.profile));
    }
    return matched.map((item) => item.profile);
  }, [view, indexed, deferredQuery, chips, adv, sortBy, priority, t.results]);

  const selIdx = useMemo(
    () => (selectedId == null ? -1 : filtered.findIndex((p) => p.id === selectedId)),
    [filtered, selectedId]
  );

  const commitRecent = useCallback((q) => {
    const v = q.trim();
    if (!v) return;
    setRecent((r) => {
      const next = [v, ...r.filter((x) => x !== v)].slice(0, 6);
      saveRecent(next);
      return next;
    });
  }, []);

  const handleCardExpand = useCallback((id) => {
    setExpandedId((cur) => (cur === id ? null : id));
  }, []);
  const handleCardConnect = useCallback((id) => {
    commitRecent(query);
    onConnect(id);
  }, [commitRecent, onConnect, query]);
  const handleCardContext = useCallback((e, profile) => {
    e.preventDefault();
    setSelectedId(profile.id);
    setCtxMenu({ ...menuAnchor(e), profile });
  }, []);
  const handleRetest = useCallback((id, m) => {
    if (engine.getSnapshot().status !== 'idle') return;
    engine.testOne(id, m || mode);
  }, [mode]);

  const startBatch = useCallback(() => {
    if (!filtered.length || running) return;
    commitRecent(query);
    engine.startBatch(filtered.map((p) => p.id), mode);
    setView('dash');
  }, [filtered, running, commitRecent, query, mode]);

  const recommendation = useMemo(() => {
    if (running || view !== 'list') return null;
    return recommend(filtered, t.results, priority);
  }, [filtered, t.results, priority, running, view]);

  const testedCount = useMemo(
    () => (view === 'list' ? filtered.filter((p) => t.results[p.id]?.status === 'ok').length : 0),
    [filtered, t.results, view]
  );

  const moveSelection = useCallback((delta, absolute) => {
    if (!filtered.length) return;
    const cur = selIdx < 0 ? (delta > 0 ? -1 : filtered.length) : selIdx;
    const next = absolute != null
      ? Math.max(0, Math.min(filtered.length - 1, absolute))
      : Math.max(0, Math.min(filtered.length - 1, cur + delta));
    const id = filtered[next].id;
    setSelectedId(id);

    const scroller = listRef.current;
    if (!scroller) return;
    const el = scroller.querySelector(`#fcard-${CSS.escape(String(id))}`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      return;
    }
    const stride = rowStride(scroller, '.fcard');
    const top = next * stride;
    scroller.scrollTop = delta < 0 || (absolute != null && next < cur)
      ? Math.max(0, top - stride)
      : Math.max(0, top - scroller.clientHeight + stride * 2);
  }, [filtered, selIdx]);

  useEffect(() => {
    const onKey = (e) => {
      const inField = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if (ctxMenu) {
        if (e.key === 'Escape') setCtxMenu(null);
        return;
      }
      if (view === 'dash') {
        if (e.key === 'Escape') setView('list');
        else if (e.key === ' ' && !inField) {
          e.preventDefault();
          const st = engine.getSnapshot().status;
          if (st === 'running') engine.pause();
          else if (st === 'paused') engine.resume();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (inField && query) { setQuery(''); return; }
        onClose();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        moveSelection(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        moveSelection(e.key === 'PageDown' ? 8 : -8);
      } else if (e.key === 'Home' && !inField) {
        e.preventDefault();
        moveSelection(0, 0);
      } else if (e.key === 'End' && !inField) {
        e.preventDefault();
        moveSelection(0, filtered.length - 1);
      } else if (e.key === 'Enter' && !inField) {
        const p = filtered[selIdx];
        if (p) { commitRecent(query); onConnect(p.id); }
      } else if (e.key === ' ' && !inField) {
        e.preventDefault();
        const p = filtered[selIdx];
        if (p) handleCardExpand(p.id);
      } else if ((e.key === 'f' || e.key === 'F') && !inField) {
        const p = filtered[selIdx];
        if (p) onToggleFavorite(p);
      } else if ((e.key === 't' || e.key === 'T') && !inField) {
        const p = filtered[selIdx];
        if (p) handleRetest(p.id);
      } else if (e.key === '/' && !inField) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, selIdx, query, onClose, onConnect, onToggleFavorite, commitRecent, view, ctxMenu, moveSelection, handleCardExpand, handleRetest]);

  const handleSearchFocus = useCallback(() => setSearchFocused(true), []);
  const blurTimerRef = useRef(null);
  const handleSearchBlur = useCallback(() => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      setSearchFocused(false);
    }, 150);
  }, []);
  useEffect(() => () => { if (blurTimerRef.current) clearTimeout(blurTimerRef.current); }, []);
  const handleQueryCommit = useCallback(() => commitRecent(query), [commitRecent, query]);
  const handlePickRecent = useCallback((r) => setQuery(r), []);
  const handleClearRecent = useCallback(() => { setRecent([]); saveRecent([]); }, []);
  const handleToggleAdv = useCallback(() => setAdvOpen((v) => !v), []);
  const handleOpenDash = useCallback(() => setView('dash'), []);

  const renderFinderCard = useCallback((p) => (
    <FinderCard
      key={p.id}
      profile={p}
      sub={subsById[p.subId]}
      result={t.results[p.id]}
      selected={p.id === selectedId}
      expanded={expandedId === p.id}
      recommended={recommendation?.profile.id === p.id}
      isActive={p.id === activeProfileId && connectionState === 'connected'}
      priority={priority}
      engineIdle={t.status === 'idle'}
      onSelect={setSelectedId}
      onExpand={handleCardExpand}
      onConnect={handleCardConnect}
      onFavorite={onToggleFavorite}
      onRetest={handleRetest}
      onContext={handleCardContext}
    />
  ), [
    subsById, t.results, t.status, selectedId, expandedId, recommendation,
    activeProfileId, connectionState, priority,
    handleCardExpand, handleCardConnect, onToggleFavorite, handleRetest, handleCardContext,
  ]);

  const eta = engine.etaMs();
  const recLive = recommendation?.profile.id === activeProfileId && connectionState === 'connected';

  const ctxItems = ctxMenu ? [
    { icon: 'power', label: 'اتصال', onClick: () => { commitRecent(query); onConnect(ctxMenu.profile.id); } },
    {
      icon: 'star',
      label: ctxMenu.profile.favorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها',
      onClick: () => onToggleFavorite(ctxMenu.profile),
    },
    {
      icon: 'copy',
      label: 'کپی آدرس',
      onClick: () => navigator.clipboard?.writeText(`${ctxMenu.profile.address}:${ctxMenu.profile.port}`).catch(() => {}),
    },
    ...MODES.map((mo, i) => ({
      icon: mo.icon,
      label: mo.title,
      sepBefore: i === 0,
      disabled: running,
      onClick: () => handleRetest(ctxMenu.profile.id, mo.key),
    })),
  ] : null;

  return (
    <div className="finder-overlay" {...backdropProps}>
      <div
        ref={dialogRef}
        className={`finder sf ${view === 'dash' ? 'dash-mode' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={view === 'dash' ? 'نتایج و وضعیت تست' : 'سرور یاب هوشمند'}
        tabIndex={-1}
        onKeyDown={handleTrapKeyDown}
      >
        {view === 'dash' ? (
          <TestDashboard
            t={t}
            profiles={profiles}
            priority={priority}
            activeProfileId={activeProfileId}
            connectionState={connectionState}
            onBack={() => setView('list')}
            onConnect={onConnect}
            onRetest={() => {
              if (t.batchIds.length && t.status === 'idle') {
                engine.startBatch(t.batchIds, t.lastBatch?.mode || mode);
              }
            }}
          />
        ) : (
          <>
            <FinderToolbar
              searchRef={searchRef}
              query={query}
              onQueryChange={setQuery}
              onQueryCommit={handleQueryCommit}
              searchFocused={searchFocused}
              onSearchFocus={handleSearchFocus}
              onSearchBlur={handleSearchBlur}
              recent={recent}
              onPickRecent={handlePickRecent}
              onClearRecent={handleClearRecent}
              profilesCount={profiles.length}
              filteredCount={filtered.length}
              chips={chips}
              onChipsChange={setChips}
              facets={facets}
              subscriptions={subscriptions}
              advOpen={advOpen}
              onToggleAdv={handleToggleAdv}
              adv={adv}
              onAdvChange={setAdv}
              sortBy={sortBy}
              onSortChange={setSortBy}
              t={t}
              running={running}
              mode={mode}
              onModeChange={setMode}
              priority={priority}
              onPriorityChange={setPriority}
              onStart={startBatch}
              eta={eta}
              onOpenDash={handleOpenDash}
              onClose={onClose}
            />

            {recommendation && !running && testedCount > 0 && (
              <div className="sf-rec">
                <span className="sf-rec-badge">پیشنهاد برتر</span>
                <span className="sf-rec-name">
                  <bdi dir="auto">{recommendation.profile.name || recommendation.profile.address}</bdi>
                </span>
                <span className="sf-rec-score">امتیاز <bdi className="mono" dir="ltr">{recommendation.score}</bdi></span>
                <button
                  type="button"
                  className="btn primary mini"
                  disabled={recLive}
                  onClick={() => handleCardConnect(recommendation.profile.id)}
                >
                  {recLive ? 'متصل' : 'اتصال'}
                </button>
              </div>
            )}

            <div
              className="sf-list"
              ref={listRef}
              role="listbox"
              aria-label="نتایج جست‌وجوی سرور"
              aria-activedescendant={selectedId != null && selIdx >= 0 ? `fcard-${selectedId}` : undefined}
            >
              {profiles.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-glyph"><Icon name="signal" size={28} strokeWidth={2.25} /></div>
                  <h3>هنوز کانفیگی نداری</h3>
                  <p>اول از پنل اصلی یک کانفیگ یا ساب‌اسکریپشن اضافه کن.</p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-glyph"><Icon name="search" size={26} strokeWidth={2.25} /></div>
                  <h3>چیزی پیدا نشد</h3>
                  <p>عبارت دیگری امتحان کن یا فیلترها را پاک کن.</p>
                  <button
                    type="button"
                    className="btn empty-cta"
                    onClick={() => {
                      setQuery('');
                      setChips({ fav: false, tested: false, protocols: [] });
                      setAdv({ sub: '', country: '', network: '', security: '' });
                    }}
                  >
                    پاک کردن فیلترها
                  </button>
                </div>
              ) : filtered.length > VIRTUALIZE_ABOVE ? (
                <VirtualCards
                  items={filtered}
                  scrollRef={listRef}
                  rowSelector=".fcard"
                  hostMode="scroller"
                  renderItem={renderFinderCard}
                />
              ) : (
                filtered.map(renderFinderCard)
              )}
            </div>

            <footer className="sf-foot">
              <span className="sf-foot-hints">
                <span><kbd>↑↓</kbd> حرکت</span>
                <span><kbd>Enter</kbd> اتصال</span>
                <span><kbd>Space</kbd> جزئیات</span>
                <span><kbd>Esc</kbd> بستن</span>
              </span>
              {testedCount > 0 && !running && (
                <button type="button" className="sf-foot-clear" onClick={engine.clearResults}>
                  پاک‌کردن نتایج
                </button>
              )}
            </footer>
          </>
        )}

        {ctxMenu && (
          <ContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            title={ctxMenu.profile.name || ctxMenu.profile.address}
            items={ctxItems}
            onClose={() => setCtxMenu(null)}
          />
        )}
      </div>
    </div>
  );
}
