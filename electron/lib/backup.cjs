'use strict';
const { parseLink, newId } = require('./parsers.cjs');

// ---- A backup file is untrusted input ----
//
// It is JSON the user picked off their disk, and whatever was in it used to be
// written straight into the profile store. Every field of a profile ends up in
// the xray configuration this app generates and runs, so "restore my configs"
// was also "let this file decide what the proxy process is told to do" -- and
// a hand-edited, truncated or simply older file could put shapes in the store
// that no parser ever produced, which then fail much later, somewhere far less
// explainable than the import dialog.
//
// So nothing here is trusted except the one field that can be re-verified: the
// `link`. Re-parsing it through the ordinary parser is what guarantees a
// restored profile has exactly the shape a freshly added one has -- there is
// no second definition of "a valid profile" to keep in sync. Only the
// user-owned metadata that cannot be derived from a link is carried across,
// and each piece is type-checked on its own.
//
// Pure and dependency-free on purpose: this is the last line of defence for
// the one thing in the app that cannot be regenerated, so it is testable
// without Windows, Electron or a filesystem. See test/backup.test.cjs.

const cleanStr = (v, max) => (typeof v === 'string' && v.length <= max ? v.trim() : '');
const cleanTime = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

function sanitizeSubscriptions(raw) {
  const subscriptions = [];
  const ids = new Set();
  if (!Array.isArray(raw)) return { subscriptions, ids };
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const url = cleanStr(s.url, 2048);
    if (!url) continue;
    const id = cleanStr(s.id, 64) || newId();
    if (ids.has(id)) continue;
    ids.add(id);
    const sub = {
      id,
      url,
      name: cleanStr(s.name, 120) || url,
      createdAt: cleanTime(s.createdAt) ?? Date.now(),
      lastUpdated: cleanTime(s.lastUpdated) ?? 0,
      configCount: Number.isInteger(s.configCount) && s.configCount >= 0 ? s.configCount : 0,
    };
    // Usage is a provider-reported quota block; carried across only when every
    // field is a number, because the sidebar draws a progress bar from it.
    if (s.usage && typeof s.usage === 'object') {
      const usage = {};
      for (const k of ['upload', 'download', 'total', 'expire', 'uploadBytes', 'downloadBytes', 'totalBytes', 'expireAt']) {
        if (Number.isFinite(s.usage[k])) usage[k] = s.usage[k];
      }
      if (Object.keys(usage).length) sub.usage = usage;
    }
    subscriptions.push(sub);
  }
  return { subscriptions, ids };
}

/**
 * @param {object} data  the parsed backup file
 * @returns {{profiles: object[], subscriptions: object[], dropped: number}}
 */
function sanitizeBackup(data) {
  const { subscriptions, ids: subIds } = sanitizeSubscriptions(data && data.subscriptions);

  const profiles = [];
  const ids = new Set();
  let dropped = 0;
  const rawProfiles = Array.isArray(data && data.profiles) ? data.profiles : [];

  for (const raw of rawProfiles) {
    if (!raw || typeof raw !== 'object') { dropped++; continue; }
    const parsed = parseLink(cleanStr(raw.link, 8192));
    if (!parsed) { dropped++; continue; }
    const id = cleanStr(raw.id, 64) || newId();
    if (ids.has(id)) { dropped++; continue; }
    ids.add(id);
    // A subId pointing at a group that isn't in this file would put the profile
    // in a group that never renders -- invisible in the list while still
    // counted everywhere else. It becomes a local config instead.
    const subId = cleanStr(raw.subId, 64);
    profiles.push({
      ...parsed,
      id,
      name: cleanStr(raw.name, 120) || parsed.name,
      subId: subId && subIds.has(subId) ? subId : null,
      favorite: raw.favorite === true,
      totalBytes: Number.isFinite(raw.totalBytes) && raw.totalBytes >= 0 ? raw.totalBytes : 0,
      createdAt: cleanTime(raw.createdAt) ?? Date.now(),
      lastUsedAt: cleanTime(raw.lastUsedAt) ?? null,
    });
  }

  return { profiles, subscriptions, dropped };
}

module.exports = { sanitizeBackup };
