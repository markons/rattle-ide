'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { indexRattle, modulePathOf } = require('../server/index-rt');
const { indexAntt } = require('../server/index-antt');

const MAX = `
/// The larger of two bytes.
#[total]
pub fn max(x: u8, y: u8) -> u8
    ensures { result ≡ specs.larger x y }
{
    if x < y { y } else { x }
}
`;

test('a function with a contract, attribute and doc', () => {
  const { items, specRefs, problems } = indexRattle(MAX);
  assert.strictEqual(items.length, 1);
  const f = items[0];
  assert.strictEqual(f.kind, 'fn');
  assert.strictEqual(f.name, 'max');
  assert.deepStrictEqual(f.attrs, ['total']);
  assert.deepStrictEqual(f.docs, ['The larger of two bytes.']);
  assert.strictEqual(f.clauses.length, 1);
  assert.strictEqual(f.clauses[0].kind, 'ensures');
  assert.strictEqual(f.proofKey, 'max');
  assert.match(f.signature, /^pub fn max\(x: u8, y: u8\) -> u8\n\s+ensures \{ result ≡ specs\.larger x y \}$/);
  assert.deepStrictEqual(specRefs.map((r) => r.name), ['larger']);
  assert.deepStrictEqual(problems, []);
});

test('named effect clauses and Result types', () => {
  const src = `fn write_all(mut bytes: &[u8]) -> Result<(), Errno>
requires io { specs.Behind io.old bytes.now × (length bytes.now ≤ 4096) }
always io { specs.Own specs.Copying io.log }
ensures io { elim result [ Ok _ ↦ specs.Behind io.new [] | Err _ ↦ specs.HasFailed io.new ] }
{
    while bytes.len() > 0 {
        let written = io::write(OUTPUT, bytes)?;
        bytes = bytes.split_at(written).1;
    }
    Ok(())
}`;
  const { items, specRefs, problems } = indexRattle(src);
  assert.deepStrictEqual(items[0].clauses.map((c) => [c.kind, c.name]), [['requires', 'io'], ['always', 'io'], ['ensures', 'io']]);
  assert.deepStrictEqual(specRefs.map((r) => r.name), ['Behind', 'Own', 'Copying', 'Behind', 'HasFailed']);
  assert.deepStrictEqual(problems, []);
});

test('proof keys for impl methods, trait impls and modules', () => {
  const src = `
mod bytes {
    pub fn read_byte() -> u8 { 0 }
}
impl<const N: usize, T> Stack<N, T> {
    pub fn push(&mut self, value: T) ensures { self.new ≡ self.old ++ [ value ] } { }
}
impl<A: Allocator> Allocator for &A {
    fn allocate(&self, size: usize) -> Option<NonNull<u8>> { None }
}
impl Drop for Baton { fn drop(self) {} }
`;
  const fns = indexRattle(src).items.filter((i) => i.kind === 'fn' || i.kind === 'method');
  assert.deepStrictEqual(fns.map((f) => f.proofKey), ['bytes-read_byte', 'impl-Stack-N-T-push', 'impl-Allocator-for-A-allocate', 'impl-Drop-for-Baton-drop']);
  assert.deepStrictEqual(indexRattle('pub fn f() {}', { modulePath: ['write'] }).items[0].proofKey, 'write-f');
});

test('struct with a ghost invariant and ghost blocks', () => {
  const src = `ghost { from Rattle.syntax.specs.Tokens use word_token };
#[derive(Drop)]
pub struct Even {
    n: u8,
    ghost even: { n % 2 ≡ 0 },
}
impl Model for Even {
    ghost Value = { ℕ };
}`;
  const { items, problems } = indexRattle(src);
  assert.deepStrictEqual(items.map((i) => [i.kind, i.name]), [['struct', 'Even'], ['ghost', 'even'], ['impl', 'impl Model for Even'], ['ghost', 'Value']]);
  assert.deepStrictEqual(items[0].attrs, ['derive(Drop)']);
  assert.deepStrictEqual(problems, []);
});

test('brace problems and reserved words', () => {
  const unclosed = indexRattle('fn f() -> u8\n    ensures { result ≡ 1\n{ 1 }');
  assert.ok(unclosed.problems.some((p) => /never closed/.test(p.message)), JSON.stringify(unclosed.problems));
  const extra = indexRattle('fn f() {}\n}');
  assert.ok(extra.problems.some((p) => /no matching/.test(p.message)));
  const reserved = indexRattle('fn f() { let box = 1; }');
  assert.ok(reserved.problems.some((p) => /reserved/.test(p.message)));
  // strings, chars and comments with braces don't count
  assert.deepStrictEqual(indexRattle('fn f() { let s = "{"; let c = \'}\'; /* { */ } // }').problems, []);
});

test('module paths from file names', () => {
  assert.deepStrictEqual(modulePathOf('lib.rt'), []);
  assert.deepStrictEqual(modulePathOf('main.rt'), []);
  assert.deepStrictEqual(modulePathOf('bytes.rt'), ['bytes']);
  assert.deepStrictEqual(modulePathOf('a/b.rt'), ['a', 'b']);
  assert.deepStrictEqual(modulePathOf('a/mod.rt'), ['a']);
});

const SPECS = `-- Copyright 2026 Anthropic PBC

-- The words of an allocator's contract.

from Prim.Native.Nat use ℕ
pub from RattleOwnership.Formula use Formula
pub from RattleOwnership.References use pointer_from as pointer
from std.List use [], ◌∷◌

-- The larger of two numbers.
abbrev pub larger : ℕ → ℕ → ℕ
larger x y = cond (ltb x y) y x

abbrev pub if_some {𝓁} : Option Pointer → (Pointer → Formula {𝓁}) → Formula {𝓁}
if_some none _ = ftrue
{- a block
   comment -}
data Shape : Type where
`;

test('AnTT definitions, docs and imports', () => {
  const { defs, imports } = indexAntt(SPECS);
  assert.deepStrictEqual(defs.map((d) => [d.kind, d.name, d.line]), [['def', 'larger', 10], ['def', 'if_some', 13], ['data', 'Shape', 17]]);
  assert.deepStrictEqual(defs[0].docs, ['The larger of two numbers.']);
  assert.strictEqual(defs[0].signature, 'abbrev pub larger : ℕ → ℕ → ℕ');
  assert.deepStrictEqual(imports.map((i) => [i.name, i.pub]), [['ℕ', false], ['Formula', true], ['pointer', true], ['[]', false], ['◌∷◌', false]]);
  const p = imports.find((i) => i.name === 'pointer');
  assert.strictEqual(SPECS.split('\n')[p.line].slice(p.s, p.e), 'pointer');
});

test('AnTT imports over several lines and with levels', () => {
  const src = `pub from Rattle.format.specs.Tables use
    distance_base, distance_extra,
    length_code_order
pub from Rattle.global.types {𝓁} use extern-Held-stage
abbrev pub x : ℕ
`;
  const { imports, defs } = indexAntt(src);
  assert.deepStrictEqual(imports.map((i) => [i.name, i.line]), [['distance_base', 1], ['distance_extra', 1], ['length_code_order', 2], ['extern-Held-stage', 3]]);
  const lines = src.split('\n');
  for (const i of imports) assert.strictEqual(lines[i.line].slice(i.s, i.e), i.name);
  assert.deepStrictEqual(defs.map((d) => d.name), ['x']);
});

test('AnTT proof records name the needs they fill', () => {
  const src = `use Rattle.a.crate.needs as needs
pub max {𝓁} : needs.max-needs {𝓁}
max = record { returns = λ known. ? }
pub impl-Allocator-for-A-allocate : (g : _) → needs.impl-Allocator-for-A-allocate-needs g
mod _ ⦃R : Resources⦄ where
  pub has_room-allocate-answer* : (e : Entry needs.has_room-subject) → needs.has_room-allocate-answer*-goal e
`;
  const { defs, needs } = indexAntt(src);
  assert.deepStrictEqual(needs.map((n) => [n.key, n.def]), [['max', 'max'], ['impl-Allocator-for-A-allocate', 'impl-Allocator-for-A-allocate']]);
  assert.ok(defs.some((d) => d.name === 'has_room-allocate-answer*'));
});
