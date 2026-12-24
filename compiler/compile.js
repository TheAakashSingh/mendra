// Mendra checker. It checks types, purity and repairs, and turns the syntax tree into a small internal form (IR)
// that emit-c.js makes native and emit-js.js makes runnable in a browser.
import { parse, MendraError } from './syntax.js';
import { PRELUDE } from './prelude.js';
import { LIBRARY } from './library.js';

// ---- types ----
const P = n => ({ k: 'prim', n });
const Int = P('Int'), Float = P('Float'), Text = P('Text'), Bool = P('Bool'), DateT = P('Date'), Money = P('Money'), Json = P('Json'), Sql = P('Sql'), Html = P('Html'), Database = P('Database'), Bytes = P('Bytes'), Socket = P('Socket'), Redis = P('Redis'), Mongo = P('Mongo'), Nothing = P('Nothing'), Never = P('Never'), Any = P('Any');
const PRIMS = { Int, Float, Text, Bool, Date: DateT, Money, Json, Sql, Html, Database, Bytes, Socket, Redis, Mongo, Nothing };
const list = t => ({ k: 'list', t }), map = (a, b) => ({ k: 'map', a, b }), opt = t => (t = r(t), t.k === 'opt' || t === Any ? t : { k: 'opt', t }), meta = () => ({ k: 'meta', to: null });
const r = t => { while (t.k === 'meta' && t.to) t = t.to; return t; };
function name(t) {
  t = r(t);
  switch (t.k) {
    case 'prim': return t.n; case 'list': return r(t.t) === Never || r(t.t).k === 'meta' ? 'an empty list' : `List<${name(t.t)}>`; case 'map': return `Map<${name(t.a)}, ${name(t.b)}>`; case 'opt': return r(t.t) === Never || r(t.t).k === 'meta' ? 'nothing' : name(t.t) + '?'; case 'task': return `Task<${name(t.t)}>${t.fails ? ' that can fail' : ''}`;
    case 'fn': return `fn(${t.ps.map(name).join(', ')}) -> ${name(t.ret)}${t.fails ? '!' : ''}`; case 'named': return t.d.name + (t.args.length ? `<${t.args.map(name).join(', ')}>` : ''); case 'gen': return t.n; case 'out': return `the outcome of ${t.d.name}`; default: return 'something unknown';
  }
}
function subst(t, m) {
  t = r(t);
  switch (t.k) {
    case 'gen': return m.get(t.n) ?? t; case 'list': return list(subst(t.t, m)); case 'map': return map(subst(t.a, m), subst(t.b, m)); case 'opt': return opt(subst(t.t, m)); case 'task': return { ...t, t: subst(t.t, m) };
    case 'fn': return { k: 'fn', ps: t.ps.map(p => subst(p, m)), ret: subst(t.ret, m), fails: t.fails }; case 'named': return t.args.length ? { ...t, args: t.args.map(a => subst(a, m)) } : t; default: return t;
  }
}
const occurs = (m, t) => (t = r(t), t === m || [t.t, t.a, t.b, t.ret, ...(t.ps ?? []), ...(t.args ?? [])].some(x => x && occurs(m, x)));
function assign(from, to) { // can a value of type `from` be used where `to` is wanted?
  if (to.k === 'meta' && to.to) {
    if (assign(from, to.to)) return true;
    const f = r(from); if (f.k !== 'meta' && !occurs(to, f) && assign(to.to, f)) { to.to = f; return true; }
    return false;
  }
  from = r(from);
  if (from === to || from === Any || to === Any || from === Never) return true;
  if (to.k === 'meta') { if (occurs(to, from)) return false; to.to = from; return true; }
  if (from.k === 'meta') { if (occurs(from, to)) return false; from.to = to; return true; }
  if (to.k === 'opt') return assign(from.k === 'opt' ? from.t : from, to.t);
  if (from === Int && to === Float) return true;
  if (from.k !== to.k) return false;
  switch (from.k) {
    case 'list': return assign(from.t, to.t); case 'task': return (!from.fails || to.fails) && assign(from.t, to.t); case 'map': return assign(from.a, to.a) && assign(from.b, to.b);
    case 'fn': return from.ps.length === to.ps.length && (!from.fails || to.fails) && from.ps.every((p, i) => assign(to.ps[i], p)) && (r(to.ret) === Nothing || assign(from.ret, to.ret));
    case 'named': return from.d === to.d && from.args.every((a, i) => assign(a, to.args[i])); case 'out': return from.d === to.d; case 'gen': return from.n === to.n; default: return false;
  }
}
const lub = (a, b) => assign(a, b) ? b : assign(b, a) ? a : (a = r(a), b = r(b), a.k === 'opt' || b.k === 'opt') ? (() => { const x = lub(a.k === 'opt' ? a.t : a, b.k === 'opt' ? b.t : b); return x && opt(x); })() : null;
const settle = t => { t = r(t); if (t.k === 'meta') { t.to = Never; return Never; } for (const x of [t.t, t.a, t.b, t.ret, ...(t.ps ?? []), ...(t.args ?? [])]) if (x) settle(x); return t; };
const ORDERED = new Set([Int, Float, Text, DateT, Money]), NUMERIC = new Set([Int, Float, Money]);
const near = (s, all) => { let best = null, bd = 3; for (const o of all) { const d = dist(s, o); if (d < bd && d < Math.max(2, s.length / 2)) { bd = d; best = o; } } return best && `Did you mean "${best}"?`; };
function dist(a, b) { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; } return p[b.length]; }

export function source(n) { // a syntax tree back to Mendra text
  const a = x => source(x), ar = l => l.map(x => (x.name ? x.name + ': ' : '') + a(x.value)).join(', ');
  switch (n.k) {
    case 'lit': return n.t === 'nothing' ? 'nothing' : n.v; case 'str': return '"' + n.parts.map(p => typeof p === 'string' ? p : `{${a(p)}}`).join('') + '"'; case 'name': return n.name;
    case 'field': return `${a(n.a)}.${n.name}`; case 'call': return `${a(n.f)}(${ar(n.args)})`; case 'index': return `${a(n.a)}[${a(n.i)}]`; case 'tagged': return n.tag + ' ' + a({ ...n, k: 'str' }); case 'typearg': return n.t.name; case 'jsonlit': return 'json {...}'; case 'with': return `${a(n.a)} with (${ar(n.args)})`;
    case 'bin': return `${a(n.a)} ${n.op} ${a(n.b)}`; case 'un': return n.op === 'not' ? `not ${a(n.a)}` : `-${a(n.a)}`; case 'is': return `${a(n.a)} is ${n.neg ? 'not ' : ''}${n.what ?? 'nothing'}`; case 'old': return `old ${a(n.a)}`; case 'try': return `try ${a(n.a)}`;
    case 'else': return `${a(n.a)} else ${a(n.b)}`; case 'cond': return `if ${a(n.c)} then ${a(n.a)} else ${a(n.b)}`; case 'list': return `[${n.items.map(a).join(', ')}]`; case 'lambda': return `(${n.ps.join(', ')}) => ${a(n.body)}`; default: return '...';
  }
}

let prelude = null;
export function compile(entry, read, findPackage) {
  const C = new Compiler(read, findPackage);
  C.module(entry, true);
  C.finish();
  C.errors.sort((a, b) => (a.file === entry ? 0 : 1) - (b.file === entry ? 0 : 1) || a.line - b.line || a.col - b.col);
  return { errors: C.errors, program: C.errors.length ? null : { items: C.items, facts: C.facts, types: C.types }, files: C.files, tests: C.tests, questions: C.questions, sources: C.sources, names: C.known(entry), externs: C.externs };
}
export { MendraError };

class Compiler {
  constructor(read, findPackage) {
    this.read = read; this.findPackage = findPackage; this.items = []; this.facts = []; this.types = []; this.externs = []; this.errors = []; this.files = []; this.sources = {}; this.mods = new Map(); this.tests = []; this.questions = []; this.infos = []; this.pureChecks = []; this.unique = new Map(); this.uid = 0;
    this.std = new Map();
    prelude ??= parse(PRELUDE, 'std');
    this.G = this.std; for (const d of prelude.body) this.declare(d, true);
    for (const d of prelude.body) this.signature(d, true);
  }
  bad(code, msg, at, hint) { return new MendraError(code, msg, at, hint); }
  guard(f, fallback) { try { return f(); } catch (e) { if (!(e instanceof MendraError)) throw e; this.errors.push(e); return fallback; } }
  pos(n) { return this.files.indexOf(n.file ?? this.file) * 1e7 + n.line; }

  // ---- modules and declarations ----
  module(path, main, at) {
    if (this.mods.has(path)) { const m = this.mods.get(path); if (!m.done) throw this.bad('M100', `${path} is used in a circle`, at, 'Move the shared parts into a third file.'); return m; }
    const src = LIBRARY[path]?.source ?? this.read(path); if (src === null || src === undefined) throw this.bad('M101', `I can't find the file ${path}`, at);
    this.sources[path] = src;
    const m = { id: this.mods.size, path, names: new Map(), done: false }; this.mods.set(path, m); this.files.push(path);
    const tree = this.guard(() => parse(src, path), null); if (!tree) { m.done = m.broken = true; return m; }
    for (const [lib, { names }] of Object.entries(LIBRARY)) if (!this.mods.has(lib) && names.some(n => new RegExp(`\\b${n}\\b`).test(src))) { const o = this.module(lib, false); for (const n of names) this.std.set(n, o.names.get(n)); } // parts of the library that are written in Mendra
    const uses = tree.body.filter(d => d.k === 'use');
    for (const u of uses) { this.guard(() => {
      let base = path, want = u.path;
      if (!/^\.\.?\//.test(want)) { // a package: "geometry" or "geometry/shapes"
        const [pkg, ...inside] = want.split('/'); if (!/^[a-z][a-z0-9_-]*$/.test(pkg) || inside.some(x => !/^[\w-]+$/.test(x))) throw this.bad('M102', `"${want}" is not a package name or file path`, u, 'Start it with ./ for a file next to this one.');
        const dir = this.findPackage?.(pkg, path); if (!dir) throw this.bad('M107', `The package ${pkg} is not installed`, u, 'Run "mendra install", or "mendra add" with its address.'); base = dir + '/_'; want = './' + (inside.length ? inside.join('/') : 'main');
      }
      const parts = base.split('/').slice(0, -1); for (const s of want.split('/')) { if (s === '..') { if (parts.length && parts.at(-1) !== '..') parts.pop(); else parts.push('..'); } else if (s !== '.') parts.push(s); }
      const o = this.module(parts.join('/') + (want.endsWith('.mdr') ? '' : '.mdr'), false, u);
      for (const n of u.names) {
        const e = o.names.get(n); if (o.broken) { m.names.set(n, { kind: 'broken' }); continue; }
        if (!e) throw this.bad('M103', `${u.path} has nothing called ${n}`, u, near(n, o.names.keys())); if (!e.share) throw this.bad('M104', `${n} is not shared by ${u.path}`, u, `Write "share" in front of it there.`);
        if (m.names.has(n)) throw this.bad('M105', `${n} is already defined`, u); m.names.set(n, { ...e, share: false, imported: true });
        if (e.variants) for (const v of e.variants) m.names.set(v.name, { kind: 'variant', v, d: e.d, imported: true });
      }
    }); for (const n of u.names) if (!m.names.has(n)) m.names.set(n, { kind: 'broken' }); }
    this.file = path; this.G = m.names; this.mod = m; this.main = main;
    const decls = tree.body.filter(d => ['fun', 'type', 'choice', 'fact', 'decide'].includes(d.k));
    for (const d of decls) this.guard(() => this.declare(d));
    for (const d of decls) this.guard(() => this.signature(d));
    const top = { vars: m.names, narrow: new Map(), info: this.info('the program'), top: true, fails: true, ret: null };
    top.assigned = this.assigned(tree.body.filter(d => !decls.includes(d)));
    for (const d of decls) if (d.k === 'fun') { const own = new Set(d.params.map(p => p.name)); JSON.stringify(d.body, (k, v) => { if (v?.k === 'let' || v?.k === 'for') own.add(v.name); return v; }); for (const n of this.assigned(d.body)) if (!own.has(n)) top.assigned.add(n); }
    for (const s of tree.body) {
      if (s.k === 'let') this.items.push(...this.stmts([s], top).map(ir => ({ k: 'stmt', ir })));
      else if (!decls.includes(s) && s.k !== 'use' && s.k !== 'test') {
        if (!main) { this.guard(() => { throw this.bad('M106', 'Only the main file can run statements', s, 'Move this into a function and share it.'); }); continue; }
        this.items.push(...this.stmts([s], top).map(ir => ({ k: 'stmt', run: true, ir })));
      }
    }
    for (const d of decls) if (d.k === 'fun' && !d.extern) this.fun(d); else if (d.k === 'decide') this.decide(d);
    for (const d of tree.body) if (d.k === 'test' && main) {
      const id = this.tests.length; this.tests.push({ name: d.name, line: d.line });
      this.items.push({ k: 'test', id, body: this.stmts(d.body, { vars: new Map(), up: { vars: m.names }, narrow: new Map(), info: this.info('a test'), fails: true, ret: null, assigned: this.assigned(d.body) }) });
    }
    m.done = true; return m;
  }
  known(entry) { // what an editor can offer
    const m = this.mods.get(entry), kind = e => e.kind === 'local' ? name(settle(e.ty)) : e.kind, out = [];
    for (const [n, e] of [...this.std, ...(m?.names ?? [])]) if (!/^\p{Lu}\p{L}*_/u.test(n)) out.push({ name: n, kind: kind(e), detail: e.sig ? `${n}(${e.sig.params.map(p => p.name + ': ' + name(p.ty)).join(', ')})${r(e.sig.ret) === Nothing ? '' : ' -> ' + name(e.sig.ret)}${e.sig.fails ? '!' : ''}` : e.kind === 'local' ? `${n}: ${name(e.ty)}` : `${e.kind} ${n}` });
    for (const [n, e] of this.std) { const x = /^(\p{Lu}\p{L}*?)_(.+)$/u.exec(n); if (x) out.push({ name: x[2], kind: 'method', detail: `${x[1]}.${x[2]}(${e.sig.params.slice(1).map(p => p.name + ': ' + name(p.ty)).join(', ')}) -> ${name(e.sig.ret)}` }); }
    for (const lib of Object.keys(LIBRARY)) { const m = this.mods.get(lib); if (m) for (const [n, e] of m.names) if (e.kind === 'fun' && e.share && !LIBRARY[lib].names.includes(n)) out.push({ name: n, kind: 'method', detail: `Router.${n}(${e.sig.params.slice(1).map(p => p.name + ': ' + name(p.ty)).join(', ')})` }); }
    return out;
  }
  info(what) { const i = { what, refs: new Set(), impure: null }; this.infos.push(i); return i; }
  add(n, e, at) {
    if (this.G !== this.std && (this.G.has(n) || n in PRIMS || ['List', 'Map', 'Task'].includes(n))) throw this.bad('M105', `${n} is already defined`, at, this.G.has(n) ? undefined : 'It is part of the language. Pick another name.');
    this.G.set(n, e);
  }
  descr(d, name, fields, std, choice) { d.tid = this.types.length; this.types.push({ name, fields: fields.map(f => f.name), std: !!std, choice: !!choice }); }
  declare(d, std) {
    if (!std) d.home = this.mod;
    if (d.k === 'fun') { const i = std ? null : this.info(d.name); this.add(d.name, { kind: 'fun', d, name: d.name, info: i, share: d.share, ir: ['f', std ? 0 : this.mod.id, d.name], std, pure: std ? d.pure : undefined, sig: null }, d); }
    else if (d.k === 'type') { this.descr(d, d.name, d.fields, std); this.add(d.name, { kind: 'type', d, share: d.share }, d); }
    else if (d.k === 'choice') { const e = { kind: 'choice', d, share: d.share, variants: d.variants }; for (const v of d.variants) this.descr(v, v.name, v.fields, false, true); this.add(d.name, e, d); for (const v of d.variants) this.add(v.name, { kind: 'variant', v, d, share: d.share }, v); }
    else if (d.k === 'fact' || d.k === 'decide') {
      if (this.unique.has(d.name)) throw this.bad('M105', `${d.name} is already defined in ${this.unique.get(d.name)}`, d); this.unique.set(d.name, this.file);
      this.add(d.name, { kind: d.k, d, share: d.share }, d);
    }
  }
  type(t, gens = []) {
    if (t.k === 'topt') return opt(this.type(t.t, gens));
    if (t.k === 'tfn') return { k: 'fn', ps: t.ps.map(p => this.type(p, gens)), ret: t.ret ? this.type(t.ret, gens) : Nothing, fails: t.fails };
    const args = t.args.map(a => this.type(a, gens)), want = n => { if (args.length !== n) throw this.bad('M110', `${t.name} needs ${n || 'no'} type${n === 1 ? '' : 's'} in < >`, t, n === 1 ? `Like ${t.name}<Int>.` : undefined); };
    if (gens.includes(t.name)) return { k: 'gen', n: t.name };
    if (t.name in PRIMS) { want(0); return PRIMS[t.name]; }
    if (t.name === 'Task') { want(1); return { k: 'task', t: args[0], fails: false }; }
    if (t.name === 'List') { want(1); return list(args[0]); }
    if (t.name === 'Map') { want(2); const k = r(args[0]); if (k.k !== 'gen' && ![Int, Text, Bool, DateT].includes(k)) throw this.bad('M111', `${name(k)} cannot be a Map key`, t, 'Use Text, Int, Bool or Date.'); return map(...args); }
    const e = this.G.get(t.name) ?? this.std.get(t.name); if (e?.kind === 'broken') return Any;
    if (!e || !['type', 'choice', 'fact'].includes(e.kind)) throw this.bad('M112', `There is no type called ${t.name}`, t, { String: 'Text is called Text here.', Number: 'Use Int or Float.', Array: 'Use List<...>.', Boolean: 'Use Bool.' }[t.name] ?? near(t.name, [...Object.keys(PRIMS), 'List', 'Map', 'Task', ...[...this.G].filter(x => ['type', 'choice', 'fact'].includes(x[1].kind)).map(x => x[0])]));
    want(e.d.gen?.length ?? 0); return { k: 'named', d: e.d, args };
  }
  signature(d, std) {
    const uniq = (l, what) => { const s = new Set(); for (const x of l) { if (s.has(x.name)) throw this.bad('M113', `${what} ${x.name} is written twice`, { ...x, file: d.file }); s.add(x.name); } };
    if (d.k === 'fun') {
      uniq(d.params, 'Parameter'); const e = this.G.get(d.name); if (e?.d !== d) return;
      if (d.extern && !std && !/^[A-Za-z_]\w*$/.test(d.js ?? '')) throw this.bad('M114', 'An extern function needs the name of a native (C) function', d, 'Like: pure extern fun hypot(a: Float, b: Float) -> Float = "hypot"');
      e.sig = { gen: d.gen, params: d.params.map(p => ({ name: p.name, ty: this.type(p.ty, d.gen), def: p.def })), ret: d.ret ? this.type(d.ret, d.gen) : Nothing, fails: d.fails };
      if (d.extern && !std) {
        const ok = t => [Int, Float, Bool, Text].includes(t); if (d.gen.length || d.fails || !e.sig.params.every(p => ok(r(p.ty)) && !p.def) || !(ok(r(e.sig.ret)) || r(e.sig.ret) === Nothing)) throw this.bad('M114', 'An extern function can only use Int, Float, Bool and Text', d);
        if (!d.pure) e.info.impure = 'it runs outside code'; this.externs.push({ file: this.file, name: d.name, native: d.js }); this.items.push({ k: 'ext', mod: this.mod.id, name: d.name, native: d.js, params: e.sig.params.map(p => r(p.ty).n), ret: r(e.sig.ret).n });
      }
    } else if (d.k === 'type') { uniq(d.fields, 'Field'); d.ps = d.fields.map(f => ({ name: f.name, ty: this.type(f.ty, d.gen) })); }
    else if (d.k === 'choice') for (const v of d.variants) { uniq(v.fields, 'Field'); v.ps = v.fields.map(f => ({ name: f.name, ty: this.type(f.ty, d.gen) })); }
    else if (d.k === 'fact') {
      uniq(d.fields, 'Field'); d.ps = d.fields.map(f => {
        if (f.name === 'id') throw this.bad('M115', 'Every fact already has an id', { ...f, file: d.file });
        const ty = this.type(f.ty), b = ty.k === 'opt' ? ty.t : ty; if (![Int, Float, Text, Bool, DateT, Money].includes(b) && !(b.k === 'named' && b.d.k === 'fact')) throw this.bad('M116', `A fact field cannot be ${name(ty)}`, { ...f, file: d.file }, 'Use Text, Int, Float, Bool, Date, Money or another fact.');
        return { name: f.name, ty };
      });
      this.facts.push({ name: d.name, fields: d.ps.map(f => { const o = f.ty.k === 'opt', b = o ? f.ty.t : f.ty; return [f.name, (o ? '?' : '') + (b.k === 'named' ? '@' + b.d.name : b.n)]; }) });
    } else if (d.k === 'decide') { d.pty = this.type(d.param.ty); d.reaches = new Set(); if (d.pty !== Any && d.pty.d?.k !== 'fact') throw this.bad('M117', `A decision must be about a fact, but ${name(d.pty)} is not one`, d, 'Declare it with "fact" so Mendra can remember it.'); }
  }
  fun(d) {
    const e = this.G.get(d.name); if (e?.d !== d || !e.sig) return;
    const c = { vars: new Map(), up: { vars: this.G }, narrow: new Map(), info: e.info, ret: e.sig.ret, fails: d.fails, gens: d.gen, fn: d.name };
    c.assigned = this.assigned(d.body);
    const params = e.sig.params.map((p, i) => this.guard(() => this.local(c, p.name, p.ty, false, d.params[i]), ['v', '_']));
    const body = this.stmts(d.body, c);
    if (r(e.sig.ret) !== Nothing && !this.exits(d.body)) this.errors.push(this.bad('M120', `${d.name} can finish without giving a value`, d, 'Add "give ..." to every path.'));
    this.items.push({ k: 'fun', mod: this.mod.id, name: d.name, params, body });
  }

  // ---- scopes ----
  find(c, n) { for (let x = c; x; x = x.up) if (x.vars.has(n)) return x.vars.get(n); return this.std.get(n) ?? null; }
  local(c, n, ty, mut, at) {
    for (let x = c; x; x = x.up) if (x.vars.has(n) && (x === c || x.vars !== this.G)) throw this.bad('M105', `${n} is already defined`, { file: this.file, ...at }, at?.k === 'let' ? `Use ${n} = ... to change it, or pick a different name.` : 'Pick a different name.');
    if (['decided_on', 'wrong_since', 'corrected_on'].includes(n) && c.mode) throw this.bad('M105', `${n} is already defined`, at);
    const ir = c.top ? ['g', this.mod.id, n] : ['v', n + '_' + ++this.uid]; c.vars.set(n, { kind: 'local', ty, mut, ir, global: !!c.top, share: false }); return ir;
  }
  sub(c, more = {}) { return { ...c, top: false, vars: new Map(), up: c, narrow: new Map(c.narrow), ...more }; }
  exits(b, loop = true) {
    return b.some(s => s.k === 'give' || s.k === 'fail' || (!loop && (s.k === 'stop' || s.k === 'skip')) || (s.k === 'if' && s.els && this.exits(s.then, loop) && this.exits(s.els, loop)) || (s.k === 'match' && s.arms.length && s.arms.every(a => this.exits(a.body, loop))) || (s.k === 'while' && s.cond.k === 'lit' && s.cond.v === 'true' && !JSON.stringify(s.body).includes('"k":"stop"')));
  }

  // ---- statements ----
  stmts(b, c) {
    const out = []; let dead = false;
    for (const s of b) {
      if (dead) { this.errors.push(this.bad('M121', 'This line can never run', s)); break; }
      const got = this.guard(() => this.stmt(s, c), null); if (got) out.push(got); else if (s.k === 'let' && !c.vars.has(s.name)) c.vars.set(s.name, { kind: 'local', ty: Any, mut: true, ir: ['nil'] });
      if (['give', 'fail', 'stop', 'skip'].includes(s.k)) dead = true;
    }
    return out;
  }
  assigned(b) { const s = new Set(); JSON.stringify(b, (k, v) => { if (v?.k === 'assign') s.add(v.name); if (v?.k === 'correct') s.add('*'); return v; }); return s; }
  forget(c, names) { for (const [k, v] of c.narrow) if (names.has(v.root) || (names.has('*') && v.fact)) c.narrow.delete(k); }
  cond(e, c) { const x = this.expr(e, c, Bool); this.want(x, Bool, e, 'A condition must be true or false'); return x.ir; }
  open(t) { t = r(t); return t.k === 'meta' || [t.t, t.a, t.b].some(x => x && this.open(x)); }
  stmt(s, c) {
    switch (s.k) {
      case 'let': {
        const mut = !!c.assigned?.has(s.name), want = s.ty ? this.type(s.ty, c.gens) : null, v = this.expr(s.value, c, want); if (want) this.want(v, want, s.value); const ty = want ?? (mut ? r(v.ty) : settle(v.ty));
        if (ty === Nothing) throw this.bad('M130', 'This gives no value, so it cannot be named', s.value);
        const ir = this.local(c, s.name, ty, mut, s); if (c.top) c.vars.get(s.name).share = s.share;
        return ['let', ir, v.ir, mut];
      }
      case 'assign': {
        const v = this.find(c, s.name); if (!v || v.kind !== 'local') throw this.bad('M131', `There is nothing called ${s.name} to change`, s, near(s.name, [...c.vars.keys()]) ?? `Make it first: ${s.name} := ...`);
        if (!v.mut) throw this.bad('M132', `${s.name} cannot change here`, s, v.imported || v.global ? 'It belongs to another file.' : `Make your own copy first, with a new name.`);
        const x = this.expr(s.value, c, v.ty);
        if (!assign(x.ty, v.ty)) throw this.bad('M133', `${s.name} is ${name(v.ty)}, but this is ${name(x.ty)}`, s.value);
        if (v.global) c.info.impure ??= `it changes ${s.name}`; this.forget(c, new Set([s.name])); return ['set', v.ir, x.ir];
      }
      case 'say': { const v = this.expr(s.value, c); this.value(v, s.value); c.info.impure ??= 'it uses say'; return ['say', v.ir]; }
      case 'give': {
        if (c.ret === null) throw this.bad('M134', '"give" only works inside a function', s); const none = r(c.ret) === Nothing;
        if (!s.value) { if (!none) throw this.bad('M135', `${c.fn} must give ${name(c.ret)}`, s); return ['ret', null]; }
        if (none) throw this.bad('M135', `${c.fn} does not say that it gives a value`, s, 'Add "-> Type" to its first line.');
        const v = this.expr(s.value, c, c.ret); this.want(v, c.ret, s.value, `${c.fn} must give ${name(c.ret)}`); return ['ret', v.ir];
      }
      case 'fail': { if (!c.fails) throw this.bad('M136', `${c.fn} does not say that it can fail`, s, 'Put ! after its result type, like -> Int!'); const v = this.expr(s.value, c); this.want(v, Text, s.value); return ['fail', v.ir]; }
      case 'expect': {
        c.info.impure ??= 'it uses expect'; const e = s.value, src = source(e), p = this.pos(s);
        if (e.k === 'bin' && ['==', '!=', '<', '>', '<=', '>='].includes(e.op)) { const a = this.expr(e.a, c), b = this.expr(e.b, c), x = ['v', 'a_' + ++this.uid], y = ['v', 'b_' + ++this.uid]; return ['expect', this.binop(e, { ...a, ir: x }, { ...b, ir: y }).ir, src, p, x, a.ir, y, b.ir]; }
        return ['expect', this.cond(e, c), src, p];
      }
      case 'stop': case 'skip': if (!c.loop) throw this.bad('M137', `"${s.k}" only works inside a loop`, s); return [s.k, c.loop];
      case 'if': {
        const cond = this.cond(s.cond, c), t = this.sub(c), f = this.sub(c); this.learn(s.cond, true, t, c); this.learn(s.cond, false, f, c);
        const a = this.stmts(s.then, t), b = s.els ? this.stmts(s.els, f) : null, names = this.assigned(s); this.forget(c, names);
        if (this.exits(s.then, false)) for (const [k, v] of f.narrow) c.narrow.set(k, v); else if (s.els && this.exits(s.els, false)) for (const [k, v] of t.narrow) c.narrow.set(k, v);
        return ['if', cond, a, b];
      }
      case 'while': { this.forget(c, this.assigned(s.body)); const cond = this.cond(s.cond, c), id = ++this.uid, x = this.sub(c, { loop: id }); this.learn(s.cond, true, x, c); return ['while', id, cond, this.stmts(s.body, x)]; }
      case 'for': {
        const a = this.expr(s.from, c), id = ++this.uid; this.forget(c, this.assigned(s.body)); const x = this.sub(c, { loop: id });
        if (s.to) { const b = this.expr(s.to, c); this.want(a, Int, s.from); this.want(b, Int, s.to); const v = s.name ? this.local(x, s.name, Int, false, s) : ['v', 'n_' + ++this.uid]; return ['range', id, v, a.ir, b.ir, this.stmts(s.body, x)]; }
        const t = r(a.ty); if (t.k !== 'list' && t !== Any) throw this.bad('M138', `I can't go through ${name(t)}`, s.from, t === Int ? 'Write a range, like loop i from 1 to 10.' : t.k === 'map' ? 'Use .keys() or .values().' : t === Text ? 'Use .chars() or .lines().' : undefined);
        const v = this.local(x, s.name, t === Any ? Any : t.t, false, s); return ['each', id, v, a.ir, this.stmts(s.body, x)];
      }
      case 'match': return this.match(s, c);
      case 'correct': {
        const h = this.expr(s.target.a, c), t = r(h.ty); if (t === Any || (t.d?.k === 'fact' && !t.d.ps)) return ['do', ['nil']]; if (t.d?.k !== 'fact') throw this.bad('M139', `Only a fact can be corrected, but this is ${name(t)}`, s.target);
        const f = t.d.ps.find(f => f.name === s.target.name); if (!f) throw this.bad('M140', `${t.d.name} has no field called ${s.target.name}`, s.target, near(s.target.name, t.d.ps.map(p => p.name)));
        const v = this.expr(s.value, c, f.ty); this.want(v, f.ty, s.value); const on = s.on ? this.expr(s.on, c) : null; if (on) this.want(on, DateT, s.on); const why = this.expr(s.why, c); this.want(why, Text, s.why);
        c.info.impure ??= 'it corrects a fact'; this.forget(c, new Set(['*'])); return ['do', ['r', 'correct', h.ir, ['str', f.name], v.ir, on ? on.ir : ['nil'], why.ir, ['pos', this.pos(s)]]];
      }
      case 'expr': {
        const e = s.value; if (!['call', 'try', 'else', 'start', 'wait'].includes(e.k)) throw this.bad('M141', 'This line does nothing', s, e.k === 'bin' && e.op === '==' ? 'Use = to change a value.' : undefined);
        const v = this.expr(e, c); if (v.idle && r(v.ty) !== Nothing) throw this.bad('M142', 'This result is not used', s, v.idle === 'List_add' || v.idle.startsWith('Map_') ? `Lists and maps are never changed in place. Write ${source(e.f?.a ?? e)} = ${source(e)}.` : 'Give it a name with :=, or remove the line.');
        if (e.k === 'start' && r(v.ty).fails) throw this.bad('M143', 'If this task fails, nobody will notice', s, 'Keep it with "job := start ..." and later "wait job".');
        return ['do', v.ir];
      }
    }
    throw new Error('unknown statement ' + s.k);
  }
  match(s, c) {
    const v = this.expr(s.value, c), t0 = r(v.ty), isOpt = t0.k === 'opt', t = isOpt ? r(t0.t) : t0, m = ['v', 'm_' + ++this.uid], key = this.path(s.value, c); this.value(v, s.value);
    const isOut = t.k === 'out', isChoice = t.k === 'named' && t.d.k === 'choice', all = isOut ? t.d.outcomes.map(o => o.name) : isChoice ? t.d.variants.map(x => x.name) : null;
    const left = new Set(all ?? (t === Bool ? ['true', 'false'] : ['otherwise'])); if (isOpt) left.add('nothing'); let end = false; const seen = new Set(), out = [];
    for (const a of s.arms) this.guard(() => {
      if (end) throw this.bad('M150', 'This arm can never be reached', a); const x = this.sub(c), p = a.pat; let test, pre = [];
      const once = n => { if (seen.has(n)) throw this.bad('M151', `${n} is matched twice`, a); seen.add(n); left.delete(n); };
      if (p.k === 'any') { if (!left.size) throw this.bad('M150', 'This arm can never be reached', a); test = ['bool', true]; end = true; left.clear(); if (isOpt && seen.has('nothing') && key) x.narrow.set(key.key, key); }
      else if (p.k === 'nothing') { if (!isOpt && t !== Any) throw this.bad('M152', 'This value is never nothing', a); once('nothing'); test = ['isnil', m]; }
      else if (p.k === 'variant') {
        if (t === Any) test = ['bool', false]; else {
          if (!all) throw this.bad('M153', `${p.name} does not fit ${name(t)}`, a, 'Match on values, or use "otherwise".'); if (!all.includes(p.name)) throw this.bad('M154', `${name(t)} has no option called ${p.name}`, a, near(p.name, all)); once(p.name);
          if (isOut) { if (p.binds.length) throw this.bad('M155', 'An outcome carries no values', a); test = ['isout', m, p.name]; }
          else {
            const vr = t.d.variants.find(o => o.name === p.name); if (!vr.ps) return; const g = new Map(t.d.gen.map((n, i) => [n, t.args[i]])); if (vr.ps.length !== p.binds.length) throw this.bad('M155', `${p.name} carries ${vr.ps.length} value${vr.ps.length === 1 ? '' : 's'}, but ${p.binds.length} ${p.binds.length === 1 ? 'is' : 'are'} named here`, a, vr.ps.length ? `Write ${p.name}(${vr.ps.map(f => f.name).join(', ')}). Use _ to ignore one.` : `Write just ${p.name}.`);
            test = ['istag', m, vr.tid]; p.binds.forEach((b, i) => { if (b !== '_') pre.push(['let', this.local(x, b, subst(vr.ps[i].ty, g), false, a), ['slot', m, i]]); });
          }
        }
      } else {
        if (all) throw this.bad('M153', `Match ${name(t)} by its options`, a, `They are ${all.join(', ')}.`);
        test = p.vals.map(e => { const y = this.expr(e, c); if (!assign(y.ty, t)) throw this.bad('M153', `${name(y.ty)} does not fit ${name(t)}`, e); if (e.k === 'lit' && e.t === 'bool') once(e.v); return ['eq', m, y.ir]; }).reduce((a, b) => ['or', a, b]);
      }
      out.push([test, [...pre, ...this.stmts(a.body, x)]]);
    });
    this.forget(c, this.assigned(s.arms));
    if (left.size && s.arms.length === out.length) throw this.bad('M156', left.has('otherwise') ? 'This match does not cover every value' : `This match forgets ${[...left].join(', ')}`, s, 'Add the missing arm, or "otherwise =>".');
    return ['match', m, v.ir, out, this.pos(s)];
  }

  // ---- narrowing: after `x is not nothing`, x can be used directly ----
  path(e, c) {
    if (e.k === 'name') { const v = this.find(c, e.name); return v?.kind === 'local' ? { key: v.ir.join('.'), root: e.name, mut: v.mut } : null; }
    if (e.k === 'field') { const p = this.path(e.a, c); if (!p) return null; let ty = null; try { ty = r(this.quiet(e.a, c).ty); } catch { return null; } return { ...p, key: p.key + '.' + e.name, fact: p.fact || ty.d?.k === 'fact' }; }
    return null;
  }
  quiet(e, c) { const n = this.errors.length, i = { refs: new Set() }; try { return this.expr(e, { ...c, info: i }); } finally { this.errors.length = n; } }
  learn(e, yes, into, c) {
    if (e.k === 'un' && e.op === 'not') return this.learn(e.a, !yes, into, c);
    if (e.k === 'bin' && ((e.op === 'and' && yes) || (e.op === 'or' && !yes))) { this.learn(e.a, yes, into, c); this.learn(e.b, yes, into, into); return; }
    if (e.k === 'is' && e.what === null && e.neg === yes) { const p = this.path(e.a, c); if (p) into.narrow.set(p.key, p); }
  }
  narrowed(e, x, c) {
    if (r(x.ty).k !== 'opt' || c.inOld || !c.narrow.size) return x; const p = this.path(e, c);
    if (!p || !c.narrow.has(p.key)) return x; return { ...x, ty: r(x.ty).t, ir: p.fact ? ['r', 'some', x.ir, ['pos', this.pos(e)]] : x.ir };
  }

  // ---- expressions: each returns { ty, ir } ----
  value(v, at) { if (r(v.ty) === Nothing) throw this.bad('M160', 'This gives no value', at); }
  want(v, ty, at, lead) {
    if (assign(v.ty, ty)) return; const a = r(v.ty), b = r(ty);
    const hint = a.k === 'opt' && assign(a.t, b) ? `It may be nothing. Write "${source(at)} else ..." or check "is not nothing" first.` : a.k === 'task' && assign(a.t, b) ? `It is still running. Write "wait ${source(at)}".` : a === Float && b === Int ? 'Use round(), floor() or ceil().' : b === Text ? 'Put it inside a text: "{...}".' : b === Money && (a === Int || a === Float) ? 'Add a currency, like 500 USD.' : undefined;
    throw this.bad('M161', `${lead ?? `I need ${name(ty)} here`}, but this is ${name(v.ty)}`, at, hint);
  }
  expr(e, c, want) {
    const x = this.raw(e, c, want);
    if (x.fails && !c.allow) throw this.bad('M162', 'This can fail, and nothing handles that', e, 'Write "try" in front to pass the failure on, or add "else" with a fallback.');
    return x;
  }
  raw(e, c, want) {
    const inner = c.allow ? { ...c, allow: false } : c;
    switch (e.k) {
      case 'lit': return { int: () => ({ ty: Int, ir: ['num', Number(e.v)] }), float: () => ({ ty: Float, ir: ['num', Number(e.v)] }), bool: () => ({ ty: Bool, ir: ['bool', e.v === 'true'] }), nothing: () => ({ ty: opt(meta()), ir: ['nil'] }), date: () => ({ ty: DateT, ir: ['day', e.v] }), money: () => ({ ty: Money, ir: ['money', e.v] }) }[e.t]();
      case 'str': return { ty: Text, ir: e.parts.length === 1 ? ['str', e.parts[0]] : ['text', e.parts.filter(p => p !== '').map(p => { if (typeof p === 'string') return ['str', p]; const v = this.expr(p, inner); this.value(v, p); return v.ir; })] };
      case 'list': {
        const w = want && r(want).k === 'list' ? r(want).t : null; if (!e.items.length) return { ty: list(w ?? meta()), ir: ['list', []] }; let ty = w ?? Never;
        const ir = e.items.map(i => { const v = this.expr(i, inner, w ?? undefined); this.value(v, i); const j = lub(v.ty, ty); if (!j || (w && !assign(v.ty, w))) throw this.bad('M163', `This list holds ${name(ty)}, but this item is ${name(v.ty)}`, i); if (!w) ty = j; return v.ir; });
        return { ty: list(ty), ir: ['list', ir] };
      }
      case 'map': {
        const w = want && r(want).k === 'map' ? r(want) : null; if (!e.items.length) return { ty: map(w?.a ?? meta(), w?.b ?? meta()), ir: ['map', []] }; let a = w?.a ?? Never, b = w?.b ?? Never;
        const ir = e.items.map(([k, v]) => { const x = this.expr(k, inner, w?.a), y = this.expr(v, inner, w?.b), p = lub(x.ty, a), q = lub(y.ty, b); if (!p || !q) throw this.bad('M163', 'All keys must have one type, and all values must have one type', k); if (![Int, Text, Bool, DateT, Any].includes(r(x.ty))) throw this.bad('M111', `${name(x.ty)} cannot be a Map key`, k); if (!w) { a = p; b = q; } else { this.want(x, a, k); this.want(y, b, v); } return [x.ir, y.ir]; });
        return { ty: map(a, b), ir: ['map', ir] };
      }
      case 'name': return this.nameExpr(e, inner);
      case 'field': return this.narrowed(e, this.field(e, inner), inner);
      case 'index': { const a = this.expr(e.a, inner), i = this.expr(e.i, inner), t = r(a.ty); if (t === Any) return a; if (t.k === 'map') throw this.bad('M164', 'Use .get(key) to read a map', e); if (t.k !== 'list') throw this.bad('M164', `${name(t)} has no items to pick from`, e, t === Text ? 'Use .slice(start, end).' : undefined); this.want(i, Int, e.i); return { ty: t.t, ir: ['r', 'at', a.ir, i.ir, ['pos', this.pos(e)]] }; }
      case 'with': {
        const a = this.expr(e.a, inner), t = r(a.ty); if (t === Any) return a; if (t.d?.k === 'fact') throw this.bad('M165', 'A fact cannot be copied with changes', e, 'Use "correct" to change it.'); if (t.d?.k !== 'type') throw this.bad('M165', `"with" works on a type with fields, not on ${name(t)}`, e); if (!t.d.ps) return { ty: Any, ir: ['nil'] };
        const g = new Map(t.d.gen.map((n, i) => [n, t.args[i]])), ir = e.args.map(x => { const j = t.d.ps.findIndex(p => p.name === x.name), f = t.d.ps[j]; if (!f) throw this.bad('M140', x.name ? `${t.d.name} has no field called ${x.name}` : 'Name the field, like with (age: 31)', x.name ? { ...x, file: this.file } : e, x.name && near(x.name, t.d.ps.map(p => p.name))); const ty = subst(f.ty, g), v = this.expr(x.value, inner, ty); this.want(v, ty, x.value); return [j, v.ir]; });
        return { ty: t, ir: ['with', a.ir, ir, t.d.tid] };
      }
      case 'un': { const a = this.expr(e.a, inner), t = r(a.ty); if (t === Any) return a; if (e.op === 'not') { this.want(a, Bool, e.a); return { ty: Bool, ir: ['not', a.ir] }; } if (!NUMERIC.has(t)) throw this.bad('M166', `I can't make ${name(t)} negative`, e); return { ty: t, ir: t === Money ? ['r', 'negM', a.ir] : ['neg', a.ir] }; }
      case 'bin': {
        if (e.op === 'and' || e.op === 'or') { const a = this.expr(e.a, inner); this.want(a, Bool, e.a); const x = { ...inner, narrow: new Map(inner.narrow) }; this.learn(e.a, e.op === 'and', x, inner); const b = this.expr(e.b, x); this.want(b, Bool, e.b); return { ty: Bool, ir: [e.op, a.ir, b.ir] }; }
        const a = this.expr(e.a, inner, '+'.includes(e.op) ? want : undefined), b = this.expr(e.b, inner, e.op === '+' ? a.ty : undefined); return this.binop(e, a, b);
      }
      case 'is': {
        const a = this.expr(e.a, inner), t0 = r(a.ty), t = t0.k === 'opt' ? r(t0.t) : t0, no = x => e.neg ? ['not', x] : x; if (t === Any) return { ty: Bool, ir: ['bool', false] };
        if (e.what === null) { if (t0.k !== 'opt') throw this.bad('M167', `This is ${name(t0)}, which is never nothing`, e); return { ty: Bool, ir: no(['isnil', a.ir]) }; }
        const all = t.k === 'out' ? t.d.outcomes.map(o => o.name) : t.d?.k === 'choice' ? t.d.variants.map(o => o.name) : null; if (!all) throw this.bad('M167', `"is" works on choices and outcomes, not on ${name(t)}`, e, 'Use == to compare values.');
        if (!all.includes(e.what)) throw this.bad('M154', `${name(t)} has no option called ${e.what}`, { ...e.at, file: this.file }, near(e.what, all)); return { ty: Bool, ir: no(t.k === 'out' ? ['isout', a.ir, e.what] : ['istag', a.ir, t.d.variants.find(v => v.name === e.what).tid]) };
      }
      case 'cond': { const k = this.expr(e.c, inner); this.want(k, Bool, e.c); const t = { ...inner, narrow: new Map(inner.narrow) }, f = { ...inner, narrow: new Map(inner.narrow) }; this.learn(e.c, true, t, inner); this.learn(e.c, false, f, inner); const a = this.expr(e.a, t, want), b = this.expr(e.b, f, want), ty = lub(a.ty, b.ty); if (!ty) throw this.bad('M168', `One side is ${name(a.ty)} and the other is ${name(b.ty)}`, e); return { ty, ir: ['cond', k.ir, a.ir, b.ir] }; }
      case 'start': {
        if (e.a.k !== 'call') throw this.bad('M144', '"start" needs a function call', e, 'Like: job := start fetch(url)'); const a = this.raw(e.a, { ...c, allow: true }); if (!['call', 'callv', 'std'].includes(a.ir[0])) throw this.bad('M144', 'Only a function call can be started', e);
        c.info.impure ??= 'it starts a task'; return { ty: { k: 'task', t: a.ty, fails: !!a.fails }, ir: ['start', a.ir] };
      }
      case 'wait': {
        const a = this.expr(e.a, inner), t = r(a.ty); if (t === Any) return a; if (t.k !== 'task') throw this.bad('M145', `Only a task can be waited for, but this is ${name(t)}`, e, a.ty === Int ? 'To pause, use sleep(milliseconds).' : 'Make a task with "start".');
        c.info.impure ??= 'it waits for a task'; return { ty: t.t, ir: ['r', 'wait', a.ir], fails: t.fails };
      }
      case 'try': { const a = this.raw(e.a, { ...c, allow: true }); if (r(a.ty) === Any) return a; if (!a.fails) throw this.bad('M169', 'This cannot fail, so "try" is not needed', e); if (!c.fails) throw this.bad('M136', c.fn ? `${c.fn} does not say that it can fail` : 'A failure cannot be passed on from here', e, c.fn ? 'Put ! after its result type, or use "else" here.' : 'Use "else" with a fallback.'); return { ty: a.ty, ir: a.ir }; }
      case 'else': {
        const a = this.raw(e.a, { ...c, allow: true }), t = r(a.ty);
        if (a.fails) { const x = e.err ? this.sub(inner) : inner, v = e.err ? this.local(x, e.err, Text, false, e) : null; const b = this.expr(e.b, x, t), ty = t === Nothing ? Nothing : lub(t, b.ty); if (!ty) throw this.bad('M168', `This gives ${name(t)}, but the fallback is ${name(b.ty)}`, e.b); return { ty, ir: ['rescue', a.ir, v, b.ir] }; }
        if (t === Any) return a; if (e.err) throw this.bad('M170', 'There is no failure message here', e, 'This value can be nothing, but it cannot fail.'); if (t.k !== 'opt') throw this.bad('M170', `This is ${name(t)}, which always has a value, so "else" is not needed`, e);
        const b = this.expr(e.b, inner, t.t), ty = lub(t.t, b.ty); if (!ty) throw this.bad('M168', `This gives ${name(t.t)}, but the fallback is ${name(b.ty)}`, e.b); return { ty, ir: ['else', a.ir, b.ir] };
      }
      case 'lambda': return this.lambda(e, inner, want);
      case 'tagged': return this.tagged(e, inner);
      case 'jsonlit': return { ty: Json, ir: this.json(e.a, inner) };
      case 'typearg': throw this.bad('M173', 'This is a type, not a value', e);
      case 'old': {
        if (c.mode !== 'repair') throw this.bad('M171', '"old" only works inside a repair', e); let p = e.a; while (p.k === 'field') p = p.a; if (e.a.k !== 'field' || p.k !== 'name') throw this.bad('M171', '"old" needs a field, like old claim.amount', e);
        const a = this.expr(e.a, { ...inner, inOld: true }); return { ty: a.ty, ir: ['old', a.ir] };
      }
      case 'call': return this.call(e, inner);
    }
    throw new Error('unknown expression ' + e.k);
  }
  nameExpr(e, c) {
    const v = this.find(c, e.name), none = { ty: Any, ir: ['nil'] };
    if (c.mode && !v && ({ rule: ['decided_on'], repair: ['decided_on', 'wrong_since', 'corrected_on'] })[c.mode].includes(e.name)) return { ty: DateT, ir: ['v', 'X_' + e.name] };
    if (!v || (this.std.get(e.name) === v && /^\p{Lu}\p{L}*_/u.test(e.name))) { const names = []; for (let x = c; x; x = x.up) names.push(...x.vars.keys()); throw this.bad('M172', `I don't know what ${e.name} is`, e, { null: 'Use "nothing".', None: 'Use "nothing".', print: 'Use "say".', return: 'Use "give".', undefined: 'Use "nothing".' }[e.name] ?? near(e.name, [...names, ...[...this.std.keys()].filter(k => !/^\p{Lu}/u.test(k))])); }
    if (v.kind === 'broken') return none;
    if (v.kind === 'local') { if (v.global && v.mut) { c.info.impure ??= `it reads ${e.name}, which can change`; } return this.narrowed(e, { ty: v.ty, ir: v.ir }, c); }
    if (v.kind === 'fun') { if (!v.sig) return none; if (v.sig.gen.length) throw this.bad('M173', `${e.name} needs to be called`, e, `Wrap it: x => ${e.name}(x)`); this.use(v, c); return { ty: { k: 'fn', ps: v.sig.params.map(p => p.ty), ret: v.sig.ret, fails: v.sig.fails }, ir: v.std ? ['stdv', v.name, v.sig.params.length] : [...v.ir, v.sig.params.length] }; }
    if (v.kind === 'variant') { if (!v.v.ps) return none; if (v.v.ps.length) throw this.bad('M173', `${e.name} needs its values`, e, `Like ${e.name}(${v.v.ps.map(p => p.name).join(', ')}).`); return { ty: { k: 'named', d: v.d, args: v.d.gen.map(meta) }, ir: ['rec', v.v.tid, []] }; }
    throw this.bad('M173', v.kind === 'decide' ? `${e.name} is a decision, so it needs a fact` : `${e.name} is a type, not a value`, e, `Like ${e.name}(...).`);
  }
  use(f, c) { if (f.std) { if (!f.pure) c.info.impure ??= `it uses ${f.name}`; } else c.info.refs.add(f.info); }
  field(e, c) {
    const a = this.expr(e.a, c), t = r(a.ty); if (t === Any) return a; if ((t.d?.k === 'type' || t.d?.k === 'fact') && !t.d.ps) return { ty: Any, ir: ['nil'] };
    if (t.k === 'opt') throw this.bad('M174', `This may be nothing, so .${e.name} is not safe`, e, `Check "${source(e.a)} is not nothing" first, or use "else".`);
    if (t.k === 'task') throw this.bad('M174', `This task is still running, so .${e.name} is not ready`, e, `Write (wait ${source(e.a)}).${e.name}`);
    if (t.d?.k === 'fact') { if (e.name === 'id') return { ty: Text, ir: ['id', a.ir] }; const f = t.d.ps.find(p => p.name === e.name); if (f) return { ty: f.ty, ir: ['r', 'get', a.ir, ['str', e.name]] }; }
    if (t.d?.k === 'type') { const j = t.d.ps.findIndex(p => p.name === e.name); if (j >= 0) return { ty: subst(t.d.ps[j].ty, new Map(t.d.gen.map((n, i) => [n, t.args[i]]))), ir: ['slot', a.ir, j] }; }
    if (this.method(t, e.name)) throw this.bad('M175', `${e.name} is a function`, e, `Write .${e.name}().`); if (t.d?.k === 'choice') throw this.bad('M140', `${name(t)} is a choice, so its fields depend on the option`, e, 'Use "match" to look inside.');
    throw this.bad('M140', `${name(t)} has no field called ${e.name}`, e, near(e.name, [...(t.d?.ps ?? []).map(p => p.name), ...this.methods(t)]));
  }
  kindOf(t) { return t.k === 'list' ? 'List' : t.k === 'map' ? 'Map' : t.k === 'prim' ? t.n : t.k === 'named' && t.d.k === 'type' && this.types[t.d.tid].std ? t.d.name : null; }
  method(t, n) { // also what the module of a type shares for it, so a package's types bring their functions along
    const m = this.std.get(this.kindOf(t) + '_' + n) ?? (t === Int ? this.std.get('Float_' + n) : undefined); if (m) return m; const x = t.k === 'named' && t.d.home && t.d.home !== this.mod ? t.d.home.names.get(n) : null, p = x?.kind === 'fun' && x.share && x.sig ? x.sig.params[0] : null; return p && r(p.ty).d === t.d ? x : undefined;
  }
  // How to read a value of this type from JSON or a database, as a short text the engine understands.
  shape(t, at, why, flat) {
    t = r(t); const no = m => { throw this.bad('M190', m, at); }, S = { Int: 'i', Float: 'f', Text: 't', Bool: 'b', Date: 'd', Money: 'm' }; if (t === Bytes) return 'y';
    if (t === Any) return 't'; if (t.k === 'prim' && S[t.n]) return S[t.n]; if (t === Json && !flat) return 'j'; if (t.k === 'opt') return '?' + this.shape(t.t, at, why, flat);
    if (flat) no(`A database column cannot be read as ${name(t)}`); if (t.k === 'list') return '[' + this.shape(t.t, at, why); if (t.k === 'map') { if (r(t.a) !== Text) no('Only a Map with Text keys can be read from JSON'); return '{' + this.shape(t.b, at, why); }
    if (t.k !== 'named' || t.d.k === 'fact') no(`${name(t)} cannot be read from ${why}`); if (t.d.gen.length) no(`${name(t)} cannot be read from ${why}, because it has type parameters`);
    const parts = t.d.k === 'choice' ? t.d.variants : [t.d]; for (const p of parts) { if (this.types[p.tid].std) no(`${name(t)} cannot be read from ${why}`); if (!p.ps) return 't'; if (!this.types[p.tid].specs) { const s = this.types[p.tid].specs = []; for (const f of p.ps) s.push(this.shape(f.ty, at, why)); } } return (t.d.k === 'choice' ? '|' : '#') + parts.map(p => p.tid).join(',') + ';';
  }
  tagged(e, c) {
    const ir = []; let before = ''; e.parts.forEach((p, i) => {
      if (typeof p === 'string') { before += p; ir.push(['str', p]); return; } const v = this.expr(p, c), t = r(v.ty), b = t.k === 'opt' ? r(t.t) : t; this.value(v, p);
      if (e.tag === 'sql') {
        if ((before.match(/'/g)?.length ?? 0) % 2) throw this.bad('M191', 'Remove the quotes around this value', p, 'Mendra sends values separately, so they need no quotes: where name = {name}'); before += '?';
        const T = { Int: 'bigint', Float: 'double precision', Text: 'text', Bool: 'boolean', Date: 'date', Money: 'text', Bytes: 'bytea' }; if (t.k === 'list') { const k = T[r(t.t).n]; if (!k && r(t.t) !== Never && r(t.t).k !== 'meta') throw this.bad('M192', `${name(t)} cannot go into sql`, p); ir.push(['r', 'sqlList', v.ir, ['str', k ?? 'text']]); return; }
        if (t !== Sql && !T[b.n] && b !== Any && b.k !== 'meta' && b !== Never) throw this.bad('M192', `${name(t)} cannot go into sql`, p, b === Json ? 'Use to_json(...) to store it as text.' : 'Use Int, Float, Text, Bool, Date, Money, a List of these, or another sql text.');
      } else {
        const low = before.toLowerCase(), inside = x => low.lastIndexOf('<' + x) > low.lastIndexOf('</' + x), tag = low.lastIndexOf('<') > low.lastIndexOf('>'); if (['script', 'style'].some(inside) && !tag) throw this.bad('M193', 'A value cannot go inside <script> or <style>', p, 'Put it in an attribute, like data-name="{name}", and read it from there.');
        if (tag) { const x = low.slice(low.lastIndexOf('<')), q = /=\s*(["'])[^"']*$/.exec(x); if (!q) throw this.bad('M193', 'Put quotes around this value', p, 'Like class="{name}".'); if (/\s(on\w+|style|srcdoc)\s*=\s*["'][^"']*$/.test(x)) throw this.bad('M193', 'A value cannot go here, because the browser would run it as code', p); } before += '?';
      } ir.push(v.ir);
    }); return { ty: e.tag === 'sql' ? Sql : Html, ir: ['r', e.tag, ['many', ir]] };
  }
  typed(e, c, fn, self, kind) { // calls that start with a type: from_json(User, text), db.all(User, sql "..."), mongo.find(User, "users", json {...})
    const like = { json: 'Like from_json(User, text)', jwt: 'Like read_jwt(User, token, key)', db: `Like db.${fn}(User, sql "select name, age from users")`, mongo: `Like db.${fn}(User, "users", json {"name": "Asha"})` }[kind], none = { k: 'jsonlit', a: { k: 'map', items: [] } };
    const [a, ...rest] = e.args; if (a?.value.k !== 'typearg') throw this.bad('M194', `${fn} needs a type first`, e, like); const t = this.type(a.value.t), T = (name, ty, def) => ({ name, ty, def });
    const ps = { json: [T('source', Text)], jwt: [T('token', Text), T('key', Text)], db: [T('query', Sql)], mongo: [T('collection', Text), T('filter', Json, none), ...(fn === 'find' ? [T('sort', Json, none), T('limit', Int, { k: 'lit', t: 'int', v: '0' })] : [])] }[kind], { ir } = this.invoke(fn, [], ps, rest, e, c);
    let shape; if (kind === 'db' && t.d?.k === 'type') { this.shape(t, a.value, 'a database'); for (const f of t.d.ps ?? []) this.shape(f.ty, a.value, 'a database', true); shape = `#${t.d.tid};`; } else shape = this.shape(t, a.value, kind === 'db' || kind === 'mongo' ? 'a database' : 'JSON', kind === 'db');
    if (kind === 'json' || kind === 'jwt') { if (kind === 'jwt') c.info.impure ??= 'it reads the clock'; return { ty: t, ir: ['std', fn, [['str', shape], ...ir]], fails: true }; }
    c.info.impure ??= 'it uses a database'; return { ty: fn === 'one' ? opt(t) : list(t), ir: ['std', `${kind === 'db' ? 'Database' : 'Mongo'}_${fn}`, [self.ir, ['str', shape], ...ir]], fails: true };
  }
  json(x, c) { // json {"name": name, "tags": ["a", 1]}: values of different types side by side
    if (x.k === 'map') return ['r', 'json_obj', ['many', x.items.length ? x.items.flatMap(([k, v]) => { const y = this.expr(k, c, Text); this.want(y, Text, k, 'A name in JSON must be Text'); return [y.ir, this.json(v, c)]; }) : [['nil']]]]; if (x.k === 'list') return ['r', 'json_arr', ['many', [['nil'], ...x.items.map(i => this.json(i, c))]]];
    const v = this.expr(x, c), t = r(v.ty); this.value(v, x); if (['fn', 'task'].includes(t.k) || [Sql, Database, Socket, Redis, Mongo].includes(t)) throw this.bad('M195', `${name(t)} cannot go into JSON`, x); return ['std', 'json_value', [v.ir]];
  }
  methods(t) { const p = this.kindOf(t) + '_'; return [...[...this.std.keys()].filter(k => k.startsWith(p)).map(k => k.slice(p.length)), ...(t.k === 'named' && t.d.home ? [...t.d.home.names].filter(([, x]) => x.kind === 'fun' && x.share && x.sig?.params.length && r(x.sig.params[0].ty).d === t.d).map(x => x[0]) : [])]; }
  lambda(e, c, want) {
    const w = want && r(want).k === 'fn' ? r(want) : null; if (!w) throw this.bad('M176', "I can't tell what this small function takes", e, 'Pass it straight to a function, or use "fun".'); if (w.ps.length !== e.ps.length) throw this.bad('M176', `This needs a function with ${w.ps.length} parameter${w.ps.length === 1 ? '' : 's'}`, e);
    const x = this.sub(c, { fails: !!w.fails, loop: null, fn: null }); for (const [k, v] of x.narrow) if (v.mut || v.fact) x.narrow.delete(k);
    const ps = e.ps.map((p, i) => p === '_' ? ['v', 'u_' + ++this.uid] : this.local(x, p, w.ps[i], false, e)); const b = this.expr(e.body, x, w.ret); return { ty: { k: 'fn', ps: w.ps, ret: b.ty, fails: !!w.fails }, ir: ['lam', ps, b.ir] };
  }
  binop(e, a, b) {
    if (r(a.ty).k === 'meta' && r(b.ty).k !== 'opt') assign(b.ty, a.ty); else if (r(b.ty).k === 'meta' && r(a.ty).k !== 'opt') assign(a.ty, b.ty);
    const x = r(a.ty), y = r(b.ty), op = e.op, p = ['pos', this.pos(e)], R = (n, ...l) => ['r', n, ...l], A = a.ir, B = b.ir; if (x === Any || y === Any) return { ty: ['==', '!=', '<', '>', '<=', '>=', 'in'].includes(op) ? Bool : Any, ir: ['nil'] };
    const no = hint => { throw this.bad('M177', `I can't use ${op} with ${name(x)} and ${name(y)}`, e, hint ?? (x.k === 'opt' || y.k === 'opt' ? 'One side may be nothing. Use "else" or check it first.' : x.k === 'task' || y.k === 'task' ? 'A task is still running. Use "wait" to get its value.' : (x === Text) !== (y === Text) && op === '+' ? 'Put the value inside a text: "total: {x}".' : [x, y].includes(Money) && [x, y].some(t => t === Int || t === Float) && '+-<>='.includes(op[0]) ? 'Add a currency to the number, like 500 USD.' : undefined)); };
    if (op === '==' || op === '!=') { if (!assign(x, y) && !assign(y, x)) no(); const q = [[Int, Float].includes(x) && [Int, Float].includes(y) ? 'neq' : 'eq', A, B]; return { ty: Bool, ir: op === '!=' ? ['not', q] : q }; }
    if (op === 'in') { if (y.k === 'list' && (assign(x, y.t) || assign(y.t, x))) return { ty: Bool, ir: ['std', 'List_contains', [B, A]] }; if (x === Text && y === Text) return { ty: Bool, ir: ['std', 'Text_contains', [B, A]] }; if (y.k === 'map' && assign(x, y.a)) return { ty: Bool, ir: ['std', 'Map_has', [B, A]] }; no(); }
    const num = t => t === Int || t === Float;
    if (['<', '>', '<=', '>='].includes(op)) { if (num(x) && num(y)) return { ty: Bool, ir: ['ncmp', op, A, B] }; if (x === y && ORDERED.has(x)) return { ty: Bool, ir: ['cmp', op, A, B, p] }; no(); }
    if (num(x) && num(y)) { const I = x === Int && y === Int; if (op === '/') return { ty: Float, ir: R('div', A, B, p) }; if (op === '%') return { ty: I ? Int : Float, ir: R('mod', A, B, p) }; if (op === '//') return { ty: Int, ir: R('idiv', A, B, p) }; const q = ['num2', op, A, B]; return I ? { ty: Int, ir: ['int', q, p] } : { ty: Float, ir: q }; }
    if (op === '+') { if (x === Text && y === Text) return { ty: Text, ir: ['text', [A, B]] }; if (x.k === 'list' && y.k === 'list') { const t = lub(x, y); if (!t) no(); return { ty: t, ir: R('concat', A, B) }; } if (x === DateT && y === Int) return { ty: DateT, ir: R('addD', A, B) }; }
    if (op === '-' && x === DateT) { if (y === DateT) return { ty: Int, ir: R('subD', A, B) }; if (y === Int) return { ty: DateT, ir: R('addD', A, ['neg', B]) }; }
    if (x === Money && y === Money) { if (op === '+' || op === '-') return { ty: Money, ir: R(op === '+' ? 'addM' : 'subM', A, B, p) }; if (op === '/') return { ty: Float, ir: R('ratioM', A, B, p) }; }
    if (x === Money && num(y)) { if (op === '*') return { ty: Money, ir: R('mulM', A, B, p) }; if (op === '/') return { ty: Money, ir: R('divM', A, B, p) }; } if (num(x) && y === Money && op === '*') return { ty: Money, ir: R('mulM', B, A, p) };
    no();
  }
  fit(what, params, args, at, self) { // match arguments to parameters
    const slots = params.map(() => null); let i = 0; if (self) slots[i++] = { done: self };
    for (const a of args) {
      if (a.name) { const j = params.findIndex(p => p.name === a.name); if (j < 0) throw this.bad('M180', `${what} has no parameter called ${a.name}`, { ...a, file: this.file }, near(a.name, params.map(p => p.name))); if (slots[j]) throw this.bad('M181', `${a.name} is given twice`, { ...a, file: this.file }); slots[j] = a; }
      else { while (i < slots.length && slots[i]) i++; if (i >= slots.length) throw this.bad('M182', `${what} takes ${params.length - (self ? 1 : 0)} value${params.length - (self ? 1 : 0) === 1 ? '' : 's'}, but more are given`, at); slots[i++] = a; }
    }
    const miss = params.filter((p, j) => !slots[j] && !p.def); if (miss.length) throw this.bad('M183', `${what} still needs ${miss.map(p => p.name).join(', ')}`, at);
    return slots.map((s, j) => s ?? { value: params[j].def, def: true });
  }
  invoke(what, gen, params, args, at, c, self) { // returns the argument code and the solved type parameters
    const g = new Map(gen.map(n => [n, meta()])), slots = this.fit(what, params, args, at, self), ir = [];
    const one = (s, j) => { const ty = subst(params[j].ty, g); const ctx = s.def ? { vars: new Map(), up: { vars: this.G }, narrow: new Map(), info: c.info } : c, v = s.done ?? this.expr(s.value, ctx, ty); if (!s.done) this.value(v, s.value); this.want(v, ty, s.value ?? at, `${what} needs ${name(ty).includes('unknown') || (name(ty).includes('?') && gen.length) ? 'another type' : name(ty)} for ${params[j].name}`); ir[j] = v.ir; };
    slots.forEach((s, j) => { if (s.value?.k !== 'lambda') one(s, j); });
    slots.forEach((s, j) => { if (s.value?.k === 'lambda') for (let k = 0; k < 3; k++) { const before = [...g.values()].map(name).join(); one(s, j); if (before === [...g.values()].map(name).join()) break; } });
    return { ir, g };
  }
  call(e, c) {
    const f = e.f, none = { ty: Any, ir: ['nil'] }, P = ['pos', this.pos(e)], nil = { k: 'lit', t: 'nothing' }; let v = null, self = null, what;
    if (f.k === 'name') { v = this.find(c, f.name); what = f.name; if (v?.kind === 'local') v = null; if (v?.kind === 'broken') return none; if (v && this.std.get(f.name) === v && /^\p{Lu}\p{L}*_/u.test(f.name)) v = null; }
    else if (f.k === 'field') {
      what = f.name; const o = f.a.k === 'name' ? this.find(c, f.a.name) : null;
      if (o?.kind === 'fact') {
        if (!o.d.ps) return none; const ty = { k: 'named', d: o.d, args: [] }; c.info.impure ??= `it searches all ${o.d.name} facts`;
        if (f.name === 'all') { this.fit('all', [], e.args, e); return { ty: list(ty), ir: ['r', 'allFacts', ['str', o.d.name]] }; } if (f.name === 'find') { const { ir } = this.invoke('find', [], [{ name: 'id', ty: Text }], e.args, e, c); return { ty: opt(ty), ir: ['r', 'findFact', ['str', o.d.name], ir[0]] }; }
        throw this.bad('M184', `${o.d.name} has .find(id) and .all(), but no ${f.name}`, f);
      }
      if (o?.kind === 'decide') { if (!o.d.pty) return none; if (f.name !== 'reason') throw this.bad('M184', `${o.d.name} has .reason(...), but no ${f.name}`, f); if (c.mode) throw this.bad('M185', 'A reason cannot be used inside a decision', e); const { ir } = this.invoke('reason', [], [{ name: o.d.param.name, ty: o.d.pty }], e.args, e, c); c.info.impure ??= 'it makes a decision'; return { ty: Text, ir: ['r', 'reason', ['str', o.d.name], ir[0]] }; }
      const a = this.expr(f.a, c), t = r(a.ty); if (t === Any) return a; this.value(a, f.a);
      if (t === Database && (f.name === 'all' || f.name === 'one')) return this.typed(e, c, f.name, a, 'db'); if (t === Mongo && (f.name === 'find' || f.name === 'one')) return this.typed(e, c, f.name, a, 'mongo');
      if (t.d?.k === 'type' && t.d.ps?.some(p => p.name === f.name)) v = null;
      else { v = this.method(t, f.name); if (!v) { v = this.G.get(f.name) ?? this.std.get(f.name); if (v?.kind !== 'fun') v = null; } if (v) self = a; else { if (t.k === 'opt') throw this.bad('M174', `This may be nothing, so .${f.name}() is not safe`, f, `Check "${source(f.a)} is not nothing" first, or use "else".`); if (t.k === 'task') throw this.bad('M174', `This task is still running, so .${f.name}() is not ready`, f, `Write (wait ${source(f.a)}).${f.name}()`); throw this.bad('M184', `${name(t)} has no function called ${f.name}`, f, near(f.name, this.methods(t))); } }
    }
    if (!v) {
      const a = this.expr(f, c), t = r(a.ty); if (t === Any) return a; if (t.k !== 'fn') throw this.bad('M186', `${name(t)} cannot be called`, e);
      if (f.k !== 'name' || this.find(c, f.name)?.global) c.info.impure ??= 'it calls a function that is stored in a value';
      const { ir } = this.invoke(what ?? 'This function', [], t.ps.map((ty, i) => ({ name: `value ${i + 1}`, ty })), e.args, e, c); return { ty: t.ret, ir: ['callv', a.ir, ir], fails: t.fails };
    }
    if (v.kind === 'fun') {
      if (v.std && v.name === 'from_json') return this.typed(e, c, 'from_json', null, 'json'); if (v.std && v.name === 'read_jwt') return this.typed(e, c, 'read_jwt', null, 'jwt');
      if (v.std && v.name === 'parallel') { const info = this.info('parallel'); this.pureChecks.push({ info, parallel: { ...e, file: this.file } }); c.info.refs.add(info); c = { ...c, info }; }
      const s = v.sig; if (!s) return none; this.use(v, c); const { ir, g } = this.invoke(what, s.gen, s.params, e.args, e, c, self);
      for (const [n, set, w] of [['O', ORDERED, 'put in order'], ['N', NUMERIC, 'added up']]) if (v.std && g.has(n)) { const t = r(g.get(n)); if (t !== Never && t !== Any && t.k !== 'meta' && !set.has(t)) throw this.bad('M187', `${name(t)} cannot be ${w}`, e); }
      if (v.std && g.has('K')) { const t = r(g.get('K')); if (t.k !== 'meta' && t.k !== 'gen' && ![Int, Text, Bool, DateT, Never, Any].includes(t)) throw this.bad('M111', `${name(t)} cannot be a Map key`, e); }
      return { ty: subst(s.ret, g), ir: v.std ? ['std', v.name, ir] : ['call', v.ir, ir], fails: s.fails, idle: v.std && v.pure ? v.name : null };
    }
    if (v.kind === 'type' || v.kind === 'variant') { const d = v.kind === 'type' ? v.d : v.v; if (!d.ps) return none; const { ir, g } = this.invoke(d.name, v.d.gen, v.kind === 'type' ? d.ps.map(p => ({ ...p, def: r(p.ty).k === 'opt' ? nil : null })) : d.ps, e.args, e, c); return { ty: { k: 'named', d: v.d, args: [...g.values()] }, ir: ['rec', d.tid, ir] }; }
    if (v.kind === 'fact') { if (!v.d.ps) return none; c.info.impure ??= 'it records a fact'; const { ir } = this.invoke(v.d.name, [], [{ name: 'id', ty: Text }, ...v.d.ps.map(p => ({ ...p, def: r(p.ty).k === 'opt' ? nil : null }))], e.args, e, c); return { ty: { k: 'named', d: v.d, args: [] }, ir: ['fact', v.d.name, ir[0], v.d.ps.map(p => p.name), ir.slice(1), P] }; }
    if (v.kind === 'decide') {
      if (!v.d.pty) return none; if (c.mode === 'repair') throw this.bad('M185', 'A repair cannot ask for another decision', e); if (c.mode === 'rule') { if (!c.when) throw this.bad('M185', 'Another decision can only be used in a "when" condition', e); c.dec.reaches.add(v.d); if (e.args.some(a => a.name === 'on')) throw this.bad('M185', 'Inside a rule, the other decision uses the same date', e); } else c.info.impure ??= 'it makes a decision';
      const { ir } = this.invoke(v.d.name, [], [{ name: v.d.param.name, ty: v.d.pty }, { name: 'on', ty: opt(DateT), def: nil }], e.args, e, c); return { ty: { k: 'out', d: v.d }, ir: ['r', 'decide', ['str', v.d.name], ir[0], c.mode === 'rule' ? ['v', 'X_decided_on'] : ir[1], P] };
    }
    throw this.bad('M173', `${what} is not something you can call`, e);
  }

  // ---- decide and repair ----
  decide(d) { this.guard(() => {
    if (!d.pty) return; const outs = d.outcomes.map(o => o.name), at = o => ({ ...o, file: d.file }), report = (...a) => this.errors.push(this.bad(...a));
    d.outcomes.forEach((o, i) => { if (outs.indexOf(o.name) !== i) report('M200', `${o.name} is listed twice`, at(o)); }); if (outs.length < 2) report('M200', 'A decision needs at least two outcomes', d);
    const scope = (mode, more) => { const c = { vars: new Map(), up: { vars: this.G }, narrow: new Map(), info: this.info(d.name), mode, dec: d, ret: null, fails: false, ...more }; c.vars.set(d.param.name, { kind: 'local', ty: d.pty, ir: ['v', 'h'] }); this.pureChecks.push({ info: c.info, d }); return c; };
    const text = (e, c, what) => { const v = this.expr(e, c); this.want(v, Text, e, what); return v.ir; };
    if (!d.affects) report('M201', `${d.name} does not say who it affects`, d, `Add a line like: affects ${d.param.name}.customer`);
    const parties = (d.affects ?? []).map(source), affects = (d.affects ?? []).map(e => this.guard(() => text(e, scope('rule'), 'An affected party must be Text'), ['nil']));
    const effect = (e, c) => { const p = e.party ? text(e.party, c, 'A party must be Text') : ['str', '']; let m = ['nil']; if (e.amount) { const a = this.expr(e.amount, c); this.want(a, Money, e.amount); m = a.ir; } return ['r', 'effect', ['str', e.k], p, m, e.text ? text(e.text, c, 'A message must be Text') : ['str', '']]; };
    const effs = (l, c) => ['list', l.map(e => this.guard(() => effect(e, c), ['nil']))];
    const narrow = new Map(), pays = new Set(); let closed = false; const rules = [], reached = new Set();
    for (const u of d.rules) this.guard(() => {
      if (closed) throw this.bad('M202', 'This rule can never be reached', u, 'Rules are tried from top to bottom. Put "otherwise" last.'); if (!outs.includes(u.outcome)) throw this.bad('M203', `${u.outcome} is not an outcome of ${d.name}`, u, near(u.outcome, outs)); reached.add(u.outcome);
      if (u.effects.some(e => e.k === 'pay' || e.k === 'recover')) pays.add(u.outcome); if (!u.because) throw this.bad('M204', 'This rule gives no reason', u, 'Add a line: because "..."');
      const c = scope('rule', { narrow: new Map(narrow), when: true }); let when = ['bool', true]; if (u.when) { when = this.cond(u.when, c); this.boundaries(u, d); } else closed = true;
      const c2 = scope('rule', { narrow: new Map(narrow) }); if (u.when) this.learn(u.when, true, c2, c); rules.push({ o: u.outcome, when, because: text(u.because, c2, 'A reason must be Text'), effects: effs(u.effects, c2) }); if (u.when) { const after = { narrow }; this.learn(u.when, false, after, c); }
    });
    if (!closed) report('M205', `${d.name} does not cover every case`, d, 'End with a rule that says "otherwise".'); for (const o of d.outcomes) if (!reached.has(o.name) && !d.rules.some(u => u.outcome === o.name)) report('M206', `No rule ever reaches ${o.name}`, at(o));
    const covered = new Set(), repairs = [];
    for (const k of d.repairs ?? []) this.guard(() => {
      const c = scope('repair', {}); const to = k.to === 'same' ? null : k.to; for (const o of [...k.from, ...(to ?? [])]) if (!outs.includes(o)) throw this.bad('M203', `${o} is not an outcome of ${d.name}`, k, near(o, outs)); let fresh = 0; const kinds = new Set(k.effects.map(e => e.k)), has = (...l) => l.some(x => kinds.has(x));
      for (const a of k.from) for (const b of to ?? [a]) {
        if (to && a === b) continue; const key = a + ' becomes ' + b; if (covered.has(key)) throw this.bad('M207', `The repair for ${to ? key : a + ' changes'} is written twice`, k); covered.add(key); fresh++; const A = pays.has(a), B = pays.has(b);
        if (B && !A && !has('pay', 'recover', 'review')) throw this.bad('M208', `${b} pays money, but this repair never does`, k, `Add the missing "pay", or "review by" a person.`); if (A && !B && !has('recover', 'pay', 'cannot', 'review')) throw this.bad('M209', `${a} already paid money, but this repair ignores it`, k, 'Add "recover", "cannot undo" or "review by".'); if (A && B && !has('pay', 'recover', 'cannot', 'review')) throw this.bad('M209', `The amount may be different, but this repair ignores money`, k, 'Add "pay", "recover" or "review by".');
      }
      if (!fresh) throw this.bad('M207', 'This repair covers nothing', k, 'Use "changes" when the outcome stays the same.');
      for (const p of parties) if (!k.effects.some(e => (e.k === 'notify' || e.k === 'silent') && source(e.party) === p)) throw this.bad('M210', `This repair never tells ${p}`, k, `Add: notify ${p}, "..."  or  silent for ${p} because "..."`);
      repairs.push({ from: k.from, to: k.to, effects: effs(k.effects, c) });
    });
    const need = []; for (const a of reached) for (const b of reached) if (a !== b && !covered.has(a + ' becomes ' + b)) need.push(`${a} becomes ${b}`); for (const a of pays) if (!covered.has(a + ' becomes ' + a)) need.push(`${a} changes`);
    if (need.length && !(d.repairs && this.errors.some(e => /^M20[3789]|M210/.test(e.code) && e.file === d.file && e.line > d.line))) report('M211', `If this decision turns out wrong, nothing says how to fix it: ${need.join(', ')}`, d, d.repairs ? 'Add a "when ..." for each of these to repair.' : `Add a repair block:\n    repair\n      when ${need[0]}\n        ...`);
    this.items.push({ k: 'decision', name: d.name, outcomes: outs, affects: ['list', affects], rules, repairs });
  }); }
  boundaries(u, d) { const go = e => { if (e.k === 'bin' && ['and', 'or'].includes(e.op)) { go(e.a); go(e.b); } else if (e.k === 'un') go(e.a); else if (e.k === 'bin' && ['<', '<=', '>', '>='].includes(e.op)) this.questions.push({ line: e.line, file: this.file, decision: d.name, text: `When ${source(e.a)} is exactly ${source(e.b)}, the condition "${source(e)}" is ${e.op.length === 2 ? 'true' : 'false'}. Is that what you mean?` }); }; go(u.when); }
  finish() {
    for (let moved = true; moved;) { moved = false; for (const i of this.infos) if (!i.impure) for (const x of i.refs) if (x.impure) { i.impure = `it uses ${x.what}, and ${x.impure.replace(/^it /, x.what + ' ')}`; moved = true; break; } }
    for (const { info, parallel: at } of this.pureChecks) if (at && info.impure) this.errors.push(this.bad('M196', `This work cannot run on another processor core, because ${info.impure}`, at, 'Give parallel(...) only calculations. Use "start" for work that waits.')); this.pureChecks = this.pureChecks.filter(x => x.d);
    for (const { info, d } of this.pureChecks) if (info.impure && !this.errors.some(e => e.code === 'M212' && e.line === d.line)) this.errors.push(this.bad('M212', `${d.name} would not give the same answer every time, because ${info.impure}`, d, 'Decisions may only use facts and pure functions, so they can be checked again later.'));
    const ds = new Set(this.pureChecks.map(p => p.d)); for (const d of ds) { const seen = new Set(), go = x => { for (const y of x.reaches) { if (y === d) return true; if (!seen.has(y)) { seen.add(y); if (go(y)) return true; } } return false; }; if (go(d)) this.errors.push(this.bad('M213', `${d.name} depends on itself`, d)); }
  }
}
