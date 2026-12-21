'use strict';
// Indexes a Rattle (.rt) file: items with their ranges, contracts, attributes and docs, the
// `specs.X` names that contracts mention, and brace problems.
const { lex } = require('./lex');

const CLAUSES = new Set(['requires', 'ensures', 'always', 'total_if', 'panics_only_if', 'canceled', 'spec']);
const RESERVED = new Set(['abstract', 'become', 'box', 'gen', 'macro', 'override', 'priv', 'try', 'typeof', 'unsized', 'virtual', 'yield']);
const ITEM_KINDS = new Set(['struct', 'enum', 'trait', 'type', 'const', 'static', 'union']);
const ANTT_NAME = /[^\s"(),.;@{}«»⦃⦄]+/y;
const OPEN = { '{': '}', '(': ')', '[': ']' };
const CLOSE = { '}': '{', ')': '(', ']': '[' };

/** Index of the token that closes the bracket opened at tokens[i]. */
function matching(tokens, i) {
  const open = tokens[i].v, close = OPEN[open];
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    if (tokens[j].k !== 'p') continue;
    if (tokens[j].v === open) depth++;
    else if (tokens[j].v === close && --depth === 0) return j;
  }
  return -1;
}

/** Module path of a file under src/: src/lib.rt -> [], src/a/b.rt -> [a, b], src/a/mod.rt -> [a]. */
function modulePathOf(relFromSrc) {
  if (!relFromSrc) return [];
  const parts = relFromSrc.replace(/\\/g, '/').replace(/\.rt$/, '').split('/');
  if (parts.length === 1 && (parts[0] === 'lib' || parts[0] === 'main')) return [];
  if (parts[parts.length - 1] === 'mod') parts.pop();
  return parts;
}

/** Words of an impl header that name it in proofs: impl<A: X> Tr for &A -> [Tr, for, A]. */
function implWords(tokens, from, to) {
  let i = from;
  if (tokens[i] && tokens[i].v === '<') {
    let depth = 0;
    for (; i < to; i++) {
      if (tokens[i].v === '<') depth++;
      else if (tokens[i].v === '>' && --depth === 0) { i++; break; }
    }
  }
  // Lifetimes count as words without their quote: impl<'a, T> RefSlice<'a, T> -> RefSlice-a-T.
  const words = [];
  for (; i < to; i++) {
    const t = tokens[i];
    if (t.k === 'id' && t.v === 'where') break;
    if (t.k === 'life' && t.v !== "'static" && t.v !== "'_") words.push(t.v.slice(1));
    // `mut` stays: impl<'a, T> SliceIndex<&'a mut [T]> for usize -> SliceIndex-a-mut-T-for-usize
    if (t.k === 'id' && !['dyn', 'const', 'unsafe'].includes(t.v)) words.push(t.v);
  }
  return words;
}

function indexRattle(text, { modulePath = [] } = {}) {
  const tokens = lex(text);
  const items = [];
  const specRefs = [];
  const problems = [];
  const mods = [];
  const stack = []; // { kind: 'mod'|'impl'|'trait'|'block', name, words, close }
  let attrs = [], docs = [];

  const scopePath = () => {
    const p = [...modulePath];
    for (const f of stack) if (f.kind === 'mod') p.push(f.name);
    return p;
  };
  const owner = () => [...stack].reverse().find((f) => f.kind === 'impl' || f.kind === 'trait');
  const inBody = () => stack.some((f) => f.kind === 'body');

  // Collect specs.X references inside an AnTT region [s, e) of the text.
  const scanSpecs = (s, e) => {
    // specs.a.b.Name: `path` is every segment, `name` the last, and s/e cover the last
    const re = /(?<![\w.])specs((?:\.[^\s"(),.;@{}«»⦃⦄]+)+)/g;
    re.lastIndex = s;
    let m;
    while ((m = re.exec(text)) && m.index < e) {
      const segs = m[1].slice(1).split('.');
      const name = segs[segs.length - 1];
      const end = m.index + m[0].length;
      specRefs.push({ name, path: segs, s: end - name.length, e: end, from: m.index });
    }
  };
  // Skip an AnTT block that starts at tokens[i] === '{'; returns index after it.
  const skipAntt = (i, kind) => {
    const j = matching(tokens, i);
    if (j < 0) {
      problems.push({ s: tokens[i].s, e: tokens[i].e, severity: 'error', message: `This ${kind} block is never closed.` });
      return tokens.length;
    }
    scanSpecs(tokens[i].e, tokens[j].s);
    return j + 1;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.k === 'doc') { if (!t.inner) docs.push(t.v.replace(/^ /, '')); continue; }
    if (t.k === 'p' && t.v === '#' && tokens[i + 1]) {
      const b = tokens[i + 1].v === '!' ? i + 2 : i + 1;
      if (tokens[b] && tokens[b].v === '[') {
        const j = matching(tokens, b);
        if (j > 0) {
          if (b === i + 1) attrs.push(text.slice(tokens[b].e, tokens[j].s).trim());
          i = j; continue;
        }
      }
    }
    if (t.k === 'id' && RESERVED.has(t.v) && !t.macro && !t.raw) {
      problems.push({ s: t.s, e: t.e, severity: 'error', message: `\`${t.v}\` is a reserved word in Rattle.` });
    }
    // ghost items and prove! blocks hold AnTT
    if (t.k === 'id' && t.v === 'ghost') {
      if (tokens[i + 1] && tokens[i + 1].v === '{') { i = skipAntt(i + 1, 'ghost') - 1; attrs = []; docs = []; continue; }
      const n = tokens[i + 1], sep = tokens[i + 2], open = tokens[i + 3];
      if (n && n.k === 'id' && sep && (sep.v === ':' || sep.v === '=') && open && open.v === '{') {
        const o = owner();
        items.push({ kind: 'ghost', name: n.v, s: n.s, e: n.e, full: [t.s, tokens[matching(tokens, i + 3)]?.e ?? t.e], container: o ? o.label : undefined, docs });
        let next = skipAntt(i + 3, 'ghost');
        // `ghost name: { type } = { value };` has a second AnTT block
        if (tokens[next] && tokens[next].v === '=' && tokens[next + 1] && tokens[next + 1].v === '{') next = skipAntt(next + 1, 'ghost');
        i = next - 1; attrs = []; docs = []; continue;
      }
    }
    if (t.k === 'id' && t.macro && t.v === 'prove' && tokens[i + 1] && tokens[i + 1].v === '{') { i = skipAntt(i + 1, 'prove!') - 1; continue; }
    if (t.k === 'id' && CLAUSES.has(t.v)) {
      const a = tokens[i + 1], b = tokens[i + 2];
      if (a && a.v === '{') { i = skipAntt(i + 1, t.v) - 1; continue; }
      if (a && a.k === 'id' && b && b.v === '{') { i = skipAntt(i + 2, t.v) - 1; continue; }
    }

    if (t.k === 'id' && t.v === 'mod' && tokens[i + 1] && tokens[i + 1].k === 'id') {
      const n = tokens[i + 1], after = tokens[i + 2];
      if (after && after.v === ';') { mods.push({ name: n.v, s: n.s, e: n.e }); items.push({ kind: 'mod', name: n.v, s: n.s, e: n.e, full: [t.s, after.e], docs }); i += 2; attrs = []; docs = []; continue; }
      if (after && after.v === '{') {
        const close = matching(tokens, i + 2);
        items.push({ kind: 'mod', name: n.v, s: n.s, e: n.e, full: [t.s, close > 0 ? tokens[close].e : n.e], docs });
        stack.push({ kind: 'mod', name: n.v, close });
        i += 2; attrs = []; docs = []; continue;
      }
    }
    if (t.k === 'id' && (t.v === 'impl' || t.v === 'trait') && !inBody()) {
      // find the opening brace of the block at depth 0
      let j = i + 1, depth = 0;
      for (; j < tokens.length; j++) {
        const v = tokens[j].v;
        if (v === '(' || v === '[') depth++;
        else if (v === ')' || v === ']') depth--;
        else if (depth === 0 && (v === '{' || v === ';')) break;
      }
      if (tokens[j] && tokens[j].v === '{') {
        const close = matching(tokens, j);
        if (t.v === 'impl') {
          const words = implWords(tokens, i + 1, j);
          const label = text.slice(t.s, tokens[j].s).replace(/\s+/g, ' ').trim();
          items.push({ kind: 'impl', name: label, s: t.s, e: tokens[j - 1].e, full: [t.s, close > 0 ? tokens[close].e : t.e], docs });
          stack.push({ kind: 'impl', words, label, close });
        } else {
          const n = tokens[i + 1];
          items.push({ kind: 'trait', name: n.v, s: n.s, e: n.e, full: [t.s, close > 0 ? tokens[close].e : n.e], docs, attrs });
          stack.push({ kind: 'trait', name: n.v, label: n.v, words: [n.v], close });
        }
        i = j; attrs = []; docs = []; continue;
      }
    }
    if (t.k === 'id' && t.v === 'fn' && tokens[i + 1] && tokens[i + 1].k === 'id') {
      const n = tokens[i + 1];
      // signature: up to the body's '{' or ';' at bracket depth 0, skipping contract blocks
      const clauses = [];
      let j = i + 2, depth = 0, angle = 0;
      for (; j < tokens.length; j++) {
        const v = tokens[j].v, k = tokens[j].k;
        if (k === 'id' && CLAUSES.has(v) && depth === 0) {
          const a = tokens[j + 1], b = tokens[j + 2];
          const open = a && a.v === '{' ? j + 1 : a && a.k === 'id' && b && b.v === '{' ? j + 2 : -1;
          if (open > 0) {
            const close = matching(tokens, open);
            if (close < 0) { problems.push({ s: tokens[open].s, e: tokens[open].e, severity: 'error', message: `This ${v} clause is never closed.` }); j = tokens.length; break; }
            clauses.push({ kind: v, name: open === j + 2 ? a.v : undefined, text: text.slice(tokens[j].s, tokens[close].e), s: tokens[j].s, e: tokens[close].e });
            scanSpecs(tokens[open].e, tokens[close].s);
            j = close; continue;
          }
        }
        if (v === '(' || v === '[') depth++;
        else if (v === ')' || v === ']') depth--;
        else if (v === '<' && depth === 0) angle++;
        else if (v === '>' && depth === 0 && angle > 0) angle--;
        else if (depth === 0 && (v === '{' || v === ';')) break;
      }
      const sigEnd = tokens[j] ? tokens[j].s : text.length;
      // include modifiers before `fn`: pub, pub(crate), unsafe, const, async, extern "C"
      let first = i;
      while (first > 0) {
        const p = tokens[first - 1];
        if (p.k === 'id' && ['pub', 'unsafe', 'const', 'async', 'extern', 'default'].includes(p.v)) first--;
        else if (p.k === 'str' && tokens[first - 2] && tokens[first - 2].v === 'extern') first--;
        else if (p.v === ')' && tokens[first - 3] && tokens[first - 3].v === '(' && tokens[first - 4] && tokens[first - 4].v === 'pub') first -= 3;
        else break;
      }
      const o = owner();
      const path = scopePath();
      const tail = [...(o ? (o.kind === 'impl' ? ['impl', ...o.words] : [o.name]) : []), n.v].join('-');
      const proofKey = [...path, tail].join('-');
      const closeBody = tokens[j] && tokens[j].v === '{' ? matching(tokens, j) : -1;
      items.push({
        kind: o ? 'method' : 'fn', name: n.v, s: n.s, e: n.e,
        full: [tokens[first].s, closeBody > 0 ? tokens[closeBody].e : sigEnd],
        signature: text.slice(tokens[first].s, sigEnd).replace(/\s+$/, ''),
        clauses, attrs, docs, container: o ? o.label : undefined, proofKey, tail, nested: inBody(),
      });
      if (tokens[j] && tokens[j].v === '{') { stack.push({ kind: 'body', close: closeBody }); i = j; }
      else i = j;
      attrs = []; docs = []; continue;
    }
    if (t.k === 'id' && ITEM_KINDS.has(t.v) && tokens[i + 1] && tokens[i + 1].k === 'id' && !(t.v === 'const' && tokens[i + 1].v === 'fn')) {
      const n = tokens[i + 1];
      if (!(t.v === 'type' && inBody())) {
        const o = owner();
        items.push({ kind: t.v, name: n.v, s: n.s, e: n.e, full: [t.s, n.e], docs, attrs, container: o ? o.label : undefined, nested: inBody() });
      }
      attrs = []; docs = [];
      continue;
    }
    if (t.k === 'p' && t.v === '{') { stack.push({ kind: 'block', close: matching(tokens, i) }); continue; }
    if (t.k === 'p' && t.v === '}') {
      if (stack.length) stack.pop();
      else problems.push({ s: t.s, e: t.e, severity: 'error', message: 'This `}` has no matching `{`.' });
      continue;
    }
    if (t.k === 'p' && t.v === ';') { attrs = []; docs = []; }
  }
  for (const f of stack) {
    if (f.close < 0) { /* reported where it opened, below */ }
  }
  // unclosed braces at end of file
  const opens = [];
  for (const t of tokens) {
    if (t.k !== 'p') continue;
    if (t.v === '{' || t.v === '(' || t.v === '[') opens.push(t);
    else if (t.v in CLOSE) {
      if (opens.length && opens[opens.length - 1].v === CLOSE[t.v]) opens.pop();
      else if (opens.length) { problems.push({ s: t.s, e: t.e, severity: 'error', message: `Expected \`${OPEN[opens[opens.length - 1].v]}\` here, found \`${t.v}\`.` }); break; }
    }
  }
  if (opens.length && !problems.some((p) => p.message.includes('never closed'))) {
    const t = opens[opens.length - 1];
    problems.push({ s: t.s, e: t.e, severity: 'error', message: `This \`${t.v}\` is never closed.` });
  }
  return { items, specRefs, problems, mods, tokens };
}

module.exports = { indexRattle, modulePathOf, CLAUSES };
