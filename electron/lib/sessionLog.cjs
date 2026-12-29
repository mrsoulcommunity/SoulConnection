'use strict';
// ---- What happened, after the fact ----
//
// The app measures a connection exhaustively while it is running and forgets
// all of it the moment the tunnel goes down: the rail's counters reset, the
// health samples are dropped, and the only survivor is a lifetime byte total
// on the profile. So the questions a user actually has -- "which server did I
// spend yesterday on", "why is my subscription's quota gone", "does this
// server keep dropping after ten minutes" -- had no answer anywhere in the
// product, even though every number needed to answer them passed through it.
//
// A session log is one line per connection, written when it ends. This module
// is the whole of it, and it is PURE: no store, no clock of its own (the
// caller passes `now`), no formatting. main.cjs owns the storage and the IPC,
// the renderer owns the presentation, and what is left here -- what counts as
// a valid entry, which day a session belongs to, how a week is added up -- is
// exactly the part that is easy to get quietly wrong and is therefore tested.
//
// PRIVACY IS PART OF THE DESIGN, NOT A SETTING BOLTED ON
// ------------------------------------------------------
// This is a log of which server a person used and when, on their own machine.
// An entry records a profile id, a display name and byte counts; it never
// records an address, a link, credentials, or anything about what travelled
// through the tunnel. The list is capped, recording is a setting the user can
// turn off, and turning it off clears what is already there -- see main.cjs.

// How many sessions are kept. A heavy user connects a few times a day, so this
// is months of history, and it is small enough that the whole list can be
// summarised on demand without anyone noticing.
const MAX_SESSIONS = 200;

// The reasons a session can end, as the UI reports them. Anything else is
// stored as 'unknown' rather than passed through: this string is rendered.
const REASONS = new Set(['user', 'drop', 'failover', 'switch', 'quit', 'unknown']);

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Turn whatever the caller measured into a storable entry, or null if it does
 * not describe a real session.
 *
 * Deliberately strict. This list is read back months later by a screen that
 * does arithmetic on it, and one entry with a NaN byte count or an end before
 * its start poisons every total on that screen -- so a bad entry is refused
 * at the door rather than defended against at every read.
 */
function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const startedAt = num(raw.startedAt);
  if (!startedAt) return null;
  // A session that has not ended yet is not history.
  const endedAt = num(raw.endedAt);
  if (!endedAt || endedAt < startedAt) return null;
  return {
    profileId: typeof raw.profileId === 'string' ? raw.profileId : null,
    // Sliced, not just defaulted: a profile name comes from a subscription
    // and can be arbitrarily long, and this one is stored 200 times over.
    name: String(raw.name || '').slice(0, 120) || 'بدون نام',
    startedAt,
    endedAt,
    uplink: num(raw.uplink),
    downlink: num(raw.downlink),
    mode: raw.mode === 'tun' ? 'tun' : 'proxy',
    // 'shutdown' is what the core calls quitting the app.
    reason: raw.reason === 'shutdown' ? 'quit' : REASONS.has(raw.reason) ? raw.reason : 'unknown',
  };
}

/**
 * The log with `raw` added, newest FIRST, capped.
 *
 * Returns a new array and never touches the one passed in -- the caller is
 * holding the live store value, and mutating that is how the renderer comes
 * to receive an array React considers unchanged (the same rule patchProfile
 * follows in main.cjs).
 *
 * An entry that does not normalize is dropped and the list comes back as it
 * was: failing to record a session must never be able to lose the ones
 * already recorded.
 */
function appendSession(list, raw, { cap = MAX_SESSIONS } = {}) {
  const current = Array.isArray(list) ? list : [];
  const entry = normalizeSession(raw);
  if (!entry) return current;
  return [entry, ...current].slice(0, Math.max(1, cap));
}

/** Drop anything unreadable from a stored list -- used on the way out of the store. */
function sanitizeSessions(list, { cap = MAX_SESSIONS } = {}) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const entry = normalizeSession(raw);
    if (entry) out.push(entry);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Midnight at the start of the LOCAL day containing `ts`.
 *
 * Local, not UTC, and stepped with setDate rather than by subtracting
 * 86400000: a fixed-millisecond day drifts by an hour across a daylight-saving
 * boundary, and two days out of the year the chart would then split one day's
 * traffic across two columns.
 */
function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function previousDay(ts) {
  const d = new Date(ts);
  d.setDate(d.getDate() - 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Add the log up.
 *
 * A session counts towards the day it STARTED on, whole. Splitting one across
 * midnight would need per-day byte counts that were never measured, so the
 * choice is between a defensible rule and an invented number.
 *
 * `days` columns always come back, zero-filled and oldest first, so the chart
 * has a fixed shape: a week with two quiet days must render as two empty
 * columns, not as a five-column week that silently changes width.
 *
 * @param {Array} sessions
 * @param {object} [opts]
 * @param {number} [opts.now]      the clock, injected so this stays pure
 * @param {number} [opts.days]     how many daily columns to produce
 * @param {number} [opts.topCount] how many servers to rank
 */
function summarize(sessions, { now = Date.now(), days = 7, topCount = 5 } = {}) {
  const list = sanitizeSessions(sessions);

  const columns = [];
  const index = new Map();
  let cursor = startOfDay(now);
  for (let i = 0; i < Math.max(1, days); i++) {
    columns.unshift({ at: cursor, bytes: 0, ms: 0, count: 0 });
    cursor = previousDay(cursor);
  }
  for (const column of columns) index.set(column.at, column);
  const windowStart = columns[0].at;

  const servers = new Map();
  let windowBytes = 0;
  let windowMs = 0;
  let windowCount = 0;
  let allTimeBytes = 0;

  for (const s of list) {
    const bytes = s.uplink + s.downlink;
    allTimeBytes += bytes;
    if (s.startedAt < windowStart) continue;
    const column = index.get(startOfDay(s.startedAt));
    // A session started later than `now` (a clock that moved backwards) has no
    // column and is left out of the window rather than forced into the last one.
    if (!column) continue;
    const ms = s.endedAt - s.startedAt;
    column.bytes += bytes;
    column.ms += ms;
    column.count += 1;
    windowBytes += bytes;
    windowMs += ms;
    windowCount += 1;

    const key = s.profileId || s.name;
    const server = servers.get(key) || { profileId: s.profileId, name: s.name, bytes: 0, ms: 0, count: 0 };
    // The most recent name wins: the log is newest-first, so the first entry
    // seen for a profile is the name it had last. A server renamed yesterday
    // should not appear under the name it had a month ago.
    server.bytes += bytes;
    server.ms += ms;
    server.count += 1;
    servers.set(key, server);
  }

  const top = [...servers.values()]
    .sort((a, b) => b.bytes - a.bytes || b.ms - a.ms)
    .slice(0, topCount);

  let busiest = null;
  for (const column of columns) {
    if (column.bytes > 0 && (!busiest || column.bytes > busiest.bytes)) busiest = column;
  }

  return {
    days: columns,
    bytes: windowBytes,
    ms: windowMs,
    count: windowCount,
    busiest: busiest ? { at: busiest.at, bytes: busiest.bytes } : null,
    topServers: top,
    allTimeBytes,
    stored: list.length,
  };
}

module.exports = {
  MAX_SESSIONS,
  normalizeSession,
  appendSession,
  sanitizeSessions,
  startOfDay,
  summarize,
};
