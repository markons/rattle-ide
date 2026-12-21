# Getting `antt lsp` for Rattle IDE on Windows

AnTT is the proof checker behind Rattle: contracts, specs and proofs are written in it. Its own language server, `antt lsp`, already gives errors, proof goals, hover, go-to-definition and formatting for `.antt` files. You get it by building AnTT alone, which is far smaller than bootstrapping the whole Rattle compiler.

**Conclusion: build AnTT inside WSL, not natively on Windows.** A native Windows build would need part of AnTT ported first (below). A WSL build is a documented, supported path, and the extension can talk to it from Windows.

Facts below come from the Rattle repository at commit `3237c14` (17 December 2026): `antt/README.md`, `antt/docs/tooling.md`, `antt/Cargo.toml`, `antt/rust-toolchain.toml` and the crate sources named. Times for this PC are estimates, not measurements.

## AnTT alone versus the whole Rattle compiler

| | AnTT only | Whole Rattle compiler |
|---|---|---|
| Command | `cargo build --release -p antt -p antt-core` | `./bootstrap.sh` |
| Upstream build time | about 15 minutes | 4–6 hours on 12 cores, 32 GiB |
| Memory | 9 GiB | 32 GiB machine |
| Needs | rustup, a C compiler (for `mimalloc`) | rustup, Bash 4.4+, GNU coreutils 8.31+, the x86 model, network |
| What you get | `antt`, including `antt lsp`, `antt check`, `antt info`, `antt tokens` | `build/rattle`, which builds and proves `.rt` crates |
| Platform | "only extensively tested on x86-64 Linux" | x86-64 Linux only |

The compiler bootstrap builds AnTT first, then builds the compiler five times (the last two must match byte for byte). AnTT alone is the first, small step of that.

rustup installs the pinned toolchain from `antt/rust-toolchain.toml` (`nightly-2026-08-15`) by itself.

## What `antt lsp` provides

From `antt/docs/tooling.md`: LSP over stdio, built into the one `antt` binary, with:

- **Diagnostics** on every open, change and reload: errors, warnings and **goals** (what each `?` hole still needs), each at its position. It also flags imports that changed on disk or have errors or holes.
- **Semantic tokens** (colouring by what each name is), **hover** (types, including the type expected at a record field), **go-to-definition** (including record fields and projections) and **whole-document formatting**.
- The same answers from the command line: `antt info FILE:LINE:COL` and `antt tokens FILE`, with `--json`. These suit an extension that wants one answer without running a server.

Diagnostics with goals are the Agda-style proof feedback that Rattle IDE lacks today. That's the main reason to get this running.

What it does **not** cover: `.rt` files. Rattle's own code, contracts and their goals come from the Rattle compiler (`bazel run //PKG:NAME.dev`), not from AnTT.

## Why a native Windows build won't work as-is

1. **Unix-only system calls, with no Windows fallback.** AnTT uses the `libc` crate in four crates:
   - `crates/antt-appendvec/src/reserve.rs`: `mmap`, `mprotect` and `munmap` for lazily committed memory, with no `#[cfg]` at all, so it compiles only on Unix.
   - `crates/antt-process-sys/src/lib.rs` (the `antt` binary's process code): `kill`, `getpgrp`, `tcgetpgrp`, `signal` and `prctl`.
   - `crates/antt-values/src/raw.rs` and `kernels/judge/src/raw.rs`: memory reservations, with code paths only for Linux and other Unixes (`antt_any_unix`).

   About 70 `libc` calls would need Windows versions (`VirtualAlloc`/`VirtualProtect`/`VirtualFree` for the memory, console and process APIs for the rest). It's doable as a port, but upstream won't accept it (the repo takes no contributions), and the kernel crates are part of what AnTT trusts, so changing them is delicate.
2. **Symlinks.** The `antt/` folder holds 638 symlinks (the README says files from other projects "are symlinked into the correct locations"). Git on Windows writes them as small text files unless symlink support is on (`core.symlinks=true` with Developer Mode). The checkout in `Documents\GitHub\rattle-upstream` already failed on Windows; it's only good for reading files with `git cat-file`.
3. **`mimalloc`** needs a C compiler. On Windows that's MSVC Build Tools. This one is solvable, but it adds to the setup.

So "might work natively on Windows" turns out to be no without a port. That's why the conclusion above is WSL.

## Building it in WSL

This PC has the WSL distros `Ubuntu` and `Ubuntu-24.04`. WSL gets half the RAM by default (16 GiB here), which covers the 9 GiB the build needs, and `.wslconfig` sets no lower limit.

In an Ubuntu shell, inside the Linux file system (not under `/mnt/c`, which is slow and breaks symlinks):

```sh
sudo apt update && sudo apt install -y build-essential git curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
. "$HOME/.cargo/env"
git clone --depth 1 https://github.com/anthropics/rattle ~/rattle
cd ~/rattle/antt
cargo build --release -p antt -p antt-core
./target/release/antt --help      # then try: ./target/release/antt lsp
```

Expected time on this PC (4 cores, an i5-7500T, against upstream's 15 minutes on a larger machine): probably 45–90 minutes. That's a guess; the first build will tell. It's a one-time cost, and later rebuilds are incremental.

Put the binary on the PATH (for example `ln -s ~/rattle/antt/target/release/antt ~/.local/bin/antt`) so `wsl antt lsp` works from Windows.

## Connecting the editor

The server runs in Linux and the editor on Windows, and they name files differently (`file:///c:/Users/...` against `/mnt/c/Users/...`). Three ways to handle that:

1. **VS Code Remote - WSL.** Open the Rattle folder in WSL, and the extension and `antt lsp` both run in Linux with no path problems. It's simplest in VS Code, but it isn't available in RSCode (Microsoft-only extension).
2. **A path-translating bridge in Rattle IDE (planned).** The extension starts `wsl -- antt lsp` and rewrites file URIs in each JSON-RPC message both ways. That works in VS Code and RSCode alike, with files staying on Windows. It's a small piece of code, about 100 lines, on top of the existing WSL settings (`rattle.useWsl`, `rattle.wslDistro`).
3. **The command line**, without a server: call `wsl antt info --json FILE:LINE:COL` on demand, for example for a "show goal" command. It's slower per request, but has no protocol to bridge.

The plan for Rattle IDE is option 2, with option 1 working for free in VS Code once the extension can start a configurable language server.

## Next steps

1. Build AnTT in WSL as above, and note the real build time here.
2. Add the `antt lsp` bridge to the extension, behind a setting such as `rattle.antt.lsp.enabled`.
3. Show goals for holes in a side panel, using the diagnostics `antt lsp` already sends.
4. Later, if wanted, port the four `libc`-using crates for a native Windows `antt` (a fork; not upstreamable).
