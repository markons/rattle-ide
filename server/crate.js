'use strict';
// A Rattle crate: src/**/*.rt, specs/**/*.antt, proofs/**/*.antt and lemmas/**/*.antt under one
// folder (the one with BUILD.bazel). Indexes them and answers cross-file questions.
const path = require('path');
const { indexRattle, modulePathOf } = require('./index-rt');
const { indexAntt } = require('./index-antt');
const { linkProofs } = require('./links');

const PARTS = ['src', 'specs', 'proofs', 'lemmas'];

/** The crate folder for a file: nearest BUILD.bazel above it, else the parent of src/specs/proofs/lemmas. */
function crateRootOf(file, exists, P = path) {
  let dir = P.dirname(file);
  for (let d = dir; ; ) {
    if (exists(P.join(d, 'BUILD.bazel'))) return d;
    const up = P.dirname(d);
    if (up === d) break;
    d = up;
  }
  const parts = dir.split(P.sep);
  const at = parts.map((p, i) => (PARTS.includes(p) ? i : -1)).filter((i) => i > 0).pop();
  return at > 0 ? parts.slice(0, at).join(P.sep) : dir;
}

class Crate {
  /** files: Map(absPath -> text) for every file of the crate. */
  constructor(root, files, P = path) {
    this.root = root;
    this.P = P;
    this.rt = new Map();
    this.antt = new Map();
    for (const [file, text] of files) this.update(file, text, false);
    this.relink();
  }

  part(file) {
    const rel = this.P.relative(this.root, file).split(this.P.sep);
    return { part: rel[0], rest: rel.slice(1).join('/') };
  }

  update(file, text, relink = true) {
    const { part, rest } = this.part(file);
    if (file.endsWith('.rt')) this.rt.set(file, indexRattle(text, { modulePath: part === 'src' ? modulePathOf(rest) : [] }));
    else if (file.endsWith('.antt')) this.antt.set(file, { ...indexAntt(text), part });
    if (relink) this.relink();
  }

  remove(file) { this.rt.delete(file); this.antt.delete(file); this.relink(); }

  relink() {
    this.fns = [];
    for (const [file, idx] of this.rt) for (const it of idx.items) if (it.kind === 'fn' || it.kind === 'method') this.fns.push({ ...it, file });
    this.needs = [];
    for (const [file, idx] of this.antt) if (idx.part === 'proofs') for (const n of idx.needs) this.needs.push({ ...n, file });
    const links = linkProofs(this.fns, this.needs.filter((n) => !/-closure-\d+-/.test(n.key)));
    this.proofOf = new Map();   // fn file:offset -> need
    this.fnOf = new Map();      // need -> fn
    for (const [n, l] of links) {
      this.fnOf.set(n, l);
      const k = `${l.fn.file}:${l.fn.s}`;
      if (!this.proofOf.has(k)) this.proofOf.set(k, { ...n, how: l.how });
    }
    this.specNames = new Set();
    for (const [file, idx] of this.antt) {
      if (idx.part !== 'specs') continue;
      // a file is a module too: specs/Search.antt answers specs.search.X
      const stem = this.P.basename(file, '.antt');
      this.specNames.add(stem); this.specNames.add(stem.toLowerCase());
      for (const d of idx.defs) this.specNames.add(d.name);
      for (const i of idx.imports) this.specNames.add(i.name);
    }
  }

  hasSpecs() { return [...this.antt.values()].some((a) => a.part === 'specs'); }

  proofFor(fn, file) { return this.proofOf.get(`${file}:${fn.s}`); }

  /** AnTT definitions named `name` in the given parts, best match first (`hint` = file stem). */
  anttDefs(name, parts = ['specs', 'proofs', 'lemmas'], hint) {
    const out = [];
    for (const [file, idx] of this.antt) {
      if (!parts.includes(idx.part)) continue;
      for (const d of idx.defs) if (d.name === name) out.push({ file, line: d.line, s: d.s, e: d.e, def: d, part: idx.part });
      for (const i of idx.imports) if (i.name === name) out.push({ file, line: i.line, s: i.s, e: i.e, imp: i, part: idx.part });
    }
    const score = (r) => (r.def ? 0 : 2) + (hint && this.P.basename(r.file, '.antt').toLowerCase() === hint.toLowerCase() ? -1 : 0);
    return out.sort((a, b) => score(a) - score(b));
  }

  /** Rattle items named `name`, those in `file` first. */
  rtItems(name, file) {
    const out = [];
    for (const [f, idx] of this.rt) for (const it of idx.items) if (it.name === name && it.kind !== 'impl') out.push({ file: f, item: it });
    return out.sort((a, b) => (a.file === file ? 0 : 1) - (b.file === file ? 0 : 1));
  }

  /** specs.X references in a .rt file that no specs/ file defines or imports. */
  unresolvedSpecs(file) {
    const idx = this.rt.get(file);
    if (!idx || !this.hasSpecs()) return [];
    return idx.specRefs.filter((r) => !this.specNames.has(r.name) && !(r.path.length > 1 && this.specNames.has(r.path[0])));
  }
}

module.exports = { Crate, crateRootOf, PARTS };
