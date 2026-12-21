'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { afterTyping, candidates, abbrevBefore } = require('../src/abbrev');

// Simulates typing `typed` at the end of `before` and applies afterTyping's edit.
function type(before, typed) {
  const text = before + typed;
  const edit = afterTyping(text, before.length, typed);
  if (!edit) return text;
  return text.slice(0, edit.start) + edit.symbol + text.slice(edit.end);
}

test('a space finishes an abbreviation', () => {
  assert.strictEqual(type('result \\==', ' '), 'result ≡ ');
  assert.strictEqual(type('ℕ \\to', ' '), 'ℕ → ');
  assert.strictEqual(type('\\N', ' '), 'ℕ ');
});

test('a key character that extends another key waits', () => {
  // "\=" could become "\==", so typing "=" after "\=" must not replace yet
  assert.strictEqual(type('\\=', '='), '\\==');
  // "\to" then "p" -> "\top" is a key, keep waiting
  assert.strictEqual(type('\\to', 'p'), '\\top');
  assert.strictEqual(type('\\top', ' '), '⊤ ');
});

test('punctuation that cannot extend a key finishes it', () => {
  assert.strictEqual(type('(\\N', ')'), '(ℕ)');
  assert.strictEqual(type('\\lambda', '.'), 'λ.');
});

test('unknown abbreviations are left alone', () => {
  assert.strictEqual(type('\\nosuch', ' '), '\\nosuch ');
  assert.strictEqual(type('path\\\\to', ' '), 'path\\\\to ');
});

test('candidates are sorted shortest first', () => {
  assert.deepStrictEqual(candidates('to').slice(0, 2), ['to', 'top']);
});

test('abbrevBefore finds the backslash', () => {
  assert.deepStrictEqual(abbrevBefore('x \\mapsto', 9), { start: 2, key: 'mapsto' });
  assert.strictEqual(abbrevBefore('plain', 5), null);
});
