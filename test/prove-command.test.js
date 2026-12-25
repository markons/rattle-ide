'use strict';
// The status bar and edits during a run, with a stand-in for VS Code and for cargo-rattle's process.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const childProcess = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const PROVED = '{"reason":"prove-finished","version":1,"verdict":"proved","exit_status":0}\n';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rattle-prove-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, 'Rattle.json'), '{}');
  const doc = { uri: { scheme: 'file', fsPath: path.join(dir, 'src', 'main.rt') }, isDirty: false };
  const status = { show() { this.visible = true; }, hide() { this.visible = false; } };
  const commands = {};
  let edit;
  const nothing = { dispose() {} };
  const vscode = {
    Uri: { file: (fsPath) => ({ fsPath }) },
    StatusBarAlignment: {}, ProgressLocation: {},
    languages: { createDiagnosticCollection: () => ({ set() {}, delete() {} }) },
    commands: { registerCommand: (n, f) => { commands[n] = f; return nothing; } },
    workspace: { textDocuments: [doc], onDidChangeTextDocument: (f) => { edit = f; return nothing; }, getConfiguration: () => ({ get: (_, d) => d }) },
    window: {
      activeTextEditor: { document: doc },
      createOutputChannel: () => ({ clear() {}, appendLine() {} }),
      createStatusBarItem: () => status,
      withProgress: (_, f) => f({}, { onCancellationRequested: () => nothing }),
    },
  };
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const load = Module._load;
  Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
  t.mock.method(childProcess, 'spawn', () => child);
  const file = require.resolve('../src/prove-command');
  delete require.cache[file];
  require(file).registerProve({ subscriptions: [] });
  Module._load = load;
  const tick = () => new Promise((r) => setImmediate(r));
  return {
    status, prove: commands['rattle.prove'], tick,
    type: () => edit({ document: doc, contentChanges: [{}] }),
    finish: async () => { child.stdout.write(PROVED); await tick(); child.emit('close', 0); },
  };
}

test('the status bar says proved, and no longer after an edit', async (t) => {
  const s = setup(t);
  const run = s.prove();
  await s.tick();
  assert.match(s.status.text, /proving/);
  await s.finish();
  assert.strictEqual((await run).state, 'proved');
  assert.match(s.status.text, /: proved$/);
  s.type();
  assert.match(s.status.text, /edited since proving/);
});

test('an edit during the run: the new text is never called proved', async (t) => {
  const s = setup(t);
  const run = s.prove();
  await s.tick();
  s.type();
  await s.finish();
  await run;
  assert.match(s.status.text, /edited since proving/);
});
