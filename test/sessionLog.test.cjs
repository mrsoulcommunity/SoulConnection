'use strict';
// The session log: what gets written, and what a week of it adds up to.
//
// This is the only place in the app that does arithmetic over stored history,
// which makes it the only place where one bad row can poison a whole screen
// -- a NaN byte count turns every total into NaN, an end before its start
// turns a duration negative, and both survive a restart. So the rules are
// pinned here rather than trusted: what counts as a session, which day it
// belongs to, and what a fixed-width week looks like when nothing happened.
const test = require('node:test');
const assert = require('node:assert');
const {
  appendSession, normalizeSession, sanitizeSessions, summarize, startOfDay, MAX_SESSIONS,
} = require('../electron/lib/sessionLog.cjs');

const HOUR = 3600e3;
const DAY = 24 * HOUR;

// Built from the same startOfDay the module uses, so these tests say the same
// thing in every timezone the app is actually run in.
const NOW = startOfDay(Date.parse('2026-03-12T00:00:00Z')) + 15 * HOUR;
const daysAgo = (n) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - n);
  return d.getTime();
};

const session = (over = {}) => ({
  profileId: 'p1',
  name: 'Tokyo — NTT',
  startedAt: NOW - HOUR,
  endedAt: NOW,
  uplink: 1e6,
  downlink: 9e6,
  mode: 'proxy',
  reason: 'user',
  ...over,
});

// ---- what counts as a session ----

test('a complete session normalizes to exactly the fields that are stored', () => {
  const entry = normalizeSession(session());
  assert.deepEqual(Object.keys(entry).sort(), [
    'downlink', 'endedAt', 'mode', 'name', 'profileId', 'reason', 'startedAt', 'uplink',
  ]);
  // Nothing about the ADDRESS, the link or the credentials is recorded -- the
  // log is which server and when, never how to reach it.
  assert.ok(!('address' in entry) && !('link' in entry));
});

test('a session with no start, no end, or an end before its start is refused', () => {
  assert.equal(normalizeSession({ ...session(), startedAt: 0 }), null);
  assert.equal(normalizeSession({ ...session(), endedAt: 0 }), null);
  assert.equal(normalizeSession({ ...session(), endedAt: NOW - 2 * HOUR }), null);
  assert.equal(normalizeSession(null), null);
  assert.equal(normalizeSession('nope'), null);
});

test('a zero-length session is kept -- a connect that moved nothing still happened', () => {
  const entry = normalizeSession({ ...session(), startedAt: NOW, endedAt: NOW, uplink: 0, downlink: 0 });
  assert.ok(entry);
  assert.equal(entry.endedAt - entry.startedAt, 0);
});

test('byte counts that are not real positive numbers become zero', () => {
  const entry = normalizeSession({ ...session(), uplink: NaN, downlink: -5 });
  assert.equal(entry.uplink, 0);
  assert.equal(entry.downlink, 0);
});

test('an unknown mode or reason falls back rather than being stored as typed', () => {
  const entry = normalizeSession({ ...session(), mode: 'magic', reason: 'because' });
  assert.equal(entry.mode, 'proxy');
  assert.equal(entry.reason, 'unknown');
  assert.equal(normalizeSession({ ...session(), reason: 'shutdown' }).reason, 'quit');
});

test('a nameless session gets a label rather than an empty row', () => {
  assert.equal(normalizeSession({ ...session(), name: '' }).name, 'بدون نام');
});

test('an absurdly long subscription name is cut before it is stored 200 times', () => {
  assert.equal(normalizeSession({ ...session(), name: 'x'.repeat(500) }).name.length, 120);
});

// ---- appending ----

test('appending puts the newest first and never mutates the list it was given', () => {
  const first = appendSession([], session({ name: 'A' }));
  const second = appendSession(first, session({ name: 'B' }));
  assert.deepEqual(second.map((s) => s.name), ['B', 'A']);
  assert.equal(first.length, 1, 'the array handed in is untouched');
  assert.notEqual(second, first, 'and a new one comes back');
});

test('appending caps the list, dropping the oldest', () => {
  let list = [];
  for (let i = 0; i < MAX_SESSIONS + 20; i++) {
    list = appendSession(list, session({ name: `s${i}`, startedAt: NOW - HOUR + i, endedAt: NOW + i }));
  }
  assert.equal(list.length, MAX_SESSIONS);
  assert.equal(list[0].name, `s${MAX_SESSIONS + 19}`);
});

test('an unrecordable session leaves the log exactly as it was', () => {
  const list = appendSession([], session());
  const after = appendSession(list, { startedAt: 0 });
  assert.equal(after, list, 'the same array, not a rebuilt copy');
});

test('sanitizeSessions drops the rows a hand-edited file could carry', () => {
  const clean = sanitizeSessions([session(), null, { startedAt: 5 }, session({ name: 'B' })]);
  assert.equal(clean.length, 2);
  assert.deepEqual(sanitizeSessions('not a list'), []);
  assert.deepEqual(sanitizeSessions(undefined), []);
});

// ---- the week ----

test('a week always has seven columns, oldest first, even when nothing happened', () => {
  const { days } = summarize([], { now: NOW });
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((d) => d.bytes), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(days[6].at, startOfDay(NOW), 'today is the last column');
  for (let i = 1; i < days.length; i++) {
    assert.ok(days[i].at > days[i - 1].at, 'and they run forwards');
  }
});

test('a session lands in the column of the day it started', () => {
  const log = [
    session({ startedAt: daysAgo(2) + HOUR, endedAt: daysAgo(2) + 2 * HOUR, uplink: 1e6, downlink: 2e6 }),
    session({ startedAt: NOW - HOUR, endedAt: NOW, uplink: 5e5, downlink: 5e5 }),
  ];
  const { days, bytes, count } = summarize(log, { now: NOW });
  assert.equal(days[4].bytes, 3e6, 'two days ago');
  assert.equal(days[6].bytes, 1e6, 'today');
  assert.equal(bytes, 4e6);
  assert.equal(count, 2);
});

test('a session that crosses midnight counts whole, to the day it started', () => {
  const start = startOfDay(NOW) - HOUR; // 23:00 yesterday
  const { days } = summarize([session({ startedAt: start, endedAt: start + 3 * HOUR, uplink: 0, downlink: 6e6 })], { now: NOW });
  assert.equal(days[5].bytes, 6e6, 'all of it on yesterday');
  assert.equal(days[6].bytes, 0, 'and none on today');
});

test('sessions older than the window are excluded from it but still count all-time', () => {
  const old = session({ startedAt: daysAgo(30), endedAt: daysAgo(30) + HOUR, uplink: 0, downlink: 1e9 });
  const recent = session({ startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 2e6 });
  const s = summarize([recent, old], { now: NOW });
  assert.equal(s.bytes, 2e6, 'the window');
  assert.equal(s.allTimeBytes, 1e9 + 2e6, 'everything stored');
  assert.equal(s.stored, 2);
  assert.equal(s.count, 1);
});

test('a session dated in the future is left out rather than forced into today', () => {
  const s = summarize([session({ startedAt: NOW + 2 * DAY, endedAt: NOW + 2 * DAY + HOUR })], { now: NOW });
  assert.equal(s.count, 0);
  assert.equal(s.bytes, 0);
});

test('the window length is the caller\'s to choose', () => {
  assert.equal(summarize([], { now: NOW, days: 30 }).days.length, 30);
  assert.equal(summarize([], { now: NOW, days: 1 }).days.length, 1);
  assert.equal(summarize([], { now: NOW, days: 0 }).days.length, 1, 'never zero columns');
});

test('duration is summed from the sessions, not from the byte counts', () => {
  const log = [
    session({ startedAt: NOW - 3 * HOUR, endedAt: NOW - 2 * HOUR, uplink: 0, downlink: 0 }),
    session({ startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 0 }),
  ];
  const s = summarize(log, { now: NOW });
  assert.equal(s.ms, 2 * HOUR);
  assert.equal(s.bytes, 0, 'two hours of connection that moved nothing');
});

// ---- the ranking ----

test('servers are ranked by data moved, with each one counted once', () => {
  const log = [
    session({ profileId: 'p1', name: 'Tokyo', startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 3e6 }),
    session({ profileId: 'p2', name: 'Berlin', startedAt: NOW - 2 * HOUR, endedAt: NOW - HOUR, uplink: 0, downlink: 9e6 }),
    session({ profileId: 'p1', name: 'Tokyo', startedAt: NOW - 3 * HOUR, endedAt: NOW - 2 * HOUR, uplink: 0, downlink: 8e6 }),
  ];
  const { topServers } = summarize(log, { now: NOW });
  assert.deepEqual(topServers.map((s) => s.name), ['Tokyo', 'Berlin']);
  assert.equal(topServers[0].bytes, 11e6);
  assert.equal(topServers[0].count, 2);
  assert.equal(topServers[0].ms, 2 * HOUR);
});

test('a renamed server is ranked under the name it has now', () => {
  // Newest first, which is the order the log is stored in.
  const log = [
    session({ profileId: 'p1', name: 'نام جدید', startedAt: NOW - HOUR, endedAt: NOW }),
    session({ profileId: 'p1', name: 'old name', startedAt: NOW - 3 * HOUR, endedAt: NOW - 2 * HOUR }),
  ];
  assert.equal(summarize(log, { now: NOW }).topServers[0].name, 'نام جدید');
});

test('pool servers with no profile id are still ranked, by name', () => {
  const log = [
    session({ profileId: null, name: 'Soul #4', startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 4e6 }),
    session({ profileId: null, name: 'Soul #4', startedAt: NOW - 3 * HOUR, endedAt: NOW - 2 * HOUR, uplink: 0, downlink: 1e6 }),
  ];
  const { topServers } = summarize(log, { now: NOW });
  assert.equal(topServers.length, 1);
  assert.equal(topServers[0].bytes, 5e6);
});

test('the ranking is capped', () => {
  const log = Array.from({ length: 12 }, (_, i) => session({
    profileId: `p${i}`, name: `s${i}`, startedAt: NOW - HOUR, endedAt: NOW, downlink: i * 1e6,
  }));
  assert.equal(summarize(log, { now: NOW }).topServers.length, 5);
  assert.equal(summarize(log, { now: NOW, topCount: 2 }).topServers.length, 2);
});

// ---- the busiest day ----

test('the busiest day is the one with the most data, and is null for an empty week', () => {
  const log = [
    session({ startedAt: daysAgo(3) + HOUR, endedAt: daysAgo(3) + 2 * HOUR, uplink: 0, downlink: 7e6 }),
    session({ startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 2e6 }),
  ];
  const s = summarize(log, { now: NOW });
  assert.equal(s.busiest.at, startOfDay(daysAgo(3)));
  assert.equal(s.busiest.bytes, 7e6);
  assert.equal(summarize([], { now: NOW }).busiest, null);
});

test('a week of connections that moved nothing has no busiest day', () => {
  const log = [session({ startedAt: NOW - HOUR, endedAt: NOW, uplink: 0, downlink: 0 })];
  assert.equal(summarize(log, { now: NOW }).busiest, null);
});

// ---- the whole point: one bad row must not poison a screen ----

test('a corrupt row cannot make a single total NaN', () => {
  const log = [
    { startedAt: NOW - HOUR, endedAt: NOW, uplink: NaN, downlink: 'lots' },
    null,
    session({ startedAt: NOW - 2 * HOUR, endedAt: NOW - HOUR, uplink: 0, downlink: 4e6 }),
  ];
  const s = summarize(log, { now: NOW });
  for (const value of [s.bytes, s.ms, s.allTimeBytes, ...s.days.map((d) => d.bytes)]) {
    assert.ok(Number.isFinite(value), `${value} must be a real number`);
  }
  assert.equal(s.bytes, 4e6);
});
