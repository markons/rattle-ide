'use strict';
// Tokenizes every .rt file of a Rattle git checkout with the grammar and reports files that end
// inside an unclosed region (a contract, ghost item, string or comment that never closed), which
// means the grammar lost track of the braces somewhere.
// Usage: node test/corpus.js PATH_TO_RATTLE_CHECKOUT [--show N]
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vsctm = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');

const repo = process.argv[2];
const show = Number((process.argv.indexOf('--show') > 0 && process.argv[process.argv.indexOf('--show') + 1]) || 10);
const here = path.join(__dirname, '..');

async function main() {
  const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer;
  await oniguruma.loadWASM(wasm);
  const registry = new vsctm.Registry({
    onigLib: Promise.resolve({ createOnigScanner: (s) => new oniguruma.OnigScanner(s), createOnigString: (s) => new oniguruma.OnigString(s) }),
    loadGrammar: async (scope) => {
      const file = { 'source.rattle': 'rattle', 'source.antt': 'antt' }[scope];
      if (!file) return null;
      const p = path.join(here, 'syntaxes', `${file}.tmLanguage.json`);
      return vsctm.parseRawGrammar(fs.readFileSync(p, 'utf8'), p);
    },
  });
  const grammar = await registry.loadGrammar('source.rattle');

  const names = execFileSync('git', ['-C', repo, 'ls-tree', '-r', '--name-only', 'HEAD'], { maxBuffer: 1 << 28 })
    .toString().split('\n').filter((n) => n.endsWith('.rt'));
  const blobs = execFileSync('git', ['-C', repo, 'cat-file', '--batch'], { input: names.map((n) => `HEAD:${n}`).join('\n') + '\n', maxBuffer: 1 << 30 });

  let at = 0, bad = [], lines = 0;
  for (const name of names) {
    const nl = blobs.indexOf(10, at);
    const size = Number(blobs.slice(at, nl).toString().split(' ')[2]);
    const text = blobs.slice(nl + 1, nl + 1 + size).toString('utf8');
    at = nl + 1 + size + 1;
    let stack = vsctm.INITIAL;
    let firstLeak;
    const all = text.split('\n');
    lines += all.length;
    all.forEach((line, i) => {
      const r = grammar.tokenizeLine(line, stack);
      stack = r.ruleStack;
      // A Rattle item starting at column 0 inside an embedded block means a block leaked.
      if (!firstLeak && /^(pub |fn |impl |struct |enum |use |mod |#\[)/.test(line)) {
        const scopes = r.tokens[0].scopes;
        // Strings are left out: multi-line string literals legitimately hold item-like lines.
        if (scopes.some((s) => s.startsWith('meta.embedded') || s.startsWith('comment.block'))) firstLeak = i + 1;
      }
    });
    if (firstLeak) bad.push(`${name}:${firstLeak}`);
  }
  // Deliberately malformed inputs from the compiler's own error tests.
  const EXPECTED = ['rattle/tests/errors/tests/unread_text.rt'];
  const expected = bad.filter((b) => EXPECTED.includes(b.split(':')[0]));
  bad = bad.filter((b) => !EXPECTED.includes(b.split(':')[0]));
  console.log(`${names.length} files, ${lines} lines, ${bad.length} with a leaked region (${expected.length} expected, malformed on purpose)`);
  bad.slice(0, show).forEach((b) => console.log('  ' + b));
  process.exitCode = bad.length ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 2; });
