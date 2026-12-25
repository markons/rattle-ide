'use strict';
// Runs suite.js (real proofs) or, with the argument suite-run.js, "Run this file" (the real rattle-run)
// inside a real VS Code with a profile of its own.
// Usage: npm run test:vscode, npm run test:vscode:run   (VSCODE = path of Code.exe, RATTLE_DISTRO = WSL distribution with cargo-rattle)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..');
const code = process.env.VSCODE || 'code';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle vscode-'));
const pkg = path.join(tmp, 'my package');
const result = path.join(tmp, 'result.txt');
fs.cpSync(path.join(repo, 'test', 'fixtures', 'prove', 'package'), pkg, { recursive: true });
fs.mkdirSync(path.join(tmp, 'user', 'User'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'user', 'User', 'settings.json'), JSON.stringify({ 'rattle.wslDistro': process.env.RATTLE_DISTRO || 'Ubuntu-24.04', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none' }));
const env = { ...process.env, RATTLE_TEST_PACKAGE: pkg, RATTLE_TEST_RESULT: result };
delete env.ELECTRON_RUN_AS_NODE;
const r = spawnSync(code, [
  `--extensionDevelopmentPath=${repo}`, `--extensionTestsPath=${path.join(__dirname, process.argv[2] || 'suite.js')}`,
  `--user-data-dir=${path.join(tmp, 'user')}`, `--extensions-dir=${path.join(tmp, 'ext')}`,
  '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu', pkg,
], { env, timeout: 280000, encoding: 'utf8' });
const said = fs.existsSync(result) ? fs.readFileSync(result, 'utf8') : `no result; exit ${r.status} ${r.error || ''}\n${r.stderr}`;
console.log(said);
try { fs.rmSync(tmp, { recursive: true, maxRetries: 12, retryDelay: 500 }); } catch (e) { console.log(`left behind: ${tmp} (${e.code})`); }
process.exit(r.status === 0 && said.trimEnd().endsWith('PASS') ? 0 : 1);
