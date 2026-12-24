// Joins the compiler into one script, build/compiler.js, for the mendra command to carry inside it.
import { readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../compiler/', import.meta.url), out = ['"use strict";'], order = ['syntax', 'format', 'prelude', 'library', 'compile', 'emit-c', 'packages', 'cli'], v = n => '$' + n.replace('-', '_');
for (const m of order) {
  let s = readFileSync(new URL(m + '.js', dir), 'utf8'); const names = [...s.matchAll(/^export (?:const|function|class) ([\w$]+)/gm)].map(x => x[1]); for (const x of s.matchAll(/^export \{ ([^}]+) \};/gm)) names.push(...x[1].split(',').map(y => y.trim()));
  s = s.replace(/^import \{([^}]+)\} from '\.\/([\w-]+)\.js';/gm, (_, n, f) => `const {${n}} = ${v(f)};`).replace(/^export \{[^}]+\};/gm, '').replace(/^export /gm, ''); out.push(`const ${v(m)} = (() => {\n${s}\nreturn { ${[...new Set(names)].join(', ')} };\n})();`);
}
writeFileSync(process.argv[2], out.join('\n'));
