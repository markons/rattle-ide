'use strict';
// Indexes an AnTT (.antt) file line by line: definitions (type signatures, data, record, mod),
// imported and re-exported names, the needs.KEY-needs records that proofs fill in, and docs.

const NAME = '[^\\s"(),.;@{}«»⦃⦄:]+';
const KEYWORDS = new Set(['data', 'record', 'where', 'module', 'mutual', 'deriving', 'use', 'mod', 'pub', 'package', 'unfoldable',
  'abbrev', 'axiom', 'unfold', 'open', 'unfolding', 'ruleset', 'let', 'in', 'do', 'elim', 'as', 'infix', 'infixl', 'infixr',
  'Type', 'coe', 'fcoe', 'tcoe', 'hcom', 'com', 'λ', 'instance', 'instances', 'pattern', 'from', '|', '_', '→', '=', '..']);
const SIG = new RegExp(`^(\\s*)((?:(?:pub|abbrev|axiom|unfoldable|instance|pattern)\\s+)*)(${NAME})(?:\\s*\\{[^{}]*\\})*(?:\\s*⦃[^⦃⦄]*⦄)*\\s*:(?=\\s|$)`, 'u');
const DATA = new RegExp(`^(\\s*)(?:pub\\s+)?(data|record)\\s+(${NAME})`, 'u');
const MOD = new RegExp(`^(\\s*)(?:pub\\s+)?mod\\s+(${NAME})`, 'u');
const FROM = /^(\s*)(pub\s+)?from\s+(\S+)(?:\s+\{[^}]*\})?\s+use(?:\s+(.*))?$/u;
const USE_AS = new RegExp(`^(\\s*)(pub\\s+)?use\\s+(\\S+)(?:\\s+\\{[^}]*\\})?\\s+as\\s+(${NAME})`, 'u');
const NEEDS = /needs\.([^\s"(),;@{}«»⦃⦄]+?)-needs(?![^\s"(),;@{}«»⦃⦄])/gu;

function stripComment(line) {
  // a -- comment starts at a word boundary (AnTT treats -- inside names as part of the name)
  const m = /(^|[\s"(),;@{}»⦃⦄])--/.exec(line);
  return m ? line.slice(0, m.index + m[1].length) : line;
}

function indexAntt(text) {
  const lines = text.split('\n');
  const defs = [];      // { name, kind, line, s, e, pub, signature, docs }
  const imports = [];   // { name, from, line, s, e, pub }
  const needs = [];     // { key, line, s, e, def }
  const problems = [];
  let inBlock = 0, blockStart = null;
  let docs = [];
  for (let ln = 0; ln < lines.length; ln++) {
    let raw = lines[ln].replace(/\r$/, '');
    // block comments {- -} (nested)
    let line = '';
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '{' && raw[i + 1] === '-') { if (!inBlock) blockStart = { line: ln, character: i }; inBlock++; i++; line += '  '; continue; }
      if (inBlock && raw[i] === '-' && raw[i + 1] === '}') { inBlock--; i++; line += '  '; continue; }
      line += inBlock ? ' ' : raw[i];
    }
    const doc = /^\s*--\s?(.*)$/.exec(line);
    if (doc) { docs.push(doc[1]); continue; }
    line = stripComment(line);
    if (!line.trim()) { docs = []; continue; }

    let m;
    if ((m = FROM.exec(line))) {
      // The list may start on this line or the next, and go on over more-indented lines.
      const segments = [];
      const list = m[4] || '';
      if (list.trim()) segments.push({ ln, text: list, col: line.length - list.length });
      const indent = m[1].length;
      while (ln + 1 < lines.length) {
        const next = stripComment(lines[ln + 1].replace(/\r$/, ''));
        const more = (segments.length === 0 || /,\s*$/.test(segments[segments.length - 1].text)) || /^\s*,/.test(next);
        if (!more || !/^\s+\S/.test(next) || next.search(/\S/) <= indent) break;
        ln++;
        segments.push({ ln, text: next, col: 0 });
      }
      for (const seg of segments) {
        let col = seg.col;
        for (const part of seg.text.split(',')) {
          const p = part.trim();
          const start = col + part.indexOf(p);
          col += part.length + 1;
          if (!p || p === '*') continue;
          const as = /^(\S+)\s+as\s+(\S+)$/.exec(p);
          const name = as ? as[2] : p.split(/\s+/)[0];
          const at = as ? start + p.lastIndexOf(as[2]) : start;
          imports.push({ name, original: as ? as[1] : name, from: m[3], line: seg.ln, s: at, e: at + name.length, pub: !!m[2] });
        }
      }
      docs = [];
    } else if ((m = USE_AS.exec(line))) {
      const at = line.lastIndexOf(m[4]);
      imports.push({ name: m[4], original: m[3], from: m[3], line: ln, s: at, e: at + m[4].length, pub: !!m[2], alias: true });
      docs = [];
    } else if ((m = MOD.exec(line))) {
      const at = line.indexOf(m[2], m[1].length);
      defs.push({ name: m[2], kind: 'mod', line: ln, s: at, e: at + m[2].length, pub: /\bpub\b/.test(line.slice(0, at)), signature: line.trim(), docs });
      docs = [];
    } else if ((m = DATA.exec(line))) {
      const at = line.indexOf(m[3], m[1].length + 1);
      defs.push({ name: m[3], kind: m[2], line: ln, s: at, e: at + m[3].length, pub: /\bpub\b/.test(line.slice(0, at)), signature: line.trim(), docs });
      docs = [];
    } else if ((m = SIG.exec(line)) && !KEYWORDS.has(m[3])) {
      const at = m[1].length + m[2].length;
      // the signature may continue on more-indented lines
      let sig = line.trim();
      for (let k = ln + 1; k < lines.length && /^\s+\S/.test(lines[k]) && lines[k].search(/\S/) > m[1].length && !/=\s*$/.test(sig); k++) {
        if (/^\s*--/.test(lines[k])) break;
        sig += ' ' + stripComment(lines[k]).trim();
        if (sig.length > 400) break;
      }
      const def = { name: m[3], kind: 'def', line: ln, s: at, e: at + m[3].length, pub: /\bpub\b/.test(m[2]), signature: sig, docs, indent: m[1].length };
      defs.push(def);
      docs = [];
    } else {
      docs = [];
    }
    NEEDS.lastIndex = 0;
    while ((m = NEEDS.exec(line))) {
      const s = m.index + 6;
      const last = defs[defs.length - 1];
      needs.push({ key: m[1], line: ln, s, e: s + m[1].length, def: last && last.line === ln ? last.name : undefined });
    }
  }
  if (inBlock && blockStart) problems.push({ line: blockStart.line, s: blockStart.character, e: blockStart.character + 2, severity: 'error', message: 'This {- comment is never closed.' });
  return { defs, imports, needs, problems };
}

module.exports = { indexAntt, NAME };
