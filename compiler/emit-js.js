// Turns the internal form into JavaScript. Only the browser playground uses this; real programs are native.
const S = JSON.stringify, V = n => n.replace(/^/, 'v$');
const E = x => {
  const [k, a, b, c, d] = x;
  switch (k) {
    case 'num': return a < 0 ? `(${a})` : String(a); case 'str': return S(a); case 'bool': return String(a); case 'nil': return 'null'; case 'pos': return String(a);
    case 'v': return V(a); case 'g': return `g${a}$${b}`; case 'f': return `f${a}$${b}`; case 'stdv': return `rt.std.${a}`;
    case 'day': return `rt.day(${S(a)})`; case 'money': return `rt.money(${S(a)})`;
    case 'text': return '(' + a.map(p => p[0] === 'str' ? S(p[1]) : `rt.show(${E(p)})`).join(' + ') + ')';
    case 'list': return `rt.list([${a.map(E).join(', ')}])`; case 'map': return `rt.map([${a.map(([k, v]) => `[${E(k)}, ${E(v)}]`).join(', ')}])`;
    case 'rec': return `rt.rec(T[${a}], [${b.map(E).join(', ')}])`; case 'with': return `rt.with(${E(a)}, [${b.map(([j, v]) => `[${j}, ${E(v)}]`).join(', ')}])`; case 'slot': return `${E(a)}.v[${b}]`; case 'id': return `${E(a)}.id`;
    case 'neg': return `(-${E(a)})`; case 'not': return `!(${E(a)})`; case 'and': return `(${E(a)} && ${E(b)})`; case 'or': return `(${E(a)} || ${E(b)})`;
    case 'neq': return `(${E(a)} === ${E(b)})`; case 'eq': return `rt.eq(${E(a)}, ${E(b)})`; case 'ncmp': return `(${E(b)} ${a} ${E(c)})`; case 'cmp': return `(rt.cmp(${E(b)}, ${E(c)}, ${E(d)}) ${a} 0)`; case 'num2': return `(${E(b)} ${a} ${E(c)})`; case 'int': return `rt.int(${E(a)}, ${E(b)})`;
    case 'cond': return `(${E(a)} ? ${E(b)} : ${E(c)})`; case 'else': return `(${E(a)} ?? ${E(b)})`; case 'isnil': return `(${E(a)} === null)`; case 'istag': return `(${E(a)}?.t === T[${b}])`; case 'isout': return `(${E(a)} === ${S(b)})`;
    case 'rescue': return `rt.rescue(() => ${E(a)}, (${b ? E(b) : ''}) => ${E(c)})`; case 'lam': return `((${a.map(E).join(', ')}) => ${E(b)})`; case 'many': return `[${a.map(E).join(', ')}]`; case 'old': return `rt.old(() => ${E(a)})`;
    case 'call': case 'callv': return `${E(a)}(${b.map(E).join(', ')})`; case 'std': return `rt.std.${a}(${b.map(E).join(', ')})`; case 'r': return `rt.${a}(${x.slice(2).map(E).join(', ')})`;
    case 'start': return `rt.start(() => ${E(a)})`; case 'fact': return `rt.fact(${S(a)}, ${E(b)}, { ${c.map((n, i) => `${S(n)}: ${E(d[i])}`).join(', ')} }, ${E(x[5])})`;
  }
  throw new Error('unknown ' + k);
};
const B = l => l.map(St).join('\n');
const St = x => {
  const [k, a, b, c, d] = x;
  switch (k) {
    case 'let': return `let ${E(a)} = ${E(b)};`; case 'set': return `${E(a)} = ${E(b)};`; case 'do': return E(a) + ';'; case 'say': return `rt.say(${E(a)});`; case 'ret': return a ? `return ${E(a)};` : 'return;'; case 'fail': return `rt.fail(${E(a)});`;
    case 'expect': return x.length > 4 ? `{ const ${E(d)} = ${E(x[5])}, ${E(x[6])} = ${E(x[7])}; rt.expect(${E(a)}, ${S(b)}, ${c}, ${E(d)}, ${E(x[6])}); }` : `rt.expect(${E(a)}, ${S(b)}, ${c});`;
    case 'stop': return `break L${a};`; case 'skip': return `continue L${a};`; case 'if': return `if (${E(a)}) {\n${B(b)}\n}` + (c ? ` else {\n${B(c)}\n}` : '');
    case 'while': return `L${a}: while (${E(b)}) {\n${B(c)}\n}`; case 'each': return `L${a}: for (const ${E(b)} of ${E(c)}) {\n${B(d)}\n}`; case 'range': { const e = E(b) + 'e'; return `L${a}: for (let ${E(b)} = ${E(c)}, ${e} = ${E(d)}; ${E(b)} <= ${e}; ${E(b)}++) {\n${B(x[5])}\n}`; }
    case 'match': return `{ const ${E(a)} = ${E(b)};\n${c.map(([t, body]) => `if (${E(t)}) {\n${B(body)}\n}`).join(' else ')} else rt.unmatched(${d}); }`;
  }
  throw new Error('unknown ' + k);
};
export function emitJs(p) {
  const H = 'v$h, v$X_decided_on', o = [];
  for (const f of p.facts) o.push(`rt.factType(${S(f.name)}, ${S(Object.fromEntries(f.fields))});`);
  for (const i of p.items) o.push(
    i.k === 'stmt' ? (i.run ? `if (run) {\n${St(i.ir)}\n}` : St(i.ir)) : i.k === 'test' ? `if (test === ${i.id}) {\n${B(i.body)}\n}`
      : i.k === 'fun' ? `function f${i.mod}$${i.name}(${i.params.map(E).join(', ')}) {\n${B(i.body)}\n}` : i.k === 'ext' ? `function f${i.mod}$${i.name}() { rt.crash('Native functions do not run in the playground'); }`
        : `rt.decision({ name: ${S(i.name)}, hash: HASH, outcomes: ${S(i.outcomes)}, affects: (${H}) => ${E(i.affects)}, rules: [${i.rules.map(r => `{ o: ${S(r.o)}, when: (${H}) => ${E(r.when)}, because: (${H}) => ${E(r.because)}, effects: (${H}) => ${E(r.effects)} }`).join(',\n')}], repairs: [${i.repairs.map(r => `{ from: ${S(r.from)}, to: ${S(r.to)}, effects: (${H}, v$X_wrong_since, v$X_corrected_on) => ${E(r.effects)} }`).join(',\n')}] });`);
  const rank = i => i.k === 'decision' ? 0 : i.k === 'fun' || i.k === 'ext' ? 1 : 2; // decisions first, so any statement can use them
  const order = p.items.map((i, j) => [rank(i) === 2 ? 1 : 0, j]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => o[p.facts.length + x[1]]);
  return ['(rt, run, test, HASH) => {', '"use strict";', `const T = rt.types(${S(p.types)});`, ...o.slice(0, p.facts.length), ...order, '}'].join('\n');
}
