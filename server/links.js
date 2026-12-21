'use strict';
// Links a crate's functions (from src/*.rt) to the proof records in proofs/*.antt that fill
// their generated `needs.KEY-needs` record types.

/**
 * fns: [{ proofKey, tail, name, ... }]   (tail = proofKey without the module path)
 * needs: [{ key, ... }]
 * Returns Map(need -> { fn, how }) with how 'exact', 'suffix' or 'name'.
 */
function linkProofs(fns, needs) {
  const byKey = new Map(), byName = new Map();
  for (const f of fns) {
    if (!byKey.has(f.proofKey)) byKey.set(f.proofKey, []);
    byKey.get(f.proofKey).push(f);
    if (!byName.has(f.name)) byName.set(f.name, []);
    byName.get(f.name).push(f);
  }
  const out = new Map();
  for (const n of needs) {
    const exact = byKey.get(n.key);
    if (exact) { out.set(n, { fn: exact[0], how: 'exact' }); continue; }
    const last = n.key.split('-').pop();
    const sameName = byName.get(last) || [];
    const suffix = sameName.filter((f) => n.key === f.tail || n.key.endsWith('-' + f.tail));
    if (suffix.length === 1) { out.set(n, { fn: suffix[0], how: 'suffix' }); continue; }
    if (suffix.length === 0 && sameName.length === 1) out.set(n, { fn: sameName[0], how: 'name' });
  }
  return out;
}

module.exports = { linkProofs };
