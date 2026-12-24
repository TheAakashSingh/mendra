// The mendra command. native/mendra-main.c runs this, then runs or links the program it makes.
import { compile } from './compile.js';
import { MendraError } from './syntax.js';
import { emitC } from './emit-c.js';
import { Packages, newPkg } from './packages.js';
import { format } from './format.js';
const VERSION = '0.3.0';
const HELP = `Mendra ${VERSION}

  mendra run app.mdr [--ledger data.jsonl] [words]   run a program
  mendra test app.mdr                                run its tests
  mendra check app.mdr                               find mistakes without running
  mendra build app.mdr [-o app]                      make a program that runs on its own
  mendra format app.mdr [--check]                    tidy the spacing; --check only tells
  mendra questions app.mdr                           list the edge cases to confirm with a person
  mendra history data.jsonl                          verify a ledger and show what happened

  mendra new name                                    start a project
  mendra add github.com/name/package [1.2.0]         use a package
  mendra remove package                              stop using it
  mendra install                                     get exactly the packages in mendra.lock
  mendra update [package]                            take newer versions that fit
  mendra packages                                    show what is installed`;
class Stop extends Error { constructor(m, code) { super(m); this.code = code; } }
const die = (m, code = 1) => { throw new Stop(m, code); };
const show = (e, sources) => { const line = sources[e.file]?.split('\n')[e.line - 1], n = String(e.line); return `Error ${e.code}: ${e.message}\n  ${e.file ?? 'program'}:${e.line}:${e.col}` + (line !== undefined ? `\n\n  ${n} | ${line}\n  ${' '.repeat(n.length)} | ${' '.repeat(Math.max(0, e.col - 1))}^` : '') + (e.hint ? `\n\n  Tip: ${e.hint}` : ''); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

globalThis.main = (host, argv) => {
  const say = s => host.print(s + '\n'), [cmd, ...rest] = argv;
  const make = (file, overlay) => {
    if (!file) die(`Which file? For example: mendra ${cmd} app.mdr`, 2); if (overlay === undefined && host.kind(file) !== 'file') die(`I can't find ${file}`, 2);
    const pk = Packages.find(host, file), main = host.realpath(file) ?? file; const b = compile(file, p => overlay !== undefined && (p === file || host.realpath(p) === main) ? overlay : host.read(p), (n, from) => pk?.where(n, from) ?? null); b.links = pk?.links() ?? []; return b;
  };
  const good = file => { const b = make(file); if (b.errors.length) die(b.errors.map(e => show(e, b.sources)).join('\n\n') + `\n\n${plural(b.errors.length, 'mistake')} found.`); return b; };
  const hash = b => host.sha256(Object.keys(b.sources).sort().map(k => b.sources[k]).join('\0')).slice(0, 16);
  const project = () => Packages.find(host, './x') ?? die('There is no mendra.pkg here. Start a project with: mendra new name', 2);
  try {
    switch (cmd) {
      case 'run': { const i = rest.indexOf('--ledger'); let ledger = null; if (i >= 0) { ledger = rest[i + 1]; if (!ledger) die('--ledger needs a file name', 2); rest.splice(i, 2); } const b = good(rest[0]); return { do: 'run', c: emitC(b, { hash: hash(b), sources: true }), links: b.links, natives: b.externs.map(e => e.native), args: rest.slice(1), ledger }; }
      case 'test': { const b = good(rest[0]); return { do: 'test', c: emitC(b, { hash: hash(b), sources: true }), links: b.links, natives: b.externs.map(e => e.native), args: [], ledger: null }; }
      case 'check': { const b = good(rest[0]); say(`${rest[0]} is fine.${b.questions.length ? ` It has ${plural(b.questions.length, 'edge case')} to confirm: mendra questions ${rest[0]}` : ''}`); return 0; }
      case 'format': {
        const check = rest.includes('--check'), stdin = rest.includes('--stdin'), files = rest.filter(x => !x.startsWith('--')); if (stdin) { try { host.print(format(host.stdin())); return 0; } catch (e) { if (!(e instanceof MendraError)) throw e; die(show(e, {})); } }
        if (!files.length) die('Which file? For example: mendra format app.mdr', 2); let n = 0, bad = 0;
        for (const f of files) { if (host.kind(f) !== 'file') die(`I can't find ${f}`, 2); const s = host.read(f); let r; try { r = format(s); } catch (e) { if (!(e instanceof MendraError)) throw e; e.file = f; host.eprint(show(e, { [f]: s }) + '\n'); bad++; continue; } if (r !== s) { n++; say(check ? `${f} needs formatting` : `Tidied ${f}`); if (!check) host.write(f, r); } }
        if (!n && !bad) say('Everything is tidy.'); return bad || (check && n) ? 1 : 0;
      }
      case 'questions': { const b = good(rest[0]); say(b.questions.length ? b.questions.map((q, i) => `${i + 1}. ${q.decision}, line ${q.line}: ${q.text}`).join('\n') : 'There are no edge cases to confirm.'); return 0; }
      case 'build': { const o = rest.indexOf('-o'); let out = null; if (o >= 0) { out = rest[o + 1]; if (!out) die('-o needs a file name', 2); rest.splice(o, 2); } const b = good(rest[0]); out ??= rest[0].split('/').at(-1).replace(/\.mdr$/, ''); if (host.kind(out) === 'dir') die(`${out} is a folder. Choose another name with -o.`); if (host.realpath(out) !== null && host.realpath(out) === host.realpath(rest[0])) die('That would replace your source file. Choose another name with -o.'); return { do: 'build', c: emitC(b, { hash: hash(b) }), links: b.links, out }; }
      case 'history': if (host.kind(rest[0] ?? '') !== 'file') die('Which ledger file?', 2); return { do: 'history', file: rest[0] };
      case 'editor': { const b = make(rest[0], rest[1] === '--stdin' ? host.stdin() : undefined); say(JSON.stringify({ errors: b.errors.map(e => ({ code: e.code, message: e.message, hint: e.hint ?? null, file: e.file, line: e.line, col: e.col })), names: b.names })); return 0; }
      case 'new': {
        const n = rest[0]; if (!/^[a-z][a-z0-9_-]*$/.test(n ?? '')) die('Give the project a simple name, like: mendra new shop', 2); if (host.exists(n)) die(`${n} already exists`); host.mkdir(n); host.write(n + '/mendra.pkg', newPkg(n)); host.write(n + '/.gitignore', '.mendra/\n');
        host.write(n + '/main.mdr', 'share fun greet(name: Text) -> Text\n  give "Hello, {name}!"\n\nsay greet("world")\n\ntest "greets by name"\n  expect greet("Asha") == "Hello, Asha!"\n'); say(`Made ${n}. Try:\n  cd ${n}\n  mendra run main.mdr`); return 0;
      }
      case 'add': { if (!rest[0]) die('Which package? For example: mendra add github.com/name/package', 2); const r = project().add(rest[0], rest[1]); r.log.forEach(say); say(`You can now write: use something from "${r.name}"`); if (r.native.length) say(`Be careful: ${r.name} runs native code that Mendra cannot check (${r.native.slice(0, 5).join(', ')}${r.native.length > 5 ? ', ...' : ''}).`); return 0; }
      case 'remove': project().removeNeed(rest[0] ?? die('Which package?', 2)).forEach(say); return 0;
      case 'install': { const l = project().install(); say(l.length ? l.join('\n') : 'Everything is in place.'); return 0; }
      case 'update': { const l = project().update(rest[0]); say(l.length ? l.join('\n') : 'Everything is up to date.'); return 0; }
      case 'packages': { const l = [...project().lock()]; say(l.length ? l.map(([n, x]) => `${n} ${x.version}  ${x.url}`).join('\n') : 'No packages are installed.'); return 0; }
      case '--version': case 'version': say(VERSION); return 0;
      case undefined: case 'help': case '--help': say(HELP); return 0;
      default: if (cmd.endsWith('.mdr')) die(`To run it: mendra run ${cmd}`, 2); die(`I don't know "${cmd}".\n\n${HELP}`, 2);
    }
  } catch (e) { host.eprint((e.constructor === Error || e instanceof Stop ? e.message : `Unexpected error inside Mendra: ${e}\n${e.stack}`) + '\n'); return e.code > 0 ? e.code : 1; }
};
