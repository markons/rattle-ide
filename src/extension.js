'use strict';
const vscode = require('vscode');
const fs = require('fs');
const { SYMBOLS } = require('./symbols');
const { afterTyping, abbrevBefore, candidates } = require('./abbrev');
const { toWslPath, shQuote, findCrate, fillTemplate } = require('./paths');
const { findPackage } = require('./prove');
const { registerProve } = require('./prove-command');
const { registerRun } = require('./run-command');

const path = require('path');

const LANGS = ['rattle', 'antt'];
const isOurs = (doc) => LANGS.includes(doc.languageId);

let client;

function startLanguageServer(context) {
  if (!vscode.workspace.getConfiguration('rattle').get('languageServer.enabled', true)) return;
  const { LanguageClient, TransportKind } = require('vscode-languageclient/node');
  const module = context.asAbsolutePath(path.join('server', 'server.js'));
  client = new LanguageClient('rattle', 'Rattle language server',
    { run: { module, transport: TransportKind.ipc }, debug: { module, transport: TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6011'] } } },
    {
      documentSelector: [{ scheme: 'file', language: 'rattle' }, { scheme: 'file', language: 'antt' }],
      synchronize: { fileEvents: vscode.workspace.createFileSystemWatcher('**/*.{rt,antt}') },
    });
  client.start();
}

async function openLocation(uri, line, character = 0) {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));
  const pos = new vscode.Position(line, character);
  await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos) });
}

function explainNoProof(key) {
  vscode.window.showInformationMessage(
    `No proofs/*.antt file fills needs.${key}-needs. If the crate sets a default tactic in proofs/Lib.antt it may prove this function on its own; run "Rattle: Check proofs of this crate" to see its open goals.`);
}

function activate(context) {
  startLanguageServer(context);
  registerProve(context);
  registerRun(context);
  context.subscriptions.push(
    vscode.commands.registerCommand('rattle.openLocation', openLocation),
    vscode.commands.registerCommand('rattle.explainNoProof', explainNoProof),
    vscode.workspace.onDidChangeTextDocument(onChange),
    vscode.languages.registerCompletionItemProvider(LANGS, { provideCompletionItems }, '\\'),
    vscode.commands.registerCommand('rattle.insertSymbol', insertSymbol),
    vscode.commands.registerCommand('rattle.buildUnproved', () => runCrateCommand('build')),
    vscode.commands.registerCommand('rattle.check', () => runCrateCommand('check')),
    vscode.commands.registerCommand('rattle.formatFile', () => runCrateCommand('format')),
  );
}

// ---- Unicode input -------------------------------------------------------------------------

let replacing = false;

async function onChange(e) {
  if (replacing || !isOurs(e.document)) return;
  if (!vscode.workspace.getConfiguration('rattle').get('input.autoReplace', true)) return;
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== e.document || e.contentChanges.length !== 1) return;
  const change = e.contentChanges[0];
  if (change.text.length !== 1 || change.rangeLength !== 0) return;
  const pos = change.range.start;
  const line = e.document.lineAt(pos.line).text;
  const edit = afterTyping(line, pos.character, change.text);
  if (!edit) return;
  replacing = true;
  try {
    await editor.edit(
      (b) => b.replace(new vscode.Range(pos.line, edit.start, pos.line, edit.end), edit.symbol),
      { undoStopBefore: false, undoStopAfter: false },
    );
  } finally {
    replacing = false;
  }
}

function provideCompletionItems(document, position) {
  const line = document.lineAt(position.line).text;
  const found = abbrevBefore(line, position.character);
  if (!found) return undefined;
  const range = new vscode.Range(position.line, found.start, position.line, position.character);
  return candidates(found.key).map((key, i) => {
    const item = new vscode.CompletionItem({ label: `\\${key}`, description: SYMBOLS[key] }, vscode.CompletionItemKind.Text);
    item.insertText = SYMBOLS[key];
    item.filterText = `\\${key}`;
    item.range = range;
    item.sortText = String(i).padStart(4, '0');
    return item;
  });
}

async function insertSymbol() {
  const bySymbol = new Map();
  for (const [key, sym] of Object.entries(SYMBOLS)) bySymbol.set(sym, [...(bySymbol.get(sym) || []), `\\${key}`]);
  const pick = await vscode.window.showQuickPick(
    [...bySymbol].map(([sym, keys]) => ({ label: sym, description: keys.join('  ') })),
    { placeHolder: 'Symbol to insert (type its name, such as equiv or lambda)', matchOnDescription: true },
  );
  const editor = vscode.window.activeTextEditor;
  if (pick && editor) await editor.edit((b) => editor.selections.forEach((s) => b.replace(s, pick.label)));
}

// ---- Build, check and format ---------------------------------------------------------------

const DEFAULTS = {
  build: 'rattle build --unproved --watch --crate-name ${name} --output ${packageDir}/${name}.out ${name}=${root}',
  check: 'bazel run ${label}.dev',
  format: 'bazel run //tools/format/cli:rattle_format -- ${file}',
};

async function runCrateCommand(kind) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isOurs(editor.document)) {
    vscode.window.showWarningMessage('Open a .rt or .antt file first.');
    return;
  }
  await editor.document.save();
  const file = editor.document.uri.fsPath;
  const crate = findCrate(file, { exists: fs.existsSync, read: (p) => fs.readFileSync(p, 'utf8') });
  const cfg = vscode.workspace.getConfiguration('rattle');
  const onWindows = process.platform === 'win32' && cfg.get('useWsl', true);
  const conv = (p) => (p && onWindows ? toWslPath(p) : p);

  if (!crate && kind === 'check' && findPackage(file, fs.existsSync)) {
    await vscode.commands.executeCommand('rattle.prove');
    return;
  }
  if (!crate && kind !== 'format') {
    vscode.window.showErrorMessage('No BUILD.bazel with a MODULE.bazel above it was found for this file.');
    return;
  }
  const values = {
    file: shQuote(conv(file)),
    name: crate ? crate.name : '',
    label: crate ? crate.label : '',
    root: crate && crate.root ? shQuote(conv(crate.root)) : '',
    packageDir: crate ? shQuote(conv(crate.packageDir)) : '',
  };
  const command = fillTemplate(cfg.get(`${kind}Command`) || DEFAULTS[kind], values);
  const cwd = kind === 'format' ? cfg.get('repoRoot') || conv(crate && crate.workspaceRoot) : conv(crate.workspaceRoot);
  if (!cwd) {
    vscode.window.showErrorMessage('Set rattle.repoRoot to your Rattle checkout to format files outside it.');
    return;
  }
  runInTerminal(`Rattle: ${kind}`, cwd, command, onWindows, cfg.get('wslDistro'));
}

function runInTerminal(name, cwd, command, onWindows, distro) {
  const script = `cd ${shQuote(cwd)} && echo "\\$ ${command.replace(/"/g, '\\"')}" && ${command}; echo; read -r -p "Done. Press Enter to close." _`;
  const options = onWindows
    ? { name, shellPath: 'wsl.exe', shellArgs: [...(distro ? ['-d', distro] : []), '--', 'bash', '-lc', script] }
    : { name, shellPath: 'bash', shellArgs: ['-lc', script] };
  const term = vscode.window.createTerminal(options);
  term.show();
}

function deactivate() { return client ? client.stop() : undefined; }

module.exports = { activate, deactivate };
