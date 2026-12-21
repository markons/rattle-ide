'use strict';
const { SYMBOLS } = require('./symbols');

const KEYS = Object.keys(SYMBOLS);

// Characters an abbreviation may contain (letters, digits and the punctuation used in keys).
const KEY_CHAR = /[A-Za-z0-9_\-<>=|~:{}.]/;

/**
 * Finds the abbreviation that ends at `end` in `text`: a backslash followed by key characters.
 * Returns { start, key } with start at the backslash, or null.
 */
function abbrevBefore(text, end) {
  let i = end;
  while (i > 0 && KEY_CHAR.test(text[i - 1])) i--;
  if (i === 0 || text[i - 1] !== '\\') return null;
  // An escaped backslash (\\name) is left alone.
  if (i >= 2 && text[i - 2] === '\\') return null;
  return { start: i - 1, key: text.slice(i, end) };
}

/**
 * The replacement for a finished abbreviation `key`, or undefined. A key is finished when the
 * next typed character can't extend it; the longest exact match wins, so `\to` still works
 * when `\toX` isn't a key.
 */
function resolve(key) {
  if (Object.prototype.hasOwnProperty.call(SYMBOLS, key)) return { length: key.length, symbol: SYMBOLS[key] };
  return undefined;
}

/** Keys that start with `prefix`, for completion. */
function candidates(prefix) {
  return KEYS.filter((k) => k.startsWith(prefix)).sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/**
 * Decides what to do after `typed` was inserted at offset `at` (so `text[at]` is the typed char).
 * Returns { start, end, symbol } to replace text[start, end) by symbol, or null.
 * Rule: when the typed character can't continue any key, the abbreviation before it is
 * replaced if it is an exact key.
 */
function afterTyping(text, at, typed) {
  if (typed.length !== 1) return null;
  const found = abbrevBefore(text, at);
  if (!found || found.key.length === 0) return null;
  const extended = found.key + typed;
  if (KEY_CHAR.test(typed) && candidates(extended).length > 0) return null;
  const hit = resolve(found.key);
  if (!hit) return null;
  return { start: found.start, end: at, symbol: hit.symbol };
}

module.exports = { abbrevBefore, resolve, candidates, afterTyping, KEY_CHAR };
