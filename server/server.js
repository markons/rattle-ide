'use strict';
// Rattle language server: outline, go to definition, hover, proof links (code lenses),
// workspace symbols and diagnostics for .rt and .antt files, without the Rattle compiler.
// Run by the VS Code extension over IPC, or by any LSP client with `node server.js --stdio`.
const fs = require('fs');
const path = require('path');
const { fileURLToPath, pathToFileURL } = require('url');
const {
  createConnection, ProposedFeatures, TextDocuments, TextDocumentSyncKind, DiagnosticSeverity,
  SymbolKind, MarkupKind,
} = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { Crate, crateRootOf, PARTS } = require('./crate');
const { lineIndex } = require('./lex');
const { DOCS, attributeDoc } = require('./docs');

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
const crates = new Map(); // root -> Crate

// ---- paths ---------------------------------------------------------------------------------

const norm = (p) => {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.replace(/^[A-Z]:/, (d) => d.toLowerCase()) : r;
};
const toPath = (uri) => norm(fileURLToPath(uri));
// Open documents by normalised path: clients spell the same file's URI differently (c: / C:, %3A).
const openByPath = new Map();
const toUri = (p) => (openByPath.has(p) ? openByPath.get(p).uri : pathToFileURL(p).toString());
const docAt = (p) => openByPath.get(p);
const isOurs = (p) => p.endsWith('.rt') || p.endsWith('.antt');

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!fs.existsSync(path.join(p, 'BUILD.bazel'))) walk(p, out); }
    else if (isOurs(e.name)) out.push(norm(p));
  }
}

function crateFor(file) {
  const root = norm(crateRootOf(file, fs.existsSync));
  let crate = crates.get(root);
  if (!crate) {
    const files = new Map();
    const list = [];
    for (const part of PARTS) walk(path.join(root, part), list);
    for (const f of list) {
      const open = docAt(f);
      try { files.set(f, open ? open.getText() : fs.readFileSync(f, 'utf8')); } catch { /* unreadable */ }
    }
    // a file outside the usual folders (a scratch file) still gets indexed on its own
    if (!files.has(file)) { const open = docAt(file); if (open) files.set(file, open.getText()); }
    crate = new Crate(root, files);
    crates.set(root, crate);
  }
  return crate;
}

const textOf = (file) => { const d = docAt(file); if (d) return d.getText(); try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const lines = new Map(); // file -> lineIndex, cached by text
function idxOf(file) {
  const text = textOf(file);
  const hit = lines.get(file);
  if (hit && hit.text === text) return hit.li;
  const li = lineIndex(text);
  lines.set(file, { text, li });
  return li;
}
const rangeOf = (file, s, e) => { const li = idxOf(file); return { start: li.pos(s), end: li.pos(e) }; };
const lineRange = (line, s, e) => ({ start: { line, character: s }, end: { line, character: e } });
const loc = (file, range) => ({ uri: toUri(file), range });
const fnLoc = (fn) => loc(fn.file, rangeOf(fn.file, fn.s, fn.e));
const needLoc = (n) => loc(n.file, lineRange(n.line, n.s, n.e));

// ---- lifecycle -----------------------------------------------------------------------------

connection.onInitialize(() => ({
  capabilities: {
    textDocumentSync: TextDocumentSyncKind.Incremental,
    documentSymbolProvider: true,
    workspaceSymbolProvider: true,
    definitionProvider: true,
    hoverProvider: true,
    codeLensProvider: { resolveProvider: false },
  },
  serverInfo: { name: 'rattle-ide', version: '0.2.0' },
}));

let pending = new Map();
function refresh(file) {
  const crate = crateFor(file);
  crate.update(file, textOf(file));
  clearTimeout(pending.get(crate.root));
  pending.set(crate.root, setTimeout(() => {
    for (const d of documents.all()) {
      const p = toPath(d.uri);
      if (crateFor(p) === crate) publish(p, crate);
    }
    connection.sendRequest('workspace/codeLens/refresh').catch(() => {});
  }, 150));
}
documents.onDidOpen((e) => { const p = toPath(e.document.uri); openByPath.set(p, e.document); refresh(p); });
documents.onDidChangeContent((e) => { const p = toPath(e.document.uri); openByPath.set(p, e.document); refresh(p); });
documents.onDidClose((e) => {
  const p = toPath(e.document.uri);
  openByPath.delete(p);
  connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
  // the index goes back to what is on disk
  crateFor(p).update(p, textOf(p));
});
connection.onDidChangeWatchedFiles((e) => {
  for (const c of e.changes) {
    const p = toPath(c.uri);
    if (!isOurs(p)) continue;
    const crate = crateFor(p);
    if (c.type === 3) crate.remove(p); else if (!docAt(p)) crate.update(p, textOf(p));
  }
});

// ---- diagnostics ---------------------------------------------------------------------------

function publish(file, crate) {
  const diagnostics = [];
  const sev = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information };
  if (file.endsWith('.rt')) {
    const idx = crate.rt.get(file);
    if (idx) {
      for (const p of idx.problems) diagnostics.push({ range: rangeOf(file, p.s, p.e), severity: sev[p.severity], message: p.message, source: 'rattle-ide' });
      for (const r of crate.unresolvedSpecs(file)) {
        diagnostics.push({ range: rangeOf(file, r.s, r.e), severity: DiagnosticSeverity.Warning, source: 'rattle-ide',
          message: `No file in specs/ defines or imports \`${r.name}\`.` });
      }
    }
  } else {
    const idx = crate.antt.get(file);
    if (idx) for (const p of idx.problems) diagnostics.push({ range: lineRange(p.line, p.s, p.e), severity: sev[p.severity], message: p.message, source: 'rattle-ide' });
  }
  connection.sendDiagnostics({ uri: toUri(file), diagnostics });
}

// ---- outline -------------------------------------------------------------------------------

const KIND = {
  fn: SymbolKind.Function, method: SymbolKind.Method, struct: SymbolKind.Struct, enum: SymbolKind.Enum,
  trait: SymbolKind.Interface, type: SymbolKind.TypeParameter, const: SymbolKind.Constant, static: SymbolKind.Variable,
  union: SymbolKind.Struct, mod: SymbolKind.Module, impl: SymbolKind.Class, ghost: SymbolKind.Property,
  def: SymbolKind.Function, data: SymbolKind.Enum, record: SymbolKind.Struct,
};

connection.onDocumentSymbol(({ textDocument }) => {
  const file = toPath(textDocument.uri);
  const crate = crateFor(file);
  if (file.endsWith('.antt')) {
    const idx = crate.antt.get(file);
    if (!idx) return [];
    return idx.defs.map((d) => ({
      name: d.name, kind: KIND[d.kind] || SymbolKind.Function, detail: d.signature.length > 80 ? d.signature.slice(0, 79) + '…' : d.signature,
      range: lineRange(d.line, 0, d.e), selectionRange: lineRange(d.line, d.s, d.e),
    }));
  }
  const idx = crate.rt.get(file);
  if (!idx) return [];
  const roots = [];
  const containers = [];
  for (const it of idx.items) {
    if (it.nested) continue;
    const range = rangeOf(file, it.full[0], Math.max(it.full[1], it.e));
    const sym = {
      name: it.kind === 'impl' ? it.name : it.name, kind: KIND[it.kind] || SymbolKind.Object,
      detail: it.kind === 'fn' || it.kind === 'method' ? (it.clauses.length ? it.clauses.map((c) => c.kind).join(', ') : '') : it.kind === 'impl' ? '' : it.kind,
      range, selectionRange: rangeOf(file, it.s, it.e), children: [],
    };
    while (containers.length && containers[containers.length - 1].end <= it.full[0]) containers.pop();
    (containers.length ? containers[containers.length - 1].sym.children : roots).push(sym);
    if (['impl', 'trait', 'mod', 'struct'].includes(it.kind) && it.full[1] > it.e) containers.push({ end: it.full[1], sym });
  }
  return roots;
});

connection.onWorkspaceSymbol(({ query }) => {
  const q = query.toLowerCase();
  const out = [];
  for (const crate of crates.values()) {
    for (const [file, idx] of crate.rt) for (const it of idx.items) {
      if (it.kind === 'impl' || it.nested || !it.name.toLowerCase().includes(q)) continue;
      out.push({ name: it.name, kind: KIND[it.kind] || SymbolKind.Object, containerName: it.container, location: loc(file, rangeOf(file, it.s, it.e)) });
    }
    for (const [file, idx] of crate.antt) for (const d of idx.defs) {
      if (!d.name.toLowerCase().includes(q)) continue;
      out.push({ name: d.name, kind: KIND[d.kind] || SymbolKind.Function, containerName: `${idx.part}/${path.basename(file)}`, location: loc(file, lineRange(d.line, d.s, d.e)) });
    }
    if (out.length > 500) break;
  }
  return out.slice(0, 500);
});

// ---- what is at a position -----------------------------------------------------------------

const ANTT_CHAR = /[^\s"(),.;@{}«»⦃⦄]/u;
function anttWordAt(line, ch) {
  let s = ch, e = ch;
  while (s > 0 && ANTT_CHAR.test(line[s - 1])) s--;
  while (e < line.length && ANTT_CHAR.test(line[e])) e++;
  return s < e ? { word: line.slice(s, e), s, e } : undefined;
}

function at(file, position) {
  const crate = crateFor(file);
  if (file.endsWith('.rt')) {
    const idx = crate.rt.get(file);
    if (!idx) return { crate };
    const off = idxOf(file).offset(position);
    const spec = idx.specRefs.find((r) => off >= r.from && off <= r.e);
    if (spec) return { crate, spec };
    const tok = idx.tokens.find((t) => off >= t.s && off <= t.e && (t.k === 'id'));
    if (!tok) {
      const line = textOf(file).split('\n')[position.line] || '';
      const w = anttWordAt(line, position.character);
      return { crate, idx, word: w && w.word };
    }
    const own = idx.items.find((it) => it.s === tok.s);
    return { crate, idx, tok, own, word: tok.v };
  }
  const idx = crate.antt.get(file);
  if (!idx) return { crate };
  const need = crate.needs.find((n) => n.file === file && n.line === position.line && position.character >= n.s - 6 && position.character <= n.e + 6);
  if (need) return { crate, need };
  const line = (textOf(file).split('\n')[position.line] || '').replace(/\r$/, '');
  const w = anttWordAt(line, position.character);
  const def = w && idx.defs.find((d) => d.line === position.line && d.s === w.s);
  return { crate, aidx: idx, word: w && w.word, def };
}

// ---- go to definition ----------------------------------------------------------------------

connection.onDefinition(({ textDocument, position }) => {
  const file = toPath(textDocument.uri);
  const a = at(file, position);
  const { crate } = a;
  const anttLocs = (rs) => rs.map((r) => loc(r.file, lineRange(r.line, r.s, r.e)));
  if (a.spec) {
    const hint = a.spec.path.length > 1 ? a.spec.path[a.spec.path.length - 2] : undefined;
    return anttLocs(crate.anttDefs(a.spec.name, ['specs'], hint).slice(0, 5));
  }
  if (a.need) {
    const l = crate.fnOf.get(a.need);
    return l ? [fnLoc(l.fn)] : [];
  }
  if (a.own && (a.own.kind === 'fn' || a.own.kind === 'method')) {
    // on a function's own name: jump to its proof
    const p = crate.proofFor(a.own, file);
    return p ? [needLoc(p)] : [];
  }
  if (a.def) {
    // on a proof's own name: jump to the function it proves
    const n = crate.needs.find((x) => x.file === file && x.line === a.def.line);
    const l = n && crate.fnOf.get(n);
    if (l) return [fnLoc(l.fn)];
  }
  if (!a.word) return [];
  if (file.endsWith('.rt')) {
    const items = crate.rtItems(a.word, file).filter((r) => !(r.file === file && a.tok && r.item.s === a.tok.s));
    if (items.length) return items.slice(0, 10).map((r) => loc(r.file, rangeOf(r.file, r.item.s, r.item.e)));
    return anttLocs(crate.anttDefs(a.word).slice(0, 5));
  }
  const defs = crate.anttDefs(a.word, PARTS).filter((r) => !(r.file === file && r.line === position.line));
  if (defs.length) return anttLocs(defs.slice(0, 10));
  return crate.rtItems(a.word).slice(0, 5).map((r) => loc(r.file, rangeOf(r.file, r.item.s, r.item.e)));
});

// ---- hover ---------------------------------------------------------------------------------

const code = (lang, s) => '```' + lang + '\n' + s + '\n```';
const rel = (crate, file) => path.relative(crate.root, file).split(path.sep).join('/');

function fnHover(crate, fn, file) {
  const parts = [code('rattle', fn.signature)];
  if (fn.container) parts.push(`*in* \`${fn.container}\``);
  if (fn.docs && fn.docs.length) parts.push(fn.docs.join('\n'));
  const p = crate.proofFor(fn, file);
  if (p) parts.push(`Proof: \`${rel(crate, p.file)}:${p.line + 1}\` fills \`needs.${p.key}-needs\`${p.how === 'exact' ? '' : ' (matched by name)'}`);
  else if (fn.clauses && fn.clauses.length) parts.push(`No proof record names \`needs.${fn.proofKey}-needs\`; a default tactic may prove it.`);
  return parts.join('\n\n');
}
function anttHover(crate, r) {
  if (r.imp) return `${code('antt', `${r.imp.pub ? 'pub ' : ''}from ${r.imp.from} use ${r.imp.original}${r.imp.original !== r.imp.name ? ' as ' + r.imp.name : ''}`)}\n\n*${rel(crate, r.file)}:${r.line + 1}*`;
  const d = r.def;
  return [code('antt', d.signature), d.docs && d.docs.length ? d.docs.join('\n') : '', `*${rel(crate, r.file)}:${r.line + 1}*`].filter(Boolean).join('\n\n');
}

connection.onHover(({ textDocument, position }) => {
  const file = toPath(textDocument.uri);
  const a = at(file, position);
  const { crate } = a;
  const md = (value) => ({ contents: { kind: MarkupKind.Markdown, value } });
  if (a.spec) {
    const hint = a.spec.path.length > 1 ? a.spec.path[a.spec.path.length - 2] : undefined;
    const r = crate.anttDefs(a.spec.name, ['specs'], hint)[0];
    return r ? md(anttHover(crate, r)) : md(`\`specs.${a.spec.path.join('.')}\`: not found in this crate's specs/.`);
  }
  if (a.need) {
    const l = crate.fnOf.get(a.need);
    return md(l ? `Proof record for:\n\n${fnHover(crate, l.fn, l.fn.file)}` : `\`needs.${a.need.key}-needs\`: no function of this crate matches.`);
  }
  if (file.endsWith('.rt')) {
    const line = textOf(file).split('\n')[position.line] || '';
    const attr = attributeDoc(line, position.character);
    if (attr) return md(attr);
    if (a.word && DOCS[a.word] && (!a.tok || !a.own)) return md(DOCS[a.word]);
    if (a.own && (a.own.kind === 'fn' || a.own.kind === 'method')) return md(fnHover(crate, a.own, file));
    if (a.word) {
      const r = crate.rtItems(a.word, file)[0];
      if (r && (r.item.kind === 'fn' || r.item.kind === 'method')) return md(fnHover(crate, r.item, r.file));
      if (r) return md([code('rattle', `${r.item.kind} ${r.item.name}`), (r.item.docs || []).join('\n'), `*${rel(crate, r.file)}*`].filter(Boolean).join('\n\n'));
      const d = crate.anttDefs(a.word)[0];
      if (d) return md(anttHover(crate, d));
    }
    return null;
  }
  if (a.word) {
    if (DOCS['antt:' + a.word]) return md(DOCS['antt:' + a.word]);
    const d = crate.anttDefs(a.word, PARTS)[0];
    if (d) return md(anttHover(crate, d));
  }
  return null;
});

// ---- proof links as code lenses ------------------------------------------------------------

connection.onCodeLens(({ textDocument }) => {
  const file = toPath(textDocument.uri);
  const crate = crateFor(file);
  const lenses = [];
  if (file.endsWith('.rt')) {
    const idx = crate.rt.get(file);
    const hasProofs = crate.needs.length > 0;
    if (!idx) return [];
    for (const it of idx.items) {
      if ((it.kind !== 'fn' && it.kind !== 'method') || it.nested) continue;
      const p = crate.proofFor(it, file);
      const range = rangeOf(file, it.s, it.e);
      if (p) lenses.push({ range, command: { title: `proof: ${rel(crate, p.file)}:${p.line + 1}`, command: 'rattle.openLocation', arguments: [toUri(p.file), p.line, p.s] } });
      else if (it.clauses.length && hasProofs) lenses.push({ range, command: { title: 'no proof record', command: 'rattle.explainNoProof', arguments: [it.proofKey] } });
    }
  } else {
    for (const n of crate.needs) {
      if (n.file !== file) continue;
      const l = crate.fnOf.get(n);
      if (!l) continue;
      lenses.push({ range: lineRange(n.line, 0, 0), command: { title: `proves ${l.fn.name}: ${rel(crate, l.fn.file)}`, command: 'rattle.openLocation', arguments: [toUri(l.fn.file), rangeOf(l.fn.file, l.fn.s, l.fn.e).start.line, rangeOf(l.fn.file, l.fn.s, l.fn.e).start.character] } });
    }
  }
  return lenses;
});

documents.listen(connection);
connection.listen();
