'use strict';
// A small lexer for Rattle source. It only needs to be right about what is code, comment,
// string or char, and where braces are; contract text (AnTT) is read as loose punctuation.

/** Offsets of line starts, for offset <-> {line, character}. */
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return {
    starts,
    pos(offset) {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
      }
      return { line: lo, character: offset - starts[lo] };
    },
    offset(p) {
      return Math.min((starts[p.line] ?? text.length) + p.character, text.length);
    },
  };
}

const ID_START = /[A-Za-z_]/;
const ID = /[A-Za-z0-9_]/;

/**
 * Tokens: { k, v, s, e } with k one of id, num, str, char, life, doc, p (punctuation).
 * `doc` holds the text of a /// or //! comment; other comments are dropped.
 */
function lex(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '/' && text[i + 1] === '/') {
      let j = text.indexOf('\n', i); if (j < 0) j = n;
      const isDoc = (text[i + 2] === '/' && text[i + 3] !== '/') || text[i + 2] === '!';
      if (isDoc) out.push({ k: 'doc', v: text.slice(i + 3, j).replace(/\r$/, ''), s: i, e: j, inner: text[i + 2] === '!' });
      i = j; continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let depth = 1, j = i + 2;
      while (j < n && depth > 0) {
        if (text[j] === '/' && text[j + 1] === '*') { depth++; j += 2; }
        else if (text[j] === '*' && text[j + 1] === '/') { depth--; j += 2; }
        else j++;
      }
      i = j; continue;
    }
    // raw strings: r"..", r#".."#, br#".."#
    const raw = /^(?:b|c)?r(#*)"/.exec(text.slice(i, i + 40));
    if (raw && (i === 0 || !ID.test(text[i - 1]))) {
      const close = '"' + raw[1];
      let j = text.indexOf(close, i + raw[0].length);
      j = j < 0 ? n : j + close.length;
      out.push({ k: 'str', v: text.slice(i, j), s: i, e: j }); i = j; continue;
    }
    if (c === '"' || ((c === 'b' || c === 'c') && text[i + 1] === '"' && (i === 0 || !ID.test(text[i - 1])))) {
      let j = c === '"' ? i + 1 : i + 2;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      j = Math.min(j + 1, n);
      out.push({ k: 'str', v: text.slice(i, j), s: i, e: j }); i = j; continue;
    }
    if (c === '\'' || (c === 'b' && text[i + 1] === '\'' && (i === 0 || !ID.test(text[i - 1])))) {
      const q = c === '\'' ? i : i + 1;
      const m = /^'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^\\'\n])'/u.exec(text.slice(q, q + 16));
      if (m) { const j = q + m[0].length; out.push({ k: 'char', v: text.slice(i, j), s: i, e: j }); i = j; continue; }
      const l = /^'[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(q, q + 64));
      if (l && c === '\'') { const j = q + l[0].length; out.push({ k: 'life', v: l[0], s: i, e: j }); i = j; continue; }
      out.push({ k: 'p', v: '\'', s: i, e: i + 1 }); i++; continue;
    }
    // raw identifiers: r#try is the name `try`, not a keyword
    if (c === 'r' && text[i + 1] === '#' && ID_START.test(text[i + 2] || '') && (i === 0 || !ID.test(text[i - 1]))) {
      let j = i + 3;
      while (j < n && ID.test(text[j])) j++;
      out.push({ k: 'id', v: text.slice(i + 2, j), s: i, e: j, raw: true }); i = j; continue;
    }
    if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID.test(text[j])) j++;
      if (text[j] === '!' && text[j + 1] !== '=') { out.push({ k: 'id', v: text.slice(i, j), s: i, e: j, macro: true }); i = j + 1; continue; }
      out.push({ k: 'id', v: text.slice(i, j), s: i, e: j }); i = j; continue;
    }
    if (c >= '0' && c <= '9') {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(text[j]) && !(text[j] === '.' && (text[j + 1] === '.' || !/[0-9]/.test(text[j + 1] || '')))) j++;
      out.push({ k: 'num', v: text.slice(i, j), s: i, e: j }); i = j; continue;
    }
    const two = text.slice(i, i + 2);
    if (['::', '->', '=>', '==', '!=', '<=', '>=', '&&', '||', '..'].includes(two)) { out.push({ k: 'p', v: two, s: i, e: i + 2 }); i += 2; continue; }
    const cp = text.codePointAt(i);
    const len = cp > 0xffff ? 2 : 1;
    out.push({ k: 'p', v: text.slice(i, i + len), s: i, e: i + len }); i += len;
  }
  return out;
}

module.exports = { lex, lineIndex };
