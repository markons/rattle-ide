'use strict';
// Hover texts for Rattle's contract words and attributes, after rattle/docs/GUIDE.md and
// rattle/docs/REFERENCE.md (commit 3237c14).

const DOCS = {
  requires: '**requires** `{ … }`: a precondition. Every caller must prove it, and the body may assume it. With a name, `requires io { … }`, it states what the I/O log holds before the call.',
  ensures: '**ensures** `{ … }`: a postcondition about `result` and the values behind `&mut` (`x.old` at the call, `x.new` when the borrow ends). The body must prove it. A named clause such as `ensures sum { … }` gives its goal a name.',
  always: '**always** `io { … }`: an invariant of an effect, which holds after every step of the I/O log, not only at the end.',
  total_if: '**total_if** `{ … }`: the function terminates and does not panic whenever this holds.',
  panics_only_if: '**panics_only_if** `{ … }`: the function may panic only when this holds.',
  canceled: '**canceled** `{ … }`: what holds if the call is canceled (for example a future dropped before it finishes).',
  spec: '**spec** `{ … }`: an explicit specification of the effects a function may have.',
  ghost: '**ghost**: code and data for proofs only, with no run-time cost. `ghost name: { … }` in a struct is an invariant every value must satisfy; `ghost { from … use … };` imports AnTT names.',
  'prove': '**prove!** `{ … }`: a proof obligation at this point of the body. The build must prove the AnTT proposition from what is known here.',
  unsafe: '**unsafe**: allowed, and verified like everything else. Raw-pointer code usually needs a handwritten proof in separation logic (see BY_HAND.md).',
  Model: '**Model**: the trait that says what a type means in specs. `ghost Value = { … }` is the type of its meaning and `ghost TypeName = { λ … }` maps fields to it.',
  'antt:needs': '**needs**: the record types the compiler generates for a crate\'s proof goals. `needs.f-needs` has one field for each goal of the function `f`; a proof is a value of that type.',
  'antt:record': '**record** `{ field = … }`: a record value. A proof of `needs.f-needs` is a record with one field per goal.',
  'antt:elim': '**elim** `x [ A ↦ … | B ↦ … ]`: case analysis on `x`.',
  'antt:λ': '**λ** `x. e`: a function. Type it with `\\lambda` or `\\Gl`.',
  'antt:?': '**?**: a hole. The build prints what is needed here.',
};

const ATTRS = {
  total: '**#[total]**: the function must terminate and never panic. The build fails until that is proved.',
  never_panics: '**#[never_panics]**: the function must never panic, but it may run forever.',
  partial: '**#[partial]**: the function may run forever or panic; no termination proof is required.',
  unconfined: '**#[unconfined]**: the function may perform any I/O, so it can call `println!`. An unconfined function can\'t be total or have an `ensures`.',
  'dialect(Rust)': '**#![dialect(Rust)]**: this file uses Rust\'s panic and drop rules and takes no contracts. The prover shows memory safety only, not correctness.',
  'derive(Drop)': '**#[derive(Drop)]**: values of this type may be dropped implicitly. Rattle types are linear by default: each value must be used exactly once.',
};

/** Hover text when the position is inside an attribute such as #[total]. */
function attributeDoc(line, ch) {
  const re = /#!?\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(line))) {
    if (ch < m.index || ch > m.index + m[0].length) continue;
    const inner = m[1].replace(/\s+/g, '');
    for (const key of Object.keys(ATTRS)) if (inner === key || inner.startsWith(key + '(') || inner.split(',').includes(key)) return ATTRS[key];
    const d = /^derive\((.*)\)$/.exec(inner);
    if (d && d[1].split(',').includes('Drop')) return ATTRS['derive(Drop)'];
  }
  return undefined;
}

module.exports = { DOCS, ATTRS, attributeDoc };
