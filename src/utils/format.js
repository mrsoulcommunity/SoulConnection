const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes, decimals = 1) {
  if (!bytes || bytes < 1) return '0 B';
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : decimals)} ${UNITS[i]}`;
}

export function formatSpeed(bytesPerSec) {
  return `${formatBytes(bytesPerSec)}/s`;
}

/**
 * Masks a server host while preserving a short leading hint and port
 * (e.g. `127.0.0.1:443` -> `127.****:443`, `lr.proxy.dev:443` -> `lr.p****:443`).
 */
export function maskServerAddress(address, port) {
  const raw = String(address || '').trim();
  if (!raw) return port != null && port !== '' ? `****:${port}` : '****';
  let masked;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(raw)) {
    masked = `${raw.split('.')[0]}.****`;
  } else if (raw.length > 4) {
    masked = `${raw.slice(0, 4)}****`;
  } else if (raw.length > 1) {
    masked = `${raw.slice(0, 1)}****`;
  } else {
    masked = '****';
  }
  return port != null && port !== '' ? `${masked}:${port}` : masked;
}

export function relativeTime(ts) {
  if (!ts) return 'هرگز';
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'همین الان';
  if (min < 60) return `${min} دقیقه پیش`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} ساعت پیش`;
  const day = Math.floor(hr / 24);
  return `${day} روز پیش`;
}

export function subUsageInfo(sub) {
  const usage = sub?.usage;
  if (!usage) return null;
  const used = (usage.uploadBytes || 0) + (usage.downloadBytes || 0);
  const total = usage.totalBytes || 0;
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const now = Date.now();
  const expired = usage.expireAt ? now >= usage.expireAt : false;
  const exhausted = total > 0 ? used >= total : false;
  const daysLeft = usage.expireAt ? Math.ceil((usage.expireAt - now) / 86400000) : null;
  return { used, total, pct, expired, exhausted, daysLeft };
}
