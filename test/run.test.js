'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runTarget, findRattleRun, runCommand } = require('../src/run');

const has = (...files) => (p) => files.includes(p);

test('a file in the src of a program runs the whole crate', () => {
  const exists = has('C:\\w\\my app\\src\\main.rt');
  assert.strictEqual(runTarget('C:\\w\\my app\\src\\main.rt', exists), 'C:\\w\\my app');
  assert.strictEqual(runTarget('C:\\w\\my app\\src\\a\\b.rt', exists), 'C:\\w\\my app');
});

test('any other file runs by itself', () => {
  const exists = has('C:\\w\\app\\src\\main.rt');
  assert.strictEqual(runTarget('C:\\w\\hello.rt', exists), 'C:\\w\\hello.rt');
  assert.strictEqual(runTarget('C:\\w\\app\\examples\\x.rt', exists), 'C:\\w\\app\\examples\\x.rt');
  assert.strictEqual(runTarget('C:\\src\\hello.rt', exists), 'C:\\src\\hello.rt');
});

test('rattle-run comes from PATH, then from where the installer puts it', () => {
  const env = { Path: 'C:\\x;;"D:\\r w\\bin";.', LOCALAPPDATA: 'C:\\L' };
  const onPath = 'D:\\r w\\bin\\rattle-run.ps1', installed = 'C:\\L\\Programs\\rattle-win\\bin\\rattle-run.ps1';
  assert.strictEqual(findRattleRun({ folder: '', env, exists: has(onPath, installed) }), onPath);
  assert.strictEqual(findRattleRun({ folder: '', env, exists: has(installed) }), installed);
  assert.strictEqual(findRattleRun({ folder: '', env, exists: has('rattle-run.ps1') }), undefined);
});

test('the setting names the toolchain or its bin, and nothing else is used then', () => {
  const env = { PATH: 'C:\\x' };
  const exists = has('E:\\rw\\bin\\rattle-run.ps1', 'C:\\x\\rattle-run.ps1');
  assert.strictEqual(findRattleRun({ folder: 'E:\\rw', env, exists }), 'E:\\rw\\bin\\rattle-run.ps1');
  assert.strictEqual(findRattleRun({ folder: 'E:\\rw\\bin', env, exists }), 'E:\\rw\\bin\\rattle-run.ps1');
  assert.strictEqual(findRattleRun({ folder: 'E:\\no', env, exists }), undefined);
});

test('the paths are words of their own', () => {
  const { args } = runCommand('C:\\r w\\rattle-run.ps1', 'C:\\a & b\\100%\\x.rt');
  assert.deepStrictEqual(args.slice(-3), ['-File', 'C:\\r w\\rattle-run.ps1', 'C:\\a & b\\100%\\x.rt']);
});
