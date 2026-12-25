'use strict';
// "Run this file" in a real VS Code, with the real rattle-run.
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

exports.run = async () => {
  const log = [];
  const step = async (name, f) => { const t = Date.now(); try { await f(); log.push(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { log.push(`FAIL ${name}: ${e.stack}`); throw e; } };
  const pkg = process.env.RATTLE_TEST_PACKAGE;
  const open = async (file) => vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
  const ended = [];
  vscode.tasks.onDidEndTaskProcess((e) => ended.push(e));
  const exitOf = async (execution) => {
    assert.ok(execution, 'nothing was started');
    for (let i = 0; i < 600; i++) {
      const e = ended.find((x) => x.execution === execution);
      if (e) return e.exitCode;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the program did not end in 60 s');
  };
  let last;
  vscode.tasks.onDidStartTask((e) => { last = e.execution; });
  const run = async (...args) => {
    last = undefined;
    const target = await vscode.commands.executeCommand('rattle.runFile', ...args);
    for (let i = 0; target && !last && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
    return last;
  };
  const alive = (exe) => execFileSync('tasklist', ['/FI', `IMAGENAME eq ${exe}`], { encoding: 'utf8' }).includes(exe);
  const until = async (what, f) => {
    for (let i = 0; i < 300; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 100)); }
    throw new Error(`not in 30 s: ${what}`);
  };
  const main = path.join(pkg, 'src', 'main.rt');
  try {
    await step('a crate runs and ends with 0', async () => {
      await open(main);
      const e = await run();
      assert.strictEqual(e.task.definition.target.toLowerCase(), pkg.toLowerCase());
      assert.strictEqual(await exitOf(e), 0);
    });
    await step('unsaved text is saved and run: the overflow stops the program', async () => {
      const editor = await open(main);
      const i = editor.document.getText().indexOf('double(21)');
      await editor.edit((b) => b.replace(new vscode.Range(editor.document.positionAt(i), editor.document.positionAt(i + 10)), 'double(211)'));
      const e = await run();
      assert.strictEqual(editor.document.isDirty, false);
      assert.strictEqual(await exitOf(e), 134);
    });
    await step('the button\'s file, by itself, in a folder with &, % and a space', async () => {
      const dir = path.join(path.dirname(pkg), 'a & b 100% (x)');
      fs.mkdirSync(dir);
      const file = path.join(dir, 'seven.rt');
      fs.writeFileSync(file, '#[unconfined]\nfn main() -> u8 {\n    println!("seven");\n    7\n}\n');
      const e = await run(vscode.Uri.file(file));
      assert.strictEqual(await exitOf(e), 7);
    });
    await step('a second click ends the first run and starts again', async () => {
      const file = path.join(path.dirname(pkg), 'rattle_forever.rt');
      fs.writeFileSync(file, '#[unconfined]\nfn main() {\n    loop {}\n}\n');
      const first = await run(vscode.Uri.file(file));
      await until('the first runs', () => alive('rattle_forever.exe'));
      const second = await run(vscode.Uri.file(main));
      assert.notStrictEqual(second, first);
      assert.ok(!vscode.tasks.taskExecutions.includes(first), 'the first is still running');
      await until('the first .exe is gone', () => !alive('rattle_forever.exe'));
      assert.strictEqual(await exitOf(second), 134);
    });
    await step('a wrong toolchain folder: nothing is started', async () => {
      await vscode.workspace.getConfiguration('rattle').update('windowsToolchain', 'C:\\no such folder', vscode.ConfigurationTarget.Global);
      assert.strictEqual(await run(vscode.Uri.file(main)), undefined);
    });
    log.push('PASS');
  } finally { fs.writeFileSync(process.env.RATTLE_TEST_RESULT, log.join('\n') + '\n'); }
};
