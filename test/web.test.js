// The web server, uploads, live connections, workers and the other databases, tested from the outside as a visitor would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import net from 'node:net';
import https from 'node:https';
import { randomBytes, createHmac } from 'node:crypto';
const MENDRA = process.env.MENDRA ?? new URL('../build/mendra', import.meta.url).pathname, dir = mkdtempSync(tmpdir() + '/mendra-web-'), file = f => `${dir}/${f}`;
const APP = String.raw`people: List<Socket> := []

fun chat(me: Socket, request: Request)
  people = people.add(me)
  loop
    message := me.receive()
    if message is nothing
      stop
    loop p in people
      p.send("{request.param("room")}: {message}")
  people = people.keep(p => p != me)

fun echo(me: Socket, request: Request)
  loop
    b := me.receive_bytes()
    if b is nothing
      stop
    me.send_bytes(b)

fun upload(request: Request) -> Response!
  form := parse_upload(request) else why => Form({"error": why}, [])
  if form.fields.has("error")
    give json_response(form.fields, 400)
  give json_response(json {"fields": form.fields, "files": form.files.map(f => "{f.field}|{f.name}|{f.kind}|{f.content.sha256()}")})

fun slow(request: Request) -> Response
  sleep(700)
  give Response(200, "done", "text/plain")

fun broken(request: Request) -> Response!
  fail "a secret detail"

fun worker(request: Request) -> Response!
  give Response(200, (try run_command("sh", ["-c", "echo $PPID"])).output, "text/plain")

app := router()
  .files("/", "public")
  .get("/hi/:name", r => Response(200, "hi {r.param("name")}", "text/plain"))
  .get("/pdf", r => bytes_response(to_bytes("%PDF"), "application/pdf"))
  .get("/slow", slow)
  .get("/worker", worker)
  .get("/broken", broken)
  .post("/upload", upload)
  .socket("/chat/:room", chat)
  .socket("/echo", echo)
  .cors(["https://friend.example"])
a := args()
app.listen(int(a[0]) else 0, certificate: a[1], key: a[2], workers: int(a[3]) else 1, limit: 2_000_000)
`;
writeFileSync(file('app.mdr'), APP); mkdirSync(file('public/sub'), { recursive: true }); writeFileSync(file('public/index.html'), '<h1>home</h1>'); const picture = randomBytes(200000); writeFileSync(file('public/pic.png'), picture); writeFileSync(file('secret.txt'), 'secret'); writeFileSync(file('public/.env'), 'secret'); symlinkSync('../secret.txt', file('public/link.txt'));
let port = 18000 + Math.floor(Math.random() * 20000);
const serve = async (cert = '', key = '', workers = '1') => {
  const p = ++port, c = spawn(MENDRA, ['run', 'app.mdr', String(p), cert, key, workers], { cwd: dir }); let log = ''; c.stderr.on('data', d => log += d); for (let i = 0; !log.includes('Listening') && i < 600; i++) { if (c.exitCode !== null) throw new Error(log); await new Promise(r => setTimeout(r, 50)); }
  return { url: `http://localhost:${p}`, port: p, log: () => log, kill: s => c.kill(s), done: new Promise(r => c.on('exit', r)) };
};
const raw = (p, text) => new Promise((ok, no) => { const s = net.connect(p, 'localhost', () => s.write(text)); let d = Buffer.alloc(0); s.on('data', x => { d = Buffer.concat([d, x]); }); s.on('close', () => ok(d)); s.on('error', () => ok(d)); s.setTimeout(8000, () => { s.destroy(); no(new Error('no answer: ' + d)); }); });
const live = (s, path) => new Promise((ok, no) => { const w = new WebSocket(s.url.replace('http', 'ws') + path); w.binaryType = 'arraybuffer'; const q = [], wait = []; w.onmessage = e => wait.length ? wait.shift()(e.data) : q.push(e.data); w.next = () => q.length ? q.shift() : new Promise(r => wait.push(r)); w.gone = new Promise(r => { w.onclose = e => r(e.code); }); w.onopen = () => ok(w); w.onerror = no; });

test('the web, from the outside', async t => {
  const s = await serve();
  await t.test('files, and nothing outside their folder', async () => {
    const r = await fetch(s.url + '/'); assert.equal(await r.text(), '<h1>home</h1>'); const pic = await fetch(s.url + '/pic.png'); assert.equal(pic.headers.get('content-type'), 'image/png'); assert.ok(Buffer.from(await pic.arrayBuffer()).equals(picture));
    assert.equal((await fetch(s.url + '/pic.png', { headers: { 'if-none-match': pic.headers.get('etag') } })).status, 304); const part = await fetch(s.url + '/pic.png', { headers: { range: 'bytes=10-19' } }); assert.equal(part.status, 206); assert.ok(Buffer.from(await part.arrayBuffer()).equals(picture.subarray(10, 20)));
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/sub/..%2f..%2fsecret.txt', '/..%5csecret.txt', '/.env', '/link.txt', '/pic.png%00.html', '/none']) assert.match(String(await raw(s.port, `GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)), /^HTTP\/1.1 404/, p);
  });
  await t.test('routes, in any order', async () => { assert.equal(await (await fetch(s.url + '/hi/Asha%20R')).text(), 'hi Asha R'); assert.equal((await fetch(s.url + '/hi/a', { method: 'DELETE' })).status, 405); const b = await fetch(s.url + '/broken'); assert.equal(b.status, 500); assert.ok(!(await b.text()).includes('secret')); assert.match(s.log(), /a secret detail/); const f = await fetch(s.url + '/hi/a', { headers: { origin: 'https://friend.example' } }); assert.equal(f.headers.get('access-control-allow-origin'), 'https://friend.example'); assert.equal((await fetch(s.url + '/hi/a', { headers: { origin: 'https://other.example' } })).headers.get('access-control-allow-origin'), null); });
  await t.test('uploads', async () => {
    const f = new FormData(); f.append('name', 'Asha 👍'); f.append('pic', new Blob([picture], { type: 'image/png' }), '../../x.png'); const r = await (await fetch(s.url + '/upload', { method: 'POST', body: f })).json(); assert.equal(r.fields.name, 'Asha 👍'); assert.match(r.files[0], /^pic\|x\.png\|image\/png\|[0-9a-f]{64}$/);
    const g = new FormData(); g.append('big', new Blob([randomBytes(2100000)])); assert.equal((await fetch(s.url + '/upload', { method: 'POST', body: g }).catch(() => ({ status: 413 }))).status, 413); assert.equal((await fetch(s.url + '/upload', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nhi' })).status, 400);
  });
  await t.test('live chat', async () => {
    const a = await live(s, '/chat/one'), b = await live(s, '/chat/one'); await new Promise(r => setTimeout(r, 100)); a.send('hi 👍'); assert.equal(await a.next(), 'one: hi 👍'); assert.equal(await b.next(), 'one: hi 👍'); a.close(); b.close(); assert.equal(await a.gone, 1000); const e = await live(s, '/echo'); for (const n of [0, 1, 125, 126, 65535, 65536, 1000000]) { const d = randomBytes(n); e.send(d); assert.ok(Buffer.from(await e.next()).equals(d), String(n)); } e.close(); await e.gone;
    const hello = o => `GET /chat/x HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n${o}\r\n`; assert.match(String(await raw(s.port, hello('Origin: https://evil.example\r\nConnection: close\r\n'))), /^HTTP\/1.1 403/);
    const bad = async (...b) => { const d = await raw(s.port, Buffer.concat([Buffer.from(hello('')), Buffer.from(b)])), i = d.indexOf('\r\n\r\n') + 4; assert.equal(d[i], 0x88); return d.readUInt16BE(i + 2); }; const m = [0, 0, 0, 0];
    assert.equal(await bad(0x81, 1, 97), 1002); assert.equal(await bad(0xc1, 0x81, ...m, 97), 1002); assert.equal(await bad(0x81, 0x82, ...m, 255, 254), 1007); assert.equal(await bad(0x80, 0x80, ...m), 1002); assert.equal(await bad(0x82, 0x81, ...m, 97), 1003); assert.equal(await bad(0x81, 255, 255, 255, 255, 255, 255, 255, 255, 255, ...m), 1009); assert.equal(await bad(0x88, 0x81, ...m, 97), 1002);
  });
  await t.test('stopping lets visitors finish', async () => { const r = fetch(s.url + '/slow'); await new Promise(x => setTimeout(x, 200)); s.kill('SIGTERM'); assert.equal(await (await r).text(), 'done'); assert.equal(await s.done, 0); });
});
test('secure connections', async t => {
  if (spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', file('k.pem'), '-out', file('c.pem')]).status) return t.skip('openssl is not installed'); const s = await serve('c.pem', 'k.pem');
  for (const v of ['TLSv1.2', 'TLSv1.3']) assert.equal(await new Promise((ok, no) => https.get({ host: 'localhost', port: s.port, path: '/hi/you', ca: readFileSync(file('c.pem')), minVersion: v, maxVersion: v, agent: false }, r => { let d = ''; r.on('data', x => d += x); r.on('end', () => ok(d + r.socket.getProtocol())); }).on('error', no)), 'hi you' + v); s.kill('SIGTERM'); await s.done;
});
test('several workers', async () => {
  const s = await serve('', '', '3'), ask = async () => (await fetch(s.url + '/worker', { headers: { connection: 'close' } })).text(), all = new Set(); for (let i = 0; i < 20 && all.size < 2; i++) for (const x of await Promise.all(Array.from({ length: 20 }, ask))) all.add(x.trim()); assert.ok(all.size >= 2, 'only ' + all.size); process.kill(+[...all][0], 'SIGKILL'); await new Promise(r => setTimeout(r, 300)); for (let i = 0; i < 10; i++) assert.ok(await ask()); s.kill('SIGTERM'); await s.done; for (const p of all) assert.throws(() => process.kill(+p, 0));
});
const program = (src, env = {}) => { const f = file(`p${++port}.mdr`); writeFileSync(f, src); const r = spawnSync(MENDRA, ['run', f], { encoding: 'utf8', cwd: dir, env: { ...process.env, ...env } }); return r.stdout.split('\n').slice(0, -1).concat(r.stderr ? ['! ' + r.stderr.split('\n')[0]] : []); };
test('tokens that other tools understand', () => {
  const key = 'k'.repeat(32), b = x => Buffer.from(JSON.stringify(x)).toString('base64url'), make = (h, c, k = key) => { const m = b(h) + '.' + b(c); return m + '.' + createHmac('sha256', k).update(m).digest('base64url'); }, now = Math.floor(Date.now() / 1000), H = { alg: 'HS256', typ: 'JWT' }, c = { name: 'Asha', exp: now + 60 };
  const read = t => program(`type U\n  name: Text\nsay (read_jwt(U, "${t}", "${key}") else e => U("! " + e)).name`)[0]; assert.equal(read(make(H, c)), 'Asha'); assert.match(read(make(H, c, 'x'.repeat(32))), /not signed with our key/); assert.match(read(make({ alg: 'none' }, c)), /another way/); assert.match(read(make({ alg: 'HS512' }, c)), /another way/); assert.match(read(make(H, { ...c, exp: now - 1 })), /too old/); assert.match(read(make(H, { name: 'A' })), /never ends/); assert.match(read(make(H, { ...c, nbf: now + 50 })), /not valid yet/); assert.match(read('a.b'), /not a valid token/);
  const [t] = program(`type U\n  name: Text\nsay make_jwt(U("Asha"), "${key}", 5)`), [h, p, s] = t.split('.'); assert.equal(s, createHmac('sha256', key).update(h + '.' + p).digest('base64url')); assert.deepEqual(Object.keys(JSON.parse(Buffer.from(p, 'base64url'))), ['name', 'iat', 'exp']);
});
test('work on several cores', () => { const src = 'type H\n  n: Int\n  day: Date\n  cost: Money\n  tags: Map<Text, List<Int>>\n  b: Bytes\nsay parallel([3, 1, 2], n => H(n, 2026-12-24 + n, 1.25 USD * n, {"é": [n]}, to_bytes("x")))\nnone: List<Int> := []\nsay parallel(none, x => x)\nsay parallel(range(1, 300), x => "{x}".repeat(9000)).fold(0, (n, x) => n + x.length())\nsay parallel([1, 0], x => 10 // x)', want = ['[H(n: 3, day: 2026-12-27, cost: 3.75 USD, tags: {"é": [3]}, b: <1 bytes>), H(n: 1, day: 2026-12-25, cost: 1.25 USD, tags: {"é": [1]}, b: <1 bytes>), H(n: 2, day: 2026-12-26, cost: 2.50 USD, tags: {"é": [2]}, b: <1 bytes>)]', '[]', '7128000', '! Cannot divide by zero']; for (const c of ['1', '2', '7']) assert.deepEqual(program(src, { MENDRA_CORES: c }), want); });
const R = process.env.MENDRA_TEST_REDIS, G = process.env.MENDRA_TEST_MONGO;
test('Redis', { skip: !R }, () => assert.deepEqual(program(String.raw`db := try connect_redis("${R}")
try db.set("mt:a", "héllo\r\n$5")
say (try db.get("mt:a")) else "?"
say try db.delete("mt:a")
say try db.get("mt:a")
say try db.add("mt:n", 41)
say try db.add("mt:n")
try db.delete("mt:n")
fun later(db: Redis) -> Int!
  sleep(50)
  give try db.push("mt:q", "job")
j := start later(db)
say try db.pop("mt:q", seconds: 5)
say try wait j
say try db.command(["LRANGE", "mt:q", "0", "-1"])
fun hear(db: Redis)
  db.subscribe("mt:news", m => heard(m)) else e => warn(e)
fun heard(m: Text)
  say "heard {m}"
  exit(0)
start hear(db)
loop 100 times
  sleep(50)
  try db.publish("mt:news", "hi")`), ['héllo\r', '$5', 'true', 'nothing', '41', '42', 'job', '1', '[]', 'heard hi']));
test('MongoDB', { skip: !G }, () => assert.deepEqual(program(String.raw`type User
  _id: Text?
  name: Text
  age: Int?
fun note(e: Text) -> Int
  say "! " + e
  give 0
db := try connect_mongo("${G}")
try db.delete("mt_users", json {})
id := try db.insert("mt_users", User(nothing, "Asha", 30))
u := (try db.one(User, "mt_users", json {"_id": id})) else User("", "", 0)
say u == User(id, "Asha", 30)
try db.insert("mt_users", range(1, 2500).map(i => User(nothing, "u{i}", i)))
say try db.count("mt_users", json {"age": {"$gt": 2490}})
say (try db.find(User, "mt_users")).length()
say (try db.find(User, "mt_users", json {}, sort: json {"age": -1}, limit: 2)).map(x => x.name)
say try db.update("mt_users", json {"name": "Asha"}, json {"$set": {"since": {"$date": "2026-12-24"}}})
say try db.count("mt_users", json {"since": {"$gte": {"$date": "2026-12-24T00:00:00Z"}}})
say try db.count("mt_users", json {"name": "\{\"$gt\": \"\"\}"})
db.update("mt_users", json {}, json {"name": "x"}) else e => note(e)
say try db.delete("mt_users", json {})`), ['true', '10', '2501', '["u2500", "u2499"]', '1', '1', '0', '! Say what to change, like json {"$set": {"age": 5}}', '2501']));
