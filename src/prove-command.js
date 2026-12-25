'use strict';
// Rattle: Prove this package. Runs cargo-rattle and shows its answer in the Problems panel,
// the status bar and the "Rattle Prove" output.
const vscode = require('vscode');
const fs = require('fs');
const { spawn } = require('child_process');
const { findPackage, isUnder, resolveFile, proveCommand, parseProve, outcome, report } = require('./prove');

const SHOWN = {
  proved: '$(verified-filled) Rattle: proved',
  refused: '$(error) Rattle: not proved',
  failed: '$(warning) Rattle: prove failed',
  missing: '$(warning) Rattle: not installed',
};
const STALE = '$(circle-outline) Rattle: edited since proving';

function registerProve(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('rattle-prove');
  const output = vscode.window.createOutputChannel('Rattle Prove');
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.command = 'rattle.showProveOutput';
  const running = new Map();  // package folder -> { edited }
  const marked = new Map();   // package folder -> URIs with its diagnostics
  let shown;                  // the package that the status bar is about

  function clear(dir) {
    for (const uri of marked.get(dir) || []) diagnostics.delete(uri);
    marked.delete(dir);
  }

  function setStatus(dir, text, tooltip) {
    shown = dir;
    status.text = text;
    status.tooltip = `${dir}\n${tooltip}`;
    status.show();
  }

  // A verdict is about the text that was proved, not about what was typed since.
  function onEdit(e) {
    if (e.document.uri.scheme !== 'file' || !e.contentChanges.length) return;
    const file = e.document.uri.fsPath;
    for (const [dir, run] of running) if (isUnder(dir, file)) run.edited = true;
    if (shown && !running.has(shown) && isUnder(shown, file)) setStatus(shown, STALE, 'Edited since the last proof.');
  }

  function show(dir, distro, problems) {
    const byFile = new Map();
    for (const p of problems) {
      const file = resolveFile(dir, p.file, distro);
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath.toLowerCase() === file.toLowerCase());
      const at = new vscode.Position(p.line, p.column);
      const line = doc && p.line < doc.lineCount ? doc.lineAt(p.line) : undefined;
      const range = line && (p.wholeLine ? new vscode.Range(at, line.range.end) : doc.getWordRangeAtPosition(at));
      const d = new vscode.Diagnostic(range || new vscode.Range(at, at.translate(0, 1)), p.message,
        p.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
      d.source = 'rattle prove';
      byFile.set(file, [...(byFile.get(file) || []), d]);
    }
    const uris = [...byFile].map(([file, list]) => {
      const uri = vscode.Uri.file(file);
      diagnostics.set(uri, list);
      return uri;
    });
    marked.set(dir, uris);
  }

  function execute(cmd, token) {
    return new Promise((resolve) => {
      const child = spawn(cmd.command, cmd.args, { cwd: cmd.cwd, windowsHide: true });
      const out = [], err = [];
      let cancelled = false, killer;
      child.stdout.on('data', (d) => out.push(d));
      child.stderr.on('data', (d) => err.push(d));
      child.stdin.on('error', () => {}); // it ended first
      const stop = token.onCancellationRequested(() => {
        cancelled = true;
        child.stdin.end();
        killer = setTimeout(() => child.kill(), 5000);
      });
      const end = (code, extra = '') => {
        clearTimeout(killer);
        stop.dispose();
        resolve({ code, cancelled, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') + extra });
      };
      child.on('error', (e) => end(null, `${cmd.command}: ${e.message}`));
      child.on('close', (code) => end(code));
    });
  }

  async function prove() {
    const editor = vscode.window.activeTextEditor;
    const file = editor && editor.document.uri.scheme === 'file' ? editor.document.uri.fsPath : undefined;
    const dir = file && findPackage(file, fs.existsSync);
    if (!dir) {
      vscode.window.showErrorMessage('Open a file of a cargo-rattle package first: no Rattle.json was found above this one.');
      return undefined;
    }
    if (running.has(dir)) {
      vscode.window.showInformationMessage('This package is being proved already.');
      return undefined;
    }
    const run = { edited: false };
    running.set(dir, run);
    let result, cmd, res, parsed;
    try {
      for (const d of vscode.workspace.textDocuments) {
        if (d.isDirty && d.uri.scheme === 'file' && isUnder(dir, d.uri.fsPath) && !(await d.save())) {
          vscode.window.showErrorMessage(`${d.uri.fsPath} could not be saved, so nothing was proved.`);
          return undefined;
        }
      }
      run.edited = false; // saving may have formatted the text
      clear(dir);
      const cfg = vscode.workspace.getConfiguration('rattle', vscode.Uri.file(dir));
      cmd = proveCommand(dir, { wsl: process.platform === 'win32' && cfg.get('useWsl', true), distro: cfg.get('wslDistro', '') });
      setStatus(dir, '$(sync~spin) Rattle: proving…', 'cargo-rattle prove');
      res = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Rattle: proving…', cancellable: true },
        (_, token) => execute(cmd, token));
      parsed = parseProve(res.stdout);
      result = outcome({ ...res, parsed });
    } finally {
      running.delete(dir);
    }

    output.clear();
    output.appendLine([dir, '', report(parsed), res.stderr.trim(), '', result.message].join('\n'));
    if (result.state === 'cancelled') {
      if (shown === dir) status.hide();
      return result;
    }
    show(dir, cmd.distro, parsed.problems);
    if (run.edited) setStatus(dir, STALE, `Edited while proving. The text before that: ${result.message}`);
    else setStatus(dir, SHOWN[result.state], result.message);
    tell(result, cmd);
    return result;
  }

  // Not awaited: a message stays until someone closes it.
  function tell(result, cmd) {
    if (result.state === 'refused') vscode.commands.executeCommand('workbench.actions.view.problems', { preserveFocus: true });
    if (result.state === 'missing') {
      const where = cmd.command === 'wsl.exe' ? ` in ${cmd.distro ? `the WSL distribution ${cmd.distro}` : 'the default WSL distribution'}` : '';
      vscode.window.showErrorMessage(`cargo-rattle was not found${where}. If it is in another one, set rattle.wslDistro.`, 'Open setting')
        .then((pick) => pick && vscode.commands.executeCommand('workbench.action.openSettings', 'rattle.wslDistro'));
    }
    if (result.state === 'failed') {
      vscode.window.showErrorMessage(result.message, 'Show output').then((pick) => pick && output.show(true));
    }
  }

  context.subscriptions.push(diagnostics, output, status,
    vscode.workspace.onDidChangeTextDocument(onEdit),
    vscode.commands.registerCommand('rattle.prove', prove),
    vscode.commands.registerCommand('rattle.showProveOutput', () => output.show(true)));
}

module.exports = { registerProve };
