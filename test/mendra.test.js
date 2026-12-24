import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { compile, run, runTests, createRuntime, describe, emitJs, MendraError } from '../compiler/index.js';

const build = (src, more = {}) => compile('main.mdr', p => p === 'main.mdr' ? src : more[p] ?? null);
const out = (src, host = {}, more, opt) => { const b = build(src, more); assert.deepEqual(b.errors.map(e => `${e.code} ${e.line} ${e.message}`), []); const lines = []; try { run(b, { today: () => '2026-12-24', ...host, say: s => lines.push(s) }, opt); } catch (e) { lines.push('! ' + describe(e, b).split('\n')[0]); } return lines; };
// Every program below runs twice: in the playground's engine and as real machine code. Both must say the same.
const MENDRA = process.env.MENDRA ?? new URL('../build/mendra', import.meta.url).pathname, dir = mkdtempSync(tmpdir() + '/mendra-test-'); let n = 0;
const native = (src, more = {}, cmd = 'run', env = {}) => {
  const d = `${dir}/${n++}`; mkdirSync(d); for (const [f, t] of Object.entries({ ...more, 'main.mdr': src })) { mkdirSync(dirname(`${d}/${f}`), { recursive: true }); writeFileSync(`${d}/${f}`, t); }
  const r = spawnSync(MENDRA, [cmd, 'main.mdr'], { cwd: d, encoding: 'utf8', env: { ...process.env, MENDRA_TODAY: '2026-12-24', ...env } }); if (r.signal) throw new Error('native program died: ' + r.signal); const lines = r.stdout.split('\n').slice(0, -1); return r.stderr ? [...lines, '! ' + r.stderr.split('\n')[0]] : lines;
};
const prints = (name, src, want, host, more) => test(name, () => { assert.deepEqual(out(src, host, more), want); assert.deepEqual(native(src, more), want, 'native'); assert.deepEqual(native(src, more, 'run', { MENDRA_GC_STRESS: '2000' }), want, 'native, cleaning memory all the time'); });
const rejects = (name, src, code, more) => test(`rejects: ${name}`, () => { const e = build(src, more).errors; assert.ok(e.some(x => x.code === code), `wanted ${code}, got ${e.map(x => x.code + ' ' + x.message).join('; ') || 'no error'}`); assert.ok(e.every(x => x instanceof MendraError && x.message && x.line > 0)); });

// ---- values and arithmetic ----
prints('exact money', 'say 0.10 USD + 0.20 USD == 0.30 USD\nsay 10 USD / 3\nsay 0.05 USD * 0.5\nsay -(0.05 USD) * 0.5\nsay 1000 JPY * 1.5\nsay 1.234 KWD\nsay 10 USD / 4 USD', ['true', '3.33 USD', '0.03 USD', '-0.03 USD', '1,500 JPY', '1.234 KWD', '2.5']);
rejects('money that is too precise', 'say 1.005 USD', 'M011');
prints('money precision', 'say 1.500 USD\nsay 1 USD * 0.005', ['1.50 USD', '0.01 USD']);
prints('currencies never mix', 'a := 1 USD\nsay a + 1 EUR', ['! USD and EUR are different currencies and cannot be mixed']);
prints('whole numbers never go wrong silently', 'a := 9007199254740991\nsay a + 1', ['! This whole number became too large']);
prints('division', 'say 7 // 2\nsay -7 // 2\nsay -7 % 3\nsay 7 / 2\nsay 1 / 0', ['3', '-4', '2', '3.5', '! Cannot divide by zero']);
prints('precedence', 'say 2 + 3 * 4\nsay (2 + 3) * 4\nsay not true or true\nsay 1 + 1 == 2 and 2 < 3\nsay -2 * -3\nsay 10 - 3 - 2', ['14', '20', 'true', 'true', '6', '5']);
prints('dates', 'say 2028-02-28 + 1\nsay 2026-03-01 - 2026-02-01\nsay 2026-12-24.weekday()\nsay 2026-01-02 > 2026-01-01', ['2028-02-29', '28', 'Thursday', 'true']);
prints('text', 'say "a{1 + 1}b {"x".upper()} \\{ok\\}"\nsay "नमस्ते".length()\nsay "👍a".chars()\nsay "a,b".split(",").reverse().join("-")', ['a2b X {ok}', '6', '["👍", "a"]', 'b-a']);
prints('unicode names', 'दाम := 5\ngröße := 2\nsay दाम * größe', ['10']);
prints('javascript words are ordinary names', 'class := 1\nnew := 2\narguments := 3\nfun delete(eval: Int) -> Int\n  give eval + 1\nsay delete(class + new + arguments)', ['7']);

// ---- control flow and types ----
prints('labels and skip', 'loop i from 1 to 3\n  loop j from 1 to 3\n    if j == 2\n      stop\n    say "{i}{j}"\nn := 0\nloop\n  n += 1\n  if n > 2\n    stop\nsay n', ['11', '21', '31', '3']);
prints('empty ranges and loops', 'loop i from 3 to 1\n  say i\nloop x in []\n  say x\nsay "done"', ['done']);
prints('stop inside match inside loop', 'loop i from 1 to 5\n  match i\n    3 => stop\n    otherwise => say i', ['1', '2']);
prints('generics', 'type Pair<A, B>\n  a: A\n  b: B\nfun swap<A, B>(p: Pair<A, B>) -> Pair<B, A>\n  give Pair(p.b, p.a)\ns := swap(Pair(1, "x"))\nsay s.a.upper()\nsay s.b + 1', ['X', '2']);
prints('recursive choices', 'choice Tree<T>\n  Leaf\n  Node(left: Tree<T>, value: T, right: Tree<T>)\nfun sum(t: Tree<Int>) -> Int\n  match t\n    Leaf => give 0\n    Node(l, v, r) => give sum(l) + v + sum(r)\nsay sum(Node(Node(Leaf, 1, Leaf), 2, Node(Leaf, 3, Leaf)))\nsay Node(Leaf, 1, Leaf) == Node(Leaf, 1, Leaf)', ['6', 'true']);
prints('fold can widen from Int to Float', 'say [0.5, 1.5].fold(0, (a, x) => a + x)', ['2']);
prints('functions as values', 'fun twice(f: fn(Int) -> Int, x: Int) -> Int\n  give f(f(x))\nk := 10\nsay twice(x => x + k, 1)\nsay [3, 1, 2].sort_by(x => -x)', ['21', '[3, 2, 1]']);
prints('old copies of lists and maps stay the same', 'a := [1]\nb := a.add(2)\nc := a.add(3)\nd := b.add(4)\nsay [a, b, c, d]\nm: Map<Text, Int> := {"a": 1}\nn := m.put("a", 2).put("b", 3)\no := m.put("c", 9)\nsay m\nsay n\nsay o\nsay m\nsay n.remove("a")\nsay n', ['[[1], [1, 2], [1, 3], [1, 2, 4]]', '{"a": 1}', '{"a": 2, "b": 3}', '{"a": 1, "c": 9}', '{"a": 1}', '{"b": 3}', '{"a": 2, "b": 3}']);
prints('named and default arguments', 'fun f(a: Int, b: Int = 10, c: Int = 100) -> Int\n  give a + b + c\nsay f(1)\nsay f(1, c: 5)\nsay f(c: 1, a: 2, b: 3)', ['111', '16', '6']);
prints('calling your own function with a dot', 'fun double(x: Int) -> Int\n  give x * 2\nsay 4.double().double()', ['16']);
prints('failures', 'fun half(x: Int) -> Int!\n  if x % 2 == 1\n    fail "{x} is odd"\n  give x // 2\nfun quarter(x: Int) -> Int!\n  give try half(try half(x))\nsay quarter(12) else -1\nsay quarter(6) else -1\nsay half(3) else why => why.length()\nsay try quarter(2)', ['3', '-1', '8', '! Nothing handled this failure: 1 is odd']);
prints('nothing', 'xs: List<Int> := []\nsay xs.first()\nsay xs.first() else 5\na: Int? := 3\nif a is not nothing and a > 2\n  say a + 1\nb := if a is nothing then 0 else a * 2\nsay b', ['nothing', '5', '4', '6']);
prints('early exit narrows', 'fun f(x: Text?) -> Text\n  if x is nothing\n    give "none"\n  give x.upper()\nsay f(nothing)\nsay f("a")', ['none', 'A']);
prints('lists out of range', 'say [1, 2][2]', ['! There is no item 2 in a list of 2 (counting starts at 0)']);
prints('endless recursion is explained', 'fun f(x: Int) -> Int\n  give f(x + 1)\nsay f(0)', ['! A function called itself too many times']);
prints('using a name too early', 'fun f() -> Int\n  give later\nsay f()\nlater := 1', ['! later was used before the line that creates it']);
prints('json reading', 'fun total(s: Text) -> Int!\n  j := try parse_json(s)\n  xs := j.get("n")\n  if xs is nothing\n    fail "no n"\n  give (xs.list() else []).map(x => x.int() else 0).total(0)\nsay total("\\{\\"n\\": [1, 2, 3]\\}") else -1\nsay total("bad") else -1\nsay total("\\{\\}") else e => e.length()', ['6', '-1', '4']);
prints('modules', 'use area, Circle from "./lib/shapes"\nsay area(Circle(2))', ['12'], {}, { 'lib/shapes.mdr': 'use three from "../num"\nshare type Circle\n  r: Int\nshare fun area(c: Circle) -> Int\n  give three * c.r * c.r', 'num.mdr': 'share three := 3' });
rejects('extern without a native name', 'pure extern fun hyp(a: Float) -> Float = "a.b"\nsay hyp(3)', 'M114');
prints('big lists are quick', 'xs: List<Int> := []\nloop i from 1 to 200000\n  xs = xs.add(i)\nsay xs.length()\nm: Map<Int, Int> := {}\nloop i from 1 to 100000\n  m = m.put(i % 1000, i)\nsay m.length()', ['200000', '1000']);
prints('method chains over lines', 'r := [1, 2, 3]\n  .map(x => x * 2)\n  .keep(x => x > 2)\nsay r', ['[4, 6]']);
prints('windows line ends and comments', '# hi\r\nif true # yes\r\n  # inner\r\n  say 1\r\n\r\nsay 2', ['1', '2']);

// ---- mistakes the checker must catch ----
for (const [n, s, c] of [
  ['tabs', 'if true\n\tsay 1', 'M001'], ['a fake date', 'say 2026-02-30', 'M003'], ['open text', 'say "abc', 'M007'], ['chained comparison', 'say 1 < 2 < 3', 'M020'], ['Mendra words as names', 'give := 1', 'M020'],
  ['unknown name', 'say foo', 'M172'], ['wrong type', 'a: Int := "x"', 'M161'], ['Float into Int', 'a: Int := 1.5', 'M161'], ['missing give', 'fun f(x: Int) -> Int\n  if x > 1\n    give 1\nsay f(1)', 'M120'],
  ['changing a parameter', 'fun f(a: Int)\n  a = 2\nf(1)', 'M132'], ['changing something unknown', 'count := 1\ncuont = 2', 'M131'], ['old words', 'let a = 1', 'M020'], ['old loops', 'for i in 1 to 3\n  say i', 'M020'], ['using a maybe', 'a: Int? := 1\nsay a + 1', 'M177'], ['field of a maybe', 'type U\n  n: Text\na: U? := nothing\nsay a.n', 'M174'], ['unhandled failure', 'fun f() -> Int!\n  fail "x"\nsay f() + 1', 'M162'],
  ['fail without !', 'fun f() -> Int\n  fail "x"\nsay f()', 'M136'], ['forgotten option', 'choice C\n  A\n  B\nc := A\nmatch c\n  A => say 1', 'M156'], ['forgotten nothing', 'a: Int? := 1\nmatch a\n  1 => say 1\n  otherwise => say 2\nb: Bool? := true\nmatch b\n  true => say 1\n  false => say 2', 'M156'],
  ['unused result', 'a := [1]\na.add(2)', 'M142'], ['line without effect', 'a := 1\na == 2', 'M141'], ['mixed list', 'say [1, "a"]', 'M163'], ['text plus number', 'say "a" + 1', 'M177'], ['money plus number', 'say 1 USD + 1', 'M177'], ['sorting the unsortable', 'type T\n  a: Int\nsay [T(1)].sort()', 'M187'],
  ['missing field', 'type T\n  a: Int\nsay T()', 'M183'], ['extra argument', 'say sqrt(1.0, 2.0)', 'M182'], ['unknown field', 'type T\n  age: Int\nsay T(1).agee', 'M140'], ['duplicate name', 'a := 1\na := 2', 'M105'], ['code after give', 'fun f() -> Int\n  give 1\n  say 2\nsay f()', 'M121'], ['stop outside a loop', 'stop', 'M137'],
  ['generic body assuming a type', 'fun f<T>(x: T) -> T\n  give x + 1\nsay f(1)', 'M177'], ['a changed var is a maybe again', 'a: Int? := 1\nif a is not nothing\n  a = nothing\n  say a + 1', 'M177'], ['loop changes a var', 'a: Int? := 1\nif a is not nothing\n  loop\n    say a + 1\n    a = nothing', 'M177'],
  ['function capturing a narrowed var', 'a: Int? := 1\nif a is not nothing\n  say [1].map(x => x + a)\na = nothing', 'M177'], ['wrong callback result', 'say [1].keep(x => x)', 'M161'], ['unknown type', 'a: String := "x"', 'M112'], ['value from nothing', 'fun f()\n  say 1\na := f()', 'M130'],
]) rejects(n, s, c);
rejects('circular files', 'use a from "./a"\nsay a()', 'M100', { 'a.mdr': 'use b from "./b"\nshare fun a() -> Int\n  give b()', 'b.mdr': 'use a from "./a"\nshare fun b() -> Int\n  give a()' });
rejects('unshared names', 'use a from "./a"\nsay a()', 'M104', { 'a.mdr': 'fun a() -> Int\n  give 1' });
for (const [n, s, c] of [['waiting for a plain value', 'say wait 5', 'M145'], ['starting a value', 'a := start 5', 'M144'], ['using a running task', 'fun f() -> Int\n  give 1\na := start f()\nsay a + 1', 'M177'], ['a failure nobody sees', 'start fetch("http://x")', 'M143'], ['waiting for a failing task without care', 'a := start fetch("http://x")\nb := wait a', 'M162'], ['fetch without care', 'say fetch("http://x").body', 'M162'], ['a decision that waits', 'fact F\n  w: Text\ndecide d(f: F) -> a | b\n  affects f.w\n  a when (fetch(f.w) else e => Response(1, "", "")).status == 1\n    because "x"\n  b otherwise\n    because "y"\n  repair\n    when a or b becomes a or b\n      notify f.w, "z"', 'M212'], ['a missing package', 'use a from "geometry"', 'M107']]) rejects(n, s, c);
prints('tasks', 'fun slow(x: Int) -> Int\n  sleep(5)\n  give x * 2\na := start slow(2)\nb := start slow(3)\nsay (wait a) + (wait b)\nsay wait_all([1, 2, 3].map(x => start slow(x)))\nfun bad() -> Int!\n  fail "no"\nc := start bad()\nsay wait c else e => e.length()\nsay wait a', ['10', '[2, 4, 6]', '2', '4']);
prints('loops', 'loop 3 times\n  say "a"\nn := 0\nloop while n < 2\n  n += 1\nsay n\nxs := []\nloop i from 1 to 3\n  xs = xs.add(i)\nsay xs\nbest := nothing\nloop x in xs\n  if best is nothing or x > best\n    best = x\nsay best', ['a', 'a', 'a', '2', '[1, 2, 3]', '3']);
test('one mistake does not cause a pile of others', () => assert.equal(build('a := foo\nsay a + 1\nsay a.b\nloop x in a\n  say x').errors.length, 1));

// ---- decide and repair ----
const D = (rules, repair, head = '') => `fact Case\n  person: Text\n  score: Int\n  fee: Money\n${head}\ndecide pass(c: Case) -> yes | no\n  affects c.person\n${rules}\n${repair}\n`;
const RULES = '  yes when c.score >= 50\n    because "score {c.score}"\n    pay c.fee to c.person\n  no otherwise\n    because "too low"';
const FULL = '  repair\n    when yes becomes no\n      recover old c.fee from c.person\n      notify c.person, "sorry"\n    when no becomes yes\n      pay c.fee to c.person\n      notify c.person, "good"\n    when yes changes\n      pay c.fee - old c.fee to c.person\n      notify c.person, "changed"';
const OK = D(RULES, FULL), NEW = 'a := Case("1", "Ann", 40, 10 USD)\n';
prints('repair in both directions', OK + NEW + 'say pass(a)\ncorrect a.score to 60 because "typo"\nsay pass(a)\nsay balance("Ann", "USD")\ncorrect a.score to 30 because "again"\nsay pass(a)\nsay balance("Ann", "USD")', ['no', 'yes', '10 USD', 'no', '0 USD']);
prints('amount changes are repaired', OK + 'a := Case("1", "Ann", 60, 10 USD)\nsay pass(a)\ncorrect a.fee to 25 USD because "x"\nsay balance("Ann", "USD")\ncorrect a.fee to 5 USD because "y"\nsay balance("Ann", "USD")\nsay history().length()', ['yes', '25 USD', '5 USD', '8']);
prints('unrelated or equal corrections change nothing', OK + NEW + 'b := Case("2", "Bob", 70, 1 USD)\nsay pass(a)\nsay pass(b)\ncorrect a.score to 40 because "same"\ncorrect a.fee to 99 USD because "not read by the no rule"\nsay notices("Ann").length() + notices("Bob").length()', ['no', 'yes', '0']);
prints('a correction needs a reason', OK + NEW + 'correct a.score to 60 because " "', ['! A correction must say why']);
prints('facts cannot be silently replaced', OK + NEW + 'b := Case("1", "Ann", 41, 10 USD)', ['! Case "1" is already recorded with different values']);
const CHAIN = OK + 'decide prize(c: Case) -> gold | none\n  affects c.person\n  gold when pass(c) is yes and c.score > 80\n    because "great"\n  none otherwise\n    because "not enough"\n  repair\n    when gold becomes none\n      notify c.person, "prize taken back"\n    when none becomes gold\n      notify c.person, "prize given"\n';
prints('a repair reaches decisions built on other decisions', CHAIN + 'a := Case("1", "Ann", 90, 10 USD)\nsay prize(a)\ncorrect a.score to 10 because "typo"\nsay prize(a)\nsay pass(a)\nsay notices("Ann")', ['gold', 'none', 'no', '["sorry", "prize taken back"]']);
prints('an earlier repair that used a corrected fact is flagged', 'fact A\n  who: Text\n  ok: Bool\n  bonus: Money\ndecide d(a: A) -> yes | no\n  affects a.who\n  yes when a.ok\n    because "ok"\n  no otherwise\n    because "not ok"\n  repair\n    when yes becomes no\n      notify a.who, "no"\n    when no becomes yes\n      pay a.bonus to a.who\n      notify a.who, "yes"\na := A("1", "Ann", false, 5 USD)\nsay d(a)\ncorrect a.ok to true because "x"\ncorrect a.bonus to 7 USD because "y"\nsay reviews().length()', ['no', '1']);
test('a failed correction leaves no trace', () => {
  const src = 'fact A\n  who: Text\n  n: Int\ndecide d(a: A) -> yes | no\n  affects a.who\n  yes when 10 // a.n > 2\n    because "ok"\n  no otherwise\n    because "not ok"\n  repair\n    when yes becomes no\n      notify a.who, "no"\n    when no becomes yes\n      notify a.who, "yes"\na := A("1", "Ann", 1)\nsay d(a)\ncorrect a.n to 0 because "x"';
  const b = build(src), saved = []; let rt; assert.throws(() => run(b, { say() {}, today: () => '2026-12-24', append: e => saved.push(...e) }), /divide by zero/); assert.deepEqual(saved.map(e => e.type), ['fact', 'decision']);
});
test('a ledger continues in the next run, and changed rules can be rechecked', () => {
  const saved = [], host = { say() {}, today: () => '2026-12-24', append: e => saved.push(...e) };
  run(build(OK + NEW + 'd := pass(a)'), host); const lines = [];
  run(build(OK.replace('>= 50', '>= 35') + NEW + 'say pass(a)\nsay recheck("The pass mark was wrong")\nsay pass(a)\nsay balance("Ann", "USD")'), { ...host, say: s => lines.push(s) }, { ledger: [...saved] });
  assert.deepEqual(lines, ['no', '1', 'yes', '10 USD']);
  const bad = structuredClone(saved); bad[0].fields.score = 99; assert.throws(() => createRuntime().load(bad), /entry 1/); assert.throws(() => createRuntime().load(saved.slice(1)), /entry 1/); createRuntime().load(saved);
});
prints('instructions can be finished', OK + 'a := Case("1", "Ann", 60, 10 USD)\nsay pass(a)\ni := instructions()\nsay i.length()\nmark_done(i[0].id)\nsay instructions().length()', ['yes', '1', '0']);
const NOREPAIR = f => FULL.replace(f, '');
rejects('no repair at all', D(RULES, ''), 'M211'); rejects('one missing direction', D(RULES, FULL.replace(/    when no becomes yes\n.*\n.*\n/, '')), 'M211'); rejects('no "changes" case for money', D(RULES, FULL.replace(/\n    when yes changes[^]*/, '')), 'M211');
rejects('someone is never told', D(RULES, NOREPAIR('\n      notify c.person, "sorry"')), 'M210'); rejects('forgetting to pay', D(RULES, NOREPAIR('\n      pay c.fee to c.person\n      notify c.person, "good"').replace('when no becomes yes', 'when no becomes yes\n      notify c.person, "good"')), 'M208'); rejects('forgetting to recover', D(RULES, NOREPAIR('\n      recover old c.fee from c.person')), 'M209');
rejects('no reason', D(RULES.replace('\n    because "too low"', '\n    notify c.person, "x"'), FULL), 'M204'); rejects('no otherwise', D(RULES.replace('no otherwise', 'no when c.score < 50'), FULL), 'M205'); rejects('nobody affected', OK.replace('  affects c.person\n', ''), 'M201'); rejects('unknown outcome', D(RULES.replace('  no otherwise', '  nope otherwise'), FULL), 'M203');
rejects('a decision that uses today()', D(RULES.replace('c.score >= 50', 'today() > 2026-01-01'), FULL), 'M212'); rejects('a decision that uses a changing var', 'limit := 50\nlimit = 60\n' + D(RULES.replace('>= 50', '>= limit'), FULL), 'M212'); rejects('hidden impurity', 'fun f() -> Int\n  give g()\nfun g() -> Int\n  give clock()\n' + D(RULES.replace('>= 50', '>= f()'), FULL), 'M212');
rejects('impurity inside a small function', D(RULES.replace('c.score >= 50', '[1].any(x => random() > 0.5)'), FULL), 'M212'); rejects('decisions in a circle', 'fact F\n  w: Text\n' + ['a b', 'b a'].map(s => { const [x, y] = s.split(' '); return `decide ${x}(f: F) -> yes | no\n  affects f.w\n  yes when ${y}(f) is yes\n    because "x"\n  no otherwise\n    because "y"\n  repair\n    when yes or no becomes yes or no\n      notify f.w, "z"\n`; }).join(''), 'M213');
rejects('old outside a repair', OK + NEW + 'say old a.score', 'M171'); rejects('changing a fact in place', OK + NEW + 'a.score = 5', 'M020');
test('questions about edges', () => assert.match(build(OK).questions[0].text, /exactly 50.*true/));
for (const f of readdirSync(new URL('../examples', import.meta.url))) test('example ' + f, () => { const p = new URL('../examples/' + f, import.meta.url), b = compile(f, x => { try { return readFileSync(new URL('../examples/' + x, import.meta.url), 'utf8'); } catch { return null; } }); assert.deepEqual(b.errors, []); for (const t of runTests(b, { today: () => '2026-12-24' })) assert.ok(t.ok, t.error); });
test('random text never crashes the checker', () => { // fuzz: any input gives either a program or clear mistakes
  const base = readFileSync(new URL('../examples/insurance.mdr', import.meta.url), 'utf8') + readFileSync(new URL('../examples/tour.mdr', import.meta.url), 'utf8').replace(/^let|^say/gm, x => x); let seed = 7; const rnd = n => (seed = (seed * 48271) % 2147483647) % n; const bits = base.split(/(\s+|\W)/);
  for (let i = 0; i < (+process.env.FUZZ || 3000); i++) { const b = [...bits]; for (let j = 0; j < 1 + rnd(4); j++) { const at = rnd(b.length), k = rnd(3); if (k === 0) b.splice(at, 1 + rnd(3)); else if (k === 1) b[at] = bits[rnd(bits.length)]; else b.splice(at, 0, bits[rnd(bits.length)]); } const s = b.join(''); let r; try { r = build(s); } catch (e) { assert.fail(`${e.stack}\n---\n${s.slice(0, 0)}`); } if (r.program) (0, eval)(emitJs(r.program)); }
});
