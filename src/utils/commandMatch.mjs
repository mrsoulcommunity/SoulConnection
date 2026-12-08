import { foldChars, normalizeSearch } from './searchText.mjs';

// ---- How the command palette decides what you meant ----
//
// A palette lives or dies on its ranking. The list it searches is a handful
// of actions plus every server in the library -- which for a real
// subscription is hundreds of rows -- so "contains the query" is not an
// answer: type `de` and a plain substring filter puts "Frankfurt — Hetzner"
// somewhere below thirty servers with a `de` buried in a hostname, and the
// user scrolls a list they opened specifically to avoid scrolling.
//
// So matches are graded, in four bands that never overlap:
//
//   PREFIX     the query starts the text            "tok" -> "Tokyo — NTT"
//   BOUNDARY   it starts a word inside it           "ntt" -> "Tokyo — NTT"
//   CONTAINS   it appears somewhere                 "okyo" -> "Tokyo — NTT"
//   SUBSEQ     its letters appear in order          "tnt" -> "Tokyo — NTT"
//
// Within a band, a shorter text wins (the query is a bigger share of it) and
// a denser subsequence wins -- `qr` scoring higher on "QR" than on
// "Quick Refresh of subscriptions" is the whole reason the bands have room
// underneath them rather than being bare constants.
//
// Bands are 200 apart and the tie-breakers are worth at most ~100, so a
// weaker band can never climb over a stronger one however short its text.
// That is the property the tests pin: ordering by band first, always.

const PREFIX = 800;
const BOUNDARY = 600;
const CONTAINS = 400;
const SUBSEQ = 200;

// Everything Persian and Latin text uses to separate words, plus the em dash
// that half the server names in this app are built around ("Tokyo — NTT").
const BOUNDARY_CHARS = new Set([' ', '-', '—', '–', '_', '/', '.', ':', ',', '|', '(', ')', '[', ']', '@', '#', '+']);

// Long text is capped before the length tie-breaker is computed, so a
// pathological 4KB name cannot push a score down into the band below it.
const MAX_WEIGHED_LENGTH = 100;

// 0 for an empty text, approaching 100 as it gets longer. Subtracted, so
// shorter is better.
function lengthPenalty(text) {
  return Math.min(text.length, MAX_WEIGHED_LENGTH);
}

/**
 * Score one candidate string against an already-normalized query.
 * @returns {number|null} higher is better; null when it does not match at all.
 */
function scoreNormalized(text, query) {
  if (!query) return 0;
  if (!text) return null;

  const idx = text.indexOf(query);
  if (idx === 0) return PREFIX + 100 - lengthPenalty(text);
  if (idx > 0) {
    const band = BOUNDARY_CHARS.has(text[idx - 1]) ? BOUNDARY : CONTAINS;
    return band + 100 - lengthPenalty(text);
  }

  // Subsequence: every letter of the query appears in order. Graded by how
  // tightly packed the run is, so "tnt" prefers "Tokyo NTT" over a name that
  // happens to scatter the same three letters across forty characters.
  let start = -1;
  let end = -1;
  let cursor = 0;
  for (let i = 0; i < query.length; i++) {
    const at = text.indexOf(query[i], cursor);
    if (at === -1) return null;
    if (start === -1) start = at;
    end = at;
    cursor = at + 1;
  }
  const span = end - start + 1;
  // query.length <= span always, so density is in (0, 1].
  return SUBSEQ + Math.round((query.length / span) * 100);
}

/**
 * Score a candidate against a raw (un-normalized) query. Both sides are
 * folded through normalizeSearch, so ک/ك and ۱/1 are the same character.
 * @param {string} text
 * @param {string} query
 * @returns {number|null}
 */
export function matchScore(text, query) {
  return scoreNormalized(normalizeSearch(text), normalizeSearch(query));
}

/**
 * The best score across several strings -- a command is findable by its
 * title, its hint and its keywords, and the strongest of those is what it is
 * worth. null when none of them match.
 * @param {string[]} fields
 * @param {string} query
 * @returns {number|null}
 */
export function matchScoreAny(fields, query) {
  const q = normalizeSearch(query);
  let best = null;
  for (const field of fields) {
    if (!field) continue;
    const score = scoreNormalized(normalizeSearch(field), q);
    if (score !== null && (best === null || score > best)) best = score;
  }
  return best;
}

/**
 * Rank a list against a query.
 *
 * `limit` is a hard cap on the RESULT, not on the work: with twenty thousand
 * servers loaded, rendering every match would cost more than the palette
 * saves, and nobody reads past the first screen anyway. The count that came
 * back before the cap is reported so the UI can say how many it is hiding
 * rather than pretending the list ended.
 *
 * Ties keep the caller's order (Array#sort is stable), which is what makes a
 * command list stay in the order it was declared while an empty query is
 * showing -- the palette's own idea of importance, not an alphabetical one.
 *
 * @param {Array} items
 * @param {string} query
 * @param {function} fieldsOf   (item) => string[]
 * @param {object} [opts]
 * `best` is the winning score, which is what lets a caller rank whole
 * SECTIONS against each other -- typing a server name should put servers
 * above actions, and typing "kill" should do the opposite. It is null when
 * nothing matched and 0 for an empty query, where there is nothing to rank by.
 *
 * @param {number} [opts.limit]
 * @returns {{ items: Array, total: number, best: number|null }}
 */
export function rankMatches(items, query, fieldsOf, { limit = Infinity } = {}) {
  const q = normalizeSearch(query);
  if (!q) {
    const all = [...items];
    return { items: all.slice(0, limit), total: all.length, best: all.length ? 0 : null };
  }
  const scored = [];
  for (const item of items) {
    const score = matchScoreAny(fieldsOf(item), q);
    if (score !== null) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return {
    items: scored.slice(0, limit).map((s) => s.item),
    total: scored.length,
    best: scored.length ? scored[0].score : null,
  };
}

/**
 * Where the query appears in `text`, as offsets into `text` ITSELF, so the
 * caller can slice the original string and underline that part.
 *
 * Only contiguous matches are reported. A subsequence match is a real match
 * and is ranked as one, but underlining five letters scattered across a
 * hostname reads as damage rather than as help -- so those rows simply show
 * no underline, which is the honest rendering of "this matched loosely".
 *
 * Returns null when there is nothing to mark.
 * @param {string} text
 * @param {string} query
 * @returns {{start: number, end: number}|null}
 */
export function matchSlice(text, query) {
  const source = String(text || '');
  // foldChars, NOT normalizeSearch: the offsets have to stay valid in
  // `source`, and only a one-character-for-one-character folding guarantees
  // that. See utils/searchText.mjs.
  const q = foldChars(query).trim();
  if (!q) return null;
  const start = foldChars(source).indexOf(q);
  if (start === -1) return null;
  return { start, end: start + q.length };
}
