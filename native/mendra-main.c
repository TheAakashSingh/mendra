// The mendra command: a small JavaScript engine runs the compiler, and libtcc turns its result into machine code in memory.
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <dirent.h>
#include <fcntl.h>
#include <poll.h>
#include <dlfcn.h>
#include <limits.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include "quickjs.h"
#include "libtcc.h"
#include "mendra.h"
extern const char js_src[], js_end[], head_src[], head_end[], lib_src[], lib_end[]; extern const struct { const char *n; void *p; } rt_symbols[]; extern const int rt_nsymbols;
int rt_run(const Program *p, int argc, char **argv, const char *ledger); int rt_test(const Program *p); int rt_history(const char *p); void sha256_hex(const char *s, size_t n, const char *s2, size_t n2, char *out);
#define FN(name) static JSValue name(JSContext *c, JSValueConst self, int argc, JSValueConst *a)
#define S(i) JS_ToCString(c, a[i])
static JSValue oops(JSContext *c, const char *what, const char *p) { JSValue e = JS_NewError(c); (void)e; return JS_ThrowPlainError(c, "Cannot %s %s: %s", what, p, strerror(errno)); }
static char *slurp(FILE *f, size_t *n) { char *b = NULL; size_t c = 0; *n = 0; for (;;) { if (c - *n < 4096) { c = c * 2 + 65536; b = realloc(b, c); if (!b) abort(); } size_t k = fread(b + *n, 1, c - *n - 1, f); *n += k; if (!k) break; } b[*n] = 0; return b; }
FN(h_read) { const char *p = S(0); struct stat st; FILE *f = !stat(p, &st) && S_ISREG(st.st_mode) ? fopen(p, "rb") : NULL; JS_FreeCString(c, p); if (!f) return JS_NULL; size_t n; char *b = slurp(f, &n); fclose(f); JSValue v = JS_NewStringLen(c, b, n); free(b); return v; }
FN(h_stdin) { size_t n; char *b = slurp(stdin, &n); JSValue v = JS_NewStringLen(c, b, n); free(b); return v; }
FN(h_write) { const char *p = S(0); size_t n; const char *s = JS_ToCStringLen(c, &n, a[1]); char t[PATH_MAX]; snprintf(t, sizeof t, "%s.tmp%d", p, (int)getpid()); FILE *f = fopen(t, "wb"); int ok = f && fwrite(s, 1, n, f) == n; if (f && fclose(f)) ok = 0; if (ok && rename(t, p)) ok = 0; JSValue r = ok ? JS_UNDEFINED : oops(c, "write", p); if (!ok) unlink(t); JS_FreeCString(c, p); JS_FreeCString(c, s); return r; }
FN(h_exists) { const char *p = S(0); int r = access(p, F_OK) == 0; JS_FreeCString(c, p); return JS_NewBool(c, r); }
FN(h_kind) { const char *p = S(0); struct stat s; int e = lstat(p, &s); if (!e && S_ISLNK(s.st_mode) && !(argc > 1)) { struct stat t; if (!stat(p, &t) && S_ISDIR(t.st_mode)) s.st_mode = S_IFLNK; else if (!stat(p, &t)) s = t; } JS_FreeCString(c, p); return JS_NewString(c, e ? "none" : S_ISDIR(s.st_mode) ? "dir" : S_ISREG(s.st_mode) ? "file" : "other"); }
FN(h_realpath) { const char *p = S(0); char b[PATH_MAX]; char *r = realpath(p, b); JS_FreeCString(c, p); return r ? JS_NewString(c, r) : JS_NULL; }
static int mkdirs(const char *p) { char b[PATH_MAX]; snprintf(b, sizeof b, "%s", p); for (char *q = b + 1; *q; q++) if (*q == '/') { *q = 0; mkdir(b, 0755); *q = '/'; } return mkdir(b, 0755) && errno != EEXIST; }
FN(h_mkdir) { const char *p = S(0); JSValue r = mkdirs(p) ? oops(c, "make the folder", p) : JS_UNDEFINED; JS_FreeCString(c, p); return r; }
FN(h_list) { const char *p = S(0); DIR *d = opendir(p); JSValue r = JS_NewArray(c); uint32_t i = 0; if (d) { struct dirent *e; while ((e = readdir(d))) if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) JS_SetPropertyUint32(c, r, i++, JS_NewString(c, e->d_name)); closedir(d); } JS_FreeCString(c, p); return r; }
static int rmtree(const char *p) { struct stat s; if (lstat(p, &s)) return errno == ENOENT ? 0 : -1; if (S_ISDIR(s.st_mode)) { DIR *d = opendir(p); if (!d) return -1; struct dirent *e; while ((e = readdir(d))) if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) { char b[PATH_MAX]; snprintf(b, sizeof b, "%s/%s", p, e->d_name); if (rmtree(b)) { closedir(d); return -1; } } closedir(d); return rmdir(p); } return unlink(p); }
FN(h_remove) { const char *p = S(0); JSValue r = strstr(p, "/.mendra/") && rmtree(p) ? oops(c, "remove", p) : JS_UNDEFINED; JS_FreeCString(c, p); return r; } // only ever inside a .mendra folder
static int cptree(const char *a, const char *b) { struct stat s; if (lstat(a, &s)) return -1; if (S_ISDIR(s.st_mode)) { if (mkdirs(b)) return -1; DIR *d = opendir(a); if (!d) return -1; struct dirent *e; while ((e = readdir(d))) if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) { char x[PATH_MAX], y[PATH_MAX]; snprintf(x, sizeof x, "%s/%s", a, e->d_name); snprintf(y, sizeof y, "%s/%s", b, e->d_name); if (cptree(x, y)) { closedir(d); return -1; } } closedir(d); return 0; } if (!S_ISREG(s.st_mode)) return -1; FILE *f = fopen(a, "rb"), *g = fopen(b, "wb"); int bad = !f || !g; char t[65536]; size_t n; while (!bad && (n = fread(t, 1, sizeof t, f))) bad = fwrite(t, 1, n, g) != n; if (f) fclose(f); if (g && fclose(g)) bad = 1; return bad ? -1 : 0; }
FN(h_copy) { const char *p = S(0), *q = S(1); JSValue r = cptree(p, q) ? oops(c, "copy", p) : JS_UNDEFINED; JS_FreeCString(c, p); JS_FreeCString(c, q); return r; }
FN(h_rename) { const char *p = S(0), *q = S(1); JSValue r = rename(p, q) && access(q, F_OK) ? oops(c, "move", p) : JS_UNDEFINED; JS_FreeCString(c, p); JS_FreeCString(c, q); return r; }
FN(h_sha) { size_t n; const char *s = JS_ToCStringLen(c, &n, a[0]); char o[65]; sha256_hex(s, n, "", 0, o); JS_FreeCString(c, s); return JS_NewString(c, o); }
FN(h_shafile) { const char *p = S(0); FILE *f = fopen(p, "rb"); if (!f) { JSValue r = oops(c, "read", p); JS_FreeCString(c, p); return r; } size_t n; char *b = slurp(f, &n), o[65]; fclose(f); sha256_hex(b, n, "", 0, o); free(b); JS_FreeCString(c, p); return JS_NewString(c, o); }
FN(h_print) { size_t n; const char *s = JS_ToCStringLen(c, &n, a[0]); fwrite(s, 1, n, stdout); JS_FreeCString(c, s); return JS_UNDEFINED; } FN(h_eprint) { size_t n; const char *s = JS_ToCStringLen(c, &n, a[0]); fflush(stdout); fwrite(s, 1, n, stderr); JS_FreeCString(c, s); return JS_UNDEFINED; }
FN(h_home) { const char *h = getenv("HOME"); return JS_NewString(c, h && *h ? h : "/tmp"); } FN(h_pid) { return JS_NewInt32(c, getpid()); }
FN(h_exec) { // runs a program directly, without a shell
  JSValue lv = JS_GetPropertyStr(c, a[0], "length"); int32_t n = 0; JS_ToInt32(c, &n, lv); if (n > 60) n = 60; const char *av[64] = { 0 }; for (int i = 0; i < n; i++) { JSValue v = JS_GetPropertyUint32(c, a[0], i); av[i] = JS_ToCString(c, v); JS_FreeValue(c, v); } const char *cwd = JS_IsString(a[1]) ? S(1) : NULL; int o[2], e[2]; if (pipe(o) || pipe(e)) return oops(c, "run", av[0]); fflush(stdout);
  pid_t k = fork(); if (!k) { if (cwd && chdir(cwd)) _exit(126); dup2(o[1], 1); dup2(e[1], 2); close(o[0]); close(o[1]); close(e[0]); close(e[1]); int z = open("/dev/null", O_RDONLY); dup2(z, 0); setenv("GIT_TERMINAL_PROMPT", "0", 1); setenv("LC_ALL", "C", 1); execvp(av[0], (char **)av); _exit(127); } close(o[1]); close(e[1]);
  struct { char *b; size_t n, c; } t[2] = { { 0 } }; struct pollfd pf[2] = { { o[0], POLLIN, 0 }, { e[0], POLLIN, 0 } }; int live = 2; while (live) { if (poll(pf, 2, -1) < 0) { if (errno == EINTR) continue; break; } for (int i = 0; i < 2; i++) if (pf[i].fd >= 0 && pf[i].revents) { if (t[i].c - t[i].n < 4097) { t[i].c = t[i].c * 2 + 8192; t[i].b = realloc(t[i].b, t[i].c); } ssize_t r = read(pf[i].fd, t[i].b + t[i].n, 4096); if (r <= 0) { close(pf[i].fd); pf[i].fd = -1; live--; } else t[i].n += r; } }
  int st = 0; waitpid(k, &st, 0); JSValue r = JS_NewObject(c); JS_SetPropertyStr(c, r, "code", JS_NewInt32(c, WIFEXITED(st) ? WEXITSTATUS(st) : 1)); JS_SetPropertyStr(c, r, "out", JS_NewStringLen(c, t[0].b ? t[0].b : "", t[0].n)); JS_SetPropertyStr(c, r, "err", JS_NewStringLen(c, t[1].b ? t[1].b : "", t[1].n)); free(t[0].b); free(t[1].b); for (int i = 0; i < n; i++) JS_FreeCString(c, av[i]); if (cwd) JS_FreeCString(c, cwd); return r;
}
static char *get(JSContext *c, JSValue o, const char *k) { JSValue v = JS_GetPropertyStr(c, o, k); char *r = NULL; if (JS_IsString(v)) { const char *s = JS_ToCString(c, v); r = strdup(s); JS_FreeCString(c, s); } JS_FreeValue(c, v); return r; }
static char **getl(JSContext *c, JSValue o, const char *k, int *n) { JSValue v = JS_GetPropertyStr(c, o, k), l = JS_GetPropertyStr(c, v, "length"); int32_t m = 0; if (JS_IsNumber(l)) JS_ToInt32(c, &m, l); char **r = calloc(m + 1, sizeof *r); for (int i = 0; i < m; i++) { JSValue x = JS_GetPropertyUint32(c, v, i); const char *s = JS_ToCString(c, x); r[i] = strdup(s); JS_FreeCString(c, s); JS_FreeValue(c, x); } JS_FreeValue(c, v); *n = m; return r; }
static void tcc_err(void *o, const char *m) { (void)o; if (!strstr(m, "warning")) fprintf(stderr, "Mendra could not make machine code. Please report this:\n  %s\n", m); }
static const Program *jit(const char *code, char **links, int nl, char **nat, int nn) {
  for (int i = 0; i < nl; i++) { char b[512]; void *h = NULL; const char *f[] = { "lib%s.so", "lib%s.dylib", "/usr/local/lib/lib%s.so", "/opt/homebrew/lib/lib%s.dylib" }; for (int j = 0; j < 4 && !h; j++) { snprintf(b, sizeof b, f[j], links[i]); h = dlopen(b, RTLD_NOW | RTLD_GLOBAL); } for (int j = 0; j < 20 && !h; j++) { snprintf(b, sizeof b, "lib%s.so.%d", links[i], j); h = dlopen(b, RTLD_NOW | RTLD_GLOBAL); } if (!h) { fprintf(stderr, "The library %s is not installed\n", links[i]); return NULL; } }
  TCCState *t = tcc_new(); tcc_set_error_func(t, NULL, tcc_err); tcc_set_options(t, "-nostdlib -nostdinc -w"); tcc_set_output_type(t, TCC_OUTPUT_MEMORY); for (int i = 0; i < rt_nsymbols; i++) tcc_add_symbol(t, rt_symbols[i].n, rt_symbols[i].p); size_t h = head_end - head_src, n = strlen(code); char *src = malloc(h + n + 2); memcpy(src, head_src, h); src[h] = '\n'; strcpy(src + h + 1, code);
  for (int i = 0; i < nn; i++) { void *f = dlsym(RTLD_DEFAULT, nat[i]); if (!f) { fprintf(stderr, "There is no native function called %s. If it is in a library, add \"link: name\" to mendra.pkg.\n", nat[i]); return NULL; } tcc_add_symbol(t, nat[i], f); }
  if (tcc_compile_string(t, src)) return NULL; if (tcc_relocate(t) < 0) return NULL; free(src); return tcc_get_symbol(t, "mendra_program");
}
static int put(const char *p, const char *a, size_t an, const char *b, size_t bn) { FILE *f = fopen(p, "wb"); if (!f) return 0; int ok = fwrite(a, 1, an, f) == an && fwrite(b, 1, bn, f) == bn; return !fclose(f) && ok; }
static int build(const char *code, char **links, int nl, const char *out) {
  char d[] = "/tmp/mendra-XXXXXX", src[64], lib[64]; const char *tail = "\nint rt_run(const Program *, int, char **, const char *);\nextern int strcmp(const char *, const char *);\nint main(int c, char **v) { const char *l = 0; int i = 1; if (c > 2 && !strcmp(v[1], \"--ledger\")) { l = v[2]; i = 3; } return rt_run(&mendra_program, c - i, v + i, l); }\n"; if (!mkdtemp(d)) { perror("mkdtemp"); return 1; } sprintf(src, "%s/p.c", d); sprintf(lib, "%s/libmendra.a", d); size_t n = strlen(code), t = strlen(tail); char *all = malloc(n + t + 1); memcpy(all, code, n); strcpy(all + n, tail); int ok = put(src, head_src, head_end - head_src, all, n + t) && put(lib, lib_src, lib_end - lib_src, "", 0); free(all);
  const char *cc[] = { getenv("CC"), "cc", "gcc", "clang" }; int code_ = 127; for (int i = 0; ok && i < 4 && code_ == 127; i++) if (cc[i] && *cc[i]) { const char *av[64] = { cc[i], "-O2", "-w", "-fno-strict-aliasing", "-fno-optimize-sibling-calls", src, lib, "-o", out,
#ifndef __APPLE__
    "-Wl,--gc-sections", "-s",
#endif
    "-lm", "-lpthread" }; int k = 0; while (av[k]) k++; char *ls[32]; for (int j = 0; j < nl && j < 32; j++) { ls[j] = malloc(strlen(links[j]) + 3); sprintf(ls[j], "-l%s", links[j]); av[k++] = ls[j]; } pid_t p = fork(); if (!p) { execvp(av[0], (char **)av); _exit(127); } int st; waitpid(p, &st, 0); code_ = WIFEXITED(st) ? WEXITSTATUS(st) : 1; }
  unlink(src); unlink(lib); rmdir(d); if (code_ == 127) { fprintf(stderr, "\"mendra build\" needs a C compiler to finish the job, and there is none here.\nOn Ubuntu: sudo apt install gcc. On a Mac: xcode-select --install.\n\"mendra run\" works without one.\n"); return 1; } if (code_) { fprintf(stderr, "The program could not be built\n"); return 1; } struct stat s; stat(out, &s); printf("Made %s (%.1f MB)\n", out, s.st_size / 1048576.0); return 0;
}
int main(int argc, char **argv) {
  JSRuntime *rt = JS_NewRuntime(); JS_SetMaxStackSize(rt, 6 << 20); JSContext *c = JS_NewContext(rt); JSValue h = JS_NewObject(c); static const struct { const char *n; JSCFunction *f; } F[] = { { "read", h_read }, { "stdin", h_stdin }, { "write", h_write }, { "exists", h_exists }, { "kind", h_kind }, { "realpath", h_realpath }, { "mkdir", h_mkdir }, { "list", h_list }, { "remove", h_remove }, { "copy", h_copy }, { "rename", h_rename }, { "sha256", h_sha }, { "sha256file", h_shafile }, { "print", h_print }, { "eprint", h_eprint }, { "home", h_home }, { "pid", h_pid }, { "exec", h_exec } }; for (size_t i = 0; i < sizeof F / sizeof *F; i++) JS_SetPropertyStr(c, h, F[i].n, JS_NewCFunction(c, F[i].f, F[i].n, 2));
  size_t n = js_end - js_src - 1; JSValue r = JS_Eval(c, js_src, n, "mendra", JS_EVAL_TYPE_GLOBAL); if (!JS_IsException(r)) { JS_FreeValue(c, r); JSValue g = JS_GetGlobalObject(c), m = JS_GetPropertyStr(c, g, "main"), av = JS_NewArray(c); for (int i = 1; i < argc; i++) JS_SetPropertyUint32(c, av, i - 1, JS_NewString(c, argv[i])); JSValue args[] = { h, av }; r = JS_Call(c, m, g, 2, args); JS_FreeValue(c, av); JS_FreeValue(c, m); JS_FreeValue(c, g); }
  if (JS_IsException(r)) { JSValue e = JS_GetException(c); const char *s = JS_ToCString(c, e); fprintf(stderr, "Unexpected error inside Mendra: %s\n", s ? s : "?"); return 1; } if (JS_IsNumber(r)) { int32_t x; JS_ToInt32(c, &x, r); fflush(stdout); return x; }
  char *what = get(c, r, "do"), *code = get(c, r, "c"), *ledger = get(c, r, "ledger"), *out = get(c, r, "out"), *file = get(c, r, "file"); int na, nl, nn; char **args = getl(c, r, "args", &na), **links = getl(c, r, "links", &nl), **nat = getl(c, r, "natives", &nn); JS_FreeValue(c, r); JS_FreeValue(c, h); JS_FreeContext(c); JS_FreeRuntime(rt); fflush(stdout);
  if (getenv("MENDRA_SHOW_C") && code) { fputs(code, stdout); return 0; } if (!strcmp(what, "history")) return rt_history(file); if (!strcmp(what, "build")) return build(code, links, nl, out); const Program *p = jit(code, links, nl, nat, nn); if (!p) return 1; free(code); return !strcmp(what, "test") ? rt_test(p) : rt_run(p, na, args, ledger);
}
