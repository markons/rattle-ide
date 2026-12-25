'use strict';
// What "Run this file" starts: rattle-run of the native Windows toolchain (rattle-win), without WSL.
// Nothing here needs VS Code; run-command.js does the rest.
const path = require('path');

const P = path.win32;
const SCRIPT = 'rattle-run.ps1';

/** What to give rattle-run for `file`: the crate's folder if it is in the src/ of a program, else the file. */
function runTarget(file, exists) {
  for (let dir = P.dirname(file); ; dir = P.dirname(dir)) {
    if (P.basename(dir).toLowerCase() === 'src' && exists(P.join(dir, 'main.rt'))) return P.dirname(dir);
    if (P.dirname(dir) === dir) return file;
  }
}

/**
 * The path of rattle-run.ps1. With `folder` (the setting) only that folder counts; otherwise PATH, then the
 * place where the installer puts it, since a VS Code that was open during the install has the old PATH.
 */
function findRattleRun({ folder, env, exists }) {
  const dirs = folder
    ? [P.join(folder, 'bin'), folder]
    : [
      ...(env.PATH || env.Path || '').split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => P.isAbsolute(d)),
      ...(env.LOCALAPPDATA ? [P.join(env.LOCALAPPDATA, 'Programs', 'rattle-win', 'bin')] : []),
    ];
  return dirs.map((d) => P.join(d, SCRIPT)).find((p) => exists(p));
}

/** With -File, PowerShell takes the words after the script as they are, so no path needs quoting. */
function runCommand(script, target) {
  return { command: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, target] };
}

module.exports = { runTarget, findRattleRun, runCommand };
