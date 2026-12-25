# Rattle IDE

Editor support for [Rattle](https://github.com/anthropics/rattle), Anthropic's Rust-like language whose programs are proved correct down to x86 machine code, and for AnTT, the proof language its contracts and proofs are written in. It works in VS Code and in VS Code forks that install `.vsix` files.

This is an unofficial project. Rattle itself is an unmaintained research preview.

## What it does

- **A language server** (`server/server.js`, plain LSP, no Rattle compiler needed). It indexes the crate a file belongs to: `src/`, `specs/`, `proofs/` and `lemmas/` under the folder with `BUILD.bazel`.
  - **Proof links.** Each function shows a lens, either `proof: proofs/Generic.antt:28` or `no proof record`. Go to definition on a function's name jumps to its proof, and on `needs.f-needs` in a proof it jumps back to `f`. Names follow the compiler's scheme (`bytes-read_byte`, `impl-Stack-N-T-push`, `impl-Allocator-for-A-allocate`). On Rattle's own repository, 338 of 361 proof records link (93.6%); most of the rest belong to functions that macros generate.
  - **Go to definition** from `specs.larger` (or `specs.search.starts_with`) to its AnTT definition, and between items in `.rt` and `.antt` files of the crate.
  - **Hover**: the function's signature with its contract, its doc comment and its proof; the AnTT signature and comment of a spec; explanations of `requires`, `ensures`, `ghost`, `prove!`, `#[total]`, `#[never_panics]` and the like.
  - **Outline and workspace symbols** for both languages.
  - **Diagnostics**: unclosed contract, ghost and `prove!` blocks, mismatched brackets, reserved words, and `specs.X` names that no `specs/` file defines or imports. Across all 8,002 `.rt` files of Rattle's repository there are no false alarms, and all 14,435 `specs.` references resolve.
  - It doesn't know types or proofs; only the Rattle compiler and AnTT do. See `docs/antt-lsp-on-windows.md`.
- **Highlighting for `.rt` files.** Keywords come from the compiler's own list (`rattle/compiler/syntax/src/keyword.rt`). Text inside `requires`, `ensures`, `always`, `total_if`, `panics_only_if`, `canceled` and `spec` clauses, `ghost` items and `prove! { … }` is highlighted as AnTT. Proof attributes such as `#[total]` and `#[never_panics]` stand out, and reserved words are marked.
- **Highlighting for `.antt` files**, using the official AnTT grammar from `antt/editors/`.
- **Symbol input.** Type `\to`, `\==`, `\N`, `\mapsto`, `\lambda` or `\x` and a space, and they become `→ ≡ ℕ ↦ λ ×`. Typing `\` also lists every symbol, and **Rattle: Insert symbol…** opens a searchable list. The AnTT primer notes that `→ λ × ≡ ↦ 𝕀` have no ASCII spelling.
- **Snippets** for total functions with contracts, structs with ghost invariants, `impl Model`, `prove!`, proof records, loop invariants, `elim` and holes.
- **Rattle: Prove this package** runs `cargo-rattle prove` on the package (the folder with `Rattle.json`) that the open file belongs to.
  - Broken promises and compile errors appear in the Problems panel. A broken promise is marked where it fails, with the values that break it when the prover gives them.
  - The status bar says `proved` only for the text that was proved, and changes as soon as you edit it.
  - **Rattle: Show the last prove output** has the known facts and a proof skeleton for each open goal.
  - It needs [rattle-foundation's build](https://github.com/rattle-foundation/rattle) in `~/.rattle` or on `PATH`, in WSL on Windows. Set `rattle.wslDistro` if that isn't your default distribution.
- **Rattle: Run this file** (the ▶ button at the top right of a `.rt` file, on Windows) compiles the program to a native `.exe` and runs it in the terminal.
  - A file in the `src/` of a crate with `src/main.rt` runs the whole crate; any other file runs by itself. Unsaved changes are saved first.
  - It doesn't check contracts. Use **Prove this package** for that.
  - It needs the native Windows toolchain [Rattle-Wins-11](https://github.com/dreman1166-maker/Rattle-Wins-11), not WSL. Set `rattle.windowsToolchain` if it isn't on `PATH` or in its usual folder.
- **Commands**, run in WSL on Windows because Rattle runs only on x86-64 Linux:
  - **Rattle: Check proofs of this crate** runs `bazel run //PACKAGE:NAME.dev` (the GUIDE's incremental check) in the crate's Bazel workspace. For a package with `Rattle.json` and no Bazel it does the same as **Prove this package**.
  - **Rattle: Build without proofs** runs `rattle build --unproved --watch …`. Change `rattle.buildCommand` to add dependencies.
  - **Rattle: Format this file** runs the repository's formatter, `//tools/format/cli:rattle_format`.

## Install

```
npm run package
code --install-extension rattle-ide-0.4.0.vsix
```

## Samples

- `examples/rattle_hello`: a small package with a contract. Open `src/main.rt` and click ▶ to run it, or use **Prove this package**.
- `test/fixtures/demo`: a program that uses the library crate `test/fixtures/a`. The ▶ button doesn't pass libraries yet, so run it on Windows from `test/fixtures`:

  ```
  rattle-run --dep a=a\src\lib.rt demo
  ```

## Other editors (RustRover, Neovim, …)

The language server speaks standard LSP over stdio and needs only Node.js:

```
node /path/to/rattle-ide/server/server.js --stdio
```

In RustRover or another JetBrains IDE, install the LSP4IJ plugin, add a new language server with that command, and map the file name patterns `*.rt` and `*.antt` to it. Code lenses there show the proof locations but don't open them, since the jump command belongs to the VS Code extension; go to definition on a function's name does the same.

## Settings

- `rattle.languageServer.enabled`: turn the language server on or off (reload the window after changing it).
- `rattle.input.autoReplace`: turn symbol replacement on or off.
- `rattle.windowsToolchain`: the folder of the native Windows toolchain, for **Run this file**.
- `rattle.useWsl`, `rattle.wslDistro`: where commands run on Windows.
- `rattle.repoRoot`: the Linux path of your Rattle checkout, for formatting files outside it.
- `rattle.buildCommand`, `rattle.checkCommand`, `rattle.formatCommand`: command templates with `${name}`, `${label}`, `${root}`, `${packageDir}` and `${file}`.

## Tests

- `npm test`: unit tests, and an end-to-end test that starts the language server over stdio on the sample crate in `test/fixtures/a`.
- `npm run test:vscode`: proves a real package inside a real VS Code window with a temporary profile. Set `VSCODE` to the path of `Code.exe` and, if needed, `RATTLE_DISTRO`, and `RATTLE_NO_DISTRO` to a distribution without cargo-rattle.
- `npm run test:vscode:run`: the same for **Run this file**, on Windows with the native toolchain. It also uses `VSCODE`.
- `node test/corpus-index.js PATH_TO_RATTLE_CHECKOUT`: runs the indexers over the whole repository and reports false alarms, proof-link coverage and unresolved `specs.` names.
- `npm run test:grammar`: scope assertions in `test/grammar/*.test.rt`.
- `npm run test:corpus -- PATH_TO_RATTLE_CHECKOUT`: tokenizes every `.rt` file in the repository and reports any file where a contract, ghost item or comment fails to close. At upstream commit 3237c14, 8,001 of 8,002 files pass. The one exception is a deliberately malformed error test.

## Not yet

- Type-aware features (completion of methods, types on hover): these need the Rattle compiler.
- Connecting AnTT's own language server (`antt lsp`, built in WSL) and Agda-style goal display for holes; see `docs/antt-lsp-on-windows.md`.
- Quick fixes that insert the proof skeletons, and Problems-panel entries for the Bazel commands.

## License

Apache-2.0. `syntaxes/antt.tmLanguage.json` is copied unchanged from the Rattle repository (Copyright 2026 Anthropic PBC, Apache-2.0); see NOTICE.
