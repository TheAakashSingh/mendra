// `mendra format`: one shape for everybody's code. It only moves spaces and empty lines, and checks that before it answers.
import { lex, KEYWORDS, MendraError } from './syntax.js';
const SPACED = new Set([':=', '=>', '->', '==', '!=', '<=', '>=', '+=', '-=', '//', '*', '/', '%', '=', '|']), OPEN = '([{', CLOSE = ')]}';
const same = (a, b) => a.length === b.length && a.every((t, i) => t.k === b[i].k && t.v === b[i].v && JSON.stringify(t.parts?.map(p => p.code ?? p)) === JSON.stringify(b[i].parts?.map(p => p.code ?? p)));

export function format(src) {
  src = src.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'); const notes = new Map(), toks = lex(src, undefined, false, notes), lines = src.split('\n'), on = new Map(), starts = [0]; for (const l of lines) starts.push(starts.at(-1) + l.length + 1);
  let depth = 0; for (const t of toks) { if (t.k === 'indent') depth++; else if (t.k === 'dedent') depth--; else if (t.k !== 'nl' && t.k !== 'eof') { if (!on.has(t.line)) on.set(t.line, { depth, toks: [] }); on.get(t.line).toks.push(t); } }
  const angle = []; toks.forEach((t, i) => { if (t.k !== 'op') return; const a = toks[i - 1]; if (t.v === '<') { t.type = a?.k === 'id' && (/^\p{Lu}/u.test(a.v) || (toks[i - 2]?.k === 'id' && toks[i - 2].v === 'fun')); if (t.type) angle.push(t); } else if (t.v === '>' && angle.length) { t.type = true; angle.pop(); } }); // < > around types, not "smaller than"
  const out = [], open = []; let blocks = [0], bol = true; // blocks: how far each open block was indented before; open: how far to indent inside each open bracket
  const width = l => /^ */.exec(l)[0].length, value = t => ['int', 'float', 'money', 'date', 'str'].includes(t.k) || (t.k === 'id' && !KEYWORDS.has(t.v)) || (t.k === 'op' && (')]}'.includes(t.v) || t.v === '?'));
  const gap = (a, b, was) => {
    if (a.k === 'op' && OPEN.includes(a.v)) return 0; if (b.k === 'op') { if (CLOSE.includes(b.v) || [',', ':', '?', '!', '.'].includes(b.v)) return 0; if (b.type) return 0; if (SPACED.has(b.v) || b.v === '<' || b.v === '>') return 1; if ((b.v === '-' || b.v === '+') && value(a)) return 1; }
    if (a.k === 'op') { if (a.v === '.' || (a.v === '<' && a.type)) return 0; if (a.v === ',' || a.v === ':' || SPACED.has(a.v) || ((a.v === '<' || a.v === '>') && !a.type)) return 1; if ((a.v === '-' || a.v === '+')) return a.binary ? 1 : 0; } return was ? 1 : 0;
  };
  let skip = 0; // the lines of a long text stay exactly as they are
  for (let n = 1; n <= lines.length; n++) {
    if (n <= skip) continue;
    const l = lines[n - 1], here = on.get(n), note = notes.get(n);
    if (!here && note === undefined) { if (out.length && out.at(-1) !== '') out.push(''); continue; }
    if (!here) { // a comment on its own line belongs to the block it was lined up with
      let next = n + 1; while (next <= lines.length && !on.has(next)) next++; const w = width(l); let d;
      if (open.length) d = open.at(-1); else { const f = on.get(next), nw = f ? width(lines[next - 1]) : 0, stack = f && f.depth >= blocks.length ? [...blocks, nw] : blocks; d = Math.max(0, stack.filter(x => x <= w).length - 1); if (f && w >= nw) d = Math.max(d, Math.min(f.depth, stack.length - 1)); }
      out.push('  '.repeat(d) + note.trimEnd()); continue;
    }
    const ts = [...here.toks], first = ts[0]; let d, z = n; while (ts.at(-1).last > z) { z = ts.at(-1).last; ts.push(...(on.get(z)?.toks ?? [])); } skip = z;
    if (open.length) d = first.k === 'op' && CLOSE.includes(first.v) ? open.at(-1) - 1 : open.at(-1); else if (first.k === 'op' && first.v === '.') d = here.depth + 1; else { d = here.depth; blocks = blocks.slice(0, d); blocks[d] = width(l); }
    const tail = notes.get(z), end = tail === undefined ? starts[z] - 1 : starts[z - 1] + lines[z - 1].length - tail.length; let s = '  '.repeat(d);
    ts.forEach((t, i) => { const a = ts[i - 1], stop = ts[i + 1]?.o ?? end, raw = src.slice(t.o, t.z ?? stop).trimEnd(); if (a) { if (t.k === 'op' && (t.v === '-' || t.v === '+')) t.binary = value(a); s += ' '.repeat(gap(a, t, src[t.o - 1] === ' ' || src[t.o - 1] === '\t')); } s += t.k === 'int' || t.k === 'float' || t.k === 'money' ? raw.replace(/\s+/g, ' ') : raw; });
    for (const t of ts) if (t.k === 'op') { if (OPEN.includes(t.v)) open.push(d + 1); else if (CLOSE.includes(t.v)) open.pop(); }
    out.push(tail === undefined ? s : `${s}  ${tail.trimEnd()}`);
  }
  while (out.length && out.at(-1) === '') out.pop(); const r = out.length ? out.join('\n') + '\n' : '';
  if (!same(toks, lex(r))) throw new MendraError('M900', 'This file could not be formatted safely, so it was left as it is', { line: 1, col: 1 }, 'Please report this with the file.'); return r;
}
