import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { formatSpeed } from '../../utils/format.js';
import { healthScore, extractMetrics, priorityByKey, recommend } from '../../utils/score.js';
import { countryOf } from '../../utils/geo.js';
import * as engine from '../../finder/testEngine.js';
import { PHASE_SHORT, fmtEta, fmtMs, msTone } from './finderShared.js';
import { ScoreBadge } from './FinderWidgets.jsx';

const MODE_TITLES = { ping: 'پینگ شبکه', real: 'پینگ واقعی', speed: 'تست سرعت' };

// Minimal live & completion view shared by ServerFinder and SubTestModal.
// Shows progress, currently running servers (only while running), top ranked
// servers, and an optional collapsed log drawer.
export default function TestDashboard({
  t, profiles, priority, activeProfileId, connectionState, onBack, onConnect, onRetest,
}) {
  const [logOpen, setLogOpen] = useState(false);
  const logRef = useRef(null);
  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const batchProfiles = useMemo(
    () => t.batchIds.map((id) => profileById[id]).filter(Boolean),
    [t.batchIds, profileById]
  );

  // 1s ticker so ETA / elapsed stay live while a batch runs.
  const [, tick] = useState(0);
  useEffect(() => {
    if (t.status === 'idle') return undefined;
    const timer = setInterval(() => tick((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [t.status]);

  useEffect(() => {
    if (logOpen && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [t.logs.length, logOpen]);

  const running = t.status !== 'idle';
  const percent = t.total ? Math.round((t.done / t.total) * 100) : 0;
  const eta = engine.etaMs();
  const okCount = Math.max(0, t.done - t.failed - t.skipped);
  const remaining = Math.max(t.total - t.done, 0);

  const resultsRef = useRef(t.results);
  resultsRef.current = t.results;

  // Ranked and best only change when a server finishes testing (`t.done`) or
  // the batch settles (`t.status`/`t.lastBatch`), not on every 16ms live sample
  // or speed tick.
  const ranked = useMemo(() => {
    const results = resultsRef.current;
    return batchProfiles
      .map((p) => {
        const r = results[p.id];
        return { p, r, m: extractMetrics(r), score: healthScore(r, priority) };
      })
      .filter((x) => x.r?.status === 'ok' && x.score != null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }, [batchProfiles, t.done, t.status, priority]);

  const best = useMemo(
    () => (t.lastBatch && !running ? recommend(batchProfiles, resultsRef.current, priority) : null),
    [t.lastBatch, running, batchProfiles, t.done, priority]
  );

  const batch = t.lastBatch;
  const allFailed = batch && batch.ok === 0 && !batch.cancelled;
  const doneTone = batch?.cancelled ? 'cancel' : allFailed ? 'fail' : 'ok';
  const doneTitle = batch?.cancelled
    ? 'تست لغو شد'
    : allFailed
      ? 'هیچ سروری پاسخ نداد'
      : batch?.fail > 0
        ? 'تست کامل شد (با چند خطا)'
        : 'تست با موفقیت کامل شد';

  const bestLive = best && best.profile.id === activeProfileId && connectionState === 'connected';

  return (
    <div className="sd" role="region" aria-label="نتایج و وضعیت تست">
      <header className="sd-head">
        <span className={`sd-dot ${running ? (t.status === 'paused' ? 'paused' : 'live') : doneTone}`} aria-hidden="true" />
        <div className="sd-title">
          <h2>{running ? `در حال ${MODE_TITLES[t.mode]}` : `نتیجه‌ی ${MODE_TITLES[batch?.mode || t.mode]}`}</h2>
          <p>
            {running
              ? (t.status === 'paused' ? 'متوقف‌شده' : t.status === 'stopping' ? 'در حال لغو…' : `${t.currentIds.length} تست هم‌زمان`)
              : `اولویت: ${priorityByKey(priority).label}`}
          </p>
        </div>

        <div className="sd-controls">
          {running && (
            <>
              {t.status === 'paused' ? (
                <button type="button" className="icon-btn" onClick={engine.resume} title="ادامه (Space)" aria-label="ادامه">
                  <Icon name="play" size={13} />
                </button>
              ) : (
                <button type="button" className="icon-btn" onClick={engine.pause} title="توقف موقت (Space)" aria-label="توقف موقت">
                  <Icon name="pause" size={13} />
                </button>
              )}
              <button type="button" className="icon-btn" onClick={engine.cancelAll} title="لغو همه" aria-label="لغو همه">
                <Icon name="stop" size={12} />
              </button>
            </>
          )}
          <button type="button" className="icon-btn ghost" onClick={onBack} title="بازگشت به فهرست (Esc)" aria-label="بازگشت به فهرست">
            <Icon name="close" size={15} />
          </button>
        </div>
      </header>

      <div className="sd-scroll">
        {running ? (
          <section className="sd-progress-card">
            <div className="sd-progress-top">
              <span className="sd-pct mono">{percent}٪</span>
              <span className="sd-progress-meta">
                <span className="mono">{t.done}/{t.total}</span>
                <span className="tone-good">{okCount} موفق</span>
                {t.failed > 0 && <span className="tone-bad">{t.failed} ناموفق</span>}
                <span>{remaining} در صف</span>
                <span>{t.status === 'paused' ? 'متوقف' : eta != null ? fmtEta(eta) : '…'}</span>
              </span>
            </div>
            <div className="sd-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="sd-fill" style={{ transform: `scaleX(${percent / 100})` }} />
            </div>
            {t.activeSpeed && (
              <div className="sd-speed-line">
                <span>{profileById[t.activeSpeed.profileId]?.name || ''}</span>
                <span className="mono tone-good">
                  {t.activeSpeed.dir === 'down' ? '↓' : '↑'} {formatSpeed(t.activeSpeed.bps)}
                </span>
              </div>
            )}
          </section>
        ) : batch && (
          <section className={`sd-done ${doneTone}`}>
            <div className="sd-done-main">
              <span className="sd-done-icon">
                <Icon name={doneTone === 'ok' ? 'check' : 'info'} size={16} />
              </span>
              <div className="sd-done-text">
                <strong>{doneTitle}</strong>
                <span>
                  {batch.ok} موفق · {batch.fail} ناموفق
                  {batch.skipped ? ` · ${batch.skipped} ردشده` : ''}
                  {` · ${Math.max(1, Math.round(batch.durationMs / 1000))} ثانیه`}
                </span>
              </div>
            </div>
            <div className="sd-done-actions">
              {best && (
                <button
                  type="button"
                  className="btn primary mini"
                  disabled={bestLive}
                  onClick={() => onConnect(best.profile.id)}
                >
                  <Icon name="bolt" size={12} />
                  {bestLive ? 'متصل به بهترین' : `اتصال به ${best.profile.name || best.profile.address}`}
                </button>
              )}
              <button type="button" className="btn mini" onClick={onRetest}>
                <Icon name="refresh" size={12} /> تست دوباره
              </button>
              <button type="button" className="btn mini" onClick={onBack}>فهرست</button>
            </div>
          </section>
        )}

        <div className={`sd-grid ${running ? '' : 'single'}`}>
          {running && (
            <section className="sd-card">
              <header className="sd-card-head">
                <h3>در حال اجرا</h3>
                <span className="mono">{t.currentIds.length}</span>
              </header>
              {t.currentIds.length === 0 ? (
                <p className="sd-empty">{t.status === 'paused' ? 'متوقف — ادامه را بزن' : 'در انتظار صف…'}</p>
              ) : (
                <div className="sd-list">
                  {t.currentIds.map((id) => {
                    const p = profileById[id];
                    const r = t.results[id];
                    const last = r?.liveSamples?.length ? r.liveSamples[r.liveSamples.length - 1] : null;
                    return (
                      <div key={id} className="sd-row">
                        <span className="spin" aria-hidden="true" />
                        <span className="sd-row-name"><bdi dir="auto">{p?.name || id}</bdi></span>
                        <span className="sd-row-phase">
                          {r?.phase ? PHASE_SHORT[r.phase] || 'در حال تست…' : 'شروع…'}
                        </span>
                        {last != null && last > 0 && <span className="sd-row-ms mono">{last}ms</span>}
                        <button
                          type="button"
                          className="sd-skip"
                          onClick={() => engine.skipOne(id)}
                          title="رد کردن این سرور"
                          aria-label="رد کردن"
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          <section className="sd-card">
            <header className="sd-card-head">
              <h3>برترین سرورها</h3>
              {ranked.length > 0 && <span className="mono">{ranked.length}</span>}
            </header>
            {ranked.length === 0 ? (
              <p className="sd-empty">{running ? 'در انتظار اولین نتیجه…' : 'سروری با پاسخ موفق ثبت نشد.'}</p>
            ) : (
              <div className="sd-list">
                {ranked.map((x, i) => {
                  const geo = countryOf(x.p);
                  const live = x.p.id === activeProfileId && connectionState === 'connected';
                  return (
                    <div key={x.p.id} className={`sd-row ${i === 0 ? 'top' : ''}`}>
                      <span className={`sd-rank mono ${i === 0 ? 'gold' : ''}`}>{i + 1}</span>
                      <span className="sd-flag">
                        {geo?.iso ? <span className="country-badge mono">{geo.iso}</span> : <Icon name="globe" size={12} />}
                      </span>
                      <span className="sd-row-name"><bdi dir="auto">{x.p.name || x.p.address}</bdi></span>
                      <span className={`sd-row-ms mono tone-${msTone(x.m.latency)}`}>{fmtMs(x.m.latency)}</span>
                      <ScoreBadge score={x.score} />
                      <button
                        type="button"
                        className="sd-connect"
                        disabled={live}
                        onClick={() => onConnect(x.p.id)}
                      >
                        {live ? 'متصل' : 'اتصال'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <div className="sd-log-wrap">
          <button
            type="button"
            className="sd-log-toggle"
            aria-expanded={logOpen}
            onClick={() => setLogOpen((v) => !v)}
          >
            <Icon name="chevron" size={12} className={logOpen ? 'flip' : ''} />
            <span>گزارش زنده</span>
            <span className="mono">{t.logs.length}</span>
          </button>
          {logOpen && (
            <div className="sd-log" ref={logRef}>
              {t.logs.slice(-50).map((l, i) => (
                <div key={`${l.t}-${i}`} className={`feed-line tone-${l.tone}`}>
                  <span className="feed-dot" aria-hidden="true" />
                  <span className="feed-msg"><bdi dir="auto">{l.msg}</bdi></span>
                  <span className="feed-t mono">
                    {new Date(l.t).toLocaleTimeString('fa-IR-u-nu-latn', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
