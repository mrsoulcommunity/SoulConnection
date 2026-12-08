import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import Icon from './Icon.jsx';
import { countryNameFa } from '../utils/geo.js';
import { qualityForMs } from '../utils/ping.js';
import * as telemetry from '../telemetryStore.js';

// ---- Tunnel Status ----
//
// The one thing a VPN client has to be able to prove: that traffic is leaving
// somewhere else now. Everything shown here is measured from OUTSIDE, through
// the live tunnel (main asks an internet echo service via xray's own inbound),
// so the address is the one the user is genuinely browsing with -- not the
// server address from the config, not anything read out of a panel or an
// inbound/outbound definition.
//
// Two modes, because this panel serves two different moments:
//
//   compact   a single quiet strip: state, address, quality. What you want
//             99% of the time, and it gives the connect hero back its room.
//   expanded  the full readout -- location, ISP, latency, system proxy,
//             provenance -- for when the user is actually investigating.
//
// The choice is persisted with the rest of the UI session, and the two modes
// share one container so the arrow animates a real height change rather than
// swapping one box for another.
//
// Owns its own IPC subscription rather than taking state from App: nothing else
// in the tree needs it. Latency comes from telemetryStore.js for the same
// reason -- it moves once a second, and routing that through App would re-render
// the whole app to redraw four quality bars.

// Its own key, deliberately not part of the "Restore Previous Session" blob:
// this is a direct UI affordance the user operates with a visible control, and
// it would be baffling for it to reset because an unrelated setting is off.
const EXPANDED_KEY = 'soul.tunnelPanel.expanded';

function loadExpanded() {
  try {
    return localStorage.getItem(EXPANDED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveExpanded(v) {
  try {
    localStorage.setItem(EXPANDED_KEY, v ? '1' : '0');
  } catch { /* private mode -- the preference just won't survive a restart */ }
}

const PHASE_LABEL = {
  probing: 'در حال شناسایی…',
  refreshing: 'در حال بررسی…',
  ok: 'تونل فعال',
  error: 'تأیید نشد',
};

function ago(at, now) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 5) return 'هم‌اکنون';
  if (s < 60) return `${s} ثانیه پیش`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} دقیقه پیش` : `${Math.round(m / 60)} ساعت پیش`;
}

function locationOf(status) {
  const code = status.countryCode ? String(status.countryCode).toUpperCase() : null;
  const country = countryNameFa(status.countryCode) || status.country || status.countryCode;
  if (!country && !status.city) return null;
  return { code, city: status.city || null, country: country || null };
}

function QualityBars({ bars, tone }) {
  return (
    <span className={`tq-bars tone-${tone}`} aria-hidden="true">
      {[1, 2, 3, 4].map((i) => <i key={i} className={i <= bars ? 'on' : ''} />)}
    </span>
  );
}

// A labelled cell. Labels stay put, values are free to be long (an ISP name can
// run on) and simply ellipsize.
function Field({ label, children, wide, mono, title, onClick, className = '' }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <div className={`tunnel-field ${wide ? 'wide' : ''} ${className}`}>
      <span className="tunnel-field-label">{label}</span>
      <Tag
        className={`tunnel-field-value ${mono ? 'mono' : ''} ${onClick ? 'copyable' : ''}`}
        title={title}
        onClick={onClick}
        type={onClick ? 'button' : undefined}
      >
        {children}
      </Tag>
    </div>
  );
}

function TunnelStatus({ connectionState, connectionMode, activeProfile, systemProxy, onToast }) {
  // The quality bars are the only thing here that moves on the telemetry tick,
  // so it is subscribed to directly instead of arriving as a prop -- App no
  // longer re-renders for it at all. See telemetryStore.js.
  const { latencyMs } = useSyncExternalStore(telemetry.subscribe, telemetry.getSnapshot);
  const [status, setStatus] = useState({ phase: 'idle' });
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  // Defaults to compact: the panel should earn its space, not claim it.
  const [expanded, setExpanded] = useState(loadExpanded);

  useEffect(() => {
    let alive = true;
    window.soul.tunnelGet?.().then((s) => { if (alive && s) setStatus(s); }).catch(() => {});
    const off = window.soul.onTunnelStatus?.((s) => setStatus(s));
    return () => { alive = false; if (off) off(); };
  }, []);

  // The panel used to unmount on disconnect, which reset this state for free.
  // Now that it only collapses, drop the reading explicitly -- otherwise the
  // next connect would show the PREVIOUS tunnel's address for the moment
  // between the panel opening and the first fresh probe landing.
  useEffect(() => {
    if (connectionState === 'disconnected') setStatus({ phase: 'idle' });
  }, [connectionState]);

  const toggleExpanded = useCallback(() => {
    setExpanded((v) => {
      saveExpanded(!v);
      return !v;
    });
  }, []);

  // Drives the "checked N seconds ago" readout. Only ticks while a tunnel is
  // up, something has been measured, and the panel is actually showing it.
  const connected = connectionState === 'connected';
  useEffect(() => {
    if (!connected || !status.checkedAt || !expanded) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [connected, status.checkedAt, expanded]);

  const handleRefresh = useCallback(async (e) => {
    e?.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const s = await window.soul.tunnelRefresh?.();
      if (s) setStatus(s);
    } catch (err) {
      onToast?.(err.message || 'بررسی IP ناموفق بود', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, onToast]);

  const copyIp = useCallback((e) => {
    e?.stopPropagation();
    if (!status.ip) return;
    navigator.clipboard?.writeText(status.ip)
      .then(() => onToast?.('IP عمومی کپی شد'))
      .catch(() => onToast?.('کپی ناموفق بود', 'error'));
  }, [status.ip, onToast]);

  // Not unmounted while there's no tunnel, only collapsed. Mounting and
  // unmounting a ~58px block that sits under a `flex: 1` stage made the connect
  // ring jump by half that on every connect and every disconnect. Kept in the
  // tree, its height is a transition instead of a reflow, and the hero stays
  // put. Hooks all run above this line, so nothing about their order changes.
  const shown = connectionState === 'connected' || connectionState === 'connecting';

  const connecting = connectionState === 'connecting';
  const phase = connecting ? 'probing' : status.phase;
  const working = phase === 'probing' || phase === 'refreshing' || busy;
  const hasIp = !!status.ip && phase !== 'idle';
  const location = hasIp ? locationOf(status) : null;
  const quality = qualityForMs(typeof latencyMs === 'number' ? latencyMs : null);
  // Only claim the address changed when there is a genuine before-and-after:
  // the baseline is sampled while disconnected, so it may legitimately be
  // unknown (first run, offline at launch) -- in which case we say nothing.
  const changed = hasIp && status.baselineIp ? status.baselineIp !== status.ip : null;
  const sp = systemProxy || {};

  const stateLabel = connecting ? 'در حال برقراری تونل…' : PHASE_LABEL[phase] || '—';

  return (
    // The slot is what collapses; the panel inside it is just the card. The
    // height is animated as a grid row (0fr <-> 1fr) rather than a max-height,
    // because max-height has to be capped at a guess and the panel's real
    // height is nowhere near that cap -- the reveal raced through the first
    // 50px in a fortieth of the duration and still read as a snap.
    <div className={`tunnel-slot ${shown ? '' : 'hidden'}`} aria-hidden={!shown} inert={!shown ? '' : undefined}>
      <div className="tunnel-slot-inner">
        <section className={`tunnel-panel ${phase} ${expanded ? 'expanded' : 'compact'}`}>
      {/* The header IS the compact bar. In compact mode it carries the whole
          summary; expanded, it becomes the title row and the detail unfolds
          beneath it. One element, one height transition, no swap. */}
      <header className="tunnel-head">
        <span className="tunnel-title">
          <span className={`tunnel-pulse ${working ? 'working' : phase}`} aria-hidden="true" />
          <span className="tunnel-title-text">وضعیت تونل</span>
        </span>

        {expanded ? (
          <>
            <span className={`tunnel-chip ${phase}`}>{stateLabel}</span>
            {changed === true && (
              <span className="tunnel-chip verdict ok" title={`IP واقعی شما (${status.baselineIp}) دیگر دیده نمی‌شود`}>
                <Icon name="shield" size={11} />
                IP شما تغییر کرد
              </span>
            )}
            {changed === false && (
              <span className="tunnel-chip verdict warn" title="آدرس خروجی تونل با IP واقعی این دستگاه یکی است — ترافیک احتمالاً از تونل عبور نمی‌کند">
                <Icon name="info" size={11} />
                IP تغییر نکرده
              </span>
            )}
          </>
        ) : (
          // Compact summary: state, address, quality. Nothing else earns a place
          // on a single line.
          <div className="tunnel-summary">
            <span className={`tunnel-chip ${phase} slim`}>{stateLabel}</span>
            {hasIp ? (
              <button aria-label={`کپی نشانی ${status.ip}`} className="tunnel-summary-ip mono" onClick={copyIp} title="برای کپی کلیک کن" type="button">
                {location?.code && <span className="country-badge mono">{location.code}</span>}
                <span className="tunnel-ip">{status.ip}</span>
              </button>
            ) : (
              <span className="tunnel-skeleton inline" aria-label="در حال دریافت" />
            )}
            <span className={`tunnel-summary-q tone-${quality.tone}`} title={`تأخیر تونل${typeof latencyMs === 'number' && latencyMs >= 0 ? `: ${latencyMs}ms` : ''}`}>
              <QualityBars bars={quality.bars} tone={quality.tone} />
              <span className="tq-label">{quality.label}</span>
            </span>
            {sp.active && (
              <span className="tunnel-summary-sp" title={`پروکسی سیستم فعال است — ویندوز از ${sp.host}:${sp.port} استفاده می‌کند`}>
                <Icon name="shield" size={11} />
                پروکسی سیستم
              </span>
            )}
          </div>
        )}

        <button
          aria-label="بررسی دوباره"
          className="tunnel-refresh"
          onClick={handleRefresh}
          disabled={working || !connected}
          title="بررسی دوباره"
        >
          {working ? <span className="icon-spinner" aria-hidden="true" /> : <Icon name="refresh" size={13} />}
        </button>

        <button
          aria-label={expanded ? 'جمع‌کردن' : 'نمایش جزئیات کامل'}
          className="tunnel-toggle"
          onClick={toggleExpanded}
          title={expanded ? 'جمع‌کردن' : 'نمایش جزئیات کامل'}
          aria-expanded={expanded}
          type="button"
        >
          <span className={`tunnel-chev ${expanded ? 'up' : ''}`}>
            <Icon name="chevron" size={13} />
          </span>
        </button>
      </header>

      {/* Kept mounted and collapsed to a zero-height grid row, so the reveal
          animates the content's real height in both directions; aria-hidden +
          inert keep the collapsed content out of the tab order and off screen
          readers. The inner wrapper is required, not decorative: the 1fr <-> 0fr
          collapse only works with a single grid item, and it is what owns the
          clipping while the row shrinks. */}
      <div className="tunnel-body" aria-hidden={!expanded} inert={!expanded ? '' : undefined}>
        <div className="tunnel-body-inner">
        {phase === 'error' && !hasIp ? (
          <div className="tunnel-error">
            <Icon name="info" size={13} />
            <span>{status.message || 'آدرس خروجی تونل قابل تشخیص نبود'}</span>
          </div>
        ) : (
          <div className="tunnel-grid">
            <Field
              label="IP عمومی شما"
              wide
              mono
              title={hasIp ? 'برای کپی کلیک کن' : undefined}
              onClick={hasIp ? copyIp : undefined}
            >
              {hasIp ? (
                <>
                  <span className="tunnel-ip">{status.ip}</span>
                  <Icon name="copy" size={12} className="tunnel-copy-glyph" />
                </>
              ) : (
                <span className="tunnel-skeleton" aria-label="در حال دریافت" />
              )}
            </Field>

            <Field label="موقعیت خروجی">
              {location ? (
                <>
                  {location.code && <span className="country-badge mono">{location.code}</span>}
                  <span className="tunnel-ellipsis tunnel-location">
                    {location.country}
                    {location.country && location.city && ' · '}
                    {location.city && <bdi dir="ltr">{location.city}</bdi>}
                  </span>
                </>
              ) : hasIp ? '—' : <span className="tunnel-skeleton" />}
            </Field>

            <Field label="سرویس‌دهنده">
              {hasIp
                ? <span className="tunnel-ellipsis" title={status.isp || undefined}>{status.isp || '—'}</span>
                : <span className="tunnel-skeleton" />}
            </Field>

            <Field label="کیفیت اتصال" className="quality">
              <QualityBars bars={quality.bars} tone={quality.tone} />
              <span className={`tq-text tone-${quality.tone}`}>{quality.label}</span>
              {typeof latencyMs === 'number' && latencyMs >= 0 && (
                <>
                  <span className="tq-sep" aria-hidden="true">·</span>
                  <span className="tq-ms mono">{latencyMs}ms</span>
                </>
              )}
            </Field>

            {/* Verified against the Windows registry by the main process, so
                this agrees with Settings by construction rather than by two
                places happening to track the same flag. */}
            <Field label="پروکسی سیستم">
              <span className={`tunnel-ellipsis ${sp.active || connectionMode === 'tun' ? 'tone-good' : sp.pending ? 'tone-mid' : ''}`}>
                {connectionMode === 'tun'
                  ? 'تانل کامل (TUN)'
                  : sp.active
                    ? `فعال · ${sp.port}`
                    : sp.pending
                      ? 'در انتظار اعمال'
                      : sp.foreign
                        ? 'پروکسی دیگری فعال است'
                        : 'خاموش (فقط محلی)'}
              </span>
            </Field>

            <Field label="سرور" className="server">
              <span className="tunnel-ellipsis" title={activeProfile ? `${activeProfile.address}:${activeProfile.port}` : undefined}>
                {activeProfile ? (activeProfile.name || activeProfile.address) : '—'}
              </span>
            </Field>
          </div>
        )}

        <footer className="tunnel-foot">
          <span>
            {status.checkedAt ? `آخرین بررسی: ${ago(status.checkedAt, now)}` : 'در حال اولین بررسی…'}
            {status.source && ` · از ${status.source}`}
          </span>
          {status.matchesServer && activeProfile && (
            <span className="tunnel-note" title="این سرور مستقیم از آدرس خودش به اینترنت خارج می‌شود (بدون CDN یا واسط)">
              خروج مستقیم از خود سرور
            </span>
          )}
          {phase === 'error' && hasIp && (
            <span className="tunnel-note warn">آخرین بررسی ناموفق بود — مقدار بالا از بررسی قبلی است</span>
          )}
        </footer>
        </div>
      </div>
        </section>
      </div>
    </div>
  );
}

// App re-renders whenever anything in the app changes -- a search keystroke in
// the sidebar, a ping landing, a settings toggle. None of that moves this
// panel, and rebuilding a card with a live height transition on it is exactly
// how a collapse comes to stutter. Every prop it takes is either a plain value
// or already useCallback'd in App.
export default React.memo(TunnelStatus);
