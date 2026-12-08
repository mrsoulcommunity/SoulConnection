import React from 'react';
import { scoreTone } from '../../utils/score.js';

export function ScoreBadge({ score }) {
  if (score == null) return null;
  const tone = scoreTone(score);
  return (
    <span className={`sf-score tone-${tone} mono`} title="امتیاز سلامت (0 تا 100)">
      {score}
    </span>
  );
}

export function Sparkline({ values, tone = 'good', width = 200, height = 32 }) {
  if (!values || values.length < 2) return null;
  const ok = values.map((v) => (v > 0 ? v : null));
  const max = Math.max(...ok.filter((v) => v != null), 1);
  const step = width / (values.length - 1);
  const pts = ok.map((v, i) => (v == null ? null : `${(i * step).toFixed(1)},${(height - 3 - (v / max) * (height - 8)).toFixed(1)}`));
  const path = pts.filter(Boolean).join(' ');
  return (
    <svg className={`sparkline tone-${tone}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={path} />
      {ok.map((v, i) => (v == null
        ? <circle key={i} className="miss" cx={i * step} cy={height - 6} r="2.5" />
        : null))}
    </svg>
  );
}

export function Metric({ label, value, tone = 'na', ltr = false }) {
  return (
    <div className="sf-metric">
      <span className="sf-metric-label">{label}</span>
      <span className={`sf-metric-value tone-${tone}`}>
        {ltr ? <bdi className="mono" dir="ltr">{value}</bdi> : value}
      </span>
    </div>
  );
}
