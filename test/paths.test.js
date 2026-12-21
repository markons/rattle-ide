'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toWslPath, shQuote, ruleName, findCrate, fillTemplate } = require('../src/paths');

test('Windows paths map to /mnt', () => {
  assert.strictEqual(toWslPath('C:\\Users\\me\\a b.rt'), '/mnt/c/Users/me/a b.rt');
  assert.strictEqual(toWslPath('\\\\wsl$\\Ubuntu\\home\\me\\x.rt'), '/home/me/x.rt');
  assert.strictEqual(toWslPath('\\\\wsl.localhost\\Ubuntu-24.04\\home\\me'), '/home/me');
  assert.strictEqual(toWslPath('/home/me/x.rt'), '/home/me/x.rt');
});

test('shell quoting', () => {
  assert.strictEqual(shQuote('/mnt/c/a.rt'), '/mnt/c/a.rt');
  assert.strictEqual(shQuote("it's here"), "'it'\\''s here'");
});

test('rule name from a BUILD file', () => {
  assert.strictEqual(ruleName('program_test(\n    name = "cat",\n    input = "src/main.rt",\n)'), 'cat');
  assert.strictEqual(ruleName('# empty'), undefined);
});

test('findCrate walks up to the package and the workspace', () => {
  const files = {
    '/w/rattle/MODULE.bazel': '',
    '/w/rattle/tests/programs/cat/BUILD.bazel': 'program_test(name = "cat")',
    '/w/rattle/tests/programs/cat/src/main.rt': '',
  };
  const fs = { exists: (p) => p in files, read: (p) => files[p] };
  const c = findCrate('/w/rattle/tests/programs/cat/src/main.rt', fs, '/');
  assert.deepStrictEqual(c, {
    workspaceRoot: '/w/rattle',
    packageDir: '/w/rattle/tests/programs/cat',
    package: 'tests/programs/cat',
    name: 'cat',
    root: '/w/rattle/tests/programs/cat/src/main.rt',
    label: '//tests/programs/cat:cat',
  });
});

test('findCrate works with Windows separators', () => {
  const files = {
    'C:\\r\\MODULE.bazel': '',
    'C:\\r\\lib\\x\\BUILD.bazel': 'rattle_library(name = "x")',
    'C:\\r\\lib\\x\\src\\lib.rt': '',
  };
  const fs = { exists: (p) => p in files, read: (p) => files[p] };
  const c = findCrate('C:\\r\\lib\\x\\proofs\\Lib.antt', fs, '\\');
  assert.strictEqual(c.label, '//lib/x:x');
  assert.strictEqual(c.root, 'C:\\r\\lib\\x\\src\\lib.rt');
});

test('findCrate gives undefined outside a workspace', () => {
  const fs = { exists: () => false, read: () => '' };
  assert.strictEqual(findCrate('/tmp/a.rt', fs, '/'), undefined);
});

test('templates', () => {
  assert.strictEqual(fillTemplate('bazel run ${label}.dev ${x}', { label: '//a:b' }), 'bazel run //a:b.dev ${x}');
});
