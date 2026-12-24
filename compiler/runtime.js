// The playground's runtime. Native programs use native/mendra.c, which must behave the same way.

export function createRuntime(host = {}, files = []) {
  class Fail extends Error { constructor(m) { super(m); this.name = 'Fail'; } }
  class Crash extends Error { constructor(m, pos) { super(m); this.name = 'Crash'; this.pos = pos; } }
  const crash = (m, pos) => { throw new Crash(m, pos); };

  // ---- values ----
  class List { // immutable, but adding to the end of the newest copy is fast
    constructor(a, n = a.length) { this.a = a; this.n = n; }
    arr() { return this.a.length === this.n ? this.a : this.a.slice(0, this.n); }
    add(x) { if (this.a.length === this.n) { this.a.push(x); return new List(this.a, this.n + 1); } const a = this.a.slice(0, this.n); a.push(x); return new List(a); }
    concat(o) { if (o.n === 1) return this.add(o.a[0]); return new List(this.arr().concat(o.arr())); }
    *[Symbol.iterator]() { for (let i = 0; i < this.n; i++) yield this.a[i]; }
  }
  class Dict { // immutable; the newest copy owns the table and older copies remember differences
    constructor(m) { this.m = m; this.next = null; }
    table() {
      if (this.m) return this.m;
      const path = []; let d = this; while (!d.m) { path.push(d); d = d.next; }
      while (path.length) {
        const c = path.pop(), m = d.m, had = m.get(c.key);
        d.m = null; d.next = c; d.key = c.key; d.val = had;
        if (c.val === undefined) m.delete(c.key); else m.set(c.key, c.val);
        c.m = m; c.next = null; d = c;
      }
      return this.m;
    }
    put(k, v) { const m = this.table(), key = hk(k), had = m.get(key), d = new Dict(m); m.set(key, [k, v]); this.m = null; this.next = d; this.key = key; this.val = had; return d; }
    without(k) { const m = new Map(this.table()); m.delete(hk(k)); return new Dict(m); }
  }
  class Day { constructor(n) { this.n = n; } }
  class Money { constructor(c, m) { this.c = c; this.m = m; } }
  class Rec { constructor(t, v) { this.t = t; this.v = v; } }
  class Task { constructor(f) { try { this.value = f() ?? null; } catch (e) { if (!(e instanceof Fail)) throw e; this.error = e; } } }
  class Fact { constructor(t, id) { this.$t = t; this.id = id; } }
  class Json { constructor(v) { this.v = v; } }
  const hk = k => typeof k === 'object' ? show(k, true) : k;

  const day = s => new Day(Date.parse(s + 'T00:00:00Z') / 864e5);
  const iso = d => { const x = new Date(d.n * 864e5); return isNaN(x) ? crash('This date is out of range') : x.toISOString().slice(0, 10); };
  const checkDay = d => { if (Math.abs(d.n) > 3e6) crash('This date is out of range'); return d; };
  const ZERO = new Set('BIF CLP DJF GNF JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' ')), THREE = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
  const places = c => ZERO.has(c) ? 0 : THREE.has(c) ? 3 : 2;
  const LIMIT = 10n ** 18n; const big = (m, p) => m > LIMIT || m < -LIMIT ? crash('This amount of money became too large', p) : m;
  const money = s => {
    const [n, c] = s.split(' '), neg = n[0] === '-', [w, f = ''] = n.replace('-', '').split('.'), p = places(c);
    if (f.replace(/0+$/, '').length > p) crash(`${c} has only ${p} decimal places, so ${s} is not possible`);
    const m = BigInt(w + f.slice(0, p).padEnd(p, '0')); return new Money(c, neg ? -m : m);
  };
  const plain = x => { const p = places(x.c), neg = x.m < 0n, s = (neg ? -x.m : x.m).toString().padStart(p + 1, '0'); return (neg ? '-' : '') + (p ? s.slice(0, -p) + '.' + s.slice(-p) : s) + ' ' + x.c; };
  const pretty = x => { const [n, c] = plain(x).split(' '); let [w, f] = n.replace('-', '').split('.'); w = w.replace(/\B(?=(\d{3})+$)/g, ','); return (n[0] === '-' ? '-' : '') + w + (f && +f ? '.' + f : '') + ' ' + c; };
  const ratio = x => { // the exact value of a number as written, e.g. 0.09 -> 9/100
    if (!Number.isFinite(x)) crash('Money cannot be multiplied by a number that is not finite');
    const [m, e = '0'] = String(x).split('e'), [w, f = ''] = m.split('.'); let n = BigInt(w + f), d = 1n; const k = Number(e) - f.length;
    if (w === '-0' && n > 0n) n = -n;
    if (k >= 0) n *= 10n ** BigInt(k); else d = 10n ** BigInt(-k); return [n, d];
  };
  const div = (n, d) => { if (d < 0n) { n = -n; d = -d; } const neg = n < 0n; if (neg) n = -n; const q = (2n * n + d) / (2n * d); return neg ? -q : q; };
  const same = (a, b, p) => { if (a.c !== b.c) crash(`${a.c} and ${b.c} are different currencies and cannot be mixed`, p); };

  function show(v, inner = false) {
    if (v === null || v === undefined) return 'nothing';
    switch (typeof v) {
      case 'string': return inner ? JSON.stringify(v) : v;
      case 'number': return Object.is(v, -0) ? '0' : String(v);
      case 'boolean': return String(v);
      case 'function': return '<function>';
    }
    if (v instanceof List) return '[' + v.arr().map(x => show(x, true)).join(', ') + ']';
    if (v instanceof Dict) return '{' + [...v.table().values()].map(([k, x]) => show(k, true) + ': ' + show(x, true)).join(', ') + '}';
    if (v instanceof Day) return iso(v);
    if (v instanceof Money) return pretty(v);
    if (v instanceof Rec) return v.t.name + (v.v.length ? '(' + v.v.map((x, i) => v.t.fields[i] + ': ' + show(x, true)).join(', ') + ')' : '');
    if (v instanceof Task) return '<task>';
    if (v instanceof Fact) return v.$t + ' ' + v.id;
    if (v instanceof Json) return JSON.stringify(v.v);
    return String(v);
  }
  function eq(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (a instanceof List) { if (a.n !== b.n) return false; for (let i = 0; i < a.n; i++) if (!eq(a.a[i], b.a[i])) return false; return true; }
    if (a instanceof Dict) { const x = new Map(a.table()), y = b.table(); if (x.size !== y.size) return false; for (const [k, v] of x) if (!y.has(k) || !eq(v[1], y.get(k)[1])) return false; return true; }
    if (a instanceof Day) return a.n === b.n;
    if (a instanceof Money) return a.c === b.c && a.m === b.m;
    if (a instanceof Rec) return a.t === b.t && a.v.every((x, i) => eq(x, b.v[i]));
    if (a instanceof Fact) return a.$t === b.$t && a.id === b.id;
    if (a instanceof Json) return JSON.stringify(a.v) === JSON.stringify(b.v);
    return false;
  }
  const cmp = (a, b, p) => {
    if (a instanceof Day) return a.n - b.n;
    if (a instanceof Money) { same(a, b, p); return a.m < b.m ? -1 : a.m > b.m ? 1 : 0; }
    if (typeof a === 'string' && /[\ud800-\udfff]/.test(a + b)) { const x = [...a], y = [...b]; for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0); return x.length - y.length; }
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const mod = (a, b, p) => { if (b === 0) crash('Cannot divide by zero', p); const m = a % b; return m !== 0 && (m < 0) !== (b < 0) ? m + b : m + 0; };
  const int = (n, p) => Number.isSafeInteger(n) ? n : crash('This whole number became too large', p);
  const jsonOut = v => {
    if (v === null || typeof v !== 'object') return v === undefined ? null : v;
    if (v instanceof List) return v.arr().map(jsonOut);
    if (v instanceof Dict) return Object.fromEntries([...v.table().values()].map(([k, x]) => [show(k), jsonOut(x)]));
    if (v instanceof Rec) { const f = Object.fromEntries(v.v.map((x, i) => [v.t.fields[i], jsonOut(x)])); return v.t.choice ? (v.v.length ? { kind: v.t.name, ...f } : v.t.name) : f; }
    if (v instanceof Fact) return v.id;
    if (v instanceof Money) return plain(v);
    if (v instanceof Json) return v.v;
    return show(v);
  };

  // ---- facts, decisions and repair ----
  const today = () => day(host.today ? host.today() : new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10));
  const factDecl = {}, decDecl = {};
  let events, facts, standing, readers, repairReaders, lastHash, view = null, track = null, busy = null, oldView = null;
  const old = f => { const v = view; view = oldView; try { return f(); } finally { view = v; } };
  const reset = () => { events = []; facts = new Map(); standing = new Map(); readers = new Map(); repairReaders = new Map(); lastHash = '0'.repeat(64); };
  reset();

  const enc = v => v === null || typeof v !== 'object' ? v : v instanceof Money ? plain(v) : v instanceof Fact ? v.id : iso(v);
  const dec = (t, v) => { if (v === null) return null; if (t[0] === '?') t = t.slice(1); return t === 'Money' ? money(v) : t === 'Date' ? day(v) : t[0] === '@' ? new Fact(t.slice(1), v) : v; };
  const fkey = h => h.$t + '/' + h.id;

  function sha256(s) {
    const b = new TextEncoder().encode(s), K = sha256.K ??= (() => { const k = []; for (let n = 2; k.length < 64; n++) { let p = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) p = false; if (p) k.push([(Math.cbrt(n) % 1) * 2 ** 32 | 0, (Math.sqrt(n) % 1) * 2 ** 32 | 0]); } return k; })();
    const H = K.slice(0, 8).map(x => x[1]), len = ((b.length + 72) >> 6) << 6, d = new Uint8Array(len), dv = new DataView(d.buffer);
    d.set(b); d[b.length] = 128; dv.setUint32(len - 8, Math.floor(b.length / 2 ** 29)); dv.setUint32(len - 4, b.length << 3);
    const w = new Int32Array(64), r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < len; o += 64) {
      for (let i = 0; i < 64; i++) w[i] = i < 16 ? dv.getInt32(o + i * 4) : (w[i - 16] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
      let [A, B, C, D, E, F, G, I] = H;
      for (let i = 0; i < 64; i++) {
        const x = (I + (r(E, 6) ^ r(E, 11) ^ r(E, 25)) + ((E & F) ^ (~E & G)) + K[i][0] + w[i]) | 0, y = ((r(A, 2) ^ r(A, 13) ^ r(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0;
        I = G; G = F; F = E; E = (D + x) | 0; D = C; C = B; B = A; A = (x + y) | 0;
      }
      [A, B, C, D, E, F, G, I].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
    }
    return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  function emit(e) { e = { seq: events.length + 1, ...e, prev: lastHash }; e.hash = sha256(JSON.stringify(e)); apply(e); }
  function apply(e) { // the only place where stored state changes
    events.push(e); lastHash = e.hash;
    if (e.type === 'fact') {
      const f = {}; for (const [k, v] of Object.entries(e.fields)) f[k] = [[e.seq, v]];
      facts.set(e.fact, { first: JSON.stringify(e.fields), f });
    } else if (e.type === 'correction') facts.get(e.fact).f[e.field].push([e.seq, e.to]);
    else if (e.type === 'decision') {
      const k = e.decision + '/' + e.subject, was = standing.get(k);
      if (was) for (const r of was.reads) readers.get(r)?.delete(k);
      const reads = new Set(e.reads);
      standing.set(k, { ...e, reads, since: was && was.outcome === e.outcome && !e.moved ? was.since : e.since });
      for (const r of reads) { if (!readers.has(r)) readers.set(r, new Set()); readers.get(r).add(k); }
    } else if (e.type === 'repair') for (const r of e.reads) { if (!repairReaders.has(r)) repairReaders.set(r, new Set()); repairReaders.get(r).add(e.decision + '/' + e.subject); }
  }
  function atomic(work) { // all of it is recorded, or none of it
    if (busy) return work();
    const n = events.length; busy = true; const v = view, t = track;
    try { const r = work(); busy = null; host.append?.(events.slice(n)); return r; }
    catch (x) { busy = null; view = v; track = t; const keep = events.slice(0, n); reset(); keep.forEach(apply); throw x; }
  }
  function load(list) {
    reset(); let prev = lastHash;
    list.forEach((e, i) => {
      const { hash, ...rest } = e;
      if (e.prev !== prev || e.seq !== i + 1 || sha256(JSON.stringify(rest)) !== hash) crash(`The ledger has been changed or damaged at entry ${i + 1}`);
      prev = hash; apply(e);
    });
  }
  function getField(h, name) {
    const rec = facts.get(fkey(h)); if (!rec) crash(`${h.$t} "${h.id}" is not recorded`);
    const key = fkey(h) + '.' + name; track?.add(key);
    const hist = rec.f[name]; if (!hist) crash(`${h.$t} "${h.id}" was recorded before the field ${name} existed`);
    let v = hist.at(-1)[1]; if (view !== null) for (const [s, x] of hist) if (s <= view || s === hist[0][0]) v = x;
    return dec(factDecl[h.$t][name], v);
  }
  function makeFact(t, id, fields, p) {
    if (track) crash('A fact cannot be recorded inside a decision', p);
    if (typeof id !== 'string' || !id.trim()) crash(`${t} needs an id that is not empty`, p);
    const h = new Fact(t, id), f = {}; for (const k in fields) f[k] = enc(fields[k]);
    const old = facts.get(fkey(h));
    if (old) { if (old.first !== JSON.stringify(f)) crash(`${t} "${id}" is already recorded with different values`, p); return h; }
    atomic(() => emit({ type: 'fact', fact: fkey(h), fields: f })); return h;
  }
  const effect = (kind, party, amount, note) => ({ kind, party, amount: amount ? enc(amount) : null, note });
  function tidy(list) { // zero payments vanish, a negative payment is a recovery
    const out = [];
    for (const e of list) {
      if (e.amount) { const m = money(e.amount); if (m.m === 0n) continue; if (m.m < 0n) { out.push({ ...e, kind: e.kind === 'pay' ? 'recover' : 'pay', amount: plain(new Money(m.c, -m.m)) }); continue; } }
      out.push(e);
    }
    return out;
  }
  const moneyOf = list => JSON.stringify(list.filter(e => e.amount).map(e => [e.kind, e.party, e.amount]));
  function evaluate(d, h, on) {
    const t0 = track, v0 = view; track = new Set(); view = null;
    try {
      for (const r of d.rules) if (r.when(h, on)) return { outcome: r.o, reason: r.because(h, on), effects: tidy(r.effects(h, on)), parties: d.affects(h, on).arr(), reads: [...track] };
      crash(`${d.name} reached no outcome`);
    } finally { track = t0; view = v0; }
  }
  let ensure = null;
  function decide(name, h, on, p) {
    const d = decDecl[name], k = name + '/' + h.id;
    if (view !== null) crash('A decision cannot be asked for its old outcome', p);
    ensure?.(k);
    if (!standing.has(k)) {
      const when = on ?? today();
      atomic(() => { const r = evaluate(d, h, when); emit({ type: 'decision', decision: name, subject: h.id, fact: h.$t, ...r, on: iso(when), since: iso(when), rules: d.hash }); });
    }
    track?.add('decision:' + k);
    return standing.get(k).outcome;
  }
  function reconsider(dirty, work, on) { // runs every decision that relied on something in `dirty`
    const done = new Set(), queue = new Set(), prevEnsure = ensure; let changed = 0;
    const feed = key => { for (const k of readers.get(key) ?? []) queue.add(k); };
    dirty.forEach(feed);
    const redo = k => {
      const was = standing.get(k), d = decDecl[was.decision];
      if (!d) crash(`The decision ${was.decision} is in the ledger but not in this program`);
      const h = new Fact(was.fact, was.subject), r = evaluate(d, h, day(was.on)), moved = r.outcome !== was.outcome, money2 = moneyOf(r.effects) !== moneyOf(was.effects);
      if (!moved && !money2 && was.reason === r.reason && was.rules === d.hash && JSON.stringify(was.parties) === JSON.stringify(r.parties) && JSON.stringify([...was.reads]) === JSON.stringify(r.reads)) return;
      const viewAt = was.seq;
      emit({ type: 'decision', decision: was.decision, subject: was.subject, fact: was.fact, ...r, on: was.on, since: iso(on), moved: moved || money2, rules: d.hash, ...work, was: { outcome: was.outcome, reason: was.reason } });
      if (moved || money2) { changed++; repair(d, h, was, r, viewAt, on, work); }
      if (moved) { dirty.add('decision:' + k); feed('decision:' + k); }
    };
    ensure = k => {
      if (done.has(k) || !standing.has(k)) return; done.add(k);
      for (const r of standing.get(k).reads) if (r.startsWith('decision:')) ensure(r.slice(9));
      if ([...standing.get(k).reads].some(r => dirty.has(r))) redo(k);
    };
    try { for (const k of queue) ensure(k); } finally { ensure = prevEnsure; }
    return { changed, done };
  }
  function repair(d, h, was, now, viewAt, on, work) {
    const c = d.repairs.find(c => c.from.includes(was.outcome) && (c.to === 'same' ? now.outcome === was.outcome : now.outcome !== was.outcome && c.to.includes(now.outcome)));
    let effects, unplanned = false; const t0 = track; track = new Set(); let reads;
    try {
      if (c) { oldView = viewAt; effects = tidy(c.effects(h, day(was.on), day(was.since), on)); }
      else { unplanned = true; effects = [effect('review', 'a person', null, `No repair is written for ${was.outcome} becomes ${now.outcome}`)]; }
      reads = [...track];
    } finally { track = t0; }
    emit({ type: 'repair', decision: d.name, subject: h.id, from: was.outcome, to: now.outcome, effects, reads, on: iso(on), unplanned, ...work });
  }
  function correct(h, name, value, on, why, p) {
    if (track) crash('A fact cannot be corrected inside a decision', p);
    if (!why.trim()) crash('A correction must say why', p);
    const from = enc(getField(h, name)), to = enc(value); if (from === to) return;
    on ??= today();
    atomic(() => {
      const key = fkey(h) + '.' + name;
      emit({ type: 'correction', fact: fkey(h), field: name, from, to, on: iso(on), why });
      const cause = events.length, before = new Map([...repairReaders.get(key) ?? []].map(k => [k, standing.get(k).seq]));
      reconsider(new Set([key]), { cause }, on);
      for (const [k, seq] of before) if (standing.get(k).seq === seq || !events.slice(cause).some(e => e.type === 'repair' && e.decision + '/' + e.subject === k)) {
        const s = standing.get(k);
        emit({ type: 'repair', decision: s.decision, subject: s.subject, from: s.outcome, to: s.outcome, effects: [effect('review', 'a person', null, `An earlier repair used ${key}, which has now been corrected`)], reads: [], on: iso(on), unplanned: true, cause });
      }
    });
  }
  function recheck(why, on) { // the rules themselves were wrong: decide everything again with today's rules
    if (!why.trim()) crash('A recheck must say why'); on ??= today(); let n = 0;
    atomic(() => {
      emit({ type: 'recheck', why, on: iso(on) }); const cause = events.length, dirty = new Set();
      for (const s of standing.values()) for (const r of s.reads) dirty.add(r);
      n = reconsider(dirty, { cause }, on).changed;
    });
    return n;
  }
  const settled = () => new Set(events.filter(e => e.type === 'done').map(e => e.id));
  function* allEffects() { for (const e of events) if (e.type === 'repair' || (e.type === 'decision' && !e.cause)) for (let i = 0; i < e.effects.length; i++) yield { ...e.effects[i], id: e.seq * 1000 + i, e }; }
  const pick = (kind, party) => new List([...allEffects()].filter(x => x.kind === kind && (party === undefined || x.party === party)).map(x => kind === 'review' ? `${x.e.decision} ${x.e.subject}: ${x.party}${x.note ? ' - ' + x.note : ''}` : x.note));

  const fill = (s, n, c) => { const k = n - [...s].length, f = [...c]; return k > 0 && f.length ? Array.from({ length: k }, (_, i) => f[i % f.length]).join('') : ''; };
  let T = []; const wait = t => { if (t.error) throw t.error; return t.value; };
  const toJson = v => { // maps keep the order they were made in
    if (v instanceof List) return '[' + v.arr().map(toJson).join(',') + ']'; if (v instanceof Json) return JSON.stringify(v.v);
    if (v instanceof Dict) return '{' + [...v.table().values()].map(([k, x]) => JSON.stringify(show(k)) + ':' + toJson(x)).join(',') + '}';
    if (v instanceof Rec && (v.v.length || !v.t.choice)) return '{' + [...v.t.choice ? ['"kind":' + JSON.stringify(v.t.name)] : [], ...v.v.map((x, i) => JSON.stringify(v.t.fields[i]) + ':' + toJson(x))].join(',') + '}';
    return JSON.stringify(jsonOut(v));
  };
  const lists = l => l.arr();
  const std = {
    text: v => show(v), int: s => /^\s*[+-]?\d+\s*$/.test(s) && Number.isSafeInteger(+s) ? +s : null, float: s => s.trim() !== '' && /^[\s\d.eE+-]+$/.test(s) && Number.isFinite(+s) ? +s : null,
    date: s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && iso(day(s)) === s ? day(s) : null,
    today, clock: () => host.clock ? host.clock() : Date.now(), random: () => host.random ? host.random() : Math.random(), args: () => new List([...host.args ?? []]),
    ask: q => host.ask ? host.ask(q) : crash('This program cannot ask questions here'),
    abs: x => x instanceof Money ? new Money(x.c, x.m < 0n ? -x.m : x.m) : Math.abs(x), min: (a, b) => cmp(b, a) < 0 ? b : a, max: (a, b) => cmp(b, a) > 0 ? b : a,
    sqrt: Math.sqrt, pow: Math.pow, sin: Math.sin, cos: Math.cos, log: Math.log, floor: x => int(Math.floor(x)), ceil: x => int(Math.ceil(x)), round: x => int(Math.sign(x) * Math.round(Math.abs(x)) + 0),
    range: (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return new List(o); },
    interest: (on, rate, from, to) => { const days = Math.max(0, to.n - from.n), [n, d] = ratio(rate); return new Money(on.c, big(div(on.m * n * BigInt(days), d * 365n))); },
    to_json: v => toJson(v), parse_json: s => { try { return new Json(JSON.parse(s)); } catch { throw new Fail('This text is not valid JSON'); } },
    read_file: p => { if (!host.files) throw new Fail('Files are not available here'); try { return host.files.read(p); } catch (e) { throw new Fail(`Cannot read ${p}: ${e.code ?? e.message}`); } },
    write_file: (p, s) => { if (!host.files) throw new Fail('Files are not available here'); try { host.files.write(p, s); } catch (e) { throw new Fail(`Cannot write ${p}: ${e.code ?? e.message}`); } },
    file_exists: p => !!host.files?.exists(p),
    serve: () => crash('The playground cannot serve web pages. It works on your computer.'),
    fetch: () => { throw new Fail('Web calls do not work in the playground'); }, sleep: () => {}, env: () => null, wait_all: l => new List(l.arr().map(wait)),
    balance: (who, cur) => { let m = 0n; for (const x of allEffects()) if (x.amount && x.party === who) { const a = money(x.amount); if (a.c === cur) m += x.kind === 'pay' ? a.m : -a.m; } return new Money(cur, m); },
    notices: who => pick('notify', who), reviews: () => pick('review'), beyond_repair: () => pick('cannot'),
    recheck, history: () => new List(events.map(e => {
      const c = { fact: () => `recorded ${e.fact}`, correction: () => `${e.on} corrected ${e.fact}.${e.field} from ${e.from ?? 'nothing'} to ${e.to ?? 'nothing'}: ${e.why}`, decision: () => `${e.cause ? e.since : e.on} ${e.decision} ${e.subject} is ${e.outcome}: ${e.reason}`, repair: () => `${e.on} repaired ${e.decision} ${e.subject}: ${e.from} becomes ${e.to}`, recheck: () => `${e.on} rechecked everything: ${e.why}`, done: () => `finished instruction ${e.id}` };
      return c[e.type]();
    })),
    instructions: () => { const s = settled(); return new List([...allEffects()].filter(x => !s.has(x.id) && x.kind !== 'cannot' && x.kind !== 'silent').map(x => new Rec(T.find(t => t.name === 'Instruction'), [x.id, x.kind, x.party, x.amount ? money(x.amount) : null, x.note, `${x.e.decision} ${x.e.subject}`]))); },
    mark_done: id => { if (![...allEffects()].some(x => x.id === id)) crash(`There is no instruction ${id}`); if (!settled().has(id)) atomic(() => emit({ type: 'done', id })); },

    Text_length: s => [...s].length, Text_upper: s => s.toUpperCase(), Text_lower: s => s.toLowerCase(), Text_trim: s => s.trim(), Text_split: (s, x) => new List(x === '' ? [...s] : s.split(x)), Text_contains: (s, x) => s.includes(x),
    Text_starts_with: (s, x) => s.startsWith(x), Text_ends_with: (s, x) => s.endsWith(x), Text_replace: (s, a, b) => a === '' ? s : s.split(a).join(b), Text_slice: (s, a, b) => [...s].slice(a, b).join(''), Text_chars: s => new List([...s]),
    Text_lines: s => new List(s.split(/\r?\n/)), Text_repeat: (s, n) => n < 0 ? crash('repeat needs zero or more') : s.repeat(n), Text_pad_left: (s, n, c) => fill(s, n, c) + s, Text_pad_right: (s, n, c) => s + fill(s, n, c), Text_is_empty: s => s === '',
    List_length: l => l.n, List_is_empty: l => l.n === 0, List_first: l => l.n ? l.a[0] : null, List_last: l => l.n ? l.a[l.n - 1] : null, List_at: (l, i) => i >= 0 && i < l.n ? l.a[i] : null, List_add: (l, x) => l.add(x),
    List_map: (l, f) => new List(lists(l).map(x => f(x))), List_keep: (l, f) => new List(lists(l).filter(x => f(x))), List_fold: (l, z, f) => { for (const x of l) z = f(z, x); return z; }, List_each: (l, f) => { for (const x of l) f(x); },
    List_any: (l, f) => lists(l).some(x => f(x)), List_all: (l, f) => lists(l).every(x => f(x)), List_find: (l, f) => lists(l).find(x => f(x)) ?? null, List_contains: (l, x) => lists(l).some(y => eq(x, y)),
    List_sort: l => new List([...l].sort((a, b) => cmp(a, b))), List_sort_by: (l, f) => new List([...l].map(x => [f(x), x]).sort((a, b) => cmp(a[0], b[0])).map(x => x[1])), List_reverse: l => new List([...l].reverse()), List_join: (l, s) => lists(l).map(x => show(x)).join(s),
    List_slice: (l, a, b) => new List([...l].slice(a, b)), List_unique: l => { const s = new Dict(new Map()), m = s.table(), o = []; for (const x of l) { const k = typeof x === 'object' ? show(x, true) : x; if (!m.has(k)) { m.set(k, 1); o.push(x); } } return new List(o); },
    List_total: (l, z) => { for (const x of l) z = z instanceof Money ? (same(z, x), new Money(z.c, big(z.m + x.m))) : z + x; return typeof z === 'number' && !Number.isFinite(z) ? crash('This total became too large') : z; },
    List_group_by: (l, f) => { const m = new Map(); for (const x of l) { const k = f(x), h = hk(k); if (!m.has(h)) m.set(h, [k, []]); m.get(h)[1].push(x); } for (const e of m.values()) e[1] = new List(e[1]); return new Dict(m); },
    Map_length: d => d.table().size, Map_get: (d, k) => d.table().get(hk(k))?.[1] ?? null, Map_put: (d, k, v) => d.put(k, v), Map_remove: (d, k) => d.without(k), Map_has: (d, k) => d.table().has(hk(k)), Map_keys: d => new List([...d.table().values()].map(x => x[0])), Map_values: d => new List([...d.table().values()].map(x => x[1])),
    Date_year: d => +iso(d).slice(0, -6), Date_month: d => +iso(d).slice(-5, -3), Date_day: d => +iso(d).slice(-2), Date_weekday: d => ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'][((d.n % 7) + 7) % 7],
    Money_currency: m => m.c, Json_get: (j, k) => j.v && typeof j.v === 'object' && !Array.isArray(j.v) && Object.hasOwn(j.v, k) ? new Json(j.v[k]) : null, Json_text: j => typeof j.v === 'string' ? j.v : null, Json_int: j => Number.isSafeInteger(j.v) ? j.v : null, Json_float: j => typeof j.v === 'number' ? j.v : null,
    Json_bool: j => typeof j.v === 'boolean' ? j.v : null, Json_list: j => Array.isArray(j.v) ? new List(j.v.map(x => new Json(x))) : null,
  };

  return {
    std, show, eq, cmp, Fail, Crash, crash, load, sha256, events: () => events, standing: () => standing,
    say: v => host.say(show(v)), list: a => new List(a), map: a => new Dict(new Map(a.map(([k, v]) => [hk(k), [k, v]]))), day, money, rec: (t, v) => new Rec(t, v), types: t => T = t, start: f => new Task(f), wait, old,
    with: (r, l) => { const v = [...r.v]; for (const [i, x] of l) v[i] = x; return new Rec(r.t, v); }, effect: (kind, party, amount, note) => { if (party !== '' && !party.trim()) crash('A party cannot be blank'); return effect(kind, party, amount, note); }, int,
    addM: (a, b, p) => { same(a, b, p); return new Money(a.c, big(a.m + b.m, p)); }, subM: (a, b, p) => { same(a, b, p); return new Money(a.c, big(a.m - b.m, p)); }, mulM: (a, x, p) => { const [n, d] = ratio(x); return new Money(a.c, big(div(a.m * n, d), p)); },
    divM: (a, x, p) => { const [n, d] = ratio(x); if (n === 0n) crash('Cannot divide by zero', p); return new Money(a.c, big(div(a.m * d, n), p)); }, ratioM: (a, b, p) => { same(a, b, p); if (b.m === 0n) crash('Cannot divide by zero', p); return Number(a.m) / Number(b.m); }, negM: a => new Money(a.c, -a.m),
    addD: (d, n) => checkDay(new Day(d.n + n)), subD: (a, b) => a.n - b.n, div: (a, b, p) => b === 0 ? crash('Cannot divide by zero', p) : a / b, idiv: (a, b, p) => Number.isInteger(a) && Number.isInteger(b) ? Number((BigInt(a) - BigInt(mod(a, b, p))) / BigInt(b)) : (b === 0 && crash('Cannot divide by zero', p), int(Math.floor(a / b), p)), mod, 
    concat: (a, b) => a.concat(b), at: (l, i, p) => i >= 0 && i < l.n ? l.a[i] : crash(`There is no item ${i} in a list of ${l.n} (counting starts at 0)`, p),
    rescue: (f, g) => { try { return f(); } catch (e) { if (e instanceof Fail) return g(e.message); throw e; } }, fail: m => { throw new Fail(m); }, some: (v, p) => v === null ? crash('This value is nothing now', p) : v,
    expect: (ok, src, p, a, b) => { if (!ok) crash(`Expected ${src}` + (a !== undefined ? `, but the left side is ${show(a, true)}${b !== undefined ? ` and the right side is ${show(b, true)}` : ''}` : ''), p); },
    factType: (n, f) => { factDecl[n] = f; }, decision: d => { decDecl[d.name] = d; }, fact: makeFact, get: getField, findFact: (t, id) => facts.has(t + '/' + id) ? new Fact(t, id) : null,
    allFacts: t => new List([...facts.keys()].filter(k => k.startsWith(t + '/')).map(k => new Fact(t, k.slice(t.length + 1)))), decide, correct, reason: (n, h) => { decide(n, h); return standing.get(n + '/' + h.id).reason; },
    unmatched: p => crash('No match arm fits this value', p), files,
  };
}
