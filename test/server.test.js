'use strict';
// Starts the language server over stdio, as an editor would, and checks its answers on the
// sample crate in test/fixtures/a.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const root = path.join(__dirname, 'fixtures', 'a');
const uriOf = (rel) => pathToFileURL(path.join(root, ...rel.split('/'))).toString();
const LIB = uriOf('src/lib.rt'), PROOFS = uriOf('proofs/Lib.antt'), SPECS = uriOf('specs/Lib.antt');
const sameFile = (a, b) => decodeURIComponent(a).toLowerCase() === decodeURIComponent(b).toLowerCase();

function startServer() {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js'), '--stdio']);
  let buf = Buffer.alloc(0), id = 0;
  const waiting = new Map(), notes = [];
  const listeners = [];
  proc.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const head = buf.indexOf('\r\n\r\n');
      if (head < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(buf.slice(0, head).toString())[1]);
      if (buf.length < head + 4 + len) return;
      const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString('utf8'));
      buf = buf.slice(head + 4 + len);
      if (msg.id !== undefined && waiting.has(msg.id) && !msg.method) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
      else if (msg.method && msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, result: null }); // server -> client requests
      else if (msg.method) { notes.push(msg); listeners.forEach((l) => l(msg)); }
    }
  });
  const send = (m) => { const s = JSON.stringify(m); proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`); };
  const request = (method, params) => new Promise((resolve, reject) => {
    const n = ++id;
    waiting.set(n, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
    send({ jsonrpc: '2.0', id: n, method, params });
  });
  const notify = (method, params) => send({ jsonrpc: '2.0', method, params });
  // The first diagnostics for `uri` sent after note number `since` (default: any so far).
  const diagnosticsFor = (uri, since = 0) => new Promise((resolve) => {
    const h = notes.slice(since).find((n) => n.method === 'textDocument/publishDiagnostics' && sameFile(n.params.uri, uri));
    if (h) return resolve(h.params.diagnostics);
    listeners.push((m) => { if (m.method === 'textDocument/publishDiagnostics' && sameFile(m.params.uri, uri)) resolve(m.params.diagnostics); });
  });
  return { proc, request, notify, diagnosticsFor, noteCount: () => notes.length };
}

const open = (s, uri, language) => {
  const text = fs.readFileSync(new URL(uri), 'utf8');
  s.notify('textDocument/didOpen', { textDocument: { uri, languageId: language, version: 1, text } });
  return text.split('\n');
};
const posOf = (lines, needle, nth = 0, offset = 0) => {
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    let at = -1;
    while ((at = lines[i].indexOf(needle, at + 1)) >= 0) if (seen++ === nth) return { line: i, character: at + offset };
  }
  throw new Error(`${needle} not found`);
};

test('language server end to end', async (t) => {
  const s = startServer();
  t.after(() => s.proc.kill());
  const init = await s.request('initialize', { processId: process.pid, rootUri: pathToFileURL(root).toString(), capabilities: {} });
  assert.ok(init.capabilities.definitionProvider && init.capabilities.hoverProvider && init.capabilities.codeLensProvider);
  s.notify('initialized', {});
  const lib = open(s, LIB, 'rattle');

  await t.test('diagnostics: unknown spec is a warning, nothing else', async () => {
    const d = await s.diagnosticsFor(LIB);
    assert.deepStrictEqual(d.map((x) => [x.severity, x.message]), [[2, 'No file in specs/ defines or imports `smaller`.']]);
    assert.deepStrictEqual(d[0].range.start, posOf(lib, 'smaller'));
  });

  await t.test('outline', async () => {
    const syms = await s.request('textDocument/documentSymbol', { textDocument: { uri: LIB } });
    assert.deepStrictEqual(syms.map((x) => [x.name, x.detail]), [['max', 'ensures'], ['min', 'ensures'], ['both', '']]);
  });

  await t.test('go to definition: specs.larger -> specs/Lib.antt', async () => {
    const r = await s.request('textDocument/definition', { textDocument: { uri: LIB }, position: posOf(lib, 'larger', 0, 2) });
    assert.strictEqual(r.length, 1);
    assert.ok(sameFile(r[0].uri, SPECS));
    assert.strictEqual(r[0].range.start.line, 5);
  });

  await t.test('go to definition on a function name -> its proof', async () => {
    const r = await s.request('textDocument/definition', { textDocument: { uri: LIB }, position: posOf(lib, 'fn max', 0, 4) });
    assert.ok(sameFile(r[0].uri, PROOFS));
    assert.strictEqual(r[0].range.start.line, 6);
  });

  await t.test('go to definition on a call -> the function', async () => {
    const r = await s.request('textDocument/definition', { textDocument: { uri: LIB }, position: posOf(lib, 'max(x, y))', 0, 1) });
    assert.ok(sameFile(r[0].uri, LIB));
    assert.strictEqual(r[0].range.start.line, 4);
  });

  await t.test('hover: function with contract, docs and proof', async () => {
    const h = await s.request('textDocument/hover', { textDocument: { uri: LIB }, position: posOf(lib, 'max(x, y))', 0, 1) });
    const v = h.contents.value;
    assert.match(v, /pub fn max\(x: u8, y: u8\) -> u8\n\s+ensures \{ result ≡ specs\.larger x y \}/);
    assert.match(v, /The larger of two bytes\./);
    assert.match(v, /Proof: `proofs\/Lib\.antt:7` fills `needs\.max-needs`/);
  });

  await t.test('hover: spec and keyword and attribute', async () => {
    const spec = await s.request('textDocument/hover', { textDocument: { uri: LIB }, position: posOf(lib, 'larger', 0, 1) });
    assert.match(spec.contents.value, /abbrev pub larger : ℕ → ℕ → ℕ/);
    assert.match(spec.contents.value, /The larger of two numbers\./);
    const kw = await s.request('textDocument/hover', { textDocument: { uri: LIB }, position: posOf(lib, 'ensures', 0, 2) });
    assert.match(kw.contents.value, /postcondition/);
    const attr = await s.request('textDocument/hover', { textDocument: { uri: LIB }, position: posOf(lib, '#[total]', 0, 3) });
    assert.match(attr.contents.value, /must terminate and never panic/);
  });

  await t.test('code lenses: proof link and missing proof', async () => {
    const lenses = await s.request('textDocument/codeLens', { textDocument: { uri: LIB } });
    assert.deepStrictEqual(lenses.map((l) => [l.range.start.line, l.command.title]), [[4, 'proof: proofs/Lib.antt:7'], [10, 'no proof record']]);
  });

  const proofs = open(s, PROOFS, 'antt');
  await t.test('AnTT: needs.max-needs -> the function, and lens back', async () => {
    const r = await s.request('textDocument/definition', { textDocument: { uri: PROOFS }, position: posOf(proofs, 'needs.max-needs', 0, 7) });
    assert.ok(sameFile(r[0].uri, LIB));
    assert.strictEqual(r[0].range.start.line, 4);
    const lenses = await s.request('textDocument/codeLens', { textDocument: { uri: PROOFS } });
    assert.deepStrictEqual(lenses.map((l) => l.command.title), ['proves max: src/lib.rt']);
  });

  await t.test('editing updates the index', async () => {
    const text = lib.join('\n').replace('specs.smaller', 'specs.larger');
    const since = s.noteCount();
    s.notify('textDocument/didChange', { textDocument: { uri: LIB, version: 2 }, contentChanges: [{ text }] });
    const d = await s.diagnosticsFor(LIB, since);
    assert.deepStrictEqual(d, []);
  });

  await t.test('workspace symbols', async () => {
    const r = await s.request('workspace/symbol', { query: 'larg' });
    assert.ok(r.some((x) => x.name === 'larger'));
  });
});
