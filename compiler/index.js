// The compiler's public interface. The playground uses run() and runTests(); the mendra command uses compile() and emitC().
import { compile, MendraError } from './compile.js';
import { emitJs } from './emit-js.js';
import { createRuntime } from './runtime.js';
export { compile, emitJs, createRuntime, MendraError };
export const VERSION = '0.3.0';

const make = js => (0, eval)(js);
export function hashOf(built) { return createRuntime().sha256(Object.keys(built.sources).sort().map(k => built.sources[k]).join('\0')).slice(0, 16); }
export function run(built, host = {}, { ledger } = {}) {
  const rt = createRuntime(host, built.files); if (ledger) rt.load(ledger);
  make(emitJs(built.program))(rt, true, -1, hashOf(built)); return rt;
}
export function runTests(built, host = {}) {
  return built.tests.map((t, i) => {
    const rt = createRuntime({ ...host, say() {} }, built.files);
    try { make(emitJs(built.program))(rt, false, i, hashOf(built)); return { ...t, ok: true, rt }; } catch (e) { return { ...t, ok: false, error: describe(e, built), rt }; }
  });
}
export function formatError(e, sources = {}) {
  const line = sources[e.file]?.split('\n')[e.line - 1]; const n = String(e.line);
  return `Error ${e.code}: ${e.message}\n  ${e.file ?? 'program'}:${e.line}:${e.col}` + (line !== undefined ? `\n\n  ${n} | ${line}\n  ${' '.repeat(n.length)} | ${' '.repeat(Math.max(0, e.col - 1))}^` : '') + (e.hint ? `\n\n  Tip: ${e.hint}` : '');
}
export function describe(e, built) {
  if (e?.name === 'Crash') { if (e.pos === undefined) return e.message; const f = Math.floor(e.pos / 1e7), l = e.pos % 1e7; return `${e.message}\n  at ${built.files[f]}:${l}: ${built.sources[built.files[f]]?.split('\n')[l - 1]?.trim() ?? ''}`; }
  if (e?.name === 'Fail') return `Nothing handled this failure: ${e.message}`;
  if (e instanceof RangeError && /call stack/i.test(e.message)) return 'A function called itself too many times';
  if (e instanceof ReferenceError && /before initialization/.test(e.message)) return `${/g\d+\$(\w+?)'/.exec(e.message)?.[1] ?? 'A name'} was used before the line that creates it`;
  return `Unexpected error inside Mendra: ${e?.stack ?? e}`;
}
export { format } from './format.js';
