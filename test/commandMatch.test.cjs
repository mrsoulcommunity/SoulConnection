'use strict';
// What the command palette's ranking must never get wrong.
//
// The palette searches a handful of actions plus the entire server library.
// Its usefulness is entirely a property of the ORDER it returns: a match that
// starts the name has to beat one buried in a hostname, every time, however
// short that hostname is. That is the invariant here -- bands first, tie-
// breakers only inside a band -- because it is the one that silently degrades
// into "just scroll the list" when a tie-breaker is given too much weight.
//
// The real modules, not copies: src/utils/commandMatch.mjs and the folding it
// shares with the settings filter are loaded exactly as the renderer loads
// them, so there is one definition of both rules.
const test = require('node:test');
const assert = require('node:assert');

let matchScore;
let matchScoreAny;
let rankMatches;
let matchSlice;
let normalizeSearch;
let foldChars;
test.before(async () => {
  ({ matchScore, matchScoreAny, rankMatches, matchSlice } = await import('../src/utils/commandMatch.mjs'));
  ({ normalizeSearch, foldChars } = await import('../src/utils/searchText.mjs'));
});

// ---- the folding both search boxes share ----

test('normalizeSearch folds Arabic spellings onto Persian ones', () => {
  assert.equal(normalizeSearch('كانفيگ'), normalizeSearch('کانفیگ'));
  assert.equal(normalizeSearch('آدرس'), normalizeSearch('ادرس'));
});

test('normalizeSearch folds Persian digits onto Latin ones', () => {
  assert.equal(normalizeSearch('۱۰۸۰۸'), '10808');
});

test('normalizeSearch treats ZWNJ and bidi marks as spaces, and collapses them', () => {
  assert.equal(normalizeSearch('می‌خواهم'), 'می خواهم');
  assert.equal(normalizeSearch('  a\u200f  b '), 'a b');
});

// ---- the four bands, in order ----

test('a prefix beats a word boundary beats a substring beats a subsequence', () => {
  const prefix = matchScore('tokyo ntt', 'tok');
  const boundary = matchScore('tokyo ntt tok', 'tok');
  const contains = matchScore('stokes', 'tok');
  const subseq = matchScore('the old kitchen', 'tok');
  assert.ok(prefix > boundary, `prefix ${prefix} should beat boundary ${boundary}`);
  assert.ok(boundary > contains, `boundary ${boundary} should beat contains ${contains}`);
  assert.ok(contains > subseq, `contains ${contains} should beat subsequence ${subseq}`);
});

test('the em dash server names are built around counts as a word boundary', () => {
  // "Tokyo — NTT Premium" is the shape every name in this app has.
  const onBoundary = matchScore('tokyo — ntt premium', 'ntt');
  const midWord = matchScore('anttwerp', 'ntt');
  assert.ok(onBoundary > midWord);
});

test('a longer text never overtakes a stronger band, however short the rival', () => {
  // The worst case for the length tie-breaker: a 3-character substring match
  // against a 200-character prefix match.
  const longPrefix = matchScore(`tok${'y'.repeat(200)}`, 'tok');
  const shortContains = matchScore('atok', 'tok');
  assert.ok(longPrefix > shortContains);
});

test('inside a band, the shorter text wins', () => {
  assert.ok(matchScore('tokyo', 'tok') > matchScore('tokyo metropolitan area', 'tok'));
});

test('a tighter subsequence beats a scattered one', () => {
  const tight = matchScore('tnt', 'tnt');
  const scattered = matchScore('t' + 'x'.repeat(40) + 'n' + 'x'.repeat(40) + 't', 'tnt');
  assert.ok(tight > scattered);
});

test('a query whose letters are out of order does not match', () => {
  assert.equal(matchScore('tokyo', 'kot'), null);
});

test('an empty query matches everything with no ranking signal', () => {
  assert.equal(matchScore('anything', ''), 0);
  assert.equal(matchScore('', ''), 0);
});

test('an empty text matches nothing but an empty query', () => {
  assert.equal(matchScore('', 'tok'), null);
});

// ---- several fields per item ----

test('matchScoreAny takes the best field, and ignores empty ones', () => {
  const fields = ['قطع اتصال', 'disconnect', null, undefined, ''];
  assert.equal(matchScoreAny(fields, 'disc'), matchScore('disconnect', 'disc'));
  assert.equal(matchScoreAny(fields, 'قطع'), matchScore('قطع اتصال', 'قطع'));
  assert.equal(matchScoreAny(fields, 'zzz'), null);
});

// ---- ranking a list ----

// One server per band, so the ordering assertion below is about the bands and
// nothing else: Frankfurt's address STARTS with the query, Amsterdam has it on
// a word boundary inside a hostname, Dallas only has d…e scattered across its
// name, and Tokyo has no `d` anywhere at all.
const SERVERS = [
  { name: 'Frankfurt — Hetzner', address: 'de2.soulnet.io' },
  { name: 'Tokyo — NTT Premium', address: 'jp1.soulnet.io' },
  { name: 'Amsterdam — WS CDN', address: 'nl1.core-de.soulnet.io' },
  { name: 'Dallas — Reality', address: 'us4.soulnet.io' },
];
const fieldsOf = (s) => [s.name, s.address];

test('ranking puts the name match above the one buried in a hostname', () => {
  const { items } = rankMatches(SERVERS, 'de', fieldsOf);
  assert.deepEqual(
    items.map((s) => s.name),
    ['Frankfurt — Hetzner', 'Amsterdam — WS CDN', 'Dallas — Reality']
  );
});

test('ranking drops what does not match at all', () => {
  const { items, total } = rankMatches(SERVERS, 'tokyo', fieldsOf);
  assert.equal(total, 1);
  assert.deepEqual(items.map((s) => s.name), ['Tokyo — NTT Premium']);
});

test('an empty query keeps the caller\'s own order', () => {
  const { items, total } = rankMatches(SERVERS, '   ', fieldsOf);
  assert.equal(total, SERVERS.length);
  assert.deepEqual(items.map((s) => s.name), SERVERS.map((s) => s.name));
});

test('equal scores keep the caller\'s own order', () => {
  // Two items that score identically: same band, same length.
  const items = [{ n: 'aaa x' }, { n: 'aaa y' }];
  const ranked = rankMatches(items, 'aaa', (i) => [i.n]);
  assert.deepEqual(ranked.items.map((i) => i.n), ['aaa x', 'aaa y']);
});

test('the limit caps the result but total reports everything that matched', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ name: `node ${i}` }));
  const { items, total } = rankMatches(many, 'node', (s) => [s.name], { limit: 25 });
  assert.equal(items.length, 25);
  assert.equal(total, 500);
});

test('best reports the winning score, so whole sections can be ranked', () => {
  // The palette compares two sections searched with the SAME query, and puts
  // the one that matched better first. Scores from different queries are not
  // comparable and are never compared.
  const q = 'frankfurt';
  const commands = [{ title: 'قطع اتصال', keywords: 'disconnect' }];
  const servers = rankMatches(SERVERS, q, fieldsOf);
  const actions = rankMatches(commands, q, (c) => [c.title, c.keywords]);
  assert.equal(servers.best, matchScoreAny(fieldsOf(servers.items[0]), q), 'best is the score of the top row');
  assert.equal(actions.best, null, 'a section that matched nothing has no score');
  assert.ok(servers.best > 0);
});

test('best is the maximum, not the first item scored', () => {
  const list = [{ n: 'a tokyo node' }, { n: 'tokyo' }];
  const { items, best } = rankMatches(list, 'tokyo', (i) => [i.n]);
  assert.equal(items[0].n, 'tokyo');
  assert.equal(best, matchScore('tokyo', 'tokyo'));
});

test('best distinguishes an empty query from no matches at all', () => {
  assert.equal(rankMatches(SERVERS, 'zzzz', fieldsOf).best, null);
  assert.equal(rankMatches(SERVERS, '', fieldsOf).best, 0, 'nothing to rank by');
  assert.equal(rankMatches([], '', fieldsOf).best, null);
});

test('the limit applies to an empty query too', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ name: `node ${i}` }));
  const { items, total } = rankMatches(many, '', (s) => [s.name], { limit: 25 });
  assert.equal(items.length, 25);
  assert.equal(total, 500);
});

test('a Persian query finds a Persian name spelled with Arabic letters', () => {
  const list = [{ name: 'خانگی — سرور شخصی' }];
  const { items } = rankMatches(list, 'خانگي', (s) => [s.name]);
  assert.equal(items.length, 1);
});

// ---- the offsets the palette underlines with ----
//
// matchSlice hands back offsets into the ORIGINAL string. That is only sound
// because foldChars replaces one character with exactly one character, so
// these two tests are really one property stated twice: the folding never
// changes a string's length, and therefore a slice taken at a folded offset
// is the text the user actually sees.

test('foldChars never changes the length of a string', () => {
  for (const s of ['كانفيگ', '۱۰۸۰۸', 'می‌خواهم', 'Tokyo — NTT', '  a‏  b ', '', 'آ']) {
    assert.equal(foldChars(s).length, s.length, JSON.stringify(s));
  }
});

test('matchSlice points at the matching part of the ORIGINAL text', () => {
  const name = 'Tokyo — NTT Premium';
  const slice = matchSlice(name, 'ntt');
  assert.deepEqual(name.slice(slice.start, slice.end), 'NTT');
});

test('matchSlice survives a name full of zero-width joiners', () => {
  const name = 'سرور می‌خواهم';
  const slice = matchSlice(name, 'می خواهم');
  assert.ok(slice, 'a ZWNJ must not stop the query from matching across it');
  assert.equal(name.slice(slice.start, slice.end), 'می‌خواهم');
});

test('matchSlice finds an Arabic-spelled query in a Persian name', () => {
  const name = 'خانگی — سرور شخصی';
  const slice = matchSlice(name, 'خانگي');
  assert.equal(name.slice(slice.start, slice.end), 'خانگی');
});

test('matchSlice reports nothing for a loose or empty match', () => {
  assert.equal(matchSlice('Tokyo — NTT', 'tnt'), null, 'a subsequence is not underlined');
  assert.equal(matchSlice('Tokyo', '   '), null);
  assert.equal(matchSlice('', 'tok'), null);
});
