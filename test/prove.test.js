'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { findPackage, isUnder, resolveFile, proveCommand, parseProve, outcome, report } = require('../src/prove');

// Real output of `cargo-rattle prove --message-format json`, preview.2.
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'prove', name), 'utf8');
const PROVED = '{"reason":"prove-finished","version":1,"verdict":"proved","exit_status":0,"goals":0,"errors":0,"message":null}\n';

test('findPackage: nearest folder with Rattle.json', () => {
  const has = (...files) => (p) => files.includes(p);
  assert.strictEqual(findPackage('C:\\w\\p\\src\\a\\m.rt', has('C:\\w\\p\\Rattle.json', 'C:\\w\\Rattle.json'), '\\'), 'C:\\w\\p');
  assert.strictEqual(findPackage('/w/p/proofs/Lib.antt', has('/w/p/Rattle.json'), '/'), '/w/p');
  assert.strictEqual(findPackage('/w/p/src/m.rt', has(), '/'), undefined);
});

test('isUnder does not mistake a sibling for a child', () => {
  assert.ok(isUnder('C:\\w\\p', 'c:\\w\\p\\src\\m.rt', '\\'));
  assert.ok(!isUnder('C:\\w\\p', 'C:\\w\\p2\\src\\m.rt', '\\'));
  assert.ok(isUnder('/w/p', '/w/p/src/m.rt', '/'));
});

test('resolveFile: package paths, and Linux paths seen from Windows', () => {
  assert.strictEqual(resolveFile('C:\\w\\p', 'src/main.rt', 'D', '\\'), 'C:\\w\\p\\src\\main.rt');
  assert.strictEqual(resolveFile('C:\\w\\p', '/mnt/c/w/dep/src/lib.rt', 'D', '\\'), 'C:\\w\\dep\\src\\lib.rt');
  assert.strictEqual(resolveFile('C:\\w\\p', '/home/me/lib.rt', 'Ubuntu-24.04', '\\'), '\\\\wsl.localhost\\Ubuntu-24.04\\home\\me\\lib.rt');
  assert.strictEqual(resolveFile('/w/p', '/home/me/lib.rt', '', '/'), '/home/me/lib.rt');
});

test('resolveFile: no file, or a Linux path with no known distribution, falls back to Rattle.json', () => {
  assert.strictEqual(resolveFile('C:\\w\\p', null, 'D', '\\'), 'C:\\w\\p\\Rattle.json');
  assert.strictEqual(resolveFile('C:\\w\\p', '/home/me/lib.rt', '', '\\'), 'C:\\w\\p\\Rattle.json');
});

test('proveCommand: through WSL, with the folder as one argument', () => {
  const c = proveCommand('C:\\my code\\p', { wsl: true, distro: 'Ubuntu-24.04' });
  assert.strictEqual(c.command, 'wsl.exe');
  assert.deepStrictEqual(c.args.slice(0, 7), ['-d', 'Ubuntu-24.04', '--cd', '/mnt/c/my code/p', '-e', 'bash', '-c']);
  assert.match(c.args[7], /cargo-rattle prove --message-format json/);
});

test('proveCommand: a package inside WSL runs in its own distribution', () => {
  const c = proveCommand('\\\\wsl.localhost\\Debian\\home\\me\\p', { wsl: true, distro: 'Ubuntu-24.04' });
  assert.deepStrictEqual(c.args.slice(0, 4), ['-d', 'Debian', '--cd', '/home/me/p']);
  assert.strictEqual(c.distro, 'Debian');
});

test('proveCommand: default distribution, and Linux without WSL', () => {
  assert.strictEqual(proveCommand('C:\\p', { wsl: true, distro: '' }).args[0], '--cd');
  const c = proveCommand('/w/p', { wsl: false, distro: 'x' });
  assert.strictEqual(c.command, 'bash');
  assert.strictEqual(c.cwd, '/w/p');
  assert.strictEqual(c.args[0], '-c');
});

test('parseProve: an open goal marks the whole line where the promise fails, with the values', () => {
  const { problems, verdict } = parseProve(fixture('goal.jsonl'));
  assert.strictEqual(verdict, 'refused');
  assert.strictEqual(problems.length, 1);
  const p = problems[0];
  assert.deepStrictEqual([p.file, p.line, p.column, p.severity], ['src/main.rt', 7, 4, 'error']);
  assert.strictEqual(p.wholeLine, true); // a goal has a line only, a compile error an exact column
  assert.match(p.message, /^`double` returns: ⟦result ≡ x \+ x \+ 1⟧/);
  assert.match(p.message, /at `known\.args\.x` = `0`/);
});

test('parseProve: ordinary compile errors are problems too', () => {
  const { problems } = parseProve(fixture('type-error.jsonl'));
  assert.deepStrictEqual(problems.map((p) => [p.file, p.line, p.column, p.wholeLine, p.message]), [['src/main.rt', 13, 54, false, 'expected `u8`, found `&str`']]);
});

test('parseProve: a tactic that gave up is not reported as a false goal', () => {
  const text = fixture('goal.jsonl').replace('"status":"refused"', '"status":"timed_out"');
  assert.match(parseProve(text).problems[0].message, /hit a limit.*may still be true/);
});

test('parseProve: no place, warnings, and lines that are not records', () => {
  const { problems, verdict } = parseProve('hello\n{broken\n{"reason":"new-thing"}\n{"reason":"error","severity":"warning","message":"m","file":null,"line":null,"column":null}\n');
  assert.deepStrictEqual(problems.map((p) => [p.file, p.line, p.column, p.severity]), [[null, 0, 0, 'warning']]);
  assert.strictEqual(verdict, undefined);
});

const run = (stdout, code, more = {}) => outcome({ parsed: parseProve(stdout), code, stderr: '', cancelled: false, ...more });

test('outcome: proved needs the verdict, exit code 0 and no error', () => {
  assert.strictEqual(run(PROVED, 0).state, 'proved');
  assert.strictEqual(run(PROVED, 1).state, 'failed');
  assert.strictEqual(run('', 0).state, 'failed');
  assert.strictEqual(run(fixture('type-error.jsonl') + PROVED, 0).state, 'failed');
});

test('outcome: refused counts its problems', () => {
  const o = run(fixture('goal.jsonl'), 101);
  assert.strictEqual(o.state, 'refused');
  assert.match(o.message, /1 problem\b/);
});

test('outcome: a broken manifest shows the tool\'s own message', () => {
  const o = run(fixture('bad-manifest.jsonl'), 1);
  assert.strictEqual(o.state, 'failed');
  assert.match(o.message, /Rattle\.json is not readable/);
});

test('outcome: a missing cargo-rattle, a crash, and a cancelled run', () => {
  assert.strictEqual(run('', 127).state, 'missing');
  assert.match(run('', 1, { stderr: 'first\nlast words\n' }).message, /last words/);
  assert.strictEqual(run(PROVED, 0, { cancelled: true }).state, 'cancelled');
});

test('report: facts and the proof to paste are there to read', () => {
  const text = report(parseProve(fixture('goal.jsonl')));
  assert.match(text, /src\/main\.rt:8:5/);
  assert.match(text, /requires : ⟦x < 128⟧/);
  assert.match(text, /double-returns known = grind_qf/);
});
