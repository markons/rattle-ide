'use strict';
// `cargo-rattle prove --message-format json`: how to start it and what its answer means.
// Nothing here needs VS Code; prove-command.js shows the results.
const path = require('path');
const { toWslPath } = require('./paths');

const MANIFEST = 'Rattle.json';
const pathOf = (sep) => (sep === '\\' ? path.win32 : path.posix);

/** The nearest folder above `file` with a Rattle.json. */
function findPackage(file, exists, sep = path.sep) {
  const P = pathOf(sep);
  for (let dir = P.dirname(file); ; dir = P.dirname(dir)) {
    if (exists(P.join(dir, MANIFEST))) return dir;
    if (P.dirname(dir) === dir) return undefined;
  }
}

function isUnder(dir, file, sep = path.sep) {
  const P = pathOf(sep);
  const rel = P.relative(dir, file);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !P.isAbsolute(rel);
}

/** A file that cargo-rattle names, as a path for the editor. Without a usable one, the manifest. */
function resolveFile(dir, file, distro, sep = path.sep) {
  const P = pathOf(sep);
  if (!file) return P.join(dir, MANIFEST);
  if (!file.startsWith('/')) return P.join(dir, file);
  if (sep === '/') return file;
  const drive = /^\/mnt\/([a-z])\/(.*)$/.exec(file);
  if (drive) return P.normalize(`${drive[1].toUpperCase()}:\\${drive[2]}`);
  return distro ? `\\\\wsl.localhost\\${distro}${file.replace(/\//g, '\\')}` : P.join(dir, MANIFEST);
}

// Ending wsl.exe does not end what it started in Linux. So the script interrupts cargo-rattle and the
// compiler below it (one process group) as soon as its own input is closed.
const SCRIPT = `
[ -f "$HOME/.rattle/env" ] && . "$HOME/.rattle/env"
command -v cargo-rattle >/dev/null || exit 127
exec 3<&0
set -m
cargo-rattle prove --message-format json </dev/null 3<&- & job=$!
{ cat <&3; kill -INT -- "-$job"; } >/dev/null 2>&1 & watch=$!
wait "$job"; code=$?
kill -- "-$watch" 2>/dev/null
exit "$code"
`;

/** What to start to prove the package in `dir`: { command, args, cwd, distro }. Close its stdin to stop it. */
function proveCommand(dir, { wsl, distro }) {
  if (!wsl) return { command: 'bash', args: ['-c', SCRIPT], cwd: dir, distro: '' };
  const own = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)/i.exec(dir);
  const where = own ? own[1] : distro;
  return {
    command: 'wsl.exe',
    args: [...(where ? ['-d', where] : []), '--cd', toWslPath(dir), '-e', 'bash', '-c', SCRIPT],
    distro: where,
  };
}

/** The records of a run: { problems, verdict, message }. Lines and columns count from 0. */
function parseProve(stdout) {
  const out = { problems: [], verdict: undefined, message: undefined };
  for (const text of stdout.split(/\r?\n/)) {
    if (!text.startsWith('{')) continue;
    let r;
    try { r = JSON.parse(text); } catch { continue; }
    if (r.reason === 'prove-finished') {
      out.verdict = r.verdict;
      out.message = r.message || undefined;
    } else if (r.reason === 'goal' || r.reason === 'error') {
      out.problems.push({
        file: r.file || null,
        line: Math.max(0, (r.line || 1) - 1),
        column: Math.max(0, (r.column || 1) - 1),
        wholeLine: r.reason === 'goal',
        severity: r.severity === 'warning' ? 'warning' : 'error',
        message: r.reason === 'goal' ? goalMessage(r) : r.message,
        facts: r.facts || [],
        paste: r.paste || [],
      });
    }
  }
  return out;
}

function goalMessage(r) {
  const limit = r.status === 'timed_out' ? ['The tactic hit a limit, so this may still be true.'] : [];
  return [`\`${r.declaration}\` ${r.name}: ${r.message}`, ...limit, ...(r.notes || [])].join('\n');
}

const lastLine = (s) => s.trim().split(/\r?\n/).pop();

/** How a run ended: { state: proved | refused | failed | missing | cancelled, message }. */
function outcome({ parsed, code, stderr, cancelled }) {
  if (cancelled) return { state: 'cancelled', message: 'Proving was cancelled.' };
  if (code === 127) return { state: 'missing', message: 'cargo-rattle was not found.' };
  const errors = parsed.problems.filter((p) => p.severity === 'error').length;
  // the verdict is printed before the last step, so it alone is not enough
  if (parsed.verdict === 'proved' && code === 0 && !errors) return { state: 'proved', message: 'Proved.' };
  if (parsed.verdict === 'refused' && errors) {
    return { state: 'refused', message: `Not proved: ${errors} problem${errors === 1 ? '' : 's'}.` };
  }
  return { state: 'failed', message: `Not proved: ${parsed.message || lastLine(stderr) || `cargo-rattle ended with exit code ${code} and no verdict`}` };
}

/** The problems with everything that is known about them, for the output panel. */
function report({ problems }) {
  return problems.map((p) => [
    `${p.severity}: ${p.file ? `${p.file}:${p.line + 1}:${p.column + 1}` : MANIFEST}`,
    p.message,
    ...(p.facts.length ? ['', 'Known here:', ...p.facts.map((f) => `  ${f.name} : ${f.text}`)] : []),
    ...p.paste.flatMap((x) => ['', `If it is true, answer it in ${x.file}:`, ...x.text.trimEnd().split('\n').map((l) => `  ${l}`)]),
  ].join('\n')).join('\n\n');
}

module.exports = { findPackage, isUnder, resolveFile, proveCommand, parseProve, outcome, report };
