'use strict';
// Abbreviations typed after a backslash, Agda/Lean style. The AnTT primer notes that
// → λ × ≡ ↦ 𝕀 have no ASCII spelling, so these are the only way to type them.
// Chosen from the symbols the Rattle GUIDE, REFERENCE and AnTT primer use most.
const SYMBOLS = {
  // arrows
  'to': '→', 'r': '→', '->': '→', 'mapsto': '↦', 'r|-': '↦', 'l': '←', '<-': '←', 'iff': '↔', '<->': '↔',
  // binders and type formers
  'lambda': 'λ', 'Gl': 'λ', 'fun': 'λ', 'x': '×', 'times': '×', 'Sigma': 'Σ', 'GS': 'Σ', 'Pi': 'Π', 'GP': 'Π',
  'all': '∀', 'forall': '∀', 'ex': '∃', 'exists': '∃',
  // equality and order
  '==': '≡', 'equiv': '≡', '==n': '≢', 'nequiv': '≢', 'ne': '≠', '=n': '≠', 'le': '≤', '<=': '≤', 'ge': '≥', '>=': '≥',
  'simeq': '≃', '~=': '≃',
  // number sets and intervals
  'N': 'ℕ', 'Nat': 'ℕ', 'Z': 'ℤ', 'Int': 'ℤ', 'Q': 'ℚ', 'R': 'ℝ', 'I': '𝕀', 'F': '𝔽',
  // logic and sums
  'neg': '¬', 'not': '¬', 'bot': '⊥', 'top': '⊤', 'or': '∨', 'and': '∧', 'uplus': '⊎', 'meet': '⊓', 'join': '⊔',
  '|-': '⊢', 'mid': '∣', '||': '∥',
  // lists and instance braces
  '::': '∷', 'cons': '∷', '{{': '⦃', '}}': '⦄', '<<': '«', '>>': '»',
  // levels, subscripts and misc
  'ell': 'ℓ', 'ql': '𝓁', 'level': '𝓁', '_0': '₀', '_1': '₁', '_2': '₂', '_3': '₃', '_4': '₄', 'cdot': '·', '.': '·',
  'circ': '∘', 'o': '∘', '...': '…', 'ldots': '…',
};

module.exports = { SYMBOLS };
