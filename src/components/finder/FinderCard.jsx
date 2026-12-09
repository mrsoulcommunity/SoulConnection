import React from 'react';
import Icon from '../Icon.jsx';
import { formatSpeed } from '../../utils/format.js';
import { countryOf } from '../../utils/geo.js';
import { healthScore, extractMetrics, qualityEstimates } from '../../utils/score.js';
import { MODES, PHASE_SHORT, fmtMs, fmtPct, mbps, msTone } from './finderShared.js';
import { ScoreBadge, Sparkline, Metric } from './FinderWidgets.jsx';

// Minimal server row: country badge + name/sub-proto + at-a-glance status/metric + connect.
// Secondary details (6 key metrics, sample sparkline, quality tags, mode-specific retest)
// stay hidden until the row is clicked to expand.
const FinderCard = React.memo(function FinderCard({
  profile, sub, result, selected, expanded, recommended, isActive, priority,
  engineIdle, onSelect, onExpand, onConnect, onFavorite, onRetest, onContext,
}) {
  const geo = countryOf(profile);
  const m = extractMetrics(result);
  const score = healthScore(result, priority);
  const quality = result?.speed ? qualityEstimates(result) : null;
  const failed = result?.status === 'fail';
  const skipped = result?.status === 'skipped';
  const testing = result?.status === 'testing' || result?.status === 'queued';
  const lastSample = result?.liveSamples?.length
    ? result.liveSamples[result.liveSamples.length - 1]
    : null;
  const protoLabel = profile.protocol === 'shadowsocks' ? 'ss' : profile.protocol;

  return (
    <div
      id={`fcard-${profile.id}`}
      role="option"
      aria-selected={selected}
      className={`fcard sf-card ${selected ? 'sel' : ''} ${expanded ? 'open' : ''} ${isActive ? 'active' : ''} ${failed ? 'failed' : ''}`}
      onClick={() => { onSelect(profile.id); onExpand(profile.id); }}
      onContextMenu={(e) => onContext(e, profile)}
    >
      <div className="sf-card-row">
        <span className="sf-flag" title={geo?.label}>
          {geo?.iso ? <span className="country-badge mono">{geo.iso}</span> : <Icon name="globe" size={14} />}
        </span>

        <div className="sf-card-info">
          <div className="sf-card-title">
            <span className="sf-card-name"><bdi dir="auto">{profile.name || profile.address}</bdi></span>
            {profile.favorite && <Icon name="star" size={11} className="sf-fav-dot" />}
            {recommended && <span className="sf-tag rec">بهترین</span>}
            {isActive && <span className="sf-tag live">متصل</span>}
          </div>
          <div className="sf-card-sub">
            <span className="sf-sub-name"><bdi dir="auto">{sub ? sub.name : 'دستی'}</bdi></span>
            <span className="sf-sep" aria-hidden="true">·</span>
            <span className="mono sf-proto">{protoLabel}</span>
          </div>
        </div>

        <div className="sf-card-stat">
          {testing ? (
            <span className="sf-testing">
              <span className="spin" aria-hidden="true" />
              <span>{result?.phase ? PHASE_SHORT[result.phase] || 'در حال تست…' : 'در صف'}</span>
              {lastSample != null && lastSample > 0 && <span className="mono">{lastSample}ms</span>}
            </span>
          ) : failed ? (
            <span className="sf-fail">
              <span title={result.error}>ناموفق</span>
              <button
                type="button"
                className="sf-retry"
                disabled={!engineIdle}
                title="تست دوباره"
                aria-label="تست دوباره"
                onClick={(e) => { e.stopPropagation(); onRetest(profile.id); }}
              >
                <Icon name="refresh" size={12} />
              </button>
            </span>
          ) : skipped ? (
            <span className="sf-skip">ردشده</span>
          ) : result?.status === 'ok' ? (
            <span className="sf-readout mono">
              {m.down != null && <span className="sf-speed">↓{mbps(m.down)}</span>}
              <span className={`sf-ms tone-${msTone(m.latency)}`}>{fmtMs(m.latency)}</span>
              <ScoreBadge score={score} />
            </span>
          ) : (
            <span className="sf-idle mono">—</span>
          )}
        </div>

        <button
          type="button"
          className={`sf-fav-btn ${profile.favorite ? 'on' : ''}`}
          title={profile.favorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها'}
          aria-label={profile.favorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها'}
          aria-pressed={!!profile.favorite}
          onClick={(e) => { e.stopPropagation(); onFavorite(profile); }}
        >
          <Icon name="star" size={13} />
        </button>

        {isActive ? (
          <span className="sf-connect is-live" aria-hidden="true">متصل</span>
        ) : (
          <button
            type="button"
            className="sf-connect"
            onClick={(e) => { e.stopPropagation(); onConnect(profile.id); }}
          >
            اتصال
          </button>
        )}
      </div>

      {expanded && (
        <div className="sf-detail" onClick={(e) => e.stopPropagation()}>
          <div className="sf-detail-grid">
            <Metric
              label={result?.real ? 'پینگ واقعی' : 'پینگ شبکه'}
              value={fmtMs(result?.real?.avg ?? result?.ping?.avg)}
              tone={msTone(result?.real?.avg ?? result?.ping?.avg)}
              ltr
            />
            <Metric
              label="کمینه / بیشینه"
              value={m.latency != null ? `${(result?.real?.min ?? result?.ping?.min) ?? '–'} / ${(result?.real?.max ?? result?.ping?.max) ?? '–'}` : '—'}
              ltr
            />
            <Metric
              label="جیتر · لاس"
              value={m.jitter != null || m.loss != null ? (
                <>
                  <bdi className="mono" dir="ltr">{fmtMs(m.jitter)}</bdi>
                  {' · '}
                  <bdi className="mono" dir="ltr">{fmtPct(m.loss)}</bdi>
                </>
              ) : '—'}
              tone={m.loss > 5 ? 'bad' : m.loss > 0 ? 'mid' : 'na'}
            />
            <Metric
              label="دانلود / آپلود"
              value={m.down != null ? (
                <>
                  <bdi className="mono" dir="ltr">{formatSpeed(m.down)}</bdi>
                  {' / '}
                  <bdi className="mono" dir="ltr">{m.up != null ? formatSpeed(m.up) : '—'}</bdi>
                </>
              ) : '—'}
              tone={m.down ? 'good' : 'na'}
            />
            <Metric label="برقراری تانل" value={fmtMs(m.boot)} ltr />
            <Metric label="آدرس" value={`${profile.address}:${profile.port}`} ltr />
          </div>

          {(result?.real?.samples?.length > 1 || result?.ping?.samples?.length > 1) && (
            <div className="sf-spark">
              <Sparkline values={result?.real?.samples || result?.ping?.samples} tone={msTone(m.latency)} />
            </div>
          )}

          {quality && quality.length > 0 && (
            <div className="sf-quality">
              {quality.map((q) => (
                <span key={q.key} className={`q-badge tone-${q.tone}`}>{q.title}: {q.label}</span>
              ))}
            </div>
          )}

          <div className="sf-detail-actions">
            {MODES.map((mode) => (
              <button
                key={mode.key}
                type="button"
                className="btn mini"
                disabled={!engineIdle}
                title={mode.desc}
                onClick={() => onRetest(profile.id, mode.key)}
              >
                <Icon name={mode.icon} size={12} />
                {mode.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

export default FinderCard;
