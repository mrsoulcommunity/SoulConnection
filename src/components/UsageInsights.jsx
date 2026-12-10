import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { formatBytes } from '../utils/format.js';

// ---- Where the week went ----
//
// The app measured every one of these numbers while each tunnel was up and
// then threw all of them away when it came down. This screen is what they add
// up to: seven days of data and connected time, which servers earned it, and
// the last forty sessions with why each one ended.
//
// It computes almost nothing. The summary arrives from the main process, out
// of lib/sessionLog.cjs, which is the tested implementation of "what a week
// adds up to" -- a second copy of that arithmetic here would be a second
// answer, and the screen whose entire job is reporting totals is the worst
// possible place to keep one. What IS here is presentation: bar heights,
// Persian dates, durations.

// The Persian calendar, from the platform. `fa-IR` selects the Persian
// (Jalali) calendar, which is what a Persian-speaking user
// reads a date as -- writing out month names by hand would be a lookup table
// that is wrong for a third of the year. `nu-latn` keeps the digits the same
// as every other number on screen.
const weekdayFmt = new Intl.DateTimeFormat('fa-IR-u-nu-latn', { weekday: 'narrow' });
const dayFmt = new Intl.DateTimeFormat('fa-IR-u-nu-latn', { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('fa-IR-u-nu-latn', { hour: '2-digit', minute: '2-digit' });

const REASON_TEXT = {
  user: 'قطع توسط کاربر',
  drop: 'افت تانل',
  failover: 'جابه‌جایی خودکار',
  switch: 'تعویض سرور',
  quit: 'بستن برنامه',
  unknown: 'نامشخص',
};

// Durations here are hours-and-minutes, never a clock: "۲ ساعت و ۱۴ دقیقه" is
// what a week of connection time means, and 02:14:33 is a stopwatch reading.
// Anything under a minute says so rather than rounding to zero.
function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} ثانیه`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} دقیقه`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ساعت و ${rest} دقیقه` : `${hours} ساعت`;
}

// `mono` is not decoration: it sets `direction: ltr` and tabular numerals,
// which is right for "21.3 GB" and wrong for "۲۸ ساعت و ۴۱ دقیقه" -- a Persian
// phrase laid out left-to-right reads with its words in the wrong order. So
// the tiles whose value is a sentence ask for it and the tiles whose value is
// a number get it.
function Tile({ icon, label, value, sub, mono = false }) {
  return (
    <div className="ui-tile">
      <span className="ui-tile-label">
        <Icon name={icon} size={13} />
        {label}
      </span>
      <strong className="ui-tile-value">
        {mono ? <bdi className="mono" dir="ltr">{value}</bdi> : value}
      </strong>
      {sub && (
        <span className="ui-tile-sub">
          <bdi className="mono" dir="ltr">{sub}</bdi>
        </span>
      )}
    </div>
  );
}

export default function UsageInsights({ active = true, connectionState, onUpdateSettings, onToast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    try {
      const snapshot = await window.soul.historyGet();
      setData(snapshot);
      setError(null);
    } catch (err) {
      setError(err.message || 'خواندن تاریخچه ممکن نشد');
    }
  }, []);

  // Re-read whenever the tab is shown or connection state moves while visible,
  // because a session is written at the moment a tunnel ends -- which IS a
  // state change. Without this the screen would keep showing a week that
  // stopped at whenever it was opened.
  useEffect(() => {
    if (active) load();
  }, [active, load, connectionState]);

  const handleClear = useCallback(async () => {
    try {
      setData(await window.soul.historyClear());
      setConfirmClear(false);
      onToast('تاریخچه پاک شد');
    } catch (err) {
      onToast(err.message || 'پاک‌کردن تاریخچه ممکن نشد', 'error');
    }
  }, [onToast]);

  const summary = data?.summary;
  // The tallest column sets the scale; an empty week has no scale and draws no
  // bars at all rather than seven full-height ones from dividing by zero.
  const peak = useMemo(
    () => (summary ? summary.days.reduce((a, d) => (d.bytes > a ? d.bytes : a), 0) : 0),
    [summary]
  );
  const topShare = summary?.topServers?.[0]?.bytes || 0;

  if (error) {
    return (
      <section className="settings-card">
        <p className="ui-empty">{error}</p>
      </section>
    );
  }
  if (!summary) {
    return (
      <section className="settings-card">
        <p className="ui-empty">در حال خواندن تاریخچه…</p>
      </section>
    );
  }

  const recordingOff = !data.enabled;

  return (
    <div className="ui">
      {recordingOff && (
        <section className="settings-card ui-off" role="status">
          <Icon name="info" size={16} />
          <div className="ui-off-text">
            <strong>ثبت تاریخچه خاموش است.</strong>
            <span>نشست‌های جدید ذخیره نمی‌شوند. این گزارش تا وقتی دوباره روشنش کنی خالی می‌ماند.</span>
          </div>
          <button
            className="btn"
            onClick={() => onUpdateSettings({ sessionHistoryEnabled: true })}
          >
            روشن کردن
          </button>
        </section>
      )}

      <section className="settings-card">
        <header className="settings-card-head">
          <span className="settings-card-icon"><Icon name="history" size={16} /></span>
          <div className="settings-card-heading">
            <h2 className="settings-section-title">هفت روز گذشته</h2>
            <p className="settings-card-desc">
              مصرف و زمان اتصال، روز به روز. هر نشست کامل به روزی که در آن شروع شده حساب می‌شود.
            </p>
          </div>
        </header>

        <div className="ui-tiles">
          <Tile icon="database" label="مصرف هفته" value={formatBytes(summary.bytes)} mono />
          <Tile icon="history" label="زمان اتصال" value={formatDuration(summary.ms)} />
          <Tile icon="activity" label="تعداد نشست" value={summary.count} mono />
          <Tile
            icon="signal"
            label="شلوغ‌ترین روز"
            value={summary.busiest ? dayFmt.format(summary.busiest.at) : '—'}
            sub={summary.busiest ? formatBytes(summary.busiest.bytes) : undefined}
          />
        </div>

        {/* A fixed seven columns, always: a quiet day is an empty column, not
            a missing one, or the chart changes width with the data and two
            weeks cannot be compared by eye. */}
        <div className="ui-chart" role="img" aria-label={`مصرف روزانه‌ی هفت روز گذشته، مجموع ${formatBytes(summary.bytes)}`}>
          {summary.days.map((day) => {
            const height = peak > 0 ? Math.max(2, Math.round((day.bytes / peak) * 100)) : 0;
            const today = day.at === summary.days[summary.days.length - 1].at;
            return (
              <div className={`ui-col ${today ? 'today' : ''}`} key={day.at}>
                <span className="ui-col-value mono">
                  {day.bytes ? formatBytes(day.bytes, day.bytes >= 1024 ** 3 ? 1 : 0) : ''}
                </span>
                <div className="ui-col-track">
                  <div
                    className="ui-col-bar"
                    style={{ height: `${height}%` }}
                    title={`${dayFmt.format(day.at)} — ${formatBytes(day.bytes)} در ${day.count} نشست`}
                  />
                </div>
                <span className="ui-col-day">{today ? 'امروز' : weekdayFmt.format(day.at)}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="settings-card">
        <header className="settings-card-head">
          <span className="settings-card-icon"><Icon name="target" size={16} /></span>
          <div className="settings-card-heading">
            <h2 className="settings-section-title">پرمصرف‌ترین سرورها</h2>
            <p className="settings-card-desc">
              در هفت روز گذشته، به ترتیب حجم داده‌ای که از هرکدام رد شده.
            </p>
          </div>
        </header>
        {summary.topServers.length ? (
          <ul className="ui-top">
            {summary.topServers.map((server) => (
              <li className="ui-top-row" key={server.profileId || server.name}>
                <span className="ui-top-name" title={server.name}>{server.name}</span>
                <span className="ui-top-track" aria-hidden="true">
                  <span
                    className="ui-top-fill"
                    style={{ width: topShare > 0 ? `${Math.max(3, (server.bytes / topShare) * 100)}%` : '0%' }}
                  />
                </span>
                <span className="ui-top-bytes mono">{formatBytes(server.bytes)}</span>
                <span className="ui-top-meta">{server.count} نشست · {formatDuration(server.ms)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-empty">این هفته هنوز به هیچ سروری وصل نشده‌ای.</p>
        )}
      </section>

      <section className="settings-card">
        <header className="settings-card-head">
          <span className="settings-card-icon"><Icon name="filter" size={16} /></span>
          <div className="settings-card-heading">
            <h2 className="settings-section-title">نشست‌های اخیر</h2>
            <p className="settings-card-desc">
              {summary.stored
              ? `${summary.stored} نشست ذخیره شده — مجموع ${formatBytes(summary.allTimeBytes)} از ابتدا.`
              : 'هنوز نشستی ثبت نشده است.'}
            </p>
          </div>
        </header>

        {data.sessions.length ? (
          <ul className="ui-sessions">
            {data.sessions.map((s) => (
              <li className="ui-session" key={`${s.startedAt}-${s.profileId || s.name}`}>
                <span className={`ui-session-dot ${s.reason}`} aria-hidden="true" />
                <span className="ui-session-name" title={s.name}>{s.name}</span>
                <span className="ui-session-when">
                  {dayFmt.format(s.startedAt)}
                  <span className="ui-session-time mono">{timeFmt.format(s.startedAt)}</span>
                </span>
                <span className="ui-session-dur">{formatDuration(s.endedAt - s.startedAt)}</span>
                <span className="ui-session-bytes mono">{formatBytes(s.uplink + s.downlink)}</span>
                <span className="ui-session-reason">{REASON_TEXT[s.reason] || REASON_TEXT.unknown}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-empty">
            {recordingOff
              ? 'ثبت تاریخچه خاموش است.'
              : 'به‌محض اینکه یک اتصال را ببندی، اینجا ثبت می‌شود.'}
          </p>
        )}

        {summary.stored > 0 && (
          <footer className="ui-foot">
            {confirmClear ? (
              <>
                <span className="ui-foot-warn">همه‌ی {summary.stored} نشست پاک شود؟ برگشت‌پذیر نیست.</span>
                <button className="btn danger" onClick={handleClear}>پاک کن</button>
                <button className="btn" onClick={() => setConfirmClear(false)}>انصراف</button>
              </>
            ) : (
              <button className="btn" onClick={() => setConfirmClear(true)}>
                <Icon name="trash" size={14} />
                پاک‌کردن تاریخچه
              </button>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}
