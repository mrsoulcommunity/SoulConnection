import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import SelectMenu from './SelectMenu.jsx';
import ContextMenu from './ContextMenu.jsx';
import { RenameModal, EditProfileModal, EditSubscriptionModal, SubscriptionDetailsModal, ConfirmModal } from './ManageModals.jsx';
import QrModal from './QrModal.jsx';
import SubTestModal from './SubTestModal.jsx';
import { useModalOpenFlag } from '../hooks/useDialogChrome.js';
import * as engine from '../finder/testEngine.js';
import { formatBytes, maskServerAddress, relativeTime, subUsageInfo } from '../utils/format.js';
import { isMeasuring, pingMs, pingTitle, pingTone, toneForMs } from '../utils/ping.js';
import { menuAnchor } from '../utils/menuAnchor.js';
import { normalizeSearch } from '../utils/searchText.mjs';
import VirtualCards, { VIRTUALIZE_ABOVE } from './VirtualCards.jsx';

function groupStats(items) {
  return { totalBytes: items.reduce((sum, p) => sum + (p.totalBytes || 0), 0) };
}

// The group's best measurement, isolated in its own memoized component.
//
// It used to be computed inside the grouping memo, which made `pings` a
// dependency of the entire group structure: every single measurement that
// landed rebuilt every group in the sidebar, and a sweep over a few hundred
// servers did that a few hundred times. Grouping now depends only on the
// profiles, and the one thing that genuinely moves with a measurement -- this
// pill -- is the only thing that re-renders.
const GroupPing = React.memo(function GroupPing({ items, pings }) {
  let best;
  for (const p of items) {
    const ms = pingMs(pings[p.id]);
    if (ms != null && ms >= 0 && (best === undefined || ms < best)) best = ms;
  }
  return (
    <span
      className={`stat-chip ping ${toneForMs(best ?? null)}`}
      title={best !== undefined ? 'بهترین پینگ اندازه‌گیری‌شده در این گروه' : 'هنوز پینگی گرفته نشده'}
    >
      {best !== undefined ? `${best}ms` : '—'}
    </span>
  );
});

// The measured value, or the reason there isn't one. Deliberately terse: this
// pill sits in a 296px sidebar next to a name that needs the room, and the full
// breakdown (median / min / max / jitter / loss / method) lives in the tooltip.
function PingPill({ entry, onClick }) {
  const measuring = isMeasuring(entry);
  const ms = pingMs(entry);
  const failed = !!entry && entry.status === 'fail';
  const stateClass = ms != null ? 'ok' : failed ? 'fail' : 'na';
  const tone = pingTone(entry);

  return (
    <button
      type="button"
      aria-label={pingTitle(entry)}
      className={`ping ${stateClass} tone-${tone} ${measuring ? 'measuring' : ''}`}
      onClick={onClick}
      title={pingTitle(entry)}
      aria-busy={measuring || undefined}
    >
      {measuring && <span className="ping-dots" aria-hidden="true"><i /><i /><i /></span>}
      {ms != null ? (
        // Keyed on the measurement time so a fresh reading remounts and
        // replays its entrance -- the row visibly confirms it just updated.
        <span key={entry.at || 'v'} className="ping-num">
          {ms}ms
        </span>
      ) : !measuring && (
        <span className={`ping-num ${failed ? 'timeout' : ''}`}>{failed ? 'timeout' : '—'}</span>
      )}
    </button>
  );
}

// A real ping takes several samples per server, so a sweep over a long list is
// measurably long. The toolbar button becomes the progress readout for it --
// and, while it runs, the way to stop it: a measurement you cannot call off is
// one you have to sit and wait out.
function SweepRing({ done, total, stopping }) {
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const progress = total ? Math.min(done / total, 1) : 0;
  return (
    <span className={`sweep-ring ${stopping ? 'stopping' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 18 18" width="18" height="18">
        <circle className="sweep-ring-track" cx="9" cy="9" r={radius} />
        <circle
          className="sweep-ring-bar"
          cx="9"
          cy="9"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
        />
      </svg>
      <span className="sweep-ring-glyph" />
    </span>
  );
}

const SORT_OPTIONS = [
  { value: 'default', label: 'پیش‌فرض' },
  { value: 'fav', label: 'موردعلاقه‌ها' },
  { value: 'ping', label: 'کمترین پینگ' },
  { value: 'name', label: 'نام' },
];

// The chosen order outlives the window. It used to live only in component
// state (or in the optional "restore previous session" blob), so anyone who
// sorted by ping found the list back in its original order after every launch
// and reasonably concluded the sort did not exist.
const SORT_KEY = 'soul.sidebar.sort.v1';

function loadSort() {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return SORT_OPTIONS.some((o) => o.value === v) ? v : null;
  } catch {
    return null;
  }
}

function saveSort(v) {
  try {
    localStorage.setItem(SORT_KEY, v);
  } catch {}
}

// Cache normalized name/address strings per profile object so typing in the
// search box over thousands of servers doesn't re-run regex folding N times
// per keystroke.
const normProfileCache = new WeakMap();
function normalizedFields(profile) {
  let entry = normProfileCache.get(profile);
  if (!entry) {
    entry = {
      name: normalizeSearch(profile.name),
      addr: normalizeSearch(profile.address),
    };
    normProfileCache.set(profile, entry);
  }
  return entry;
}

// Memoized so a ping/traffic tick that changes one card's `ms` (or unrelated
// App state) doesn't re-render every other card in a list that can run into
// the hundreds. Relies on `onSelect`/`onSwipeDelete`/`onPing`/`onContextMenu`
// being referentially stable (useCallback'd) across unrelated re-renders.
const ServerCard = React.memo(function ServerCard({
  profile, active, ping, onSelect, onRequestDelete, onSwipeDelete, onPing, onEdit, onShare, onContextMenu,
}) {
  const cardRef = useRef(null);
  const faceRef = useRef(null);
  const dragRef = useRef(null);
  const swipeRafRef = useRef(0);
  const latestOffsetRef = useRef(0);
  const suppressClickRef = useRef(false);
  const removeTimerRef = useRef(null);
  const [swiping, setSwiping] = useState(false);
  const [swipeMeta, setSwipeMeta] = useState({ active: false, dir: null, armed: false });
  const [removing, setRemoving] = useState(false);

  useEffect(() => () => {
    if (removeTimerRef.current) clearTimeout(removeTimerRef.current);
    if (swipeRafRef.current) cancelAnimationFrame(swipeRafRef.current);
  }, []);

  const handlePointerDown = useCallback((e) => {
    if (e.button !== 0 || removing) return;
    if (e.target.closest('.ping, .card-actions')) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      swiping: false,
      width: cardRef.current?.offsetWidth || 260,
    };
  }, [removing]);

  const computeSwipe = useCallback((dx, width) => {
    const dir = dx < 0 ? 'left' : 'right';
    const abs = Math.abs(dx);
    const damped = abs <= 128 ? abs : 128 + (abs - 128) * 0.28;
    const offset = dir === 'left' ? -damped : damped;
    const threshold = Math.max(78, Math.min(114, width * 0.34));
    return { offset, dir, armed: damped >= threshold };
  }, []);

  const applyFaceTransform = useCallback(() => {
    swipeRafRef.current = 0;
    if (faceRef.current) {
      faceRef.current.style.transform = `translate3d(${latestOffsetRef.current}px, 0, 0)`;
    }
  }, []);

  const handlePointerMove = useCallback((e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (!d.swiping) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        dragRef.current = null;
        return;
      }
      if (Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        d.swiping = true;
        suppressClickRef.current = true;
        try { cardRef.current?.setPointerCapture?.(e.pointerId); } catch {}
        setSwiping(true);
      } else {
        return;
      }
    }

    const next = computeSwipe(dx, d.width);
    latestOffsetRef.current = next.offset;
    if (!swipeRafRef.current) {
      swipeRafRef.current = requestAnimationFrame(applyFaceTransform);
    }
    setSwipeMeta((prev) => (
      prev.active && prev.dir === next.dir && prev.armed === next.armed
        ? prev
        : { active: true, dir: next.dir, armed: next.armed }
    ));
  }, [computeSwipe, applyFaceTransform]);

  const finishPointer = useCallback((e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (cardRef.current?.hasPointerCapture?.(e.pointerId)) {
        cardRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {}

    if (!d.swiping) return;
    if (swipeRafRef.current) {
      cancelAnimationFrame(swipeRafRef.current);
      swipeRafRef.current = 0;
    }
    requestAnimationFrame(() => { suppressClickRef.current = false; });

    const { dir, armed } = computeSwipe(e.clientX - d.startX, d.width);
    const triggered = e.type === 'pointerup' && armed;

    setSwiping(false);
    if (triggered && dir === 'left') {
      setRemoving(true);
      setSwipeMeta({ active: true, dir: 'left', armed: true });
      if (faceRef.current) {
        faceRef.current.style.transform = `translate3d(${-(d.width + 40)}px, 0, 0)`;
      }
      removeTimerRef.current = setTimeout(() => {
        onSwipeDelete(profile);
      }, 170);
    } else {
      if (triggered && dir === 'right') {
        onPing(profile.id);
      }
      setSwipeMeta({ active: false, dir: null, armed: false });
      if (faceRef.current) {
        faceRef.current.style.transform = '';
      }
    }
  }, [computeSwipe, onPing, onSwipeDelete, profile]);

  const handleSelectClick = useCallback(() => {
    if (suppressClickRef.current || removing) return;
    onSelect(profile.id);
  }, [onSelect, profile.id, removing]);

  const handleInfoKeyDown = useCallback((e) => {
    if (e.key === 'Delete') {
      e.preventDefault();
      onRequestDelete(profile);
    }
  }, [onRequestDelete, profile]);

  const showReveal = swipeMeta.active || removing;
  const isDeleteSwipe = swipeMeta.dir === 'left';
  const isPingSwipe = swipeMeta.dir === 'right';

  return (
    <div
      ref={cardRef}
      className={`server-card ${active ? 'active' : ''} ${swiping ? 'swiping' : ''} ${swipeMeta.armed ? 'armed' : ''} ${isDeleteSwipe ? 'swipe-left' : ''} ${isPingSwipe ? 'swipe-right' : ''} ${removing ? 'removing' : ''}`}
      onContextMenu={(e) => onContextMenu(e, profile)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
    >
      {showReveal && (
        <div
          className={`server-card-swipe-bg ${isDeleteSwipe ? 'delete-reveal' : 'ping-reveal'}`}
          aria-hidden="true"
        >
          <span className="swipe-trash">
            <Icon name={isDeleteSwipe ? 'trash' : 'gauge'} size={14} />
            <span className="swipe-hint">
              {swipeMeta.armed ? 'رها کن' : (isDeleteSwipe ? 'حذف' : 'پینگ')}
            </span>
          </span>
        </div>
      )}
      <div
        ref={faceRef}
        className="server-card-face"
      >
        <div className="proto-rail" aria-hidden="true">
          <span>{profile.protocol === 'shadowsocks' ? 'ss' : (profile.protocol || 'cfg')}</span>
        </div>

        <div className="card-main">
          <button
            type="button"
            className="card-hit"
            onClick={handleSelectClick}
            onKeyDown={handleInfoKeyDown}
            aria-pressed={active}
            aria-label={profile.name || maskServerAddress(profile.address)}
          />
          <div className="card-content">
            <span className="name">
              {profile.favorite && <Icon name="star" size={10} className="fav-mark" />}
              {profile.name || maskServerAddress(profile.address)}
            </span>
            <div className="card-sub">
              <span className="addr mono">
                <span className="host">{maskServerAddress(profile.address, profile.port)}</span>
                {profile.totalBytes > 0 && (
                  <span className="usage-tag">· {formatBytes(profile.totalBytes, profile.totalBytes >= 1024 ** 3 ? 1 : 0)}</span>
                )}
              </span>
              <PingPill entry={ping} onClick={() => onPing(profile.id)} />
            </div>
          </div>
        </div>

        <div className="card-actions">
          <button
            type="button"
            className="card-act-btn"
            onClick={() => onEdit(profile)}
            title="ویرایش کانفیگ"
            aria-label="ویرایش کانفیگ"
          >
            <Icon name="edit" size={13} />
          </button>
          <button
            type="button"
            className="card-act-btn"
            onClick={() => onShare(profile)}
            title="اشتراک‌گذاری"
            aria-label="اشتراک‌گذاری"
          >
            <Icon name="share" size={13} />
          </button>
        </div>
      </div>
    </div>
  );
});

const PINNED_SUBS_KEY = 'soul.pinnedSubs.v1';

function loadPinnedSubs() {
  try {
    const raw = localStorage.getItem(PINNED_SUBS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePinnedSubs(ids) {
  try {
    localStorage.setItem(PINNED_SUBS_KEY, JSON.stringify(ids));
  } catch {}
}

function ServerList({
  profiles, subscriptions, activeProfileId, connectionState, pings, updatingSubs, refreshingSubIds,
  onSelect, onDelete, onPing, onPingAll, onAdd, onToggleFavorite,
  pingSweep, onCancelPingAll,
  onRefreshSubscription, onUpdateAllSubscriptions, onDeleteSubscription,
  onConnectTo, onDisconnect, onRenameProfile, onEditProfile, onUpdateSubscription, onToast,
  initialQuery, initialSortBy, initialCollapsed, onSessionChange, sortByPingAfterTest,
}) {
  const [query, setQuery] = useState(initialQuery || '');
  const deferredQuery = useDeferredValue(query);
  const [sortBy, setSortByState] = useState(() => initialSortBy || loadSort() || 'default');
  const setSortBy = useCallback((v) => {
    setSortByState(v);
    saveSort(v);
  }, []);
  const [collapsed, setCollapsed] = useState(initialCollapsed || {});
  const [pinnedSubIds, setPinnedSubIds] = useState(loadPinnedSubs);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [modal, setModal] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [testModal, setTestModal] = useState(null); // { sub, mode, autoConnectBest }
  // The scroller a windowed group measures itself against. See VirtualCards.
  const listRef = useRef(null);
  const scrollTimerRef = useRef(null);

  const handleListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    if (!el.classList.contains('is-scrolling')) el.classList.add('is-scrolling');
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      el.classList.remove('is-scrolling');
    }, 900);
  }, []);

  useEffect(() => () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
  }, []);

  // "Restore Previous Session" -- reports query/sortBy/collapsed up (debounced)
  // whenever they change, so App.jsx can persist them; a no-op when the
  // feature is off (onSessionChange is undefined in that case).
  useEffect(() => {
    if (!onSessionChange) return undefined;
    const t = setTimeout(() => onSessionChange({ query, sortBy, collapsed }), 300);
    return () => clearTimeout(t);
  }, [query, sortBy, collapsed, onSessionChange]);

  // Signals App.jsx's global shortcuts that something owned by this component
  // is holding the screen, so Ctrl+V doesn't add a config behind it and Ctrl+K
  // doesn't open the finder on top of it. Only the two surfaces that aren't
  // `.overlay` dialogs are declared here -- `modal` and `confirmDelete` render
  // through ModalShell, which raises the same flag itself. Both paths share one
  // counter, so whichever closes last is the one that lowers it.
  useModalOpenFlag(!!ctxMenu || !!testModal);

  const requestDeleteProfile = useCallback((profile) => {
    setConfirmDelete({ type: 'profile', id: profile.id, label: profile.name || profile.address });
  }, []);

  const requestDeleteSubscription = useCallback((sub) => {
    setConfirmDelete({ type: 'subscription', id: sub.id, label: sub.name });
  }, []);

  // Both "Ping All Servers" and "Connect to Best Server" run a scoped batch
  // through the shared Server Finder engine — only one batch can run at a
  // time app-wide, so bail out with a toast instead of hijacking one that's
  // already in flight (e.g. started from the finder).
  const startSubTest = useCallback((sub, mode, autoConnectBest) => {
    if (engine.getSnapshot().status !== 'idle') {
      onToast?.('یک تست دیگر در حال اجراست — صبر کن تا تمام شود', 'error');
      return;
    }
    const subProfiles = profiles.filter((p) => p.subId === sub.id);
    if (!subProfiles.length) {
      onToast?.('این ساب‌اسکریپشن کانفیگی ندارد', 'error');
      return;
    }
    setTestModal({ sub, mode, autoConnectBest });
  }, [profiles, onToast]);

  // useCallback'd (with only truly-hot-changing deps) so this stays a stable
  // reference across ping/traffic-driven re-renders, letting ServerCard's
  // React.memo actually skip re-rendering unaffected cards.
  const copyText = useCallback((text, msg) => {
    navigator.clipboard?.writeText(text)
      .then(() => onToast?.(msg))
      .catch(() => onToast?.('کپی ناموفق بود', 'error'));
  }, [onToast]);

  const openProfileMenu = useCallback((e, profile) => {
    e.preventDefault();
    const isActiveConnected = profile.id === activeProfileId && (connectionState === 'connected' || connectionState === 'connecting');
    const items = [
      isActiveConnected
        ? { icon: 'stop', label: 'قطع اتصال', onClick: () => onDisconnect() }
        : { icon: 'power', label: 'اتصال', onClick: () => onConnectTo(profile.id) },
      { icon: 'gauge', label: 'نمایش پینگ', onClick: () => onPing(profile.id) },
      {
        icon: 'star',
        label: profile.favorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها',
        onClick: () => onToggleFavorite(profile),
      },
      { icon: 'edit', label: 'ویرایش', sepBefore: true, onClick: () => setModal({ type: 'editProfile', profile }) },
      { icon: 'edit', label: 'تغییر نام', onClick: () => setModal({ type: 'renameProfile', profile }) },
      { icon: 'copy', label: 'کپی', onClick: () => copyText(profile.link, 'لینک کپی شد') },
      { icon: 'arrowUp', label: 'اشتراک‌گذاری / خروجی گرفتن', onClick: () => copyText(profile.link, 'لینک برای اشتراک‌گذاری کپی شد') },
      { icon: 'qrcode', label: 'اشتراک‌گذاری با QR', onClick: () => setModal({ type: 'qr', value: profile.link, title: profile.name || maskServerAddress(profile.address), subtitle: maskServerAddress(profile.address, profile.port) }) },
      { icon: 'trash', label: 'حذف', danger: true, sepBefore: true, onClick: () => requestDeleteProfile(profile) },
    ];
    setCtxMenu({ ...menuAnchor(e), title: profile.name || maskServerAddress(profile.address), items });
  }, [activeProfileId, connectionState, onDisconnect, onConnectTo, onPing, onToggleFavorite, requestDeleteProfile, copyText]);

  const sweeping = !!pingSweep && pingSweep.running;

  // Measuring servers is asking "which one is fastest?", so when a sweep
  // finishes the list answers it -- if the user has that setting on (it is the
  // "sort by ping after test" switch in Settings). It overrides whatever order
  // was selected, because that is what the switch says; with it off nothing
  // here ever changes the order. Waits for the END of the sweep: re-sorting
  // while results land would shuffle rows under the cursor.
  const wasSweepingRef = useRef(false);
  useEffect(() => {
    const was = wasSweepingRef.current;
    wasSweepingRef.current = sweeping;
    if (sortByPingAfterTest && was && !sweeping && pingSweep && !pingSweep.cancelled
        && pingSweep.ok > 0 && sortBy !== 'ping') {
      setSortBy('ping');
    }
  }, [sweeping, pingSweep, sortBy, setSortBy, sortByPingAfterTest]);

  const handleSubRealPing = useCallback((sub, items) => {
    if (sweeping) {
      if (pingSweep?.scope === sub.id) {
        onCancelPingAll();
      } else {
        onToast?.('اندازه‌گیری پینگ در حال اجراست — صبر کن تا تمام شود یا متوقفش کن', 'error');
      }
      return;
    }
    const ids = (items && items.length ? items : profiles.filter((p) => p.subId === sub.id)).map((p) => p.id);
    if (!ids.length) {
      onToast?.('این ساب‌اسکریپشن کانفیگی ندارد', 'error');
      return;
    }
    setCollapsed((c) => (c[sub.id] ? { ...c, [sub.id]: false } : c));
    onPingAll(ids, { mode: 'real', scope: sub.id });
  }, [sweeping, pingSweep?.scope, onCancelPingAll, onToast, profiles, onPingAll]);

  const togglePinSub = useCallback((subId) => {
    setPinnedSubIds((prev) => {
      const next = prev.includes(subId) ? prev.filter((id) => id !== subId) : [subId, ...prev];
      savePinnedSubs(next);
      return next;
    });
  }, []);

  const openSubMenu = useCallback((e, sub) => {
    e.preventDefault();
    const isPinned = pinnedSubIds.includes(sub.id);
    const items = [
      { icon: 'bolt', label: 'اتصال به بهترین سرور', onClick: () => startSubTest(sub, 'ping', true) },
      { icon: 'gauge', label: 'پینگ واقعی تمام سرورها', onClick: () => handleSubRealPing(sub) },
      { icon: 'pin', label: isPinned ? 'برداشتن پین' : 'پین کردن در بالا', onClick: () => togglePinSub(sub.id) },
      { icon: 'refresh', label: 'به‌روزرسانی ساب‌اسکریپشن', sepBefore: true, onClick: () => onRefreshSubscription(sub.id) },
      { icon: 'edit', label: 'ویرایش', sepBefore: true, onClick: () => setModal({ type: 'editSub', sub }) },
      { icon: 'edit', label: 'تغییر نام', onClick: () => setModal({ type: 'renameSub', sub }) },
      { icon: 'copy', label: 'کپی لینک', onClick: () => copyText(sub.url, 'لینک ساب‌اسکریپشن کپی شد') },
      { icon: 'qrcode', label: 'اشتراک‌گذاری با QR', onClick: () => setModal({ type: 'qr', value: sub.url, title: sub.name, subtitle: `${sub.configCount ?? 0} کانفیگ` }) },
      { icon: 'info', label: 'مشاهده اطلاعات', onClick: () => setModal({ type: 'details', sub }) },
      { icon: 'trash', label: 'حذف', danger: true, sepBefore: true, onClick: () => requestDeleteSubscription(sub) },
    ];
    setCtxMenu({ ...menuAnchor(e), title: sub.name, items });
  }, [pinnedSubIds, togglePinSub, onRefreshSubscription, requestDeleteSubscription, copyText, startSubTest, handleSubRealPing]);

  // Only the ping sort actually reads measurements. Making `pings` an
  // unconditional dependency meant a landing measurement re-filtered and
  // re-sorted the whole list even while sorted by name -- work whose result was
  // identical every time. `null` here is a stable value, so the memo holds.
  const pingsForSort = sortBy === 'ping' ? pings : null;
  const filtered = useMemo(() => {
    const q = normalizeSearch(deferredQuery);
    let list = !q ? profiles : profiles.filter((p) => {
      const f = normalizedFields(p);
      return f.name.includes(q) || f.addr.includes(q);
    });
    if (sortBy === 'name') {
      list = [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fa'));
    } else if (sortBy === 'fav') {
      // Favourites first, everything else in its existing order. A stable sort
      // is guaranteed by the language, so this reorders nothing else -- which
      // is the point: it is a way to bring a handful of servers to the top, not
      // a different ordering of the whole list.
      list = [...list].sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));
    } else if (pingsForSort) {
      list = [...list].sort((a, b) => {
        // Unmeasured and unreachable both sink to the bottom rather than
        // pretending to be fast.
        const va = pingMs(pingsForSort[a.id]);
        const vb = pingMs(pingsForSort[b.id]);
        return (va == null ? Infinity : va) - (vb == null ? Infinity : vb);
      });
    }
    return list;
  }, [profiles, deferredQuery, sortBy, pingsForSort]);

  const groups = useMemoGroups(filtered, subscriptions, pinnedSubIds);

  const handleSwipeDelete = useCallback(async (profile) => {
    try {
      await onDelete(profile.id);
      onToast?.(`«${profile.name || profile.address}» حذف شد`);
    } catch (err) {
      onToast?.(err.message || 'حذف ناموفق بود', 'error');
    }
  }, [onDelete, onToast]);

  const handleRequestEdit = useCallback((profile) => {
    setModal({ type: 'editProfile', profile });
  }, []);

  const handleRequestShare = useCallback((profile) => {
    setModal({
      type: 'qr',
      value: profile.link,
      title: profile.name || maskServerAddress(profile.address),
      subtitle: maskServerAddress(profile.address, profile.port),
    });
  }, []);

  // One renderer for both the plain and the windowed path, so a change to a
  // card can never apply to only one of them. Stable across ping ticks (every
  // handler it closes over is already useCallback'd) so ServerCard's memo
  // still does its job.
  const renderCard = useCallback((p) => (
    <ServerCard
      key={p.id}
      profile={p}
      active={p.id === activeProfileId}
      ping={pings[p.id]}
      onSelect={onSelect}
      onRequestDelete={requestDeleteProfile}
      onSwipeDelete={handleSwipeDelete}
      onPing={onPing}
      onEdit={handleRequestEdit}
      onShare={handleRequestShare}
      onContextMenu={openProfileMenu}
    />
  ), [activeProfileId, pings, onSelect, requestDeleteProfile, handleSwipeDelete, onPing, handleRequestEdit, handleRequestShare, openProfileMenu]);

  // Measures exactly what is on screen: with a search or a filter active,
  // sweeping the servers the user cannot see is work they did not ask for.
  const runPingAll = useCallback(() => {
    if (sweeping) return;
    onPingAll(filtered.map((p) => p.id), { mode: 'tcp', scope: 'all' });
  }, [sweeping, onPingAll, filtered]);

  if (!profiles.length) {
    return (
      <div className="empty-state">
        <div className="empty-glyph">
          <Icon name="signal" size={30} strokeWidth={2.25} />
        </div>
        <h3>هنوز سروری وصل نکرده‌ای</h3>
        <p>یک لینک کانفیگ یا آدرس ساب‌اسکریپشن اضافه کن تا اولین اتصالت رو بزنی.</p>
        <button className="btn primary empty-cta" onClick={onAdd}>
          <Icon name="plus" size={15} />
          افزودن کانفیگ
        </button>
      </div>
    );
  }

  return (
    <div className="list-wrap">
      <div className="list-toolbar">
        <div className="search-box">
          <Icon name="search" size={14} className="search-icon" />
          <input
            className={`search-input ${query ? 'has-clear' : ''}`}
            placeholder="جستجو…"
            aria-label="جستجو در کانفیگ‌ها"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              aria-label="پاک کردن جستجو"
              title="پاک کردن"
              onClick={() => setQuery('')}
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
        <SelectMenu
          className="sort-select"
          ariaLabel="ترتیب فهرست"
          title="ترتیب فهرست"
          value={sortBy}
          options={SORT_OPTIONS}
          onChange={setSortBy}
        />
        {subscriptions.length > 0 && (
          <button
            aria-label="به‌روزرسانی همه‌ی ساب‌اسکریپشن‌ها"
            className="icon-btn"
            onClick={onUpdateAllSubscriptions}
            disabled={updatingSubs}
            title="به‌روزرسانی همه‌ی ساب‌اسکریپشن‌ها"
          >
            {updatingSubs
              ? <span className="icon-spinner" aria-hidden="true" />
              : <Icon name="refresh" size={14} />}
          </button>
        )}
        <button
          aria-label={sweeping
            ? (pingSweep.cancelled ? 'در حال توقف…' : `توقف اندازه‌گیری (${pingSweep.done} از ${pingSweep.total})`)
            : 'اندازه‌گیری پینگ همه‌ی سرورها'}
          className={`icon-btn ping-all ${sweeping ? 'busy' : ''}`}
          onClick={sweeping ? onCancelPingAll : runPingAll}
          disabled={sweeping && pingSweep.cancelled}
          title={sweeping
            ? (pingSweep.cancelled ? 'در حال توقف…' : `توقف اندازه‌گیری (${pingSweep.done} از ${pingSweep.total})`)
            : 'اندازه‌گیری پینگ همه‌ی سرورها'}
        >
          {sweeping
            ? <SweepRing done={pingSweep.done} total={pingSweep.total} stopping={pingSweep.cancelled} />
            : <Icon name="gauge" size={15} />}
        </button>
      </div>

      <div className="list" ref={listRef} onScroll={handleListScroll}>
        {/* A filter that matches nothing used to render an empty box and no
            explanation -- indistinguishable from the list having failed to
            load. The toolbar stays put so the way out is where the way in was. */}
        {groups.length === 0 && (
          <div className="list-empty">
            <Icon name="search" size={22} />
            <p>
              {deferredQuery.trim()
                // <bdi> so a Latin or mixed query can't reorder the Farsi
                // sentence it is quoted inside.
                ? <>سروری با «<bdi>{deferredQuery.trim()}</bdi>» پیدا نشد</>
                : 'سروری برای نمایش نیست'}
            </p>
            {deferredQuery.trim() && (
              <button className="btn" onClick={() => setQuery('')}>پاک‌کردن جستجو</button>
            )}
          </div>
        )}
        {groups.map((group) => {
          const usageInfo = !group.local ? subUsageInfo(group.sub) : null;
          const critical = usageInfo && (usageInfo.expired || usageInfo.exhausted);
          const isCollapsed = !!collapsed[group.key];
          const isPinned = !group.local && pinnedSubIds.includes(group.sub.id);
          const isRefreshing = !group.local && refreshingSubIds?.has(group.sub.id);

          return (
          <div key={group.key} className={`server-group ${group.local ? 'local-group' : ''}`}>
            {group.local && (
              <div className="group-head local">
                <div className="group-head-row">
                  <button
                    className="group-toggle"
                    aria-expanded={!isCollapsed}
                    onClick={() => setCollapsed((c) => ({ ...c, [group.key]: !c[group.key] }))}
                  >
                    <span className={`chev ${isCollapsed ? 'closed' : ''}`}>
                      <Icon name="chevron" size={13} />
                    </span>
                    <Icon name="folder" size={13} className="local-icon" />
                    <span className="group-name">
                      لوکال <span className="group-count mono">({group.items.length})</span>
                    </span>
                    <span className="group-stats">
                      {group.stats.totalBytes > 0 && (
                        <span className="stat-chip size">{formatBytes(group.stats.totalBytes)}</span>
                      )}
                      <GroupPing items={group.items} pings={pings} />
                    </span>
                  </button>
                </div>
              </div>
            )}

            {group.sub && (
              <div
                className={`group-head sub ${critical ? 'critical' : ''}`}
                onContextMenu={(e) => openSubMenu(e, group.sub)}
              >
                <div className="group-head-row">
                  <button
                    type="button"
                    aria-label={isCollapsed ? 'باز کردن گروه' : 'جمع‌کردن گروه'}
                    aria-expanded={!isCollapsed}
                    className="group-toggle"
                    onClick={() => setCollapsed((c) => ({ ...c, [group.key]: !c[group.key] }))}
                  >
                    <span className={`chev ${isCollapsed ? 'closed' : ''}`}>
                      <Icon name="chevron" size={13} />
                    </span>
                    <span className="group-sub-name">
                      <bdi dir="auto">{group.sub.name}</bdi>
                    </span>
                    <span className="group-count mono">({group.items.length})</span>
                    {isPinned && <Icon name="pin" size={11} className="group-pin" />}
                  </button>

                  <div className="group-col-actions">
                    <button
                      type="button"
                      aria-label="به‌روزرسانی ساب‌اسکریپشن"
                      className="group-action-icon refresh"
                      onClick={() => onRefreshSubscription(group.sub.id)}
                      disabled={isRefreshing}
                      title={`به‌روزرسانی · ${relativeTime(group.sub.lastUpdated)}`}
                    >
                      <Icon name="refresh" size={13} className={isRefreshing ? 'spin-icon' : ''} />
                    </button>
                    {(() => {
                      const subSweeping = sweeping && pingSweep?.scope === group.sub.id;
                      return (
                        <button
                          type="button"
                          aria-label={subSweeping ? 'توقف پینگ واقعی' : 'پینگ واقعی سرورهای این ساب‌اسکریپشن'}
                          className={`group-action-icon test ${subSweeping ? 'busy' : ''}`}
                          onClick={() => handleSubRealPing(group.sub, group.items)}
                          disabled={subSweeping && pingSweep.cancelled}
                          title={subSweeping
                            ? (pingSweep.cancelled ? 'در حال توقف…' : `توقف تست (${pingSweep.done} از ${pingSweep.total})`)
                            : 'پینگ واقعی سرورهای این ساب‌اسکریپشن'}
                        >
                          {subSweeping
                            ? <SweepRing done={pingSweep.done} total={pingSweep.total} stopping={pingSweep.cancelled} />
                            : <Icon name="gauge" size={14} />}
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      aria-label="گزینه‌های ساب‌اسکریپشن"
                      className="group-action-icon more"
                      onClick={(e) => openSubMenu(e, group.sub)}
                      title="گزینه‌های بیشتر"
                    >
                      <Icon name="more" size={13} />
                    </button>
                  </div>
                </div>

                {usageInfo ? (
                  <div className="sub-usage-block">
                    {usageInfo.total > 0 && (
                      <div className="sub-usage-bar">
                        <div
                          className={`sub-usage-fill ${critical ? 'critical' : ''}`}
                          style={{
                            transform: `scaleX(${Math.max(usageInfo.pct, 3) / 100})`,
                          }}
                        />
                      </div>
                    )}
                    <div className="sub-usage-meta">
                      <span className="sub-usage-amount">
                        {usageInfo.total > 0
                          ? <bdi className="mono" dir="ltr">{`${formatBytes(usageInfo.used, 1)} / ${formatBytes(usageInfo.total, 1)}`}</bdi>
                          : <>مصرف: <bdi className="mono" dir="ltr">{formatBytes(usageInfo.used, 1)}</bdi></>}
                      </span>
                      <span className={`sub-usage-exp ${usageInfo.expired ? 'critical' : ''}`}>
                        {usageInfo.daysLeft === null
                          ? 'نامحدود'
                          : usageInfo.expired
                            ? 'منقضی شده'
                            : `${usageInfo.daysLeft} روز`}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="sub-usage-meta">
                    <span className="sub-usage-updated">{relativeTime(group.sub.lastUpdated)}</span>
                    {group.stats.totalBytes > 0 && (
                      <span className="sub-usage-amount mono" dir="ltr">{formatBytes(group.stats.totalBytes)}</span>
                    )}
                  </div>
                )}

                {critical && (
                  <div className="usage-warn">
                    <Icon name="info" size={11} />
                    {usageInfo.expired ? 'منقضی شده' : 'حجم به پایان رسیده'}
                  </div>
                )}
              </div>
            )}

            {!isCollapsed && (
              group.items.length > VIRTUALIZE_ABOVE
                ? <VirtualCards items={group.items} scrollRef={listRef} renderItem={renderCard} />
                : group.items.map(renderCard)
            )}
          </div>
          );
        })}
      </div>

      {ctxMenu && <ContextMenu {...ctxMenu} onClose={() => setCtxMenu(null)} />}

      {modal?.type === 'renameProfile' && (
        <RenameModal
          title="تغییر نام کانفیگ"
          initialValue={modal.profile.name}
          onClose={() => setModal(null)}
          onSubmit={(name) => onRenameProfile(modal.profile.id, name)}
        />
      )}
      {modal?.type === 'editProfile' && (
        <EditProfileModal
          profile={modal.profile}
          onClose={() => setModal(null)}
          onSubmit={(link) => onEditProfile(modal.profile.id, link)}
        />
      )}
      {modal?.type === 'renameSub' && (
        <RenameModal
          title="تغییر نام ساب‌اسکریپشن"
          initialValue={modal.sub.name}
          onClose={() => setModal(null)}
          onSubmit={(name) => onUpdateSubscription(modal.sub.id, { name })}
        />
      )}
      {modal?.type === 'editSub' && (
        <EditSubscriptionModal
          sub={modal.sub}
          onClose={() => setModal(null)}
          onSubmit={(patch) => onUpdateSubscription(modal.sub.id, patch)}
        />
      )}
      {modal?.type === 'details' && (
        <SubscriptionDetailsModal sub={modal.sub} onClose={() => setModal(null)} onToast={onToast} />
      )}
      {modal?.type === 'qr' && (
        <QrModal
          title={modal.title}
          subtitle={modal.subtitle}
          value={modal.value}
          onClose={() => setModal(null)}
          onToast={onToast}
        />
      )}

      {testModal && (
        <SubTestModal
          sub={testModal.sub}
          profiles={profiles}
          mode={testModal.mode}
          autoConnectBest={testModal.autoConnectBest}
          activeProfileId={activeProfileId}
          connectionState={connectionState}
          onConnect={onConnectTo}
          onClose={() => setTestModal(null)}
          onToast={onToast}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title={confirmDelete.type === 'subscription' ? 'حذف ساب‌اسکریپشن' : 'حذف کانفیگ'}
          message={
            `آیا از حذف ${confirmDelete.label ? `"${confirmDelete.label}"` : 'این مورد'} مطمئن هستید؟ ` +
            'این عملیات غیرقابل بازگشت است.'
          }
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => {
            if (confirmDelete.type === 'subscription') onDeleteSubscription(confirmDelete.id);
            else onDelete(confirmDelete.id);
          }}
        />
      )}
    </div>
  );
}

// Memoized for the same reason ServerCard is, one level up: App re-renders on
// every 1s traffic tick, and without this the whole sidebar body -- toolbar,
// every group header, every usage bar -- was rebuilt and reconciled once a
// second for a number rendered in the footer. Every function prop it takes is
// already useCallback'd in App, and the `initial*` props come from a ref, so
// the comparison actually holds.
export default React.memo(ServerList);

function useMemoGroups(filtered, subscriptions, pinnedSubIds = []) {
  return useMemo(() => {
    const bySub = new Map();
    const noGroup = [];
    // Groups are rendered by walking `subscriptions`, so a profile tagged with
    // a subId that no longer exists (restored backup, data file from an older
    // build) would land in a group that never renders -- invisible in the list
    // while still counted everywhere else. Treat those as local configs.
    const knownSubIds = new Set(subscriptions.map((s) => s.id));
    for (const p of filtered) {
      if (p.subId && knownSubIds.has(p.subId)) {
        if (!bySub.has(p.subId)) bySub.set(p.subId, []);
        bySub.get(p.subId).push(p);
      } else {
        noGroup.push(p);
      }
    }
    const pinnedSet = new Set(pinnedSubIds);
    const orderedSubs = [
      ...subscriptions.filter((s) => pinnedSet.has(s.id)),
      ...subscriptions.filter((s) => !pinnedSet.has(s.id)),
    ];
    const groups = [];
    for (const sub of orderedSubs) {
      const items = bySub.get(sub.id) || [];
      if (items.length) groups.push({ key: sub.id, sub, items, stats: groupStats(items) });
    }
    if (noGroup.length) groups.push({ key: 'none', sub: null, local: true, items: noGroup, stats: groupStats(noGroup) });
    return groups;
  }, [filtered, subscriptions, pinnedSubIds]);
}
