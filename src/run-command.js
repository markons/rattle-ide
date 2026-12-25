'use strict';
// Rattle: Run this file. Compiles the program with rattle-run and runs it in a task's terminal,
// where it can read input and where VS Code shows its exit code.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { isUnder } = require('./prove');
const { runTarget, findRattleRun, runCommand } = require('./run');

function registerRun(context) {
  let current; // the execution of the last run, while it lasts

  async function stopCurrent() {
    if (!current) return;
    const old = current;
    await new Promise((resolve) => {
      const ended = vscode.tasks.onDidEndTask((e) => { if (e.execution === old) done(); });
      const timer = setTimeout(done, 5000);
      function done() { clearTimeout(timer); ended.dispose(); resolve(); }
      old.terminate();
    });
  }

  // The ▶ button passes the file of its editor. Returns what was started, if anything was.
  async function run(uri) {
    const editor = vscode.window.activeTextEditor;
    const from = uri && uri.fsPath ? uri : editor && editor.document.uri;
    if (!from || from.scheme !== 'file' || path.extname(from.fsPath).toLowerCase() !== '.rt') {
      vscode.window.showWarningMessage('Open a saved .rt file first.');
      return undefined;
    }
    if (process.platform !== 'win32') {
      vscode.window.showErrorMessage('Run this file uses the native Windows toolchain. Here, use cargo-rattle run in a terminal.');
      return undefined;
    }
    const folder = vscode.workspace.getConfiguration('rattle').get('windowsToolchain', '').trim();
    const script = findRattleRun({ folder, env: process.env, exists: fs.existsSync });
    if (!script) {
      vscode.window.showErrorMessage(`rattle-run was not found${folder ? ` in ${folder}` : ''}. Set rattle.windowsToolchain to the folder of rattle-win.`, 'Open setting')
        .then((pick) => pick && vscode.commands.executeCommand('workbench.action.openSettings', 'rattle.windowsToolchain'));
      return undefined;
    }
    const target = runTarget(from.fsPath, fs.existsSync);
    const dir = target === from.fsPath ? path.dirname(target) : target;
    for (const d of vscode.workspace.textDocuments) {
      if (d.isDirty && d.uri.scheme === 'file' && isUnder(dir, d.uri.fsPath) && !(await d.save())) {
        vscode.window.showErrorMessage(`${d.uri.fsPath} could not be saved, so nothing was run.`);
        return undefined;
      }
    }
    await stopCurrent();
    const { command, args } = runCommand(script, target);
    const task = new vscode.Task({ type: 'rattle-run', target }, vscode.workspace.getWorkspaceFolder(from) || vscode.TaskScope.Global,
      `run ${path.basename(target)}`, 'Rattle', new vscode.ProcessExecution(command, args, { cwd: dir }), []);
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: true, clear: true, panel: vscode.TaskPanelKind.Dedicated };
    current = await vscode.tasks.executeTask(task);
    return target;
  }

  context.subscriptions.push(
    vscode.tasks.onDidEndTask((e) => { if (e.execution === current) current = undefined; }),
    vscode.commands.registerCommand('rattle.runFile', run));
}

module.exports = { registerRun };
