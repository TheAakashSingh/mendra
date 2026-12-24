// Turns the internal form into C, which becomes machine code.
const enc = { encode(s) { const o = []; for (const ch of s) { let c = ch.codePointAt(0); if (c >= 0xD800 && c < 0xE000) c = 0xFFFD; if (c < 128) o.push(c); else if (c < 2048) o.push(192 | c >> 6, 128 | c & 63); else if (c < 65536) o.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63); else o.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63); } return o; } };
const q = s => { let o = '"', oct = false; for (const b of enc.encode(s)) { if (b === 34 || b === 92 || b === 63) { o += '\\' + String.fromCharCode(b); oct = false; } else if (b < 32 || b > 126) { o += '\\' + b.toString(8).padStart(3, '0'); } else o += String.fromCharCode(b); } return o + '"'; };
const id = s => s.replace(/[^A-Za-z0-9_]/gu, c => '_u' + c.codePointAt(0).toString(16) + '_');
const num = n => Number.isInteger(n) && Math.abs(n) < 1e15 ? n + '.0' : String(n).includes('e') || String(n).includes('.') ? String(n) : n + '.0';
const SIMPLE = new Set(['num', 'str', 'bool', 'nil', 'day', 'money', 'pos', 'v']);
const NUMERIC = new Set(['num', 'num2', 'int', 'neg']), COND = new Set(['bool', 'not', 'and', 'or', 'neq', 'eq', 'ncmp', 'cmp', 'isnil', 'istag', 'isout']);

export function emitC(built, { hash, sources = false }) {
  const p = built.program, top = [], consts = new Map(), globals = new Map(), protos = []; let uid = 0;
  const K = (kind, v) => { const k = kind + v; if (!consts.has(k)) consts.set(k, [consts.size, kind, v]); return `K[${consts.get(k)[0]}]`; };
  const G = (m, n) => { const k = `g${m}_${id(n)}`; if (!globals.has(k)) globals.set(k, [globals.size, n]); return `G[${globals.get(k)[0]}]`; };

  // A name that changes and is also used inside a small function must live in a shared box.
  const boxed = new Set();
  const plan = root => {
    const home = new Map(), used = new Map(), set = new Set();
    const go = (x, depth) => {
      if (!Array.isArray(x)) return; const k = x[0];
      if (k === 'str' || k === 'pos' || k === 'day' || k === 'money') return;
      if (k === 'v' && typeof x[1] === 'string') { if (home.has(x[1]) && home.get(x[1]) !== depth) used.set(x[1], true); return; }
      if (k === 'let' && x[1][0] === 'v') home.set(x[1][1], depth); if (k === 'set' && x[1][0] === 'v') set.add(x[1][1]);
      if (k === 'lam') { for (const a of x[1]) home.set(a[1], depth + 1); go(x[2], depth + 1); return; }
      if (k === 'rescue') { go(x[1], depth + 1); if (x[2]) home.set(x[2][1], depth + 1); go(x[3], depth + 1); return; }
      for (const y of x) go(y, depth);
    }; go(root, 0); for (const n of set) if (used.has(n)) boxed.add(n);
  };

  class Fn { // one C function being written
    constructor(up, params) { this.up = up; this.own = new Set(params); this.caps = []; }
    ref(n) { if (this.own.has(n) || !this.up) return id(n); let i = this.caps.indexOf(n); if (i < 0) i = this.caps.push(n) - 1; return `ENV(${i})`; }
  }
  let F = null;
  const lift = (params, write) => { // makes a function value and returns the code that builds it
    const f = new Fn(F, params), name = `L${++uid}`, save = F; F = f; const body = write(); F = save;
    protos.push(`static V ${name}(${['V self', ...params.map(x => 'V ' + id(x))].join(', ')});`); top.push(`static V ${name}(${['V self', ...params.map(x => 'V ' + id(x))].join(', ')}) { return ${body}; }`);
    return f.caps.length ? `rt_fn(${name}, ${f.caps.length}, (V[]){ ${f.caps.map(c => F.ref(c)).join(', ')} })` : `rt_fn(${name}, 0, 0)`;
  };
  const seq = (args, make) => { // C may run arguments in any order, so anything that matters is run first, from left to right
    if (args.filter(a => !SIMPLE.has(a[0])).length < 2) return make(args.map(val)); const names = [], pre = args.map(a => { if (SIMPLE.has(a[0])) { names.push(val(a)); return ''; } const n = `t${++uid}`; const c = val(a); names.push(n); return `V ${n} = ${c}; `; }).join('');
    return `({ ${pre}${make(names)}; })`;
  };
  const arr = l => `(V[]){ ${l.join(', ')} }`;
  const two = (a, b, make) => { // the same for two numbers
    if (SIMPLE.has(a[0]) || SIMPLE.has(b[0])) return make(dbl(a), dbl(b)); const n = `n${++uid}`, m = `n${++uid}`; return `({ double ${n} = ${dbl(a)}; double ${m} = ${dbl(b)}; ${make(n, m)}; })`;
  };
  const dbl = x => { // as a C double
    const [k, a, b, c] = x;
    if (k === 'num') return num(a); if (k === 'neg') return `(-${dbl(a)})`; if (k === 'num2') return two(b, c, (p, q) => `(${p} ${a} ${q})`); if (k === 'int') return `rt_int(${dbl(a)}, ${b[1]})`; if (k === 'cond') return `(${cond(a)} ? ${dbl(b)} : ${dbl(c)})`; return `D(${val(x)})`;
  };
  const cond = x => { // as a C condition
    const [k, a, b, c, d] = x;
    switch (k) {
      case 'bool': return a ? '1' : '0'; case 'not': return `!(${cond(a)})`; case 'and': return `(${cond(a)} && ${cond(b)})`; case 'or': return `(${cond(a)} || ${cond(b)})`; case 'neq': return two(a, b, (p, q) => `(${p} == ${q})`); case 'eq': return seq([a, b], ([p, q]) => `rt_eq(${p}, ${q})`);
      case 'ncmp': return two(b, c, (p, q) => `(${p} ${a} ${q})`); case 'cmp': return seq([b, c], ([p, q]) => `(rt_cmp(${p}, ${q}, ${d[1]}) ${a} 0)`); case 'isnil': return `(${val(a)} == NIL)`; case 'istag': return `({ V t_ = ${val(a)}; ISTAG(t_, &T${b}); })`; case 'isout': return `rt_is(${val(a)}, ${q(b)})`;
      case 'cond': return `(${cond(a)} ? ${cond(b)} : ${cond(c)})`;
    } return `(${val(x)} == TRUE_)`;
  };
  const val = x => { // as a Mendra value
    const [k, a, b, c, d] = x; if (NUMERIC.has(k)) return k === 'num' ? `N(${num(a)})` : `N(${dbl(x)})`; if (COND.has(k)) return k === 'bool' ? (a ? 'TRUE_' : 'FALSE_') : `B(${cond(x)})`;
    switch (k) {
      case 'str': return K('s', a); case 'nil': return 'NIL'; case 'day': return K('d', a); case 'money': return K('m', a); case 'v': return boxed.has(a) ? `BOX(${F.ref(a)})` : F.ref(a); case 'g': return `rt_global(${G(a, b)}, ${q(b)})`;
      case 'f': { const n = c; const ps = Array.from({ length: n }, (_, i) => `a${i}`); return lift(ps, () => `f${a}_${id(b)}(${ps.join(', ')})`); } case 'stdv': { const ps = Array.from({ length: b }, (_, i) => `a${i}`); return lift(ps, () => `s_${a}(${ps.join(', ')})`); }
      case 'text': return a.length > 200 ? val(['text', [['text', a.slice(0, 200)], ...a.slice(200)]]) : seq(a, l => `rt_text(${l.length}, ${arr(l)})`); case 'list': return a.length ? seq(a, l => `rt_list(${l.length}, ${arr(l)})`) : 'rt_list(0, 0)'; case 'map': return a.length ? seq(a.flat(), l => `rt_map(${a.length}, ${arr(l)})`) : 'rt_map(0, 0)';
      case 'rec': return b.length ? seq(b, l => `rt_rec(&T${a}, ${arr(l)})`) : `rt_rec(&T${a}, 0)`; case 'with': return seq([a, ...b.map(y => y[1])], ([r, ...l]) => l.length ? `rt_with(${r}, ${l.length}, ${arr(l.flatMap((v, i) => [`N(${b[i][0]}.0)`, v]))})` : r); case 'slot': return `SLOT(${val(a)}, ${b})`; case 'id': return `rt_id(${val(a)})`;
      case 'cond': return `(${cond(a)} ? ${val(b)} : ${val(c)})`; case 'else': { const n = `e${++uid}`; return `({ V ${n} = ${val(a)}; ${n} == NIL ? ${val(b)} : ${n}; })`; }
      case 'rescue': { const other = b ? b[1] : `u_${++uid}`; const x = lift([], () => val(a)), y = lift([other], () => val(c)); return `({ V x_ = ${x}; V y_ = ${y}; rt_rescue(x_, y_); })`; }
      case 'lam': return lift(a.map(y => y[1]), () => val(b)); case 'old': { const s = `o${++uid}`; return `({ int ${s} = rt_old_on(); V r_ = ${val(a)}; rt_old_off(${s}); r_; })`; }
      case 'call': return seq(b, l => `f${a[1]}_${id(a[2])}(${l.join(', ')})`); case 'callv': return seq([a, ...b], ([f, ...l]) => `({ V f_ = ${f}; ((V (*)(${['V', ...l.map(() => 'V')].join(', ')}))((Fn *)P(f_))->f)(${['f_', ...l].join(', ')}); })`); case 'std': return seq(b, l => `s_${a}(${l.join(', ')})`);
      case 'r': if (b?.[0] === 'many') return seq(b[1], l => `rt_${a}(${l.length}, ${arr(l)})`); { const args = x.slice(2), vs = args.filter(y => y[0] !== 'pos'); return seq(vs, l => { let i = 0; return `rt_${a}(${args.map(y => y[0] === 'pos' ? y[1] : l[i++]).join(', ')})`; }); }
      case 'start': { const [kind, f, args] = a; if (kind === 'call') return args.length ? seq(args, l => `rt_start(f${f[1]}_${id(f[2])}, ${l.length}, ${arr(l)})`) : `rt_start(f${f[1]}_${id(f[2])}, 0, 0)`; if (kind === 'std') return args.length ? seq(args, l => `rt_start(s_${f}, ${l.length}, ${arr(l)})`) : `rt_start(s_${f}, 0, 0)`; return seq([f, ...args], l => `({ V f_ = ${l[0]}; rt_start(((Fn *)P(f_))->f, ${l.length}, ${arr(['f_', ...l.slice(1)])}); })`); }
      case 'fact': return seq([b, ...d], ([i, ...l]) => `rt_fact(${q(a)}, ${i}, ${c.length}, (const char *const[]){ ${c.map(q).join(', ')} }, ${arr(l)}, ${x[5][1]})`);
    } throw new Error('unknown ' + k);
  };
  const make = (t, code) => { if (t[0] === 'g') return `${G(t[1], t[2])} = ${code};`; F.own.add(t[1]); return boxed.has(t[1]) ? `V ${id(t[1])} = rt_box(${code});` : `V ${id(t[1])} = ${code};`; };
  const B = l => l.map(st).join('\n');
  const st = x => {
    const [k, a, b, c, d] = x;
    switch (k) {
      case 'let': return make(a, val(b)); case 'set': return a[0] === 'g' ? `${G(a[1], a[2])} = ${val(b)};` : boxed.has(a[1]) ? `{ V s_ = ${val(b)}; BOX(${F.ref(a[1])}) = s_; }` : `${id(a[1])} = ${val(b)};`; case 'do': return val(a) + ';'; case 'say': return `rt_say(${val(a)});`; case 'ret': return a ? `return ${val(a)};` : 'return NIL;'; case 'fail': return `rt_fail(${val(a)});`;
      case 'expect': if (x.length > 4) { F.own.add(d[1]); F.own.add(x[6][1]); return `{ V ${id(d[1])} = ${val(x[5])}; V ${id(x[6][1])} = ${val(x[7])}; rt_expect(${cond(a)}, ${q(b)}, ${c}, 1, ${id(d[1])}, ${id(x[6][1])}); }`; } return `rt_expect(${cond(a)}, ${q(b)}, ${c}, 0, NIL, NIL);`;
      case 'stop': return `goto brk${a};`; case 'skip': return `goto cnt${a};`; case 'if': return `if (${cond(a)}) {\n${B(b)}\n}` + (c ? ` else {\n${B(c)}\n}` : '');
      case 'while': return `while (${cond(b)}) {\n${B(c)}\ncnt${a}:; }\nbrk${a}:;`; case 'each': return `{ V l_${a} = ${val(c)}; int z_${a} = rt_list_n(l_${a}); for (int i_${a} = 0; i_${a} < z_${a}; i_${a}++) {\n${make(b, `rt_list_get(l_${a}, i_${a})`)}\n${B(d)}\ncnt${a}:; } }\nbrk${a}:;`;
      case 'range': return `{ double i_${a} = ${dbl(c)}; double z_${a} = ${dbl(d)}; for (; i_${a} <= z_${a}; i_${a}++) {\n${make(b, `N(i_${a})`)}\n${B(x[5])}\ncnt${a}:; } }\nbrk${a}:;`;
      case 'match': { F.own.add(a[1]); return `{ V ${id(a[1])} = ${val(b)};\n${c.map(([t, body]) => `if (${cond(t)}) {\n${B(body)}\n}`).join(' else ')} else rt_unmatched(${d}); }`; }
    } throw new Error('unknown ' + k);
  };
  const whole = (params, write) => { F = new Fn(null, params); const s = write(); F = null; return s; };
  const decl = (n, ps) => `static V ${n}(${ps.map(x => 'V ' + id(x)).join(', ') || 'void'})`;

  const facts = [], decisions = [], mains = [], tests = [], data = [], H = ['h', 'X_decided_on'], H4 = [...H, 'X_wrong_since', 'X_corrected_on'];
  for (const f of p.facts) { data.push(`static const char *const FF${facts.length}[] = { ${f.fields.flat().map(q).join(', ')} };`); facts.push(`rt_factType(${q(f.name)}, ${f.fields.length}, FF${facts.length});`); }
  p.types.forEach((t, i) => { if (t.std) data.push(`extern const Type T_${t.name};\n#define T${i} T_${t.name}`); else { if (t.fields.length) data.push(`static const char *const TF${i}[] = { ${t.fields.map(q).join(', ')} };`); data.push(`${t.specs?.length ? `static const char *const TS${i}[] = { ${t.specs.map(q).join(', ')} };\n` : ''}static const Type T${i} = { ${q(t.name)}, ${t.fields.length}, ${t.fields.length ? 'TF' + i : '0'}, ${t.choice ? 1 : 0}, ${t.specs?.length ? 'TS' + i : '0'} };`); } });
  data.push(`static const Type *const TT[] = { ${p.types.map((_, i) => '&T' + i).join(', ')} };`);
  const CT = { Int: 'long long', Float: 'double', Bool: 'int', Text: 'const char *', Nothing: 'void' }, natives = new Set(); let mainN = 0;
  for (const i of p.items) {
    if (i.k === 'fun') { const ps = i.params.map(x => x[1]), n = `f${i.mod}_${id(i.name)}`; plan(i.body); protos.push(decl(n, ps) + ';'); top.push(whole(ps, () => `${decl(n, ps)} {\n${B(i.body)}\nreturn NIL; }`)); }
    else if (i.k === 'ext') {
      const ps = i.params.map((_, j) => 'a' + j), n = `f${i.mod}_${id(i.name)}`; if (!natives.has(i.native)) { natives.add(i.native); protos.push(`extern ${CT[i.ret]} ${i.native}(${i.params.map(t => CT[t]).join(', ') || 'void'});`); }
      const c = `${i.native}(${i.params.map((t, j) => t === 'Text' ? `rt_c_text(a${j})` : t === 'Bool' ? `(a${j} == TRUE_)` : t === 'Int' ? `(long long)D(a${j})` : `D(a${j})`).join(', ')})`; protos.push(decl(n, ps) + ';'); top.push(`${decl(n, ps)} { ${i.ret === 'Nothing' ? `${c}; return NIL;` : `return ${i.ret === 'Text' ? `rt_from_c(${c})` : i.ret === 'Bool' ? `B(${c})` : i.ret === 'Int' ? `N(rt_int((double)${c}, -1))` : `N(${c})`};`} }`);
    } else if (i.k === 'decision') {
      const n = decisions.length, fn = (s, ps, e) => { plan(e); const code = whole(ps, () => `${decl(`d${n}_${s}`, ps)} { return ${val(e)}; }`); protos.push(decl(`d${n}_${s}`, ps) + ';'); top.push(code); return `d${n}_${s}`; };
      fn('a', H, i.affects); const rs = i.rules.map((u, j) => `{ ${q(u.o)}, ${fn('w' + j, H, u.when)}, ${fn('b' + j, H, u.because)}, ${fn('e' + j, H, u.effects)} }`), ps = i.repairs.map((u, j) => `{ ${q(u.from.join(' '))}, ${q(u.to === 'same' ? '' : u.to.join(' '))}, ${fn('p' + j, H4, u.effects)} }`);
      top.push(`static const Rule R${n}[] = { ${rs.join(', ')} };`); if (ps.length) top.push(`static const Repair Q${n}[] = { ${ps.join(', ')} };`); decisions.push(`rt_decision(${q(i.name)}, ${q(hash)}, d${n}_a, ${rs.length}, R${n}, ${ps.length}, ${ps.length ? 'Q' + n : '0'});`);
    } else { plan([i.ir ?? i.body]); const n = i.k === 'test' ? `test${tests.length}` : `m${++mainN}`; protos.push(`static V ${n}_(void);`); top.push(whole([], () => `static V ${n}_(void) {\n${i.k === 'test' ? B(i.body) : st(i.ir)}\nreturn NIL; }`)); if (i.k === 'test') { protos.push(`static void ${n}(void);`); top.push(`static void ${n}(void) { ${n}_(); }`); tests.push(n); } else mains.push((i.run ? 'if (!rt_testing()) ' : '') + `${n}_();`); }
  }
  const ks = [...consts.values()].map(([i, k, v]) => k === 's' ? `K[${i}] = rt_str(${q(v)}, ${enc.encode(v).length});` : k === 'd' ? `K[${i}] = rt_day(${q(v)});` : `K[${i}] = rt_money(${q(v)});`), files = built.files;
  return [`static V K[${consts.size + 1}], G[${globals.size + 1}];`, ...data, ...protos, ...top,
    `static void init(void) { rt_roots(K, ${consts.size + 1}); rt_roots(G, ${globals.size + 1}); for (int i = 0; i < ${globals.size}; i++) G[i] = UNSET;`, ...ks, ...facts, ...decisions, '}', 'static void run(void) {', ...mains, '}',
    `static const char *const files[] = { ${files.map(q).join(', ')} };`, sources ? `static const char *const srcs[] = { ${files.map(f => q(built.sources[f])).join(', ')} };` : '',
    tests.length ? `static void (*const tests[])(void) = { ${tests.join(', ')} };\nstatic const char *const names[] = { ${built.tests.map(t => q(t.name)).join(', ')} };` : '',
    `const Program mendra_program = { files, ${sources ? 'srcs' : '0'}, ${files.length}, init, run, ${tests.length ? 'tests, names' : '0, 0'}, ${tests.length}, TT };`, ''].join('\n');
}
