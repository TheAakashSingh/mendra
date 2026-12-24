// Values, memory, text, numbers, lists and maps.
#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <math.h>
#include <time.h>
#include <errno.h>
#include <unistd.h>
#include <sys/mman.h>
#include "dtoa.h"
#include "cutils.h"
#include "libunicode.h"

// ---- memory: a mark-and-sweep collector that finds references on the stack by itself ----
#define BLK 65536
#define HEADROOM (64u << 20)
typedef struct { uint8_t kind, atomic; uint16_t slot; uint32_t run; } Info; // kind: 0 free, 1 slots, 2 large, 3 inside a large one
static char *base; static size_t nblk, topblk, hint; static Info *info; static uint8_t *marks;
static const uint16_t SZ[] = { 16, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 2048, 4096, 8192 };
#define NSZ 15
static uint8_t cls[513]; static void *freel[2][NSZ]; static size_t since, live, floor_ = HEADROOM, limit = HEADROOM;
static struct { char *p; size_t n; } roots[64]; static int nroots;
static uint32_t *work; static size_t nwork, cwork; static uint32_t *workslot;
void co_scan(void (*range)(char *, char *)); // tasks.c
static void die(const char *m) { out_flush(); fprintf(stderr, "%s\n", m); exit(1); }
static void gc_init(void) {
  size_t want = (size_t)256 << 30; void *p = MAP_FAILED;
  for (; want >= ((size_t)256 << 20); want /= 2) { p = mmap(NULL, want, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); if (p != MAP_FAILED) break; }
  if (p == MAP_FAILED) die("There is not enough memory to start");
  base = (char *)(((uintptr_t)p + BLK - 1) & ~(uintptr_t)(BLK - 1)); nblk = want / BLK - 1;
  info = mmap(NULL, nblk * sizeof(Info), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); marks = mmap(NULL, nblk * 512, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (info == MAP_FAILED || marks == MAP_FAILED) die("There is not enough memory to start");
  const char *st = getenv("MENDRA_GC_STRESS"); if (st) limit = floor_ = atoi(st); // for testing: collect after every so many bytes
  for (int i = 0, c = 0; i <= 512; i++) { while (SZ[c] < i * 16) c++; cls[i] = c; }
}
void gc_root(void *p, size_t n) { if (nroots == 64) die("Too many modules"); roots[nroots].p = p; roots[nroots++].n = n; }
static inline void mark(uintptr_t w) {
  if ((w >> 48) == 0xFFFA) w &= 0xFFFFFFFFFFFFULL;
  uintptr_t o = w - (uintptr_t)base; if (o >= topblk * BLK) return;
  size_t b = o / BLK; Info *f = &info[b]; uint32_t slot;
  if (f->kind == 0) return;
  if (f->kind == 1) { slot = (o % BLK) / f->slot; if ((slot + 1) * (uint32_t)f->slot > BLK) return; }
  else { if (f->kind == 3) { b -= f->run; f = &info[b]; } slot = 0; }
  uint8_t *m = marks + b * 512 + slot / 8; if (*m & (1 << (slot % 8))) return; *m |= 1 << (slot % 8); if (f->atomic) return;
  if (nwork == cwork) { cwork = cwork ? cwork * 2 : 65536; work = realloc(work, cwork * 4); workslot = realloc(workslot, cwork * 4); if (!work || !workslot) die("Out of memory"); }
  work[nwork] = b; workslot[nwork++] = slot;
}
__attribute__((no_sanitize_address)) static void scan(char *a, char *z) { a = (char *)(((uintptr_t)a + 7) & ~(uintptr_t)7); for (; a + 8 <= z; a += 8) mark(*(uintptr_t *)a); }
static void drain(void) { while (nwork) { nwork--; size_t b = work[nwork]; Info *f = &info[b]; char *p = base + b * BLK; if (f->kind == 1) { p += (size_t)workslot[nwork] * f->slot; scan(p, p + f->slot); } else scan(p, p + (size_t)f->run * BLK); } }
__attribute__((noinline)) static void collect(void) {
  memset(marks, 0, topblk * 512); __builtin_unwind_init();
  co_scan(scan); for (int i = 0; i < nroots; i++) scan(roots[i].p, roots[i].p + roots[i].n); drain();
  memset(freel, 0, sizeof freel); live = 0; size_t last = 0;
  for (size_t b = 0; b < topblk; b++) {
    Info *f = &info[b]; uint8_t *m = marks + b * 512;
    if (f->kind == 1) {
      int n = BLK / f->slot, used = 0; for (int i = 0; i < (n + 7) / 8; i++) used += __builtin_popcount(m[i]);
      if (!used) { f->kind = 0; continue; }
      void **fl = &freel[f->atomic][cls[f->slot / 16]]; char *p = base + b * BLK; live += (size_t)used * f->slot; last = b + 1;
      if (used < n) for (int i = n - 1; i >= 0; i--) if (!(m[i / 8] & (1 << (i % 8)))) { *(uintptr_t *)(p + (size_t)i * f->slot) = ~(uintptr_t)*fl; *fl = p + (size_t)i * f->slot; }
    } else if (f->kind == 2) { size_t r = f->run; if (!(m[0] & 1)) { if (r >= 16) madvise(base + b * BLK, r * BLK, MADV_DONTNEED); for (size_t i = 0; i < r; i++) info[b + i].kind = 0; } else { live += r * BLK; last = b + r; } b += r - 1; }
  }
  topblk = last; hint = 0; since = 0; limit = live > floor_ || floor_ < HEADROOM ? (floor_ < HEADROOM ? floor_ : live) : floor_;
}
static size_t blocks(size_t n) {
  size_t run = 0; for (size_t b = hint; b < topblk; b++) { if (info[b].kind == 0) { if (++run == n) { if (n == 1) hint = b + 1; return b + 1 - n; } } else run = 0; }
  if (n == 1) hint = topblk; size_t b = topblk - run; if (b + n > nblk) die("The program ran out of memory"); topblk = b + n; return b;
}
void *gc_alloc(size_t n, int atomic) {
  if (!base) gc_init(); if (since > limit) collect(); if (n > ((size_t)1 << 40)) die("The program ran out of memory");
  if (n <= 8192) {
    int c = cls[(n + 15) / 16]; void **fl = &freel[atomic][c];
    if (!*fl) { size_t b = blocks(1); info[b] = (Info){ 1, atomic, SZ[c], 0 }; char *p = base + b * BLK; void *h = NULL; for (int i = BLK / SZ[c] - 1; i >= 0; i--) { *(uintptr_t *)(p + (size_t)i * SZ[c]) = ~(uintptr_t)h; h = p + (size_t)i * SZ[c]; } *fl = h; }
    void *p = *fl; *fl = (void *)~*(uintptr_t *)p; since += SZ[c]; return memset(p, 0, SZ[c]);
  }
  size_t r = (n + BLK - 1) / BLK, b = blocks(r); info[b] = (Info){ 2, atomic, 0, r }; for (size_t i = 1; i < r; i++) info[b + i] = (Info){ 3, atomic, 0, i };
  since += r * BLK; return memset(base + b * BLK, 0, n);
}

// ---- output and errors ----
char **rt_argv; int rt_argc, rt_quiet; const Program *rt_prog; V rt_last_error = NIL; static char obuf[65536]; static size_t on; static int tty = -1;
void out_flush(void) { size_t i = 0; while (i < on) { ssize_t w = write(1, obuf + i, on - i); if (w < 0) { if (errno == EINTR || errno == EAGAIN) continue; break; } i += w; } on = 0; }
static void out(const char *s, size_t n) { if (rt_quiet) return; while (n) { if (on == sizeof obuf) out_flush(); size_t k = sizeof obuf - on; if (k > n) k = n; memcpy(obuf + on, s, k); on += k; s += k; n -= k; } }
void rt_say(V v) { V s = show(v, 0); out(STR(s)->s, STR(s)->len); out("\n", 1); if (tty < 0) tty = isatty(1); if (tty) out_flush(); }
extern Handler *co_handler(void); void store_rollback(void);
static V place(const char *msg, int pos) {
  if (pos < 0 || !rt_prog) return str_c(msg); int f = pos / 10000000, l = pos % 10000000; if (f >= rt_prog->nfiles) return str_c(msg);
  const char *s = rt_prog->sources ? rt_prog->sources[f] : NULL; if (!s) return str_f("%s\n  at %s:%d", msg, rt_prog->files[f], l);
  for (int i = 1; i < l && s; i++) { s = strchr(s, '\n'); if (s) s++; } if (!s) s = ""; while (*s == ' ') s++; int n = strcspn(s, "\r\n"); return str_f("%s\n  at %s:%d: %.*s", msg, rt_prog->files[f], l, n, s);
}
static void throw_(V msg, int crash) {
  Handler *h = co_handler(); while (h && crash && !h->crash) { handler_pop(); h = h->up; }
  rt_last_error = msg; if (h) { handler_pop(); longjmp(h->j, 1 + crash); }
  out_flush(); fprintf(stderr, "%s%s\n", crash ? "" : "Nothing handled this failure: ", STR(msg)->s); exit(1);
}
void rt_crash(const char *m, int pos) { throw_(place(m, pos), 1); abort(); }
void rt_fail(V m) { throw_(m, 0); abort(); }
void rethrow(V m) { throw_(m, 1); abort(); }
void rt_early(const char *n) { crashf(-1, "%s was used before the line that creates it", n); }
void crashf(int pos, const char *f, ...) { char b[1024]; va_list a; va_start(a, f); vsnprintf(b, sizeof b, f, a); va_end(a); rt_crash(b, pos); }
void failf(const char *f, ...) { char b[1024]; va_list a; va_start(a, f); vsnprintf(b, sizeof b, f, a); va_end(a); rt_fail(str_c(b)); }
void rt_unmatched(int p) { rt_crash("No match arm fits this value", p); }
void rt_expect(int ok, const char *src, int pos, int both, V a, V b) { if (ok) return; V m = both ? str_f("Expected %s, but the left side is %s and the right side is %s", src, STR(show(a, 1))->s, STR(show(b, 1))->s) : str_f("Expected %s", src); rt_crash(STR(m)->s, pos); }

// ---- text ----
V str_raw(size_t n, char **o) { if (n > 0x7fffff00) rt_crash("This text became too long", -1); Str *s = gc_alloc(sizeof(Str) + n + 1, 1); s->kind = K_STR; s->len = n; s->cps = -1; *o = s->s; return MK(s); }
V str_n(const char *p, size_t n) { // anything that is not valid UTF-8 becomes a replacement mark
  size_t i = 0; const uint8_t *u = (const uint8_t *)p; while (i < n && u[i] < 128) i++; char *o;
  if (i == n) { V v = str_raw(n, &o); memcpy(o, p, n); STR(v)->cps = n; return v; }
  size_t bad = 0, k = i; for (int pass = 0;; pass++) {
    V v = NIL; char *w = NULL; if (pass) { v = str_raw(n + bad, &o); w = o; memcpy(w, p, i); w += i; }
    for (k = i; k < n;) {
      int l = u[k] < 0x80 ? 1 : u[k] >= 0xC2 && u[k] <= 0xDF ? 2 : (u[k] & 0xF0) == 0xE0 ? 3 : u[k] >= 0xF0 && u[k] <= 0xF4 ? 4 : 0, j = 1, lo = u[k] == 0xE0 ? 0xA0 : u[k] == 0xF0 ? 0x90 : 0x80, hi = u[k] == 0xED ? 0x9F : u[k] == 0xF4 ? 0x8F : 0xBF; // only the second byte has special limits
      while (j < l && k + j < n && u[k + j] >= lo && u[k + j] <= hi) { j++; lo = 0x80; hi = 0xBF; }
      if (l && j == l) { if (pass) { memcpy(w, p + k, l); w += l; } } else if (pass) { memcpy(w, "\xEF\xBF\xBD", 3); w += 3; } else bad += 3 - j;
      k += j; // a broken start and the bytes that fitted it become one mark, as on the web
    }
    if (pass) return v;
  }
}
V str_c(const char *s) { return str_n(s, strlen(s)); }
V rt_str(const char *s, int n) { return str_n(s, n); }
V str_f(const char *f, ...) { va_list a, b; va_start(a, f); va_copy(b, a); int n = vsnprintf(NULL, 0, f, a); va_end(a); char *t = malloc(n + 1); vsnprintf(t, n + 1, f, b); va_end(b); V v = str_n(t, n); free(t); return v; }
const char *rt_c_text(V v) { if (strlen(STR(v)->s) != STR(v)->len) rt_crash("A text with a zero byte cannot go to a native function", -1); return STR(v)->s; }
V rt_from_c(const char *s) { return s ? str_c(s) : str_c(""); }
static int clen(uint8_t c) { return c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4; }
static int cps(Str *s) { if (s->cps < 0) { int n = 0; for (uint32_t i = 0; i < s->len; i++) n += ((uint8_t)s->s[i] & 0xC0) != 0x80; s->cps = n; } return s->cps; }
static uint32_t at_cp(Str *s, int n) { if (cps(s) == (int)s->len) return n; uint32_t i = 0; while (n-- > 0 && i < s->len) i += clen(s->s[i]); return i; }
V rt_text(int n, V *v) {
  V t[16], *p = n <= 16 ? t : gc_alloc(n * 8, 0); size_t len = 0; int64_t c = 0; for (int i = 0; i < n; i++) { p[i] = show(v[i], 0); len += STR(p[i])->len; if (c >= 0) c = STR(p[i])->cps < 0 ? -1 : c + STR(p[i])->cps; }
  char *o; V r = str_raw(len, &o); for (int i = 0; i < n; i++) { memcpy(o, STR(p[i])->s, STR(p[i])->len); o += STR(p[i])->len; } STR(r)->cps = c; return r;
}
static V num_text(double d) { if (d == 0) d = 0; if (d == (int64_t)d && fabs(d) < 1e15) { char b[32]; int n = snprintf(b, 32, "%lld", (long long)d); return str_n(b, n); } char b[64]; JSDTOATempMem m; int n = js_dtoa(b, d, 10, 0, JS_DTOA_FORMAT_FREE, &m); return str_n(b, n); }

// growing byte buffer, malloc based
typedef struct { char *p; size_t n, c; } Sb;
static void sb(Sb *b, const char *s, size_t n) { if (b->n + n + 1 > b->c) { b->c = (b->n + n + 1) * 2; b->p = realloc(b->p, b->c); if (!b->p) die("The program ran out of memory"); } memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0; }
#define SBS(b, s) sb(b, s, strlen(s))
static V sb_done(Sb *b) { V v = str_n(b->p ? b->p : "", b->n); free(b->p); return v; }
void json_str(char **p, size_t *n, size_t *c, V v) {
  Sb b = { *p, *n, *c }; Str *s = STR(v); sb(&b, "\"", 1);
  for (uint32_t i = 0; i < s->len; i++) { uint8_t ch = s->s[i]; const char *e = ch == '"' ? "\\\"" : ch == '\\' ? "\\\\" : ch == '\n' ? "\\n" : ch == '\r' ? "\\r" : ch == '\t' ? "\\t" : ch == '\b' ? "\\b" : ch == '\f' ? "\\f" : NULL; if (e) sb(&b, e, 2); else if (ch < 32) { char t[8]; snprintf(t, 8, "\\u%04x", ch); sb(&b, t, 6); } else sb(&b, (char *)&ch, 1); }
  sb(&b, "\"", 1); *p = b.p; *n = b.n; *c = b.c;
}
static void jstr(Sb *b, V s) { json_str(&b->p, &b->n, &b->c, s); }

// ---- dates ----
V day_n(double n) { if (!(fabs(n) <= 3e6)) rt_crash("This date is out of range", -1); Day *d = gc_alloc(sizeof(Day), 1); d->h.kind = K_DAY; d->n = n; return MK(d); }
static double dayn(V v) { return ((Day *)P(v))->n; }
static void civil(int64_t z, int *y, int *m, int *d) { z += 719468; int64_t e = (z >= 0 ? z : z - 146096) / 146097; int64_t o = z - e * 146097, a = (o - o / 1460 + o / 36524 - o / 146096) / 365, j = o - (365 * a + a / 4 - a / 100), k = (5 * j + 2) / 153; *d = j - (153 * k + 2) / 5 + 1; *m = k < 10 ? k + 3 : k - 9; *y = a + e * 400 + (*m <= 2); }
static int64_t from_civil(int y, int m, int d) { y -= m <= 2; int64_t e = (y >= 0 ? y : y - 399) / 400; int64_t a = y - e * 400, j = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1; return e * 146097 + a * 365 + a / 4 - a / 100 + j - 719468; }
static int day_text(V v, char *b) { int y, m, d; civil(dayn(v), &y, &m, &d); return y < 0 || y > 9999 ? sprintf(b, "%c%06d-%02d-%02d", y < 0 ? '-' : '+', abs(y), m, d) : sprintf(b, "%04d-%02d-%02d", y, m, d); }
static int parse_day(const char *s, size_t n, double *o) { // YYYY-MM-DD, or a signed six-digit year
  int sign = 1, yl = 4; const char *p = s; if (n == 13 && (*s == '+' || *s == '-')) { sign = *s == '-' ? -1 : 1; p++; yl = 6; } else if (n != 10) return 0;
  int v[3] = { 0 }, l[3] = { yl, 2, 2 }; for (int i = 0; i < 3; i++) { for (int j = 0; j < l[i]; j++, p++) { if (*p < '0' || *p > '9') return 0; v[i] = v[i] * 10 + *p - '0'; } if (i < 2 && *p++ != '-') return 0; }
  if (v[1] < 1 || v[1] > 12 || v[2] < 1 || v[2] > 31) return 0; int64_t z = from_civil(sign * v[0], v[1], v[2]); int y, m, d; civil(z, &y, &m, &d); if (d != v[2]) return 0; *o = z; return 1;
}
V rt_day(const char *s) { double n; if (!parse_day(s, strlen(s), &n)) rt_crash("This is not a date", -1); return day_n(n); }
double today_n(void) { const char *e = getenv("MENDRA_TODAY"); double n; if (e && parse_day(e, strlen(e), &n)) return n; time_t t = time(NULL); struct tm m; localtime_r(&t, &m); return from_civil(m.tm_year + 1900, m.tm_mon + 1, m.tm_mday); }
V rt_addD(V d, V n) { return day_n(dayn(d) + D(n)); } V rt_subD(V a, V b) { return N(dayn(a) - dayn(b)); }
V s_Date_year(V a) { int y, m, d; civil(dayn(a), &y, &m, &d); return N(y); } V s_Date_month(V a) { int y, m, d; civil(dayn(a), &y, &m, &d); return N(m); } V s_Date_day(V a) { int y, m, d; civil(dayn(a), &y, &m, &d); return N(d); }
V s_Date_weekday(V a) { static const char *w[] = { "Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday" }; return str_c(w[(((int64_t)dayn(a)) % 7 + 7) % 7]); }
V s_today(void) { return day_n(today_n()); } V s_date(V a) { double n; return parse_day(STR(a)->s, STR(a)->len, &n) && STR(a)->len == 10 ? day_n(n) : NIL; }

// ---- money: whole numbers of the smallest unit ----
typedef __int128 I;
#define MLIM 1000000000000000000LL
static int places(const char *c) { return strstr("BIF CLP DJF GNF JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF", c) ? 0 : strstr("BHD IQD JOD KWD LYD OMR TND", c) ? 3 : 2; }
static Money *M(V v) { return P(v); }
static V money(const char *c, I m, int pos) { if (m > MLIM || m < -MLIM) rt_crash("This amount of money became too large", pos); Money *x = gc_alloc(sizeof(Money), 1); x->h.kind = K_MONEY; memcpy(x->cur, c, 4); x->m = m; return MK(x); }
V rt_money(const char *s) {
  const char *c = strchr(s, ' '); if (!c || strlen(c + 1) != 3) rt_crash("This is not an amount of money", -1); int p = places(c + 1), neg = *s == '-', dot = -1; I m = 0; if (neg) s++;
  for (; s < c; s++) { if (*s == '.') { dot = 0; continue; } if (*s < '0' || *s > '9' || (dot >= p && *s != '0')) rt_crash("This is not an amount of money", -1); if (dot >= p) continue; m = m * 10 + *s - '0'; if (dot >= 0) dot++; if (m > MLIM) rt_crash("This amount of money is too large", -1); }
  for (int i = dot < 0 ? 0 : dot; i < p; i++) m *= 10; char cur[8]; memcpy(cur, c + 1, 4); return money(cur, neg ? -m : m, -1);
}
V money_try(V v) { // "12.50 USD", or NIL
  Str *t = STR(v); const char *q = t->s; if (*q == '-') q++; int d = strspn(q, "0123456789"); if (!d || d > 15) return NIL; q += d; const char *f = q; if (*q == '.') { q++; int k = strspn(q, "0123456789"); if (!k) return NIL; f = q; q += k; } if (*q != ' ' || t->s + t->len != q + 4) return NIL; for (int i = 1; i < 4; i++) if (q[i] < 'A' || q[i] > 'Z') return NIL; int p = places(q + 1); for (const char *x = f + p; x < q; x++) if (*x != '0') return NIL; return rt_money(t->s);
}
V money_plain(V v) { Money *x = M(v); int p = places(x->cur); int64_t a = x->m < 0 ? -x->m : x->m, d = p == 0 ? 1 : p == 2 ? 100 : 1000; return p ? str_f("%s%lld.%0*lld %s", x->m < 0 ? "-" : "", (long long)(a / d), p, (long long)(a % d), x->cur) : str_f("%s%lld %s", x->m < 0 ? "-" : "", (long long)a, x->cur); }
static V money_pretty(V v) {
  Money *x = M(v); int p = places(x->cur); int64_t a = x->m < 0 ? -x->m : x->m, d = p == 0 ? 1 : p == 2 ? 100 : 1000; char w[32], o[48]; int n = sprintf(w, "%lld", (long long)(a / d)), k = 0; for (int i = 0; i < n; i++) { if (i && (n - i) % 3 == 0) o[k++] = ','; o[k++] = w[i]; } o[k] = 0;
  return a % d ? str_f("%s%s.%0*lld %s", x->m < 0 ? "-" : "", o, p, (long long)(a % d), x->cur) : str_f("%s%s %s", x->m < 0 ? "-" : "", o, x->cur);
}
static void same(Money *a, Money *b, int p) { if (strcmp(a->cur, b->cur)) crashf(p, "%s and %s are different currencies and cannot be mixed", a->cur, b->cur); }
static void ratio(double d, I *n, I *q, int *tiny, int pos) { // the exact value of a number as written, e.g. 0.09 is 9/100
  if (!isfinite(d)) rt_crash("Money cannot be multiplied by a number that is not finite", pos); char b[64]; JSDTOATempMem t; b[js_dtoa(b, d, 10, 0, JS_DTOA_FORMAT_FREE | JS_DTOA_EXP_ENABLED, &t)] = 0;
  const char *s = b; int neg = *s == '-', e = 0, f = 0; if (neg) s++; I m = 0; for (; *s && *s != 'e'; s++) { if (*s == '.') f = 1; else { m = m * 10 + *s - '0'; if (f) e--; } } if (*s == 'e') e += atoi(s + 1);
  *tiny = 0; *q = 1; for (; e > 0; e--) if (m && __builtin_mul_overflow(m, (I)10, &m)) rt_crash("This amount of money became too large", pos); if (e < -37) { *tiny = 1; e = 0; } for (; e < 0; e++) *q *= 10; *n = neg ? -m : m;
}
static I divr(I n, I d) { if (d < 0) { n = -n; d = -d; } int neg = n < 0; if (neg) n = -n; I q = n / d, r = n % d; if (r >= d - r) q++; return neg ? -q : q; } // half away from zero
static I mul(I a, I b, int p) { I r; if (__builtin_mul_overflow(a, b, &r)) rt_crash("This amount of money became too large", p); return r; }
V rt_addM(V a, V b, int p) { same(M(a), M(b), p); return money(M(a)->cur, (I)M(a)->m + M(b)->m, p); } V rt_subM(V a, V b, int p) { same(M(a), M(b), p); return money(M(a)->cur, (I)M(a)->m - M(b)->m, p); } V rt_negM(V a) { return money(M(a)->cur, -(I)M(a)->m, -1); }
V rt_mulM(V a, V x, int p) { I n, d; int t; if (!M(a)->m && isfinite(D(x))) return a; ratio(D(x), &n, &d, &t, p); return money(M(a)->cur, t ? 0 : divr(mul(M(a)->m, n, p), d), p); }
V rt_divM(V a, V x, int p) { I n, d; int t; if (D(x) == 0) rt_crash("Cannot divide by zero", p); if (isfinite(D(x)) && (!M(a)->m || fabs(D(x)) > 1e30)) return money(M(a)->cur, 0, p); ratio(D(x), &n, &d, &t, p); if (t) rt_crash("This amount of money became too large", p); return money(M(a)->cur, divr(mul(M(a)->m, d, p), n), p); }
V rt_ratioM(V a, V b, int p) { same(M(a), M(b), p); if (!M(b)->m) rt_crash("Cannot divide by zero", p); return N((double)M(a)->m / (double)M(b)->m); }
V s_interest(V a, V r, V f, V t) { double days = dayn(t) - dayn(f); if (days < 0) days = 0; I n, d; int z; ratio(D(r), &n, &d, &z, -1); return money(M(a)->cur, z ? 0 : divr(mul(mul(M(a)->m, n, -1), (I)days, -1), mul(d, 365, -1)), -1); }
V s_Money_currency(V a) { return str_c(M(a)->cur); }

// ---- numbers ----
V rt_div(V a, V b, int p) { if (D(b) == 0) rt_crash("Cannot divide by zero", p); return N(D(a) / D(b)); }
static int whole(double d) { return fabs(d) <= 9007199254740991.0 && d == (double)(int64_t)d; }
V rt_mod(V a, V b, int p) { double x = D(a), y = D(b); if (y == 0) rt_crash("Cannot divide by zero", p); if (x >= 0 && x <= 2147483647 && y > 0 && y <= 2147483647) { uint32_t i = x, j = y; if (i == x && j == y) return N(i % j); } if (whole(x) && whole(y)) { int64_t i = x, j = y, m = i % j; if (m && (m < 0) != (j < 0)) m += j; return N((double)m); } double m = fmod(x, y); if (m != 0 && (m < 0) != (y < 0)) m += y; return N(m + 0.0); }
V rt_idiv(V a, V b, int p) { double x = D(a), y = D(b); if (y == 0) rt_crash("Cannot divide by zero", p); if (whole(x) && whole(y)) { int64_t i = x, j = y, q = i / j; if (i % j && (i < 0) != (j < 0)) q--; return N((double)q); } return N(rt_int(floor(x / y), p)); }
V s_abs(V a) { return IS(a, K_MONEY) ? (M(a)->m < 0 ? rt_negM(a) : a) : N(fabs(D(a))); } V s_min(V a, V b) { return rt_cmp(b, a, -1) < 0 ? b : a; } V s_max(V a, V b) { return rt_cmp(b, a, -1) > 0 ? b : a; }
V s_sqrt(V a) { return N(sqrt(D(a))); } V s_pow(V a, V b) { return N(pow(D(a), D(b))); } V s_sin(V a) { return N(sin(D(a))); } V s_cos(V a) { return N(cos(D(a))); } V s_log(V a) { return N(log(D(a))); }
V s_floor(V a) { return N(rt_int(floor(D(a)), -1)); } V s_ceil(V a) { return N(rt_int(ceil(D(a)), -1) + 0.0); } V s_round(V a) { return N(rt_int(round(D(a)), -1) + 0.0); }
static int is_space(uint32_t c) { return lre_is_space(c); }
static void trim(Str *s, uint32_t *a, uint32_t *z) { *a = 0; *z = s->len; while (*a < *z) { const uint8_t *e; uint32_t c = utf8_decode_len((uint8_t *)s->s + *a, *z - *a, &e); if (!is_space(c)) break; *a = e - (uint8_t *)s->s; } while (*z > *a) { uint32_t q = *z - 1; while (q > *a && ((uint8_t)s->s[q] & 0xC0) == 0x80) q--; const uint8_t *e; if (!is_space(utf8_decode_len((uint8_t *)s->s + q, *z - q, &e))) break; *z = q; } }
V s_int(V a) { Str *s = STR(a); uint32_t i, z; trim(s, &i, &z); int neg = 0; if (i < z && (s->s[i] == '-' || s->s[i] == '+')) neg = s->s[i++] == '-'; if (i == z) return NIL; int64_t n = 0; for (; i < z; i++) { if (s->s[i] < '0' || s->s[i] > '9') return NIL; n = n * 10 + s->s[i] - '0'; if (n > 9007199254740991LL) return NIL; } return N((double)(neg ? -n : n) + 0.0); }
V s_float(V a) {
  Str *s = STR(a); uint32_t i, z; trim(s, &i, &z); uint32_t p = i; int d = 0; if (p < z && (s->s[p] == '-' || s->s[p] == '+')) p++; uint32_t b = p; while (p < z && s->s[p] >= '0' && s->s[p] <= '9') p++, d++; if (p < z && s->s[p] == '.') { p++; while (p < z && s->s[p] >= '0' && s->s[p] <= '9') p++, d++; } if (!d) return NIL;
  if (p < z && (s->s[p] | 32) == 'e') { p++; if (p < z && (s->s[p] == '-' || s->s[p] == '+')) p++; if (p == z) return NIL; while (p < z && s->s[p] >= '0' && s->s[p] <= '9') p++; if ((s->s[p - 1] | 32) == 'e' || s->s[p - 1] == '-' || s->s[p - 1] == '+') return NIL; } if (p != z) return NIL;
  char t[64], *q = z - b < 60 ? t : malloc(z - b + 1); memcpy(q, s->s + b, z - b); q[z - b] = 0; double r = strtod(q, NULL); if (q != t) free(q); if (!isfinite(r)) return NIL; return N(s->s[i] == '-' ? -r : r);
}
V s_clock(void) { struct timespec t; clock_gettime(CLOCK_REALTIME, &t); return N((double)(t.tv_sec * 1000LL + t.tv_nsec / 1000000)); }
int rt_entropy(void *p, size_t n);
V s_random(void) { uint64_t x; if (rt_entropy(&x, 8)) rt_crash("Random numbers are not available", -1); return N((double)(x >> 11) / 9007199254740992.0); }

// ---- lists: the newest copy can grow in place, older copies never change ----
static V list_v(Buf *b, int n) { List *l = gc_alloc(sizeof(List), 0); l->h.kind = K_LIST; l->h.n = n; l->b = b; return MK(l); }
static Buf *buf(size_t cap) { if (cap > 0x7ffffff0) rt_crash("This list became too long", -1); Buf *b = gc_alloc(sizeof(Buf) + cap * 8, 0); b->cap = cap; return b; }
V list_new(int cap) { return list_v(buf(cap < 2 ? 2 : cap), 0); }
#define LN(l) (LIST(l)->h.n)
#define LA(l) (LIST(l)->b->v)
static V add(V l, V x) { List *a = LIST(l); uint32_t n = a->h.n; Buf *b = a->b; if (b->n != n || n == b->cap) { Buf *c = buf(n < 4 ? 4 : (size_t)n * 2); memcpy(c->v, b->v, n * 8ul); c->n = n; b = c; } b->v[n] = x; b->n = n + 1; return list_v(b, n + 1); }
void list_push(V l, V x) { List *a = LIST(l); if (a->h.n == a->b->cap) { Buf *c = buf((size_t)a->h.n * 2); memcpy(c->v, a->b->v, a->h.n * 8ul); a->b = c; } a->b->v[a->h.n++] = x; a->b->n = a->h.n; }
V rt_list(int n, V *v) { Buf *b = buf(n); if (n) memcpy(b->v, v, n * 8ul); b->n = n; return list_v(b, n); }
int rt_list_n(V l) { return LN(l); } V rt_list_get(V l, int i) { return LA(l)[i]; }
V rt_concat(V a, V b) { if (LN(b) == 1) return add(a, LA(b)[0]); if (!LN(b)) return a; Buf *c = buf((size_t)LN(a) + LN(b)); c->n = LN(a) + LN(b); memcpy(c->v, LA(a), LN(a) * 8ul); memcpy(c->v + LN(a), LA(b), LN(b) * 8ul); return list_v(c, c->n); }
V rt_at(V l, V i, int p) { double d = D(i); if (d >= 0 && d < LN(l)) return LA(l)[(uint32_t)d]; crashf(p, "There is no item %s in a list of %u (counting starts at 0)", STR(num_text(d))->s, LN(l)); }
V rt_call(V f, int n, V a, V b) { void *p = ((Fn *)P(f))->f; return n == 0 ? ((V(*)(V))p)(f) : n == 1 ? ((V(*)(V, V))p)(f, a) : ((V(*)(V, V, V))p)(f, a, b); }
#define EACH(i, l) for (uint32_t i = 0; i < LN(l); i++)
V s_List_length(V l) { return N(LN(l)); } V s_List_is_empty(V l) { return B(!LN(l)); } V s_List_first(V l) { return LN(l) ? LA(l)[0] : NIL; } V s_List_last(V l) { return LN(l) ? LA(l)[LN(l) - 1] : NIL; }
V s_List_at(V l, V i) { return D(i) >= 0 && D(i) < LN(l) ? LA(l)[(uint32_t)D(i)] : NIL; } V s_List_add(V l, V x) { return add(l, x); }
V s_List_map(V l, V f) { V o = list_new(LN(l)); EACH(i, l) list_push(o, rt_call(f, 1, LA(l)[i], 0)); return o; } V s_List_keep(V l, V f) { V o = list_new(4); EACH(i, l) if (rt_call(f, 1, LA(l)[i], 0) == TRUE_) list_push(o, LA(l)[i]); return o; }
V s_List_fold(V l, V z, V f) { EACH(i, l) z = rt_call(f, 2, z, LA(l)[i]); return z; } V s_List_any(V l, V f) { EACH(i, l) if (rt_call(f, 1, LA(l)[i], 0) == TRUE_) return TRUE_; return FALSE_; } V s_List_all(V l, V f) { EACH(i, l) if (rt_call(f, 1, LA(l)[i], 0) != TRUE_) return FALSE_; return TRUE_; }
V s_List_find(V l, V f) { EACH(i, l) if (rt_call(f, 1, LA(l)[i], 0) == TRUE_) return LA(l)[i]; return NIL; } V s_List_contains(V l, V x) { EACH(i, l) if (rt_eq(LA(l)[i], x)) return TRUE_; return FALSE_; }
static void msort(V *k, V *v, V *tk, V *tv, uint32_t n) {
  if (n < 2) return; uint32_t h = n / 2, i = 0, j = h, o = 0; msort(k, v, tk, tv, h); msort(k + h, v + h, tk, tv, n - h); if (rt_cmp(k[h - 1], k[h], -1) <= 0) return;
  while (i < h || j < n) { uint32_t s = j >= n || (i < h && rt_cmp(k[i], k[j], -1) <= 0) ? i++ : j++; tk[o] = k[s]; tv[o++] = v[s]; } memcpy(k, tk, n * 8ul); memcpy(v, tv, n * 8ul);
}
static V sorted(V l, V f) { uint32_t n = LN(l); if (!n) return l; Buf *b = buf(n), *k = buf(n), *t = buf(n), *u = buf(n); b->n = n; memcpy(b->v, LA(l), n * 8ul); for (uint32_t i = 0; i < n; i++) k->v[i] = f == NIL ? b->v[i] : rt_call(f, 1, b->v[i], 0); msort(k->v, b->v, t->v, u->v, n); return list_v(b, n); }
V s_List_sort(V l) { return sorted(l, NIL); } V s_List_sort_by(V l, V f) { return sorted(l, f); }
V s_List_reverse(V l) { V o = list_new(LN(l)); for (uint32_t i = LN(l); i--;) list_push(o, LA(l)[i]); return o; }
V s_List_join(V l, V s) { if (!LN(l)) return str_c(""); uint32_t n = LN(l) * 2 - 1; Buf *b = buf(n); EACH(i, l) { b->v[i * 2] = LA(l)[i]; if (i) b->v[i * 2 - 1] = s; } return rt_text(n, b->v); }
static void span(double a, double z, uint32_t n, uint32_t *i, uint32_t *j) { if (a < 0) a += n; if (z < 0) z += n; *i = a < 0 ? 0 : a > n ? n : a; *j = z < 0 ? 0 : z > n ? n : z; if (*j < *i) *j = *i; }
V s_List_slice(V l, V a, V z) { uint32_t i, j; span(D(a), D(z), LN(l), &i, &j); return rt_list(j - i, LA(l) + i); }
V s_List_unique(V l) { HM *m = hm_new(); V o = list_new(4); EACH(i, l) { V x = LA(l)[i]; V k = isnum(x) || IS(x, K_STR) ? x : show(x, 1); if (hm_find(m, k) < 0) { hm_put(m, k, NIL); list_push(o, x); } } return o; }
V s_List_total(V l, V z) { EACH(i, l) z = IS(z, K_MONEY) ? rt_addM(z, LA(l)[i], -1) : N(D(z) + D(LA(l)[i])); if (isnum(z) && !isfinite(D(z))) rt_crash("This total became too large", -1); return z; }
V s_List_group_by(V l, V f) { HM *m = hm_new(); EACH(i, l) { V k = rt_call(f, 1, LA(l)[i], 0), g = hm_get(m, k); if (g == UNSET) hm_put(m, k, g = list_new(4)); list_push(g, LA(l)[i]); } return dict_from(m); }
V s_range(V a, V b) { V o = list_new(4); for (double i = D(a); i <= D(b); i++) list_push(o, N(i)); return o; }

// ---- maps ----
static uint32_t hash(V k) { if (IS(k, K_STR)) { Str *s = STR(k); if (!s->hash) { uint32_t h = 2166136261u; for (uint32_t i = 0; i < s->len; i++) h = (h ^ (uint8_t)s->s[i]) * 16777619u; s->hash = h ? h : 1; } return s->hash; } uint64_t x = IS(k, K_DAY) ? N(dayn(k)) : isnum(k) ? N(D(k) + 0.0) : k; x ^= x >> 32; x *= 0x9E3779B97F4A7C15ULL; return x >> 32; }
HM *hm_new(void) { return gc_alloc(sizeof(HM), 0); }
static void rehash(HM *m, uint32_t cap) { // also drops deleted entries
  V *k = gc_alloc(cap * 8ul, 0), *v = gc_alloc(cap * 8ul, 0); uint32_t n = 0; for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET) { k[n] = m->k[i]; v[n++] = m->v[i]; }
  uint32_t s = 8; while (s < cap * 2) s *= 2; m->ix = gc_alloc(s * 4ul, 1); m->mask = s - 1; m->k = k; m->v = v; m->n = n; m->cap = cap; for (uint32_t i = 0; i < n; i++) { uint32_t h = hash(k[i]) & m->mask; while (m->ix[h]) h = (h + 1) & m->mask; m->ix[h] = i + 1; }
}
int hm_find(HM *m, V k) { if (!m->ix) return -1; for (uint32_t h = hash(k) & m->mask; m->ix[h]; h = (h + 1) & m->mask) { V o = m->k[m->ix[h] - 1]; if (o != UNSET && rt_eq(o, k)) return m->ix[h] - 1; } return -1; }
V hm_get(HM *m, V k) { int i = hm_find(m, k); return i < 0 ? UNSET : m->v[i]; }
void hm_put(HM *m, V k, V v) { int i = hm_find(m, k); if (i >= 0) { m->v[i] = v; return; } if (m->n == m->cap) rehash(m, m->live * 2 < 8 ? 8 : m->live * 2); uint32_t h = hash(k) & m->mask; while (m->ix[h]) h = (h + 1) & m->mask; m->ix[h] = m->n + 1; m->k[m->n] = k; m->v[m->n++] = v; m->live++; }
void hm_del(HM *m, V k) { int i = hm_find(m, k); if (i >= 0) { m->k[i] = UNSET; m->v[i] = NIL; m->live--; } }
V dict_from(HM *m) { Dict *d = gc_alloc(sizeof(Dict), 0); d->h.kind = K_DICT; d->m = m; return MK(d); }
HM *dict_table(V v) { // the newest copy owns the table; reading an older copy winds the table back
  Dict *d = P(v); if (d->m) return d->m; Dict *prev = NULL, *x = d; while (!x->m) { Dict *n = x->next; x->next = prev; prev = x; x = n; }
  while (prev) { Dict *c = prev; prev = c->next; HM *m = x->m; V had = hm_get(m, c->key); if (c->val == UNSET) hm_del(m, c->key); else hm_put(m, c->key, c->val); x->m = NULL; x->next = c; x->key = c->key; x->val = had; c->m = m; c->next = NULL; x = c; } return d->m;
}
V rt_map(int n, V *v) { HM *m = hm_new(); for (int i = 0; i < n; i++) hm_put(m, v[i * 2], v[i * 2 + 1]); return dict_from(m); }
V s_Map_length(V d) { return N(dict_table(d)->live); } V s_Map_get(V d, V k) { V x = hm_get(dict_table(d), k); return x == UNSET ? NIL : x; } V s_Map_has(V d, V k) { return B(hm_find(dict_table(d), k) >= 0); }
V s_Map_put(V dv, V k, V v) { HM *m = dict_table(dv); V had = hm_get(m, k); hm_put(m, k, v); V o = dict_from(m); Dict *d = P(dv); d->m = NULL; d->next = P(o); d->key = k; d->val = had; return o; }
V s_Map_remove(V dv, V k) { HM *m = dict_table(dv), *c = hm_new(); for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET && !rt_eq(m->k[i], k)) hm_put(c, m->k[i], m->v[i]); return dict_from(c); }
V s_Map_keys(V d) { HM *m = dict_table(d); V o = list_new(m->live); for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET) list_push(o, m->k[i]); return o; } V s_Map_values(V d) { HM *m = dict_table(d); V o = list_new(m->live); for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET) list_push(o, m->v[i]); return o; }

// ---- records and functions ----
V rt_rec(const Type *t, V *v) { Rec *r = gc_alloc(sizeof(Rec) + t->n * 8ul, 0); r->kind = K_REC; r->n = t->n; r->t = t; if (t->n) memcpy(r->v, v, t->n * 8ul); return MK(r); }
V rt_with(V o, int n, V *v) { V c = rt_rec(((Rec *)P(o))->t, ((Rec *)P(o))->v); for (int i = 0; i < n; i++) SLOT(c, (int)D(v[i * 2])) = v[i * 2 + 1]; return c; }
V rt_fn(void *f, int n, V *v) { Fn *r = gc_alloc(sizeof(Fn) + n * 8ul, 0); r->kind = K_FN; r->n = n; r->f = f; if (n) memcpy(r->e, v, n * 8ul); return MK(r); }
V rt_box(V v) { Hdr *b = gc_alloc(16, 0); b->kind = K_BOX; *(V *)(b + 1) = v; return MK(b); } void rt_roots(V *p, int n) { gc_root(p, n * 8ul); }
V rt_some(V v, int p) { if (v == NIL) rt_crash("This value is nothing now", p); return v; } int rt_is(V v, const char *o) { return !strcmp(STR(v)->s, o); } V rt_id(V h) { return ((Fact *)P(h))->id; }

// ---- comparing and showing ----
int rt_eq(V a, V b) {
  if (isnum(a) || isnum(b)) return isnum(a) && isnum(b) && D(a) == D(b); if (a == b) return 1; if (a < PTAG || b < PTAG) return 0; Hdr *x = P(a), *y = P(b); if (x->kind != y->kind) return 0;
  switch (x->kind) {
    case K_STR: return STR(a)->len == STR(b)->len && !memcmp(STR(a)->s, STR(b)->s, STR(a)->len); case K_DAY: return dayn(a) == dayn(b); case K_MONEY: return M(a)->m == M(b)->m && !strcmp(M(a)->cur, M(b)->cur); case K_FACT: return rt_eq(((Fact *)x)->t, ((Fact *)y)->t) && rt_eq(((Fact *)x)->id, ((Fact *)y)->id);
    case K_LIST: if (x->n != y->n) return 0; EACH(i, a) if (!rt_eq(LA(a)[i], LA(b)[i])) return 0; return 1; case K_REC: if (((Rec *)x)->t != ((Rec *)y)->t) return 0; for (unsigned i = 0; i < x->n; i++) if (!rt_eq(((Rec *)x)->v[i], ((Rec *)y)->v[i])) return 0; return 1; case K_JSON: case K_HTML: case K_SQL: return rt_eq(((JsonV *)x)->v, ((JsonV *)y)->v); case K_BYTES: return x->n == y->n && !memcmp(((Bytes *)x)->b, ((Bytes *)y)->b, x->n);
    case K_DICT: { V k = s_Map_keys(a), v = s_Map_values(a); HM *m = dict_table(b); if (LN(k) != m->live) return 0; EACH(i, k) { V o = hm_get(m, LA(k)[i]); if (o == UNSET || !rt_eq(LA(v)[i], o)) return 0; } return 1; }
  } return 0;
}
double rt_cmp(V a, V b, int p) { if (isnum(a)) return D(a) < D(b) ? -1 : D(a) > D(b); if (IS(a, K_DAY)) return dayn(a) - dayn(b); if (IS(a, K_MONEY)) { same(M(a), M(b), p); return M(a)->m < M(b)->m ? -1 : M(a)->m > M(b)->m; } uint32_t n = STR(a)->len < STR(b)->len ? STR(a)->len : STR(b)->len; int c = memcmp(STR(a)->s, STR(b)->s, n); return c ? c : (double)STR(a)->len - STR(b)->len; }
static void jout(Sb *b, V v);
static void sh(Sb *b, V v, int in) {
  if (isnum(v)) { Str *s = STR(num_text(D(v))); sb(b, s->s, s->len); return; } if (v < PTAG) { SBS(b, v == TRUE_ ? "true" : v == FALSE_ ? "false" : "nothing"); return; } Hdr *h = P(v); char t[40];
  switch (h->kind) {
    case K_STR: if (in) jstr(b, v); else sb(b, STR(v)->s, STR(v)->len); break; case K_DAY: day_text(v, t); SBS(b, t); break; case K_MONEY: SBS(b, STR(money_pretty(v))->s); break; case K_FN: SBS(b, "<function>"); break; case K_TASK: SBS(b, "<task>"); break;
    case K_FACT: { Fact *f = (Fact *)h; sb(b, STR(f->t)->s, STR(f->t)->len); sb(b, " ", 1); sb(b, STR(f->id)->s, STR(f->id)->len); break; } case K_JSON: jout(b, v); break; case K_HTML: sb(b, STR(((Wrap *)h)->v)->s, STR(((Wrap *)h)->v)->len); break; case K_SQL: { V l = ((Wrap *)h)->v; EACH(i, l) if (i % 2) SBS(b, "?"); else sb(b, STR(LA(l)[i])->s, STR(LA(l)[i])->len); break; } case K_DB: case K_REDIS: case K_MONGO: SBS(b, "<database>"); break; case K_SOCKET: SBS(b, "<connection>"); break; case K_BYTES: sprintf(t, "<%u bytes>", h->n); SBS(b, t); break;
    case K_LIST: sb(b, "[", 1); EACH(i, v) { if (i) sb(b, ", ", 2); sh(b, LA(v)[i], 1); } sb(b, "]", 1); break; case K_REC: { Rec *r = (Rec *)h; SBS(b, r->t->name); if (!r->n) break; sb(b, "(", 1); for (unsigned i = 0; i < r->n; i++) { if (i) sb(b, ", ", 2); SBS(b, r->t->fields[i]); sb(b, ": ", 2); sh(b, r->v[i], 1); } sb(b, ")", 1); break; }
    case K_DICT: { V k = s_Map_keys(v), x = s_Map_values(v); sb(b, "{", 1); EACH(i, k) { if (i) sb(b, ", ", 2); sh(b, LA(k)[i], 1); sb(b, ": ", 2); sh(b, LA(x)[i], 1); } sb(b, "}", 1); break; }
  }
}
V show(V v, int in) { if (!in && IS(v, K_STR)) return v; if (isnum(v)) return num_text(D(v)); Sb b = { 0 }; sh(&b, v, in); return sb_done(&b); }
V s_text(V v) { return show(v, 0); }

// ---- JSON ----
static void jout(Sb *b, V v) {
  if (isnum(v)) { if (!isfinite(D(v))) SBS(b, "null"); else sh(b, v, 0); return; } if (v < PTAG) { SBS(b, v == TRUE_ ? "true" : v == FALSE_ ? "false" : "null"); return; } Hdr *h = P(v);
  switch (h->kind) {
    case K_LIST: sb(b, "[", 1); EACH(i, v) { if (i) sb(b, ",", 1); jout(b, LA(v)[i]); } sb(b, "]", 1); break; case K_DICT: { V k = s_Map_keys(v), x = s_Map_values(v); sb(b, "{", 1); EACH(i, k) { if (i) sb(b, ",", 1); jstr(b, show(LA(k)[i], 0)); sb(b, ":", 1); jout(b, LA(x)[i]); } sb(b, "}", 1); break; }
    case K_REC: { Rec *r = (Rec *)h; if (r->t->choice && !r->n) { jstr(b, str_c(r->t->name)); break; } sb(b, "{", 1); if (r->t->choice) { SBS(b, "\"kind\":"); jstr(b, str_c(r->t->name)); } for (unsigned i = 0; i < r->n; i++) { if (i || r->t->choice) sb(b, ",", 1); jstr(b, str_c(r->t->fields[i])); sb(b, ":", 1); jout(b, r->v[i]); } sb(b, "}", 1); break; }
    case K_JSON: jout(b, ((JsonV *)h)->v); break; case K_BYTES: jstr(b, s_Bytes_base64(v)); break; case K_FACT: jstr(b, ((Fact *)h)->id); break; case K_MONEY: jstr(b, money_plain(v)); break; default: jstr(b, show(v, 0));
  }
}
V json_of(V v) { Sb b = { 0 }; jout(&b, v); return sb_done(&b); } V s_to_json(V v) { return json_of(v); }
typedef struct { const char *p, *z, *err; int depth; } J;
static void ws(J *j) { while (j->p < j->z && (*j->p == ' ' || *j->p == '\n' || *j->p == '\r' || *j->p == '\t')) j->p++; }
#define jv jv_new
V jv_new(V v) { JsonV *o = gc_alloc(sizeof(JsonV), 0); o->h.kind = K_JSON; o->v = v; return MK(o); }
static int hex4(J *j, uint32_t *o) { if (j->z - j->p < 4) return 0; *o = 0; for (int i = 0; i < 4; i++) { char c = *j->p++; int d = c >= '0' && c <= '9' ? c - '0' : (c | 32) >= 'a' && (c | 32) <= 'f' ? (c | 32) - 'a' + 10 : -1; if (d < 0) return 0; *o = *o * 16 + d; } return 1; }
static V jstring(J *j) {
  Sb b = { 0 }; j->p++; for (;;) { if (j->p >= j->z) goto bad; uint8_t c = *j->p; if (c == '"') { j->p++; return sb_done(&b); } if (c < 32) goto bad; if (c != '\\') { sb(&b, j->p++, 1); continue; } if (++j->p >= j->z) goto bad; c = *j->p++; const char *f = "\"\\/bfnrt", *t = "\"\\/\b\f\n\r\t", *q = c ? strchr(f, c) : NULL; if (q) { sb(&b, t + (q - f), 1); continue; } uint32_t u, w; if (c != 'u' || !hex4(j, &u)) goto bad;
    if (u >= 0xD800 && u < 0xDC00 && j->z - j->p >= 6 && j->p[0] == '\\' && j->p[1] == 'u') { const char *s = j->p; j->p += 2; if (!hex4(j, &w)) goto bad; if (w >= 0xDC00 && w < 0xE000) u = 0x10000 + ((u - 0xD800) << 10) + (w - 0xDC00); else { j->p = s; u = 0xFFFD; } } else if (u >= 0xD800 && u < 0xE000) u = 0xFFFD; uint8_t e[8]; sb(&b, (char *)e, utf8_encode(e, u)); }
bad: free(b.p); j->err = "text"; return NIL;
}
static V jval(J *j) {
  ws(j); if (j->p >= j->z) { j->err = "end"; return NIL; } char c = *j->p; if (++j->depth > 1000) { j->err = "deep"; return NIL; } V r = NIL;
  if (c == '"') r = jv(jstring(j)); else if (c == '[') { r = list_new(4); j->p++; ws(j); if (j->p < j->z && *j->p == ']') j->p++; else for (;;) { V x = jval(j); if (j->err) return NIL; list_push(r, x); ws(j); if (j->p < j->z && *j->p == ',') { j->p++; continue; } if (j->p < j->z && *j->p == ']') { j->p++; break; } j->err = "list"; return NIL; } r = jv(r); }
  else if (c == '{') { HM *m = hm_new(); j->p++; ws(j); if (j->p < j->z && *j->p == '}') j->p++; else for (;;) { ws(j); if (j->p >= j->z || *j->p != '"') { j->err = "key"; return NIL; } V k = jstring(j); if (j->err) return NIL; ws(j); if (j->p >= j->z || *j->p++ != ':') { j->err = "key"; return NIL; } V x = jval(j); if (j->err) return NIL; hm_put(m, k, x); ws(j); if (j->p < j->z && *j->p == ',') { j->p++; continue; } if (j->p < j->z && *j->p == '}') { j->p++; break; } j->err = "object"; return NIL; } r = jv(dict_from(m)); }
  else if (c == '-' || (c >= '0' && c <= '9')) { const char *s = j->p, *p = s; if (*p == '-') p++; if (p < j->z && *p == '0') p++; else { if (p >= j->z || *p < '1' || *p > '9') { j->err = "number"; return NIL; } while (p < j->z && *p >= '0' && *p <= '9') p++; } if (p < j->z && *p == '.') { p++; const char *q = p; while (p < j->z && *p >= '0' && *p <= '9') p++; if (p == q) { j->err = "number"; return NIL; } } if (p < j->z && (*p | 32) == 'e') { p++; if (p < j->z && (*p == '-' || *p == '+')) p++; const char *q = p; while (p < j->z && *p >= '0' && *p <= '9') p++; if (p == q) { j->err = "number"; return NIL; } } r = jv(N(strtod(s, NULL))); j->p = p; }
  else { static const struct { const char *w; V v; } W[] = { { "true", TRUE_ }, { "false", FALSE_ }, { "null", NIL } }; int ok = 0; for (int i = 0; i < 3; i++) { size_t n = strlen(W[i].w); if ((size_t)(j->z - j->p) >= n && !memcmp(j->p, W[i].w, n)) { r = jv(W[i].v); j->p += n; ok = 1; break; } } if (!ok) j->err = "word"; }
  j->depth--; return j->err ? NIL : r;
}
V json_parse(const char *s, size_t n, const char **err) { J j = { s, s + n, NULL, 0 }; V v = jval(&j); if (!j.err) { ws(&j); if (j.p != j.z) j.err = "extra"; } *err = j.err; return v; }
V s_parse_json(V s) { const char *e; V v = json_parse(STR(s)->s, STR(s)->len, &e); if (e) failf("This text is not valid JSON"); return v; }
#define JV(j) (((JsonV *)P(j))->v)
V s_Json_get(V j, V k) { if (!IS(JV(j), K_DICT)) return NIL; return s_Map_get(JV(j), k); } V s_Json_text(V j) { return IS(JV(j), K_STR) ? JV(j) : NIL; } V s_Json_float(V j) { return isnum(JV(j)) ? JV(j) : NIL; } V s_Json_int(V j) { return isnum(JV(j)) && whole(D(JV(j))) ? JV(j) : NIL; } V s_Json_bool(V j) { return JV(j) == TRUE_ || JV(j) == FALSE_ ? JV(j) : NIL; } V s_Json_list(V j) { return IS(JV(j), K_LIST) ? JV(j) : NIL; }

// ---- text functions ----
static const char *find(const char *h, size_t hn, const char *n, size_t nn) { return nn > hn ? NULL : nn == 0 ? h : memmem(h, hn, n, nn); }
V s_Text_length(V a) { return N(cps(STR(a))); } V s_Text_is_empty(V a) { return B(!STR(a)->len); } V s_Text_contains(V a, V b) { return B(find(STR(a)->s, STR(a)->len, STR(b)->s, STR(b)->len) != NULL); }
V s_Text_starts_with(V a, V b) { return B(STR(a)->len >= STR(b)->len && !memcmp(STR(a)->s, STR(b)->s, STR(b)->len)); } V s_Text_ends_with(V a, V b) { return B(STR(a)->len >= STR(b)->len && !memcmp(STR(a)->s + STR(a)->len - STR(b)->len, STR(b)->s, STR(b)->len)); }
static int last_sigma(const uint8_t *from, const uint8_t *at, const uint8_t *next, const uint8_t *z) { // Greek has a special letter for the end of a word
  const uint8_t *p = at; int before = 0; while (p > from) { do p--; while (p > from && (*p & 0xC0) == 0x80); const uint8_t *e; uint32_t c = utf8_decode(p, &e); if (lre_is_case_ignorable(c)) continue; before = lre_is_cased(c); break; } if (!before) return 0;
  while (next < z) { uint32_t c = utf8_decode(next, &next); if (!lre_is_case_ignorable(c)) return !lre_is_cased(c); } return 1;
}
static V conv(V a, int lower) { Str *s = STR(a); Sb b = { 0 }; const uint8_t *p = (uint8_t *)s->s, *z = p + s->len; while (p < z) { const uint8_t *at = p; uint32_t r[LRE_CC_RES_LEN_MAX], c = utf8_decode(p, &p); int n = lre_case_conv(r, c, lower); if (lower && c == 0x3A3 && last_sigma((uint8_t *)s->s, at, p, z)) r[0] = 0x3C2; for (int i = 0; i < n; i++) { uint8_t e[8]; sb(&b, (char *)e, utf8_encode(e, r[i])); } } return sb_done(&b); }
V s_Text_upper(V a) { return conv(a, 0); } V s_Text_lower(V a) { return conv(a, 1); } V s_Text_trim(V a) { uint32_t i, z; trim(STR(a), &i, &z); return i == 0 && z == STR(a)->len ? a : str_n(STR(a)->s + i, z - i); }
V s_Text_chars(V a) { V o = list_new(STR(a)->len); for (uint32_t i = 0; i < STR(a)->len;) { int n = clen(STR(a)->s[i]); list_push(o, str_n(STR(a)->s + i, n)); i += n; } return o; }
V s_Text_split(V a, V s) { if (!STR(s)->len) return s_Text_chars(a); V o = list_new(4); const char *p = STR(a)->s, *z = p + STR(a)->len, *q; while ((q = find(p, z - p, STR(s)->s, STR(s)->len))) { list_push(o, str_n(p, q - p)); p = q + STR(s)->len; } list_push(o, str_n(p, z - p)); return o; }
V s_Text_replace(V a, V s, V r) { return STR(s)->len ? s_List_join(s_Text_split(a, s), r) : a; } V s_Text_slice(V a, V b, V c) { uint32_t i, j; span(D(b), D(c), cps(STR(a)), &i, &j); i = at_cp(STR(a), i); j = at_cp(STR(a), j); return str_n(STR(a)->s + i, j - i); }
V s_Text_lines(V a) { V l = s_Text_split(a, str_c("\n")); EACH(i, l) { Str *s = STR(LA(l)[i]); if (i + 1 < LN(l) && s->len && s->s[s->len - 1] == '\r') LA(l)[i] = str_n(s->s, s->len - 1); } return l; }
V s_Text_repeat(V a, V n) { double k = D(n); if (k < 0) rt_crash("repeat needs zero or more", -1); if (k * STR(a)->len > 0x7fffff00) rt_crash("This text became too long", -1); char *o; V r = str_raw((size_t)k * STR(a)->len, &o); for (size_t i = 0; i < (size_t)k; i++) memcpy(o + i * STR(a)->len, STR(a)->s, STR(a)->len); return r; }
static V fill(V a, V w, V f) { double n = D(w) - cps(STR(a)); if (n <= 0 || !STR(f)->len) return NIL; int k = cps(STR(f)); return s_Text_slice(s_Text_repeat(f, N(ceil(n / k))), N(0), N(n)); }
V s_Text_pad_left(V a, V w, V f) { V p = fill(a, w, f); return p == NIL ? a : rt_text(2, (V[]){ p, a }); } V s_Text_pad_right(V a, V w, V f) { V p = fill(a, w, f); return p == NIL ? a : rt_text(2, (V[]){ a, p }); }

// ---- the world outside ----
V s_args(void) { V o = list_new(4); for (int i = 0; i < rt_argc; i++) list_push(o, str_c(rt_argv[i])); return o; } V s_env(V n) { const char *s = getenv(rt_c_text(n)); return s ? str_c(s) : NIL; }
V s_ask(V q) { out(STR(q)->s, STR(q)->len); out(" ", 1); out_flush(); Sb b = { 0 }; char c; for (;;) { ssize_t r = read(0, &c, 1); if (r < 0 && errno == EINTR) continue; if (r <= 0 || c == '\n') break; sb(&b, &c, 1); } if (b.n && b.p[b.n - 1] == '\r') b.n--; return sb_done(&b); }
static const char *why(void) { return errno == ENOENT ? "it does not exist" : errno == EACCES ? "you do not have permission" : errno == EISDIR ? "it is a folder" : strerror(errno); }
V s_read_file(V p) { FILE *f = fopen(rt_c_text(p), "rb"); if (!f) failf("Cannot read %s: %s", STR(p)->s, why()); Sb b = { 0 }; char t[65536]; size_t n; while ((n = fread(t, 1, sizeof t, f))) sb(&b, t, n); int e = ferror(f); int en = errno; fclose(f); if (e) { free(b.p); errno = en; failf("Cannot read %s: %s", STR(p)->s, why()); } return sb_done(&b); }
V s_write_file(V p, V s) { FILE *f = fopen(rt_c_text(p), "wb"); if (!f) failf("Cannot write %s: %s", STR(p)->s, why()); int bad = fwrite(STR(s)->s, 1, STR(s)->len, f) != STR(s)->len; if (fclose(f) || bad) failf("Cannot write %s: %s", STR(p)->s, why()); return NIL; } V s_file_exists(V p) { return B(!access(rt_c_text(p), F_OK)); }
