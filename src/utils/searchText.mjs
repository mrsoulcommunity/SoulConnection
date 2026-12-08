// ---- One spelling of "what the user typed" ----
//
// Arabic/Persian letters have several Unicode spellings that look identical:
// a user typing ي or ك on an Arabic keyboard must still find a label written
// with ی or ک. Digits are folded the same way so "10808" finds "۱۰۸۰۸", and
// the invisible characters Persian text is full of (ZWNJ, the bidi marks) are
// treated as spaces rather than as letters nobody can type.
//
// This lived inside settingsPrimitives.jsx, where the settings filter uses it.
// It moved here when the command palette needed exactly the same folding: two
// search boxes in one RTL app that disagree about whether ک and ك are the same
// letter is a bug the user experiences as "search is broken sometimes". The
// `.mjs` extension is what lets the CommonJS test suite load it directly, so
// the rule is pinned rather than described -- same shape as listWindow.mjs.

const AR_FA = { 'ي': 'ی', 'ك': 'ک', 'ۀ': 'ه', 'ة': 'ه', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا' };
const DIGITS = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

/**
 * The folding, and ONLY the folding: every replacement here is one character
 * for one character, so an index into the result is also an index into the
 * input.
 *
 * That property is the whole reason this is separate from normalizeSearch.
 * The palette underlines the part of a name that matched, and it can only do
 * that by finding the query in a folded copy and slicing the ORIGINAL string
 * at the same offsets. Collapse a run of spaces first and every offset past
 * it is wrong -- the underline drifts a character to the left for each space
 * that was squeezed, which is invisible in testing on Latin text and obvious
 * on a Persian name.
 */
export function foldChars(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[يكۀةأإآ]/g, (c) => AR_FA[c] || c)
    .replace(/[۰-۹]/g, (c) => DIGITS[c] || c)
    .replace(/[‌‏‎]/g, ' '); // ZWNJ and the bidi marks are invisible; treat them as spaces
}

/**
 * The folding plus whitespace tidying: what to compare two strings BY. Use
 * this everywhere except when offsets into the original string matter.
 */
export function normalizeSearch(text) {
  return foldChars(text)
    .replace(/\s+/g, ' ')
    .trim();
}
