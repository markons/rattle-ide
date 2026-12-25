'use strict';
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

exports.run = async () => {
  const log = [];
  const step = async (name, f) => { const t = Date.now(); try { await f(); log.push(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { log.push(`FAIL ${name}: ${e.stack}`); throw e; } };
  const uri = vscode.Uri.file(path.join(process.env.RATTLE_TEST_PACKAGE, 'src', 'main.rt'));
  const mine = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'rattle prove');
  const cfg = () => vscode.workspace.getConfiguration('rattle');
  try {
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    const replace = async (from, to) => {
      const i = doc.getText().indexOf(from);
      const e = new vscode.WorkspaceEdit();
      e.replace(uri, new vscode.Range(doc.positionAt(i), doc.positionAt(i + from.length)), to);
      assert.ok(i >= 0 && await vscode.workspace.applyEdit(e));
    };
    await step('a false promise: refused, with the problem where it fails; unsaved text is saved first', async () => {
      await replace('result ≡ x + x }', 'result ≡ x + x + 1 }');
      const r = await vscode.commands.executeCommand('rattle.prove');
      assert.strictEqual(r.state, 'refused', r.message);
      assert.strictEqual(doc.isDirty, false);
      const d = mine();
      assert.strictEqual(d.length, 1);
      assert.strictEqual(doc.getText(d[0].range), 'x + x'); // where the promise fails
      assert.match(d[0].message, /`known\.args\.x` = `0`/);
    });
    await step('the promise put right: proved, and the problem is gone', async () => {
      await replace('result ≡ x + x + 1 }', 'result ≡ x + x }');
      const r = await vscode.commands.executeCommand('rattle.prove');
      assert.strictEqual(r.state, 'proved', r.message);
      assert.strictEqual(mine().length, 0);
    });
    await step('"Check proofs of this crate" proves a package without Bazel', async () => {
      await replace('double(21)', 'double("no")');
      await vscode.commands.executeCommand('rattle.check');
      assert.match(mine().map((d) => d.message).join(), /expected `u8`, found `&str`/);
    });
    await step('a distribution without cargo-rattle: said so, not proved', async () => {
      await cfg().update('wslDistro', process.env.RATTLE_NO_DISTRO || 'Ubuntu', vscode.ConfigurationTarget.Global);
      const r = await vscode.commands.executeCommand('rattle.prove');
      assert.strictEqual(r.state, 'missing', r.message);
    });
    log.push('PASS');
  } finally { fs.writeFileSync(process.env.RATTLE_TEST_RESULT, log.join('\n') + '\n'); }
};
