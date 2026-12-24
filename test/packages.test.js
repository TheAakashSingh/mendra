import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
const M = process.env.MENDRA ?? new URL('../build/mendra', import.meta.url).pathname, root = mkdtempSync(tmpdir() + '/mendra-pkg-'), env = { ...process.env, HOME: root + '/home', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }; mkdirSync(env.HOME);
const git = (d, ...a) => execFileSync('git', a, { cwd: `${root}/${d}`, env, stdio: 'pipe' }), put = (f, t) => writeFileSync(`${root}/${f}`, t);
const m = (...a) => { const r = spawnSync(M, a, { cwd: root + '/shop', env, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; }, ok = (...a) => { const r = m(...a); assert.equal(r.code, 0, r.text); return r.text; };
const release = (d, tag) => { git(d, 'add', '-A'); git(d, 'commit', '-qm', tag); git(d, 'tag', tag); };
for (const d of ['geometry', 'shapes']) { mkdirSync(`${root}/${d}`); git(d, 'init', '-q'); }
put('geometry/mendra.pkg', 'name: geometry\nversion: 1.0.0\nneeds:\n'); put('geometry/main.mdr', 'share fun square(x: Int) -> Int\n  give x * x\n'); release('geometry', 'v1.0.0'); appendFileSync(root + '/geometry/main.mdr', '\nshare fun cube(x: Int) -> Int\n  give x * x * x\n'); release('geometry', 'v1.1.0'); put('geometry/main.mdr', 'share fun other() -> Int\n  give 1\n'); release('geometry', 'v2.0.0');
put('shapes/mendra.pkg', `name: shapes\nversion: 0.3.0\nneeds:\n  geometry: file://${root}/geometry 1.1.0\n`); put('shapes/main.mdr', 'use cube from "geometry"\nshare fun box(x: Int) -> Int\n  give cube(x) + 1\n'); release('shapes', 'v0.3.0');
execFileSync(M, ['new', 'shop'], { cwd: root, env }); const url = d => `file://${root}/${d}`;
test('packages', async t => {
  await t.test('adds packages and what they need', () => { ok('add', url('geometry'), '1.0.0'); ok('add', url('shapes')); put('shop/main.mdr', 'use square, cube from "geometry"\nuse box from "shapes"\nsay square(3) + cube(2) + box(2)\n'); assert.equal(ok('run', 'main.mdr'), '26\n'); assert.match(ok('packages'), /geometry 1\.1\.0/); });
  await t.test('installs the same again on another computer', () => { const lock = readFileSync(root + '/shop/mendra.lock', 'utf8'); rmSync(root + '/shop/.mendra', { recursive: true }); rmSync(root + '/home/.mendra', { recursive: true }); assert.notEqual(m('run', 'main.mdr').code, 0); ok('install'); assert.equal(ok('run', 'main.mdr'), '26\n'); assert.equal(readFileSync(root + '/shop/mendra.lock', 'utf8'), lock); });
  await t.test('versions that do not fit change nothing', () => { const before = readFileSync(root + '/shop/mendra.pkg', 'utf8'), r = m('add', url('geometry'), '2.0.0'); assert.match(r.text, /do not fit together/); assert.equal(readFileSync(root + '/shop/mendra.pkg', 'utf8'), before); });
  await t.test('an edited package is put back', () => { appendFileSync(root + '/shop/.mendra/packages/geometry/main.mdr', '# changed'); assert.match(ok('install'), /Installed geometry/); assert.doesNotMatch(readFileSync(root + '/shop/.mendra/packages/geometry/main.mdr', 'utf8'), /changed/); });
  await t.test('a tag that was moved is refused', () => { git('geometry', 'checkout', '-q', 'v1.1.0'); appendFileSync(root + '/geometry/main.mdr', '# evil'); git('geometry', 'commit', '-qam', 'evil'); git('geometry', 'tag', '-f', 'v1.1.0'); rmSync(root + '/shop/.mendra', { recursive: true }); rmSync(root + '/home/.mendra', { recursive: true }); const r = m('install'); assert.match(r.text, /was changed after you installed it/); assert.equal(existsSync(root + '/shop/.mendra/packages/geometry'), false); });
  await t.test('strange addresses are refused', () => { for (const a of ['--upload-pack=x', 'ext::sh -c id', 'nope', 'https://-x', 'github.com/../x']) assert.match(m('add', a).text, /is not an address/, a); });
  rmSync(root, { recursive: true });
});
