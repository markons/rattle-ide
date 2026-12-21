'use strict';
// Runs the indexers over a Rattle git checkout and reports:
//  1. problems reported in files of the repository (which build, so these are false alarms,
//     except in the compiler's error tests),
//  2. how many needs.KEY-needs records in proofs/ match a function's proof key in src/.
// Usage: node test/corpus-index.js PATH_TO_RATTLE_CHECKOUT [--show N]
const { execFileSync } = require('child_process');
const path = require('path').posix;
const { indexRattle, modulePathOf } = require('../server/index-rt');
const { indexAntt } = require('../server/index-antt');

const repo = process.argv[2];
const show = Number((process.argv.indexOf('--show') > 0 && process.argv[process.argv.indexOf('--show') + 1]) || 8);

const tree = execFileSync('git', ['-C', repo, 'ls-tree', '-r', 'HEAD'], { maxBuffer: 1 << 28 }).toString().split('\n').filter(Boolean)
  .map((l) => { const [meta, name] = l.split('\t'); return { mode: meta.split(' ')[0], name }; });
const all = tree.map((e) => e.name);
const links = new Set(tree.filter((e) => e.mode === '120000').map((e) => e.name));
const wanted = all.filter((n) => n.endsWith('.rt') || n.endsWith('.antt'));
const readBlobs = (names) => {
  const blobs = execFileSync('git', ['-C', repo, 'cat-file', '--batch'], { input: names.map((n) => `HEAD:${n}`).join('\n') + '\n', maxBuffer: 1 << 30 });
  const out = new Map();
  let at = 0;
  for (const name of names) {
    const nl = blobs.indexOf(10, at);
    const head = blobs.slice(at, nl).toString().split(' ');
    if (head[1] === 'missing') { at = nl + 1; continue; }
    const size = Number(head[2]);
    out.set(name, blobs.slice(nl + 1, nl + 1 + size).toString('utf8'));
    at = nl + 1 + size + 1;
  }
  return out;
};
const text = readBlobs(wanted);
// A symlink's blob is its target path: read the target instead (one level is enough here).
const targets = new Map();
for (const name of wanted) if (links.has(name)) targets.set(name, path.normalize(path.join(path.dirname(name), text.get(name).trim())));
const resolved = readBlobs([...new Set(targets.values())]);
for (const [name, target] of targets) { if (resolved.has(target)) text.set(name, resolved.get(target)); else text.delete(name); }
const builds = new Set(all.filter((n) => n.endsWith('/BUILD.bazel')).map((n) => path.dirname(n)));
const crateOf = (file) => {
  let d = path.dirname(file);
  while (d !== '.' && d !== '/') { if (builds.has(d)) return d; d = path.dirname(d); }
  return undefined;
};

const isErrorTest = (n) => /\/(errors|reject|fail|failing|rejects|bad)\b|_fails?\b|\/tests\/errors\//.test(n);
let falseAlarms = [], errorTestProblems = 0, rtFiles = 0, fnCount = 0, anttProblems = [];
const crates = new Map(); // crate -> { keys:Set, needs:[] }
const crateEntry = (c) => { if (!crates.has(c)) crates.set(c, { fns: [], needs: [] }); return crates.get(c); };
const { linkProofs } = require('../server/links');

const t0 = Date.now();
for (const [name, src] of text) {
  const crate = crateOf(name);
  if (name.endsWith('.rt')) {
    rtFiles++;
    const rel = crate && name.startsWith(crate + '/src/') ? name.slice(crate.length + 5) : undefined;
    const idx = indexRattle(src, { modulePath: modulePathOf(rel) });
    const fns = idx.items.filter((i) => i.kind === 'fn' || i.kind === 'method');
    fnCount += fns.length;
    if (crate) crateEntry(crate).fns.push(...fns.map((f) => ({ proofKey: f.proofKey, tail: f.tail, name: f.name, file: name })));
    if (idx.problems.length) {
      if (isErrorTest(name)) errorTestProblems++;
      else falseAlarms.push(`${name}: ${idx.problems[0].message} @${src.slice(0, idx.problems[0].s).split('\n').length}`);
    }
  } else if (crate && /\/proofs\//.test(name)) {
    const idx = indexAntt(src);
    crateEntry(crate).needs.push(...idx.needs.map((n) => ({ key: n.key, file: name, line: n.line + 1 })));
    if (idx.problems.length) anttProblems.push(name);
  }
}
let total = 0, matched = 0, closures = 0;
const how = { exact: 0, suffix: 0, name: 0 };
const misses = [];
for (const [, c] of crates) {
  const needs = c.needs.filter((n) => { if (/-closure-\d+-/.test(n.key)) { closures++; return false; } return true; });
  const links = linkProofs(c.fns, needs);
  for (const n of needs) {
    total++;
    const l = links.get(n);
    if (l) { matched++; how[l.how]++; } else misses.push(`${n.file}:${n.line} ${n.key}`);
  }
}
// Unresolved specs.X references, through the same Crate model the editor uses.
const { Crate } = require('../server/crate');
const byCrate = new Map();
for (const [name, src] of text) {
  const c = crateOf(name);
  if (!c) continue;
  const part = name.slice(c.length + 1).split('/')[0];
  if (!['src', 'specs', 'proofs', 'lemmas'].includes(part)) continue;
  if (!byCrate.has(c)) byCrate.set(c, new Map());
  byCrate.get(c).set(name, src);
}
let specRefs = 0, unresolved = [];
for (const [c, files] of byCrate) {
  const crate = new Crate(c, files, path);
  for (const f of files.keys()) {
    if (!f.endsWith('.rt')) continue;
    if (crate.hasSpecs()) specRefs += crate.rt.get(f).specRefs.length;
    for (const r of crate.unresolvedSpecs(f)) unresolved.push(`${f}: specs.${r.path.join('.')}`);
  }
}
console.log(`${rtFiles} .rt files, ${fnCount} functions indexed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`problems: ${falseAlarms.length} false alarms in files that build, ${errorTestProblems} in error tests, ${anttProblems.length} in .antt proofs`);
falseAlarms.slice(0, show).forEach((f) => console.log('  ' + f));
console.log(`proof links: ${matched}/${total} needs records match a function (${(100 * matched / Math.max(total, 1)).toFixed(1)}%: ${how.exact} exact, ${how.suffix} by suffix, ${how.name} by unique name), ${closures} closure records not linked`);
misses.slice(0, show).forEach((m) => console.log('  miss ' + m));
console.log(`specs references: ${specRefs} in crates with specs/, ${unresolved.length} not found (would be warnings)`);
unresolved.slice(0, show).forEach((u) => console.log('  ' + u));
