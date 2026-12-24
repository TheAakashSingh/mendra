#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, mkdirSync, openSync, closeSync, unlinkSync, fsyncSync, writeSync, readSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, basename } from 'node:path';
import { compile, run, runTests, formatError, describe, createRuntime, hashOf, VERSION } from './index.js';

const HELP = `Mendra ${VERSION}

  mendra run app.mdr [--ledger data.jsonl] [args]   run a program
  mendra check app.mdr                              find mistakes without running
  mendra test app.mdr                               run its tests
  mendra questions app.mdr                          list the edge cases to confirm with a person
  mendra build app.mdr [-o app.mjs]                 make one JavaScript file that needs only Node
  mendra history data.jsonl                         verify a ledger and show what happened
  mendra new name                                   start a project`;
const [cmd, ...rest] = process.argv.slice(2);
const die = (m, code = 1) => { console.error(m); process.exit(code); };
const read = p => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const load = file => {
  if (!file) die('Which file? For example: mendra ' + cmd + ' app.mdr', 2);
  if (!existsSync(file)) die(`I can't find ${file}`, 2);
  const b = compile(file, read);
  if (b.errors.length) die(b.errors.map(e => formatError(e, b.sources)).join('\n\n') + `\n\n${b.errors.length} mistake${b.errors.length === 1 ? '' : 's'} found.`);
  return b;
};
function askLine(q) {
  process.stdout.write(q + ' '); const buf = Buffer.alloc(1), out = []; 
  for (;;) { let n = 0; try { n = readSync(0, buf, 0, 1); } catch (e) { if (e.code === 'EAGAIN') continue; if (e.code !== 'EOF') throw e; } if (!n || buf[0] === 10) break; out.push(buf[0]); }
  return Buffer.from(out).toString('utf8').replace(/\r$/, '');
}
function hostFor(args) {
  return {
    say: s => process.stdout.write(s + '\n'), ask: askLine, args, today: process.env.MENDRA_TODAY ? () => process.env.MENDRA_TODAY : undefined,
    files: { read: p => readFileSync(p, 'utf8'), write: (p, s) => writeFileSync(p, s), exists: existsSync },
    serve(port, handler) {
      createServer((q, s) => {
        const chunks = []; let size = 0; q.on('data', c => { size += c.length; if (size > 1e7) { s.writeHead(413).end(); q.destroy(); } else chunks.push(c); });
        q.on('end', () => { try { const u = new URL(q.url, 'http://localhost'), a = handler({ method: q.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: Buffer.concat(chunks).toString('utf8') }); s.writeHead(a.status, { 'content-type': a.kind + (/^text|json/.test(a.kind) ? '; charset=utf-8' : '') }).end(a.body); } catch (e) { console.error(describe(e, current)); if (!s.headersSent) s.writeHead(500); s.end('Server error'); } });
      }).on('error', e => die(`Cannot open port ${port}: ${e.code}`)).listen(port, () => console.error(`Listening on http://localhost:${port}`));
    },
  };
}
let current = { files: [], sources: {} };
const readLedger = p => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l, i) => { try { return JSON.parse(l); } catch { return die(`The ledger is damaged at line ${i + 1}`); } });

try {
  switch (cmd) {
    case 'run': {
      const i = rest.indexOf('--ledger'); let ledgerPath = null; if (i >= 0) { ledgerPath = rest[i + 1]; if (!ledgerPath) die('--ledger needs a file name', 2); rest.splice(i, 2); }
      const [file, ...args] = rest; current = load(file); const host = hostFor(args); let ledger;
      if (ledgerPath) {
        const lock = ledgerPath + '.lock'; try { closeSync(openSync(lock, 'wx')); } catch { die(`${ledgerPath} is in use by another program. If that is not true, delete ${lock}.`); }
        process.on('exit', () => { try { unlinkSync(lock); } catch {} }); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
        ledger = existsSync(ledgerPath) ? readLedger(ledgerPath) : []; const fd = openSync(ledgerPath, 'a');
        host.append = events => { if (events.length) { writeSync(fd, events.map(e => JSON.stringify(e)).join('\n') + '\n'); fsyncSync(fd); } };
      }
      run(current, host, { ledger, require: createRequire(resolve(file)) }); break;
    }
    case 'check': { const b = load(rest[0]); console.log(`${rest[0]} is fine.${b.questions.length ? ` It has ${b.questions.length} edge case${b.questions.length === 1 ? '' : 's'} to confirm: mendra questions ${rest[0]}` : ''}`); break; }
    case 'test': {
      current = load(rest[0]); const rs = runTests(current, hostFor([]), { require: createRequire(resolve(rest[0])) });
      for (const t of rs) console.log(`${t.ok ? 'ok  ' : 'FAIL'} ${t.name}${t.ok ? '' : '\n     ' + t.error.replaceAll('\n', '\n     ')}`);
      const bad = rs.filter(t => !t.ok).length; console.log(`\n${rs.length - bad} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0; break;
    }
    case 'questions': { const b = load(rest[0]); console.log(b.questions.length ? b.questions.map((q, i) => `${i + 1}. ${q.decision}, line ${q.line}: ${q.text}`).join('\n') : 'There are no edge cases to confirm.'); break; }
    case 'build': {
      const file = rest[0], b = load(file), o = rest.indexOf('-o'), out = o >= 0 ? rest[o + 1] : basename(file ?? '').replace(/\.mdr$/, '') + '.mjs'; if (!out) die('-o needs a file name', 2);
      const src = read(new URL('./runtime.js', import.meta.url).pathname) ?? createRuntime.toString();
      writeFileSync(out, `#!/usr/bin/env node\n// Made by Mendra ${VERSION} from ${basename(file)}\nimport { readFileSync, writeFileSync, existsSync } from 'node:fs';\nimport { createServer } from 'node:http';\nimport { createRequire } from 'node:module';\n${src.replace('export function', 'function')}\nconst host = { say: s => process.stdout.write(s + '\\n'), args: process.argv.slice(2), files: { read: p => readFileSync(p, 'utf8'), write: (p, s) => writeFileSync(p, s), exists: existsSync },\n  serve(port, f) { createServer((q, s) => { const c = []; q.on('data', x => c.push(x)); q.on('end', () => { try { const u = new URL(q.url, 'http://localhost'), a = f({ method: q.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: Buffer.concat(c).toString('utf8') }); s.writeHead(a.status, { 'content-type': a.kind }).end(a.body); } catch (e) { console.error(e.message); s.writeHead(500).end('Server error'); } }); }).listen(port, () => console.error('Listening on http://localhost:' + port)); } };\nconst program = ${b.js};\ntry { program(createRuntime(host, ${JSON.stringify(b.files)}), true, -1, ${JSON.stringify(hashOf(b))}, createRequire(import.meta.url)); } catch (e) { console.error(e.name === 'Crash' || e.name === 'Fail' ? e.message : e); process.exitCode = 1; }\n`);
      console.log(`Made ${out}`); break;
    }
    case 'history': { if (!rest[0] || !existsSync(rest[0])) die('Which ledger file?', 2); const rt = createRuntime(); rt.load(readLedger(rest[0])); for (const l of rt.std.history()) console.log(l); console.log(`\nThe ledger is intact: ${rt.events().length} entries.`); break; }
    case 'new': { const n = rest[0]; if (!n || !/^[\w-]+$/.test(n)) die('Give the project a simple name, like: mendra new shop', 2); if (existsSync(n)) die(`${n} already exists`); mkdirSync(n); writeFileSync(`${n}/main.mdr`, `fun greet(name: Text) -> Text\n  give "Hello, {name}!"\n\nsay greet("world")\n\ntest "greets by name"\n  expect greet("Asha") == "Hello, Asha!"\n`); console.log(`Made ${n}/main.mdr\nTry: mendra run ${n}/main.mdr`); break; }
    case '--version': case 'version': console.log(VERSION); break;
    case undefined: case 'help': case '--help': console.log(HELP); break;
    default: die(`I don't know "${cmd}".\n\n${HELP}`, 2);
  }
} catch (e) { die(describe(e, current)); }
