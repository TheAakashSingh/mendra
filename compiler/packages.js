// The package manager. Packages are git repositories; there is no central server to trust or to go down.
// mendra.pkg lists what a project needs, and mendra.lock pins the exact content of everything installed.
const bad = m => { throw new Error(m); };
export const parsePkg = (text, file) => {
  const p = { name: '', version: '0.1.0', link: [], needs: new Map() }; let inNeeds = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.replace(/(^|\s)#.*$/, '').trimEnd(); if (!l.trim()) return; const m = /^(\s*)([\w-]+):\s*(.*)$/.exec(l); if (!m) bad(`${file}, line ${i + 1}: I expected "name: value"`);
    if (m[1]) { if (!inNeeds) bad(`${file}, line ${i + 1}: this line is indented, but it is not under "needs:"`); const [url, version] = m[3].split(/\s+/); if (!url) bad(`${file}, line ${i + 1}: ${m[2]} has no address`); p.needs.set(checkName(m[2]), { url, version: version ?? null }); return; }
    inNeeds = false; if (m[2] === 'needs') inNeeds = true; else if (m[2] === 'link') p.link = m[3].split(/[\s,]+/).filter(Boolean); else if (m[2] === 'name' || m[2] === 'version') p[m[2]] = m[3].trim(); else bad(`${file}, line ${i + 1}: I don't know "${m[2]}"`);
  });
  for (const l of p.link) if (!/^[\w.+-]+$/.test(l) || l[0] === '-') bad(`${file}: "${l}" is not a library name`); return p;
};
const showPkg = p => `name: ${p.name}\nversion: ${p.version}\n${p.link.length ? `link: ${p.link.join(', ')}\n` : ''}needs:\n${[...p.needs].map(([n, d]) => `  ${n}: ${d.url}${d.version ? ' ' + d.version : ''}\n`).join('')}`;
const checkName = n => /^[a-z][a-z0-9_-]*$/.test(n) ? n : bad(`"${n}" cannot be a package name. Use small letters, digits, - and _.`);
const isLocal = u => /^\.\.?\//.test(u) || u.startsWith('/');
export const address = u => { if (isLocal(u)) return u; if (/^(https|ssh|file):\/\/[^\s-][^\s]*$/.test(u) || /^git@[\w.-]+:[\w./~-]+$/.test(u)) return u; if (/^[a-z0-9][\w-]*(\.[\w-]+)+\/[\w./~-]+$/i.test(u) && !u.includes('..')) return 'https://' + u; return bad(`"${u}" is not an address. Use something like github.com/name/package or ../folder.`); };
const ver = s => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(s ?? ''); return m && [+m[1], +m[2], +m[3]]; };
const less = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
const fits = (a, b) => a[0] === b[0] && (a[0] > 0 || a[1] === b[1]); // 1.2 and 1.5 fit together; 0.2 and 0.3 do not
const join = (a, b) => { const o = []; for (const s of (b.startsWith('/') ? b : a + '/' + b).split('/')) { if (s === '..' && o.length && o.at(-1) !== '..' && o.at(-1) !== '') o.pop(); else if (s !== '.' && (s !== '' || !o.length)) o.push(s); } return o.join('/') || '.'; };

export class Packages {
  constructor(host, root) { this.h = host; this.root = root; this.dir = root + '/.mendra/packages'; this.cached = new Map(); }
  static find(host, file) { let d = file.includes('/') ? file.replace(/\/[^/]*$/, '') : '.'; d = host.realpath(d || '/') ?? d; for (;;) { if (host.exists(d + '/mendra.pkg')) return new Packages(host, d); if (d === '/' || !d.includes('/')) return null; d = d.replace(/\/[^/]*$/, '') || '/'; } }
  pkg(dir) { const f = dir + '/mendra.pkg'; if (this.cached.has(f)) return this.cached.get(f); const t = this.h.read(f), p = t === null ? null : parsePkg(t, f); this.cached.set(f, p); return p; }
  save(p) { this.h.write(this.root + '/mendra.pkg', showPkg(p)); this.cached.clear(); }
  lock() { const m = new Map(); for (const l of (this.h.read(this.root + '/mendra.lock') ?? '').split('\n')) { const x = l.split(' '); if (l && l[0] !== '#') { if (x.length !== 5) bad('mendra.lock is damaged. Delete it and run "mendra install".'); m.set(checkName(x[0]), { url: x[1], version: x[2], commit: x[3], hash: x[4] }); } } return m; }
  git(args, cwd) { const r = this.h.exec(['git', '-c', 'core.symlinks=false', '-c', 'protocol.ext.allow=never', ...args], cwd ?? null); if (r.code === 127) bad('Packages need git, and it is not installed.'); return r; }

  /** The folder a package is in, as seen by the file that asks for it. */
  where(name, from) {
    const file = this.h.realpath(from) ?? from; let owner = this.root; let d = file; while ((d = d.replace(/\/[^/]*$/, '')) && d.length >= 1) { if (this.h.exists(d + '/mendra.pkg')) { owner = d; break; } if (!d.includes('/')) break; }
    const p = this.pkg(owner); if (p?.name === name) return owner; const need = p?.needs.get(name); if (!need) return null; const dir = isLocal(need.url) ? join(owner, need.url) : this.dir + '/' + name; return this.h.exists(dir) ? dir : null;
  }
  links() { const out = new Set(), seen = new Set(); const go = dir => { if (seen.has(dir)) return; seen.add(dir); const p = this.pkg(dir); if (!p) return; p.link.forEach(l => out.add(l)); for (const [n, d] of p.needs) go(isLocal(d.url) ? join(dir, d.url) : this.dir + '/' + n); }; go(this.root); return [...out]; }

  tags(url) { // every released version, newest first
    const r = this.git(['ls-remote', '--tags', '--', url]); if (r.code) bad(`Cannot reach ${url}\n${r.err.trim().split('\n').slice(-2).join('\n')}`); const m = new Map();
    for (const l of r.out.split('\n')) { const x = /^([0-9a-f]{40,64})\trefs\/tags\/(v?\d+\.\d+\.\d+)(\^\{\})?$/.exec(l); if (x && (x[3] || !m.has(x[2]))) m.set(x[2], x[1]); } return [...m].map(([tag, commit]) => ({ tag, commit, v: ver(tag) })).sort((a, b) => less(a.v, b.v) ? 1 : -1);
  }
  pick(name, url, want) { const t = this.tags(url); if (!t.length) bad(`${name} has no released version. Its author needs a git tag like v1.0.0.`); if (!want) return t[0]; const w = ver(want) ?? bad(`"${want}" is not a version. Use three numbers, like 1.2.0.`); return t.find(x => !less(x.v, w) && !less(w, x.v)) ?? bad(`${name} has no version ${want}. The newest is ${t[0].v.join('.')}.`); }
  hash(dir) { // one fingerprint for every file name and every byte
    const out = []; const go = (d, rel) => { for (const f of this.h.list(d).sort()) { if (f === '.git') continue; const p = d + '/' + f, r = rel + f, k = this.h.kind(p); if (k === 'dir') go(p, r + '/'); else if (k === 'file') out.push(`${r}\0${this.h.sha256file(p)}`); else bad(`${r} is a link, and packages may only hold files`); } }; go(dir, ''); return this.h.sha256(out.join('\n'));
  }
  fetch(name, url, tag, commit) { // downloads into the shared cache
    const cache = this.h.home() + '/.mendra/cache', dir = `${cache}/${name}-${this.h.sha256(url + ' ' + commit).slice(0, 24)}`; if (this.h.exists(dir)) return dir; this.h.mkdir(cache); const tmp = `${cache}/tmp-${this.h.pid()}-${name}`; this.h.remove(tmp);
    const r = this.git(['clone', '-q', '--depth', '1', '--branch', tag, '--', url, tmp]); if (r.code) { this.h.remove(tmp); bad(`Cannot download ${name}: ${r.err.trim().split('\n').at(-1)}`); }
    const got = this.git(['rev-parse', 'HEAD'], tmp).out.trim(); if (got !== commit) { this.h.remove(tmp); bad(`${name} ${tag} is not the version that was expected. Its tag was moved from ${commit.slice(0, 10)} to ${got.slice(0, 10)}.`); }
    this.h.remove(tmp + '/.git'); this.hash(tmp); this.h.rename(tmp, dir); return dir;
  }
  /** Works out every package that is needed, then puts exactly those in place. */
  install({ fresh = null } = {}) { // fresh: null keeps the lock, a Set of names (or true) looks for newer versions
    const old = this.lock(), pick = new Map(), log = []; const rootPkg = this.pkg(this.root) ?? bad('There is no mendra.pkg here');
    for (let again = true; again;) { // go round until nobody asks for something newer
      again = false; const queue = [[this.root, rootPkg, 'this project']], seen = new Set();
      while (queue.length) {
        const [dir, p, who] = queue.shift(); for (const [name, need] of p.needs) {
          if (isLocal(need.url)) { if (dir !== this.root && !join(dir, need.url).startsWith(this.root) && dir.startsWith(this.dir)) bad(`${who} needs ${name} from a folder, which only works on its author's computer`); const d = join(dir, need.url), q = this.pkg(d) ?? bad(`${name}: there is no package in ${d}`); if (!seen.has(d)) { seen.add(d); queue.push([d, q, name]); } continue; }
          const url = address(need.url), cur = pick.get(name); if (cur && cur.url !== url) bad(`Two different packages are both called ${name}:\n  ${cur.url}\n  ${url}`);
          const w = need.version && (ver(need.version) ?? bad(`${who} needs ${name} ${need.version}, which is not a version`)); if (cur && w && !fits(cur.v, w)) bad(`${who} needs ${name} ${need.version}, but ${cur.who} needs ${cur.v.join('.')}. These versions do not fit together.`);
          if (!cur || (w && less(cur.v, w))) {
            const l = old.get(name), keep = l && l.url === url && !(fresh === true || fresh?.has(name)) && (!w || !less(ver(l.version), w)) && (!w || fits(ver(l.version), w)); let x;
            if (keep) x = { tag: null, commit: l.commit, v: ver(l.version), lock: l }; else x = this.pick(name, url, need.version); if (cur) again = true; pick.set(name, { ...x, url, who, dir: null });
          }
          const c = pick.get(name); if (!c.dir) { c.dir = this.place(name, c); } if (!seen.has(name)) { seen.add(name); queue.push([c.dir, this.pkg(c.dir) ?? { needs: new Map() }, name]); }
        }
      }
    }
    this.h.mkdir(this.dir); for (const f of this.h.list(this.dir)) if (!pick.has(f)) { this.h.remove(this.dir + '/' + f); log.push(`Removed ${f}`); }
    for (const [name, c] of [...pick].sort()) { const to = this.dir + '/' + name, now = this.h.exists(to) ? this.hash(to) : null; if (now !== c.hash) { this.h.remove(to + '.new'); this.h.copy(c.dir, to + '.new'); this.h.remove(to); this.h.rename(to + '.new', to); log.push(`Installed ${name} ${c.v.join('.')}`); } }
    this.h.write(this.root + '/mendra.lock', '# Made by Mendra. Keep this file with your code, so everyone gets the same packages.\n' + [...pick].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([n, c]) => `${n} ${c.url} ${c.v.join('.')} ${c.commit} ${c.hash}\n`).join('')); this.cached.clear(); return log;
  }
  place(name, c) {
    const here = this.dir + '/' + name; if (c.lock && this.h.exists(here) && this.hash(here) === c.lock.hash) { c.hash = c.lock.hash; return here; }
    let tag = c.tag; if (!tag) { const cached = `${this.h.home()}/.mendra/cache/${name}-${this.h.sha256(c.url + ' ' + c.commit).slice(0, 24)}`; if (!this.h.exists(cached)) { const t = this.tags(c.url).find(t => !less(t.v, c.v) && !less(c.v, t.v)) ?? bad(`${name} ${c.v.join('.')} is no longer published`); if (t.commit !== c.commit) bad(`${name} ${c.v.join('.')} was changed after you installed it.\nIt was ${c.commit.slice(0, 10)} and is now ${t.commit.slice(0, 10)}. Nothing was installed.\nIf you trust the change, run "mendra update ${name}".`); tag = t.tag; } }
    const dir = this.fetch(name, c.url, tag, c.commit); c.hash = this.hash(dir); if (c.lock && c.lock.hash !== c.hash) bad(`The files of ${name} ${c.v.join('.')} do not match mendra.lock. Nothing was installed.`); return dir;
  }
  add(addr, version) {
    const p = this.pkg(this.root), before = new Map(p.needs); let url = address(addr), name = checkName(addr.replace(/\/+$/, '').split('/').at(-1).replace(/\.git$/, '').toLowerCase());
    if (isLocal(url)) { if (version) bad('A folder has no versions'); const q = this.pkg(join(this.root, url)) ?? bad(`There is no package in ${url}. It needs a mendra.pkg file.`); name = checkName(q.name || name); p.needs.set(name, { url, version: null }); }
    else { const x = this.pick(name, url, version); const q = this.pkg(this.fetch(name, url, x.tag, x.commit)); if (q?.name) name = checkName(q.name); p.needs.set(name, { url: addr, version: x.v.join('.') }); }
    const was = this.h.read(this.root + '/mendra.pkg'); this.save(p); try { const log = this.install({ fresh: new Set(before.has(name) ? [name] : []) }); return { name, log, native: this.native(name) }; } catch (e) { this.h.write(this.root + '/mendra.pkg', was); throw e; }
  }
  native(name) { const need = this.pkg(this.root).needs.get(name), dir = isLocal(need.url) ? join(this.root, need.url) : this.dir + '/' + name, out = []; const go = d => { for (const f of this.h.list(d)) { const p = d + '/' + f; if (f[0] === '.') continue; if (this.h.kind(p) === 'dir') go(p); else if (f.endsWith('.mdr')) for (const m of (this.h.read(p) ?? '').matchAll(/^\s*(?:share\s+)?(?:pure\s+)?extern\s+fun\s+(\w+)/gmu)) out.push(m[1]); } }; go(dir); return out; }
  removeNeed(name) { const p = this.pkg(this.root); if (!p.needs.delete(name)) bad(`This project does not use ${name}`); this.save(p); return this.install(); }
  update(name) { const p = this.pkg(this.root), names = name ? [name] : [...p.needs.keys()], log = []; for (const n of names) { const d = p.needs.get(n) ?? bad(`This project does not use ${n}`); if (isLocal(d.url)) continue; const t = this.tags(address(d.url)), cur = ver(d.version), best = t.find(x => !cur || fits(x.v, cur)); if (best && (!cur || less(cur, best.v))) { log.push(`${n}: ${d.version ?? 'any'} becomes ${best.v.join('.')}`); d.version = best.v.join('.'); } if (t[0] && cur && !fits(t[0].v, cur)) log.push(`${n}: ${t[0].v.join('.')} also exists, but it may break your code. To take it: mendra add ${d.url} ${t[0].v.join('.')}`); } this.save(p); return [...log, ...this.install({ fresh: new Set(names) })]; }
}
export const newPkg = name => showPkg({ name, version: '0.1.0', link: [], needs: new Map() });
