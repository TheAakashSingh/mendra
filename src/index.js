// Mendra's public interface.
import { compile, MendraError } from './compile.js';
import { createRuntime } from './runtime.js';
export { compile, createRuntime, MendraError };
export const VERSION = '0.1.0';

const make = js => (0, eval)(js);
export function hashOf(built) { return createRuntime().sha256(Object.keys(built.sources).sort().map(k => built.sources[k]).join('\0')).slice(0, 16); }

/** Run a compiled program. Returns the runtime, so the caller can look at the ledger. */
export function run(built, host = {}, { ledger, require } = {}) {
  const rt = createRuntime(host, built.files); if (ledger) rt.load(ledger);
  make(built.js)(rt, true, -1, hashOf(built), require); return rt;
}
/** Run every test, each one with fresh facts. */
export function runTests(built, host = {}, { require } = {}) {
  return built.tests.map((t, i) => {
    const rt = createRuntime({ ...host, say() {} }, built.files);
    try { make(built.js)(rt, false, i, hashOf(built), require); return { ...t, ok: true, rt }; } catch (e) { return { ...t, ok: false, error: describe(e, built), rt }; }
  });
}
export function formatError(e, sources = {}) {
  const line = sources[e.file]?.split('\n')[e.line - 1]; const n = String(e.line);
  return `Error ${e.code}: ${e.message}\n  ${e.file ?? 'program'}:${e.line}:${e.col}` + (line !== undefined ? `\n\n  ${n} | ${line}\n  ${' '.repeat(n.length)} | ${' '.repeat(Math.max(0, e.col - 1))}^` : '') + (e.hint ? `\n\n  Tip: ${e.hint}` : '');
}
/** Turn anything thrown by a running program into a clear message. */
export function describe(e, built) {
  if (e?.name === 'Crash') { if (e.pos === undefined) return e.message; const f = Math.floor(e.pos / 1e7), l = e.pos % 1e7; return `${e.message}\n  at ${built.files[f]}:${l}: ${built.sources[built.files[f]]?.split('\n')[l - 1]?.trim() ?? ''}`; }
  if (e?.name === 'Fail') return `Nothing handled this failure: ${e.message}`;
  if (e instanceof RangeError && /call stack/i.test(e.message)) return 'A function called itself too many times';
  if (e instanceof ReferenceError && /before initialization/.test(e.message)) return `${/v\$(\w+?)'/.exec(e.message)?.[1] ?? 'A name'} was used before the line that creates it`;
  return `Unexpected error inside Mendra: ${e?.stack ?? e}`;
}
