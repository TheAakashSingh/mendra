// Mendra lexer and parser. Source text in, syntax tree out.

export class MendraError extends Error {
  constructor(code, message, at, hint) {
    super(message);
    this.name = 'MendraError';
    this.code = code; this.line = at?.line ?? 1; this.col = at?.col ?? 1; this.hint = hint; this.file = at?.file;
  }
}

const CURRENCIES = new Set(('AED AFN ALL AMD ARS AUD AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG').split(' '));
export const isCurrency = c => CURRENCIES.has(c);
const ZERO = new Set('BIF CLP DJF GNF JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' ')), THREE = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
export const places = c => ZERO.has(c) ? 0 : THREE.has(c) ? 3 : 2;

const OPS = [':=', '=>', '->', '==', '!=', '<=', '>=', '+=', '-=', '//', '(', ')', '[', ']', '{', '}', ',', ':', '.', '+', '-', '*', '/', '%', '<', '>', '=', '?', '!', '|'];
const ID = /[\p{L}_][\p{L}\p{M}\p{N}_]*/uy;

export function lex(src, base = { line: 1, col: 1 }, inline = false, notes = null) {
  const toks = []; const indents = [0];
  let i = 0, line = base.line, lineStart = 1 - base.col, depth = 0, fresh = !inline;
  const at = (p = i) => ({ line, col: p - lineStart + 1, file: base.file });
  const push = (k, v, p, extra) => toks.push({ k, v, o: p, ...at(p), ...extra });
  const match = re => { re.lastIndex = i; return re.exec(src); };
  while (i < src.length) {
    if (fresh && depth === 0) {
      const ws = match(/[ \t]*/y)[0], next = src[i + ws.length];
      if (next === undefined) { i += ws.length; break; }
      if (next === '\n' || next === '\r' || next === '#') {
        const p = i + ws.length; if (next === '#') notes?.set(line, src.slice(p).split('\n', 1)[0]); while (i < src.length && src[i] !== '\n') i++;
        i++; line++; lineStart = i; continue;
      }
      if (ws.includes('\t')) throw new MendraError('M001', 'Tabs cannot be used for indentation', at(), 'Use two spaces for each level.');
      i += ws.length; fresh = false;
      if (next === '.' && toks.length) { if (toks.at(-1).k === 'nl') toks.pop(); }
      else if (ws.length > indents.at(-1)) { indents.push(ws.length); push('indent', '', i); }
      else while (ws.length < indents.at(-1)) {
        indents.pop(); push('dedent', '', i);
        if (ws.length > indents.at(-1)) throw new MendraError('M002', 'This line does not line up with any block above it', at());
      }
      continue;
    }
    const c = src[i];
    if (c === '\n') { if (depth === 0) push('nl', '', i); i++; line++; lineStart = i; fresh = true; if (depth) fresh = false; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '#') { notes?.set(line, src.slice(i).split('\n', 1)[0]); while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '"') { i = lexString(); continue; }
    let m;
    if (/[0-9]/.test(c)) {
      const p = i;
      if ((m = match(/\d{4}-\d{2}-\d{2}(?![\d-])/y))) {
        const d = new Date(m[0] + 'T00:00:00Z');
        if (isNaN(d) || d.toISOString().slice(0, 10) !== m[0]) throw new MendraError('M003', `${m[0]} is not a real date`, at());
        i += m[0].length; push('date', m[0], p); continue;
      }
      m = match(/\d+(?:_\d+)*(\.\d+)?/y); i += m[0].length;
      const num = m[0].replaceAll('_', '');
      const cur = match(/ +([A-Z]{3})(?![\p{L}\p{N}_])/uy);
      if (cur && isCurrency(cur[1])) { i += cur[0].length; const dp = places(cur[1]), fr = (m[1] ?? '').slice(1).replace(/0+$/, ''); if (fr.length > dp) throw new MendraError('M011', `${cur[1]} has ${dp ? 'only ' + dp : 'no'} decimal places`, at(p)); if (num.split('.')[0].length > 15) throw new MendraError('M011', 'This amount of money is too large', at(p)); push('money', `${num} ${cur[1]}`, p); continue; }
      ID.lastIndex = i; if (ID.exec(src)) throw new MendraError('M004', `A name cannot start with a number`, at(p));
      if (!m[1] && !Number.isSafeInteger(Number(num))) throw new MendraError('M005', 'This whole number is too large', at(p), 'The largest Int is 9007199254740991.');
      push(m[1] ? 'float' : 'int', num, p); continue;
    }
    if ((m = match(ID))) { push('id', m[0], i); i += m[0].length; continue; }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) throw new MendraError('M006', `I don't understand the character ${JSON.stringify(c)}`, at(), c === "'" ? 'Text uses double quotes: "like this".' : undefined);
    if ('([{'.includes(op)) depth++;
    if (')]}'.includes(op)) depth = Math.max(0, depth - 1);
    push('op', op, i); i += op.length;
  }
  if (toks.length && toks.at(-1).k !== 'nl' && !inline) push('nl', '', i);
  while (indents.length > 1) { indents.pop(); push('dedent', '', i); }
  push('eof', '', i);
  return toks;

  function lexString() {
    const start = at(), p0 = i, parts = []; let buf = '';
    const scan = (p, end) => { // one line of text, up to its closing quote, or up to end
      for (;;) {
        const ch = src[p];
        if (p === end) return p;
        if (ch === undefined || ch === '\n') throw new MendraError('M007', 'This text never ends', start, 'Add a closing double quote. For a text of several lines, use """ on lines of their own.');
        if (ch === '"' && end === undefined) return p;
        if (ch === '\\') {
          const e = src[p + 1], map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '{': '{', '}': '}' };
          if (!Object.hasOwn(map, e)) throw new MendraError('M008', `Unknown escape \\${e}`, at(p), 'Use \\n, \\r, \\t, \\", \\\\, \\{ or \\}.');
          buf += map[e]; p += 2; continue;
        }
        if (ch === '{') {
          let q = p + 1; const open = ['{']; // a stack, because a text in here can hold { } and texts of its own
          for (; open.length; q++) {
            const x = src[q], top = open.at(-1);
            if (x === undefined || x === '\n' || open.length > 400) throw new MendraError('M009', 'The { in this text is never closed', at(p), 'Write \\{ if you want a real brace.');
            if (top === '"') { if (x === '\\') q++; else if (x === '"') open.pop(); else if (x === '{') open.push('{'); }
            else if (x === '"' || x === '{') open.push(x); else if (x === '}') open.pop();
          }
          const code = src.slice(p + 1, q - 1);
          if (!code.trim()) throw new MendraError('M010', 'There is nothing between { and }', at(p));
          parts.push(buf); buf = ''; parts.push({ code, ...at(p + 1) }); p = q; continue;
        }
        buf += ch; p++;
      }
    };
    let p, block = /"""[ \t]*\r?\n/y; block.lastIndex = p0; const m = inline ? null : block.exec(src);
    if (m) { // a text of several lines. The closing """ shows how far it is indented
      const first = p0 + m[0].length, close = /^([ ]*)"""/gm; close.lastIndex = first; const z = close.exec(src); if (!z) throw new MendraError('M007', 'This text never ends', start, 'Close it with """ on a line of its own.');
      const pad = z[1]; p = first; for (let n = 0; p < z.index; n++) {
        line++; lineStart = p; if (n) buf += '\n'; let e = src.indexOf('\n', p); const next = e + 1; if (src[e - 1] === '\r') e--;
        if (src.slice(p, e).trim() === '') { p = next; continue; } if (!src.startsWith(pad, p)) throw new MendraError('M012', 'This line starts before the closing """', at(p), 'Move it to the right, or move the closing """ to the left.');
        scan(p + pad.length, e); p = next;
      } line++; lineStart = z.index; p = z.index + z[0].length - 1;
    } else p = scan(p0 + 1);
    parts.push(buf);
    toks.push({ k: 'str', v: '', o: p0, parts, ...start, ...(m && { last: line, z: p + 1 }) });
    return p + 1;
  }
}

export const KEYWORDS = new Set('fun give loop from if else then in while start wait match type choice fact decide use share extern pure test expect say fail try correct because stop skip and or not is to true false nothing old with otherwise repair affects becomes when'.split(' '));
const show = t => t.k === 'eof' ? 'the end of the file' : t.k === 'nl' ? 'the end of the line' : t.k === 'indent' ? 'an indented block' : t.k === 'dedent' ? 'the end of the block' : t.k === 'str' ? 'a text' : `"${t.v}"`;

export function parse(src, file) { return new Parser(lex(src, { line: 1, col: 1, file }), file).program(); }

class Parser {
  constructor(toks, file) { this.t = toks; this.p = 0; this.file = file; this.depth = 0; }
  get cur() { return this.t[this.p]; }
  peek(n = 1) { return this.t[Math.min(this.p + n, this.t.length - 1)]; }
  is(v) { const c = this.cur; return (c.k === 'id' || c.k === 'op') && c.v === v; }
  isAt(n, v) { const c = this.peek(n); return (c.k === 'id' || c.k === 'op') && c.v === v; }
  eat(v) { if (this.is(v)) { this.p++; return true; } return false; }
  need(v, hint) { if (!this.eat(v)) this.err(`I expected "${v}" but found ${show(this.cur)}`, hint); }
  err(msg, hint, at = this.cur) { throw new MendraError('M020', msg, at, hint); }
  node(k, at, props) { return { k, line: at.line, col: at.col, file: this.file, ...props }; }
  nl() { if (this.cur.k === 'eof') return; if (this.cur.k !== 'nl') this.err(`I expected the end of the line but found ${show(this.cur)}`); this.p++; }
  name(what = 'a name') {
    const c = this.cur;
    if (c.k !== 'id') this.err(`I expected ${what} but found ${show(c)}`);
    if (KEYWORDS.has(c.v)) this.err(`"${c.v}" is a Mendra word, so it can't be used as ${what}`);
    this.p++; return c;
  }
  lower(what) { const c = this.name(what); if (/^\p{Lu}/u.test(c.v)) this.err(`${what[0].toUpperCase() + what.slice(1)} must start with a small letter`, `Try "${c.v[0].toLowerCase() + c.v.slice(1)}".`, c); return c; }
  upper(what) { const c = this.name(what); if (!/^\p{Lu}/u.test(c.v)) this.err(`${what[0].toUpperCase() + what.slice(1)} must start with a capital letter`, `Try "${c.v[0].toUpperCase() + c.v.slice(1)}".`, c); return c; }
  block(item) {
    this.nl();
    if (this.cur.k !== 'indent') this.err('I expected an indented block here', 'Put two spaces in front of the lines that belong inside.');
    this.p++; const out = [];
    while (this.cur.k !== 'dedent' && this.cur.k !== 'eof') { const x = item(); if (x) out.push(x); }
    if (this.cur.k === 'dedent') this.p++;
    return out;
  }
  program() {
    const body = [];
    while (this.cur.k !== 'eof') {
      if (this.cur.k === 'indent') this.err('This line is indented, but nothing above it opens a block');
      body.push(this.top());
    }
    return { k: 'program', body, file: this.file };
  }
  top() {
    const at = this.cur;
    if (this.is('use')) {
      this.p++; const names = [this.name()];
      while (this.eat(',')) names.push(this.name());
      this.need('from'); const s = this.cur;
      if (s.k !== 'str' || s.parts.length !== 1) this.err('I expected a file or a package, like "./shapes" or "geometry"');
      this.p++; this.nl();
      return this.node('use', at, { names: names.map(n => n.v), path: s.parts[0] });
    }
    const share = this.eat('share');
    const d = this.is('fun') ? this.fun() : this.is('type') ? this.type_() : this.is('choice') ? this.choice() : this.is('fact') ? this.fact()
      : this.is('decide') ? this.decide() : (this.is('extern') || (this.is('pure') && this.isAt(1, 'extern'))) ? this.extern() : this.is('test') ? this.test() : null;
    if (d) { d.share = share; if (share && d.k === 'test') this.err('Tests cannot be shared', undefined, at); return d; }
    const s = this.stmt();
    if (share) { if (s.k !== 'let') this.err('Only functions, types, facts, decisions and names made with := can be shared', undefined, at); s.share = true; }
    return s;
  }
  generics() { const g = []; if (this.eat('<')) { do g.push(this.upper('a type parameter').v); while (this.eat(',')); this.need('>'); } return g; }
  params() {
    this.need('('); const ps = [];
    while (!this.is(')')) {
      const n = this.lower('a parameter'); this.need(':', 'Every parameter needs a type, like name: Text.');
      const ty = this.typeRef(); const def = this.eat('=') ? this.expr() : null;
      ps.push({ name: n.v, ty, def, line: n.line, col: n.col }); if (!this.eat(',')) break;
    }
    this.need(')'); return ps;
  }
  result() {
    if (!this.eat('->')) return { ret: null, fails: false };
    const ret = this.typeRef(); return { ret, fails: this.eat('!') };
  }
  fun() { const at = this.cur; this.p++; const n = this.lower('a function name'); const gen = this.generics(), params = this.params(), r = this.result(); return this.node('fun', at, { name: n.v, gen, params, ...r, body: this.block(() => this.stmt()) }); }
  extern() {
    const at = this.cur, pure = this.eat('pure'); this.need('extern'); this.need('fun');
    const n = this.file === 'std' ? this.name() : this.lower('a function name'), gen = this.generics(), params = this.params(), r = this.result();
    let js = null; if (this.eat('=')) { const s = this.cur; if (s.k !== 'str' || s.parts.length !== 1) this.err('I expected the name of a native function, like "hypot"'); js = s.parts[0]; this.p++; }
    this.nl(); return this.node('fun', at, { name: n.v, gen, params, ...r, extern: true, pure, js, body: [] });
  }
  test() { const at = this.cur; this.p++; const s = this.cur; if (s.k !== 'str' || s.parts.length !== 1) this.err('A test needs a name, like test "adds numbers"'); this.p++; return this.node('test', at, { name: s.parts[0], body: this.block(() => this.stmt()) }); }
  field() { const n = this.lower('a field name'); this.need(':', 'Every field needs a type, like age: Int.'); const ty = this.typeRef(); this.nl(); return { name: n.v, ty, line: n.line, col: n.col }; }
  type_() { const at = this.cur; this.p++; const n = this.upper('a type name'); const gen = this.generics(); return this.node('type', at, { name: n.v, gen, fields: this.block(() => this.field()) }); }
  fact() { const at = this.cur; this.p++; const n = this.upper('a fact name'); return this.node('fact', at, { name: n.v, fields: this.block(() => this.field()) }); }
  choice() {
    const at = this.cur; this.p++; const n = this.upper('a choice name'), gen = this.generics();
    const variants = this.block(() => { const v = this.upper('an option name'); const fields = this.is('(') ? this.params() : []; this.nl(); return { name: v.v, fields, line: v.line, col: v.col }; });
    return this.node('choice', at, { name: n.v, gen, variants });
  }
  typeRef() {
    const at = this.cur; let t;
    if (this.eat('fn')) {
      this.need('('); const ps = []; while (!this.is(')')) { ps.push(this.typeRef()); if (!this.eat(',')) break; } this.need(')');
      const r = this.result(); t = this.node('tfn', at, { ps, ret: r.ret, fails: r.fails });
    } else {
      const n = this.upper('a type'), args = [];
      if (this.eat('<')) { do args.push(this.typeRef()); while (this.eat(',')); this.need('>'); }
      t = this.node('tname', at, { name: n.v, args });
    }
    if (this.eat('?')) t = this.node('topt', at, { t });
    return t;
  }

  // ---- decide / repair ----
  decide() {
    const at = this.cur; this.p++; const n = this.lower('a decision name'); const params = this.params();
    if (params.length !== 1) this.err('A decision is about exactly one fact, like decide cover(claim: Claim)', undefined, at);
    this.need('->', 'List the possible outcomes, like -> approve | reject.');
    const outcomes = []; do { const o = this.lower('an outcome'); outcomes.push({ name: o.v, line: o.line, col: o.col }); } while (this.eat('|'));
    const d = this.node('decide', at, { name: n.v, param: params[0], outcomes, affects: null, rules: [], repairs: null });
    this.block(() => {
      const a = this.cur;
      if (this.is('affects')) {
        if (d.affects) this.err('affects can only be written once');
        this.p++; d.affects = []; do d.affects.push(this.expr()); while (this.eat(',')); this.nl();
      } else if (this.is('repair')) {
        if (d.repairs) this.err('repair can only be written once');
        this.p++; d.repairs = this.block(() => this.repairCase());
      } else {
        const o = this.lower('an outcome'); let when = null;
        if (this.eat('when')) when = this.expr(); else this.need('otherwise', 'Write "when" and a condition, or "otherwise".');
        const r = { outcome: o.v, line: a.line, col: a.col, file: this.file, when, because: null, effects: [] };
        this.block(() => {
          if (this.eat('because')) { if (r.because) this.err('because can only be written once'); r.because = this.expr(); this.nl(); }
          else r.effects.push(this.effect(false));
        });
        d.rules.push(r);
      }
    });
    return d;
  }
  repairCase() {
    const at = this.cur; this.need('when', 'A repair starts like this: when reject becomes approve');
    const list = () => { const o = []; do o.push(this.lower('an outcome').v); while (this.eat('or')); return o; };
    const from = list(); let to;
    if (this.eat('changes')) to = 'same'; else { this.need('becomes', 'Write "becomes" and an outcome, or "changes".'); to = list(); }
    return this.node('case', at, { from, to, effects: this.block(() => this.effect(true)) });
  }
  effect(inRepair) {
    const at = this.cur; let e;
    if (this.eat('pay')) { const amount = this.expr(); this.need('to'); e = this.node('pay', at, { amount, party: this.expr() }); }
    else if (this.eat('recover')) { const amount = this.expr(); this.need('from'); e = this.node('recover', at, { amount, party: this.expr() }); }
    else if (this.eat('notify')) { const party = this.expr(); this.need(','); e = this.node('notify', at, { party, text: this.expr() }); }
    else if (this.eat('review')) { this.need('by'); e = this.node('review', at, { party: this.expr() }); }
    else if (inRepair && this.eat('cannot')) { this.need('undo'); e = this.node('cannot', at, { text: this.expr() }); }
    else if (inRepair && this.eat('silent')) { this.need('for'); const party = this.expr(); this.need('because', 'Say why this party is not told.'); e = this.node('silent', at, { party, text: this.expr() }); }
    else this.err(`I expected an action but found ${show(this.cur)}`, inRepair ? 'Use pay, recover, notify, review by, cannot undo or silent for.' : 'Use because, pay, recover, notify or review by.');
    this.nl(); return e;
  }

  // ---- statements ----
  stmt() {
    const at = this.cur;
    if (this.cur.k === 'id' && ['let', 'var', 'const'].includes(this.cur.v) && this.peek().k === 'id') this.err(`"${this.cur.v}" is not needed`, `Write ${this.peek().v} := ... to make a name.`);
    if (this.cur.k === 'id' && ['for', 'repeat', 'foreach'].includes(this.cur.v) && this.peek().k !== 'op') this.err(`"${this.cur.v}" is not a Mendra word`, 'Use loop: loop x in list, loop i from 1 to 10, loop 3 times, loop while a < b.');
    if (this.cur.k === 'id' && !KEYWORDS.has(this.cur.v) && (this.isAt(1, ':=') || this.isAt(1, ':'))) {
      const n = this.lower('a name'); const ty = this.eat(':') ? this.typeRef() : null; this.need(':=', 'Make a name like this: total := 0');
      const value = this.expr(); this.nl(); return this.node('let', at, { name: n.v, ty, value });
    }
    if (this.eat('give')) { const value = this.cur.k === 'nl' ? null : this.expr(); this.nl(); return this.node('give', at, { value }); }
    if (this.is('if')) return this.if_();
    if (this.is('while')) this.err('Write "loop while"');
    if (this.eat('loop')) {
      const body = () => this.block(() => this.stmt());
      if (this.eat('while')) { const cond = this.expr(); return this.node('while', at, { cond, body: body() }); }
      if (this.cur.k === 'nl') return this.node('while', at, { cond: this.node('lit', at, { t: 'bool', v: 'true' }), body: body() });
      if (this.cur.k === 'id' && !KEYWORDS.has(this.cur.v) && (this.isAt(1, 'in') || this.isAt(1, 'from'))) {
        const n = this.lower('a name'), range = this.is('from'); this.p++; const from = this.expr(); let to = null;
        if (range) { this.need('to', 'Write both ends, like loop i from 1 to 10.'); to = this.expr(); }
        return this.node('for', at, { name: n.v, from, to, body: body() });
      }
      const count = this.expr(); this.need('times', 'A loop is one of: loop x in list, loop i from 1 to 10, loop 3 times, loop while a < b, or just loop.');
      return this.node('for', at, { name: null, from: this.node('lit', at, { t: 'int', v: '1' }), to: count, body: body() });
    }
    if (this.eat('match')) { const value = this.expr(); return this.node('match', at, { value, arms: this.block(() => this.arm()) }); }
    if (this.eat('say')) { const value = this.expr(); this.nl(); return this.node('say', at, { value }); }
    if (this.eat('fail')) { const value = this.expr(); this.nl(); return this.node('fail', at, { value }); }
    if (this.eat('expect')) { const value = this.expr(); this.nl(); return this.node('expect', at, { value }); }
    if (this.eat('stop')) { this.nl(); return this.node('stop', at); }
    if (this.eat('skip')) { this.nl(); return this.node('skip', at); }
    if (this.eat('correct')) {
      const target = this.postfix(); if (target.k !== 'field') this.err('correct needs a field of a fact, like correct policy.ends to ...', undefined, at);
      this.need('to'); const value = this.expr(); const on = this.eat('on') ? this.expr() : null;
      this.need('because', 'Every correction must say why.'); const why = this.expr(); this.nl();
      return this.node('correct', at, { target, value, on, why });
    }
    const e = this.expr();
    for (const op of ['=', '+=', '-=']) if (this.is(op)) {
      if (e.k !== 'name') this.err(e.k === 'field' ? 'Fields cannot be changed in place' : 'Only a name can be changed', e.k === 'field' ? 'Make a changed copy: user = user with (age: 31). For a fact, use correct.' : undefined);
      this.p++; const value = this.expr(); this.nl();
      return this.node('assign', at, { name: e.name, value: op === '=' ? value : this.node('bin', at, { op: op[0], a: e, b: value }) });
    }
    this.nl(); return this.node('expr', at, { value: e });
  }
  if_() {
    const at = this.cur; this.need('if'); const cond = this.expr(); const then = this.block(() => this.stmt()); let els = null;
    if (this.eat('else')) els = this.is('if') ? [this.if_()] : this.block(() => this.stmt());
    return this.node('if', at, { cond, then, els });
  }
  arm() {
    const at = this.cur; let pat;
    if (this.eat('otherwise')) pat = { k: 'any' };
    else if (this.eat('nothing')) pat = { k: 'nothing' };
    else if (this.cur.k === 'id' && !KEYWORDS.has(this.cur.v)) {
      const n = this.name(), binds = [];
      if (this.eat('(')) { while (!this.is(')')) { binds.push(this.lower('a name').v); if (!this.eat(',')) break; } this.need(')'); }
      pat = { k: 'variant', name: n.v, binds };
    } else { const vals = [this.expr1()]; while (this.eat(',')) vals.push(this.expr1()); pat = { k: 'value', vals }; }
    Object.assign(pat, { line: at.line, col: at.col });
    this.need('=>'); const body = this.cur.k === 'nl' ? this.block(() => this.stmt()) : [this.stmt()];
    return { pat, body, line: at.line, col: at.col };
  }

  // ---- expressions ----
  expr() {
    if (++this.depth > 200) this.err('This expression is nested too deeply');
    try {
      const at = this.cur;
      if (this.cur.k === 'id' && !KEYWORDS.has(this.cur.v) && this.isAt(1, '=>')) { const n = this.lower('a parameter'); this.p++; return this.node('lambda', at, { ps: [n.v], body: this.expr() }); }
      if (this.is('(')) {
        let j = 1; const ps = [];
        while (this.peek(j).k === 'id' && !KEYWORDS.has(this.peek(j).v)) { ps.push(this.peek(j).v); j++; if (this.isAt(j, ',')) j++; else break; }
        if (this.isAt(j, ')') && this.isAt(j + 1, '=>')) { this.p += j + 2; return this.node('lambda', at, { ps, body: this.expr() }); }
      }
      if (this.eat('if')) { const c = this.expr(); this.need('then'); const a = this.expr1(); this.need('else'); return this.node('cond', at, { c, a, b: this.expr() }); }
      let e = this.expr1();
      if (this.is('else')) {
        const a = this.cur; this.p++; let err = null;
        if (this.cur.k === 'id' && !KEYWORDS.has(this.cur.v) && this.isAt(1, '=>')) { err = this.lower('a name').v; this.p++; }
        e = this.node('else', a, { a: e, err, b: this.expr() });
      }
      return e;
    } finally { this.depth--; }
  }
  expr1() { return this.or(); }
  bin(next, ops) { let a = next(); for (;;) { const at = this.cur, op = ops.find(o => this.is(o)); if (!op) return a; this.p++; a = this.node('bin', at, { op, a, b: next() }); } }
  or() { return this.bin(() => this.and(), ['or']); }
  and() { return this.bin(() => this.not(), ['and']); }
  not() { const at = this.cur; if (this.eat('not')) return this.node('un', at, { op: 'not', a: this.not() }); return this.cmp(); }
  cmp() {
    let a = this.add(); const at = this.cur;
    if (this.eat('is')) {
      const neg = this.eat('not'); const c = this.cur;
      if (this.eat('nothing')) a = this.node('is', at, { a, neg, what: null });
      else a = this.node('is', at, { a, neg, what: this.name('an outcome or option').v, at: c });
    } else {
      const op = ['==', '!=', '<=', '>=', '<', '>', 'in'].find(o => this.is(o));
      if (op) { this.p++; a = this.node('bin', at, { op, a, b: this.add() }); }
    }
    if (['==', '!=', '<=', '>=', '<', '>', 'is'].some(o => this.is(o))) this.err('Comparisons cannot be chained', 'Join them with "and": a < b and b < c.');
    return a;
  }
  add() { return this.bin(() => this.mul(), ['+', '-']); }
  mul() { return this.bin(() => this.unary(), ['*', '//', '/', '%']); }
  unary() {
    const at = this.cur;
    if (++this.depth > 200) this.err('This expression is nested too deeply');
    try {
      if (this.eat('-')) return this.node('un', at, { op: '-', a: this.unary() });
      if (this.eat('start')) return this.node('start', at, { a: this.unary() });
      if (this.eat('wait')) return this.node('wait', at, { a: this.unary() });
      if (this.eat('try')) return this.node('try', at, { a: this.unary() });
      if (this.eat('old')) return this.node('old', at, { a: this.unary() });
      return this.postfix();
    } finally { this.depth--; }
  }
  args(typed) { // typed: the first value may be a type, as in db.all(User, ...)
    this.need('('); const args = [];
    while (!this.is(')')) {
      let name = null; const at = this.cur;
      if (typed && !args.length && at.k === 'id' && /^\p{Lu}/u.test(at.v)) { args.push({ name, value: this.node('typearg', at, { t: this.typeRef() }), line: at.line, col: at.col }); if (!this.eat(',')) break; continue; }
      if (this.cur.k === 'id' && this.isAt(1, ':')) { name = this.cur.v; this.p += 2; }
      args.push({ name, value: this.expr(), line: at.line, col: at.col }); if (!this.eat(',')) break;
    }
    this.need(')'); return args;
  }
  postfix() {
    let e = this.primary();
    for (;;) {
      const at = this.cur;
      if (this.eat('.')) { const n = this.cur; if (n.k !== 'id') this.err('I expected a field or function name after the dot'); this.p++; e = this.node('field', n, { a: e, name: n.v }); }
      else if (this.is('(')) e = this.node('call', at, { f: e, args: this.args((e.k === 'name' && ['from_json', 'read_jwt'].includes(e.name)) || (e.k === 'field' && ['all', 'one', 'find'].includes(e.name))) });
      else if (this.eat('[')) { const i = this.expr(); this.need(']'); e = this.node('index', at, { a: e, i }); }
      else if (this.eat('with')) e = this.node('with', at, { a: e, args: this.args() });
      else return e;
    }
  }
  primary() {
    const c = this.cur; this.p++;
    if (c.k === 'int' || c.k === 'float' || c.k === 'date' || c.k === 'money') return this.node('lit', c, { t: c.k, v: c.v });
    if (c.k === 'id' && (c.v === 'sql' || c.v === 'html') && this.cur.k === 'str') { const x = this.primary(); return { ...x, k: 'tagged', tag: c.v, line: c.line, col: c.col }; }
    if (c.k === 'id' && c.v === 'json' && (this.is('{') || (this.is('[') && this.cur.o > c.o + 4))) return this.node('jsonlit', c, { a: this.primary() }); // json {"a": 1, "b": "x"}
    if (c.k === 'str') return this.node('str', c, {
      parts: c.parts.map(p => {
        if (typeof p === 'string') return p;
        const sub = new Parser(lex(p.code, { line: p.line, col: p.col, file: this.file }, true), this.file), e = sub.expr();
        if (sub.cur.k !== 'eof') sub.err(`I expected } but found ${show(sub.cur)}`);
        return e;
      }) });
    if (c.k === 'op') {
      if (c.v === '(') { const e = this.expr(); this.need(')'); return e; }
      if (c.v === '[') { const items = []; while (!this.is(']')) { items.push(this.expr()); if (!this.eat(',')) break; } this.need(']'); return this.node('list', c, { items }); }
      if (c.v === '{') { const items = []; while (!this.is('}')) { const key = this.expr(); this.need(':'); items.push([key, this.expr()]); if (!this.eat(',')) break; } this.need('}'); return this.node('map', c, { items }); }
    }
    if (c.k === 'id') {
      if (c.v === 'true' || c.v === 'false') return this.node('lit', c, { t: 'bool', v: c.v });
      if (c.v === 'nothing') return this.node('lit', c, { t: 'nothing' });
      if (!KEYWORDS.has(c.v)) return this.node('name', c, { name: c.v });
    }
    this.p--; this.err(`I expected a value but found ${show(c)}`);
  }
}
