// Asks the mendra command what it thinks of the file, and shows the answer.
const vscode = require('vscode'), { spawn } = require('node:child_process'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
// An editor opened from the desktop often does not know ~/.local/bin, where the installer puts mendra.
const command = () => { const set = vscode.workspace.getConfiguration('mendra').get('path') || 'mendra', home = path.join(os.homedir(), '.local/bin/mendra'); return set === 'mendra' && fs.existsSync(home) ? home : set.replace(/^~(?=\/)/, os.homedir()); };
const words = 'fun give loop from to in while times stop skip if else then match otherwise type choice fact decide affects repair when becomes changes because pay recover notify review by cannot undo silent correct old use share extern pure test expect say fail try start wait with and or not is true false nothing'.split(' ');
exports.activate = context => {
  const marks = vscode.languages.createDiagnosticCollection('mendra'), names = new Map(), timers = new Map(); let warned = false;
  const ask = doc => {
    if (doc.languageId !== 'mendra' || doc.uri.scheme !== 'file' || !vscode.workspace.isTrusted) return; const file = doc.uri.fsPath, version = doc.version;
    const p = spawn(command(), ['editor', path.basename(file), '--stdin'], { cwd: path.dirname(file) }); let out = '';
    p.on('error', () => { if (!warned) { warned = true; vscode.window.showWarningMessage('Mendra is not installed, or "mendra.path" is wrong, so mistakes cannot be shown. See github.com/TheAakashSingh/mendra'); } }); p.stdin.on('error', () => {}); p.stdout.on('data', d => out += d);
    p.on('close', () => { if (doc.isClosed || doc.version !== version) return; let r; try { r = JSON.parse(out); } catch { return; } if (r.names.length) names.set(file, r.names); marks.set(doc.uri, r.errors.filter(e => !e.file || e.file === path.basename(file)).map(e => { const at = new vscode.Position(e.line - 1, e.col - 1), d = new vscode.Diagnostic(doc.getWordRangeAtPosition(at) ?? new vscode.Range(at, at.translate(0, 1)), e.message + (e.hint ? '\n' + e.hint : ''), vscode.DiagnosticSeverity.Error); d.code = e.code; d.source = 'mendra'; return d; })); });
    p.stdin.end(doc.getText());
  };
  const later = doc => { clearTimeout(timers.get(doc.uri.fsPath)); timers.set(doc.uri.fsPath, setTimeout(() => ask(doc), 250)); };
  const kinds = { fun: 'Function', type: 'Struct', choice: 'Enum', fact: 'Struct', decide: 'Event', variant: 'EnumMember', method: 'Method' };
  context.subscriptions.push(marks, vscode.workspace.onDidOpenTextDocument(ask), vscode.workspace.onDidChangeTextDocument(e => later(e.document)), vscode.workspace.onDidCloseTextDocument(d => { marks.delete(d.uri); names.delete(d.uri.fsPath); }),
    vscode.languages.registerCompletionItemProvider('mendra', { provideCompletionItems(doc, at) {
      const dot = /\.\w*$/.test(doc.lineAt(at).text.slice(0, at.character)), list = (names.get(doc.uri.fsPath) ?? []).filter(n => dot ? n.kind === 'method' || n.kind === 'fun' : n.kind !== 'method').map(n => { const i = new vscode.CompletionItem(n.name, vscode.CompletionItemKind[kinds[n.kind] ?? 'Variable']); i.detail = n.detail; return i; });
      return dot ? list : [...list, ...words.map(w => new vscode.CompletionItem(w, vscode.CompletionItemKind.Keyword))]; } }, '.'));
  context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('mendra', { provideDocumentFormattingEdits: doc => vscode.workspace.isTrusted ? new Promise(done => {
    const p = spawn(command(), ['format', '--stdin']); let out = ''; p.on('error', () => done([])); p.stdin.on('error', () => {}); p.stdout.setEncoding('utf8'); p.stdout.on('data', d => out += d);
    p.on('close', code => done(code ? [] : [vscode.TextEdit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), out)])); p.stdin.end(doc.getText()); }) : [] }));
  vscode.workspace.textDocuments.forEach(ask);
};
