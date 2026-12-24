// The wider library: typed JSON, safe HTML, secrets, patterns, CSV, files and commands.
#include "rt.h"
#include "net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include "mbedtls/pkcs5.h"
#include "cutils.h"
#define lre_exec m_lre_exec
#define lre_compile m_lre_compile
#define lre_get_capture_count m_lre_get_capture_count
#define lre_get_alloc_count m_lre_get_alloc_count
#include "libregexp.h"
#undef lre_is_space
void sha256_hex(const char *s, size_t n, const char *s2, size_t n2, char *out);
typedef struct { char *p; size_t n, c; } Sb;
static void sb(Sb *b, const char *s, size_t n) { if (b->n + n + 1 > b->c) { b->c = (b->n + n + 1) * 2; b->p = realloc(b->p, b->c); if (!b->p) abort(); } memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0; }
static V done(Sb *b) { V v = str_n(b->p ? b->p : "", b->n); free(b->p); return v; }
static V wrap(int k, V v) { Wrap *w = gc_alloc(sizeof *w, 0); w->h.kind = k; w->v = v; return MK(w); }

// ---- reading JSON into types ----
typedef struct Way { struct Way *up; const char *name; int index; } Way;
static V way(Way *w) { if (!w) return str_c(""); V u = way(w->up); if (w->name) return STR(u)->len ? str_f("%s.%s", STR(u)->s, w->name) : str_c(w->name); return str_f("%s[%d]", STR(u)->s, w->index); }
static void bad(Way *w, const char *want, V got) { V p = way(w); const char *g = got == UNSET ? "it is missing" : got == NIL ? "it is null" : isnum(got) ? "it is a number" : IS(got, K_STR) ? "it is a text" : IS(got, K_LIST) ? "it is a list" : IS(got, K_DICT) ? "it is an object" : "it is true or false"; failf("%s should be %s, but %s", STR(p)->len ? STR(p)->s : "This JSON", want, g); }
static const char *skip(const char *s) { while (*s == '?' || *s == '[' || *s == '{') s++; if (*s == '#' || *s == '|') { while (*s != ';') s++; } return s + 1; }
static V read_as(const char *s, V j, Way *w);
static V fields(const Type *t, V d, Way *w) { V v[256]; for (int i = 0; i < t->n && i < 256; i++) { V x = s_Map_get(d, str_c(t->fields[i])); Way n = { w, t->fields[i], 0 }; const char *sp = t->specs[i]; if (x == NIL && *sp != '?') bad(&n, "there", UNSET); v[i] = x == NIL ? NIL : read_as(sp, x, &n); } return rt_rec(t, v); }
V json_as(const char *shape, V json) { return read_as(shape, json, NULL); }
static V read_as(const char *s, V jv, Way *w) {
  V j = ((JsonV *)P(jv))->v; double n;
  switch (*s) {
    case '?': return j == NIL ? NIL : read_as(s + 1, jv, w); case 'j': return jv; case 'i': if (!isnum(j) || D(j) != floor(D(j)) || fabs(D(j)) > 9007199254740991.0) bad(w, "a whole number", j); return j; case 'f': if (!isnum(j)) bad(w, "a number", j); return j; case 't': if (!IS(j, K_STR)) bad(w, "a text", j); return j; case 'b': if (j != TRUE_ && j != FALSE_) bad(w, "true or false", j); return j;
    case 'y': { V b = IS(j, K_STR) ? s_bytes_from_base64(j) : NIL; if (b == NIL) bad(w, "base64 text", j); return b; }
    case 'd': if (!IS(j, K_STR)) bad(w, "a date like 2026-12-24", j); else { V d = s_date(j); if (d == NIL) failf("%s should be a date like 2026-12-24, but it is %s", STR(way(w))->s, STR(show(j, 1))->s); return d; } break;
    case 'm': { extern V money_try(V); V m = IS(j, K_STR) ? money_try(j) : NIL; if (m == NIL) failf("%s should be money like \"12.50 USD\", but it is %s", STR(way(w))->s, STR(show(j, 1))->s); return m; }
    case '[': { if (!IS(j, K_LIST)) bad(w, "a list", j); V o = list_new(rt_list_n(j)); for (int i = 0; i < rt_list_n(j); i++) { Way x = { w, NULL, i }; list_push(o, read_as(s + 1, rt_list_get(j, i), &x)); } return o; }
    case '{': { if (!IS(j, K_DICT)) bad(w, "an object", j); HM *m = hm_new(); V k = s_Map_keys(j); for (int i = 0; i < rt_list_n(k); i++) { V key = rt_list_get(k, i); Way x = { w, STR(key)->s, 0 }; hm_put(m, key, read_as(s + 1, s_Map_get(j, key), &x)); } return dict_from(m); }
    case '#': { if (!IS(j, K_DICT)) bad(w, "an object", j); return fields(rt_prog->types[atoi(s + 1)], j, w); }
    case '|': { V k = IS(j, K_DICT) ? s_Map_get(j, str_c("kind")) : NIL; V name = IS(j, K_STR) ? j : k == NIL ? NIL : ((JsonV *)P(k))->v; for (const char *p = s; *p && *p != ';'; p++) { const Type *t = rt_prog->types[strtol(p + 1, (char **)&p, 10)]; p--; if (IS(name, K_STR) && !strcmp(t->name, STR(name)->s) && (t->n != 0) == IS(j, K_DICT)) return t->n ? fields(t, j, w) : rt_rec(t, NULL); if (p[1] == ';') break; } if (IS(name, K_STR)) failf("%s: there is no option called %s", STR(way(w))->len ? STR(way(w))->s : "This JSON", STR(name)->s); bad(w, "one of the options", j); }
  } (void)n; (void)skip; return NIL;
}
V s_from_json(V shape, V text) { return read_as(STR(shape)->s, s_parse_json(text), NULL); }

// ---- sql and html texts, where values can never become code ----
V rt_sql(int n, V *v) { // sql texts inside sql texts are joined
  V o = list_new(n), last = v[0]; for (int i = 1; i < n; i += 2) { if (IS(v[i], K_SQL)) { V l = WRAP(v[i]); int m = rt_list_n(l); last = rt_text(2, (V[]){ last, rt_list_get(l, 0) }); for (int j = 1; j < m; j += 2) { list_push(o, last); list_push(o, rt_list_get(l, j)); last = rt_list_get(l, j + 1); } last = rt_text(2, (V[]){ last, v[i + 1] }); } else { list_push(o, last); list_push(o, v[i]); last = v[i + 1]; } } list_push(o, last); return wrap(K_SQL, o);
}
V rt_sqlList(V l, V type) { int n = rt_list_n(l); if (!n) return wrap(K_SQL, rt_list(1, (V[]){ str_f("select cast(null as %s) where 1 = 0", STR(type)->s) })); V o = list_new(n * 2 + 1); for (int i = 0; i < n; i++) { list_push(o, str_c(i ? ", " : "")); list_push(o, rt_list_get(l, i)); } list_push(o, str_c("")); return wrap(K_SQL, o); }
V s_unsafe_sql(V s) { return wrap(K_SQL, rt_list(1, &s)); } V s_unsafe_html(V s) { return wrap(K_HTML, s); }
static void esc(Sb *b, V s) { Str *t = STR(s); for (uint32_t i = 0; i < t->len; i++) { char c = t->s[i]; const char *e = c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : c == '"' ? "&quot;" : c == '\'' ? "&#39;" : NULL; if (e) sb(b, e, strlen(e)); else sb(b, &c, 1); } }
static int link_attr(Sb *b) { // is the value about to start an address, as in href="
  if (!b->n) return 0; size_t i = b->n; char q = b->p[--i]; if (q != '"' && q != '\'') return 0; while (i && strchr(" \t\r\n", b->p[i - 1])) i--; if (!i || b->p[i - 1] != '=') return 0; i--; while (i && strchr(" \t\r\n", b->p[i - 1])) i--; size_t z = i; while (i && (b->p[i - 1] | 32) >= 'a' && (b->p[i - 1] | 32) <= 'z') i--; static const char *a[] = { "href", "src", "action", "formaction", "poster", "data", "ping" }; for (int k = 0; k < 7; k++) if (z - i == strlen(a[k]) && !strncasecmp(b->p + i, a[k], z - i)) return 1; return 0;
}
static int safe_link(V s) { const char *p = STR(s)->s, *z = p + STR(s)->len; size_t n = 0; for (; p < z; p++) { if (*p == ':') break; if (*p == '/' || *p == '?' || *p == '#') return 1; if ((unsigned char)*p <= 32) return 0; n++; } if (p == z) return 1; const char *ok[] = { "http", "https", "mailto", "tel" }; for (int i = 0; i < 4; i++) if (n == strlen(ok[i]) && !strncasecmp(p - n, ok[i], n)) return 1; return 0; }
V rt_html(int n, V *v) { Sb b = { 0 }; for (int i = 0; i < n; i++) { if (i % 2 == 0) { sb(&b, STR(v[i])->s, STR(v[i])->len); continue; } V x = v[i]; if (x == NIL) continue; if (IS(x, K_HTML)) { sb(&b, STR(WRAP(x))->s, STR(WRAP(x))->len); continue; } if (IS(x, K_LIST) && rt_list_n(x) && IS(rt_list_get(x, 0), K_HTML)) { for (int j = 0; j < rt_list_n(x); j++) { V y = WRAP(rt_list_get(x, j)); sb(&b, STR(y)->s, STR(y)->len); } continue; } if (IS(x, K_LIST) && !rt_list_n(x)) continue; x = show(x, 0); if (link_attr(&b) && !safe_link(x)) { sb(&b, "#blocked", 8); continue; } esc(&b, x); } return wrap(K_HTML, done(&b)); }
V s_join_html(V l) { V v[3] = { str_c(""), l, str_c("") }; return rt_html(3, v); }
V s_html_response(V h, V st) { Sb b = { 0 }; if (strncasecmp(STR(WRAP(h))->s, "<!doctype", 9)) sb(&b, "<!doctype html>\n", 16); sb(&b, STR(WRAP(h))->s, STR(WRAP(h))->len); return rt_response(st, done(&b), str_c("text/html"), NIL, NIL, NIL); }
V s_json_response(V v, V st) { return rt_response(st, json_of(v), str_c("application/json"), NIL, NIL, NIL); } V s_redirect(V to) { HM *m = hm_new(); hm_put(m, str_c("location"), to); return rt_response(N(303), str_c(""), str_c(""), dict_from(m), NIL, NIL); }
V s_parse_form(V a) { HM *m = hm_new(); const char *p = STR(a)->s, *z = p + STR(a)->len; while (p < z) { const char *e = memchr(p, '&', z - p); if (!e) e = z; const char *q = memchr(p, '=', e - p); if (e > p) hm_put(m, percent(p, (q ? q : e) - p, 1), q ? percent(q + 1, e - q - 1, 1) : str_c("")); p = e + 1; } return dict_from(m); }
V s_cookie(V r, V name) { V h = SLOT(r, 4); if (h == NIL) return NIL; h = s_Map_get(h, str_c("cookie")); if (h == NIL) return NIL; V l = s_Text_split(h, str_c(";")); for (int i = 0; i < rt_list_n(l); i++) { V x = s_Text_trim(rt_list_get(l, i)); char *q = strchr(STR(x)->s, '='); if (q && (size_t)(q - STR(x)->s) == STR(name)->len && !memcmp(STR(x)->s, STR(name)->s, STR(name)->len)) return str_n(q + 1, STR(x)->s + STR(x)->len - q - 1); } return NIL; }

// ---- secrets ----
static const char HX[] = "0123456789abcdef"; static V hex(const uint8_t *b, size_t n) { char *o; V v = str_raw(n * 2, &o); for (size_t i = 0; i < n; i++) { o[i * 2] = HX[b[i] >> 4]; o[i * 2 + 1] = HX[b[i] & 15]; } return v; }
static int unhex(const char *s, size_t n, uint8_t *o) { for (size_t i = 0; i < n; i++) { const char *p = strchr(HX, s[i]); if (!p || !s[i]) return 0; o[i / 2] = i % 2 ? o[i / 2] | (p - HX) : (p - HX) << 4; } return 1; }
int sha_hex(const char *s, size_t n, uint8_t *o) { return unhex(s, n, o); }
V s_sha256(V a) { char h[65]; sha256_hex(STR(a)->s, STR(a)->len, "", 0, h); return str_c(h); }
void hmac256(const uint8_t *k, size_t kn, const char *m, size_t mn, uint8_t *o) { uint8_t p[96] = { 0 }, x[32]; char h[65]; if (kn > 64) { sha256_hex((char *)k, kn, "", 0, h); unhex(h, 64, p); } else memcpy(p, k, kn); for (int i = 0; i < 64; i++) p[i] ^= 0x36; sha256_hex((char *)p, 64, m, mn, h); unhex(h, 64, x); for (int i = 0; i < 64; i++) p[i] ^= 0x36 ^ 0x5c; sha256_hex((char *)p, 64, (char *)x, 32, h); unhex(h, 64, o); }
V s_hmac_sha256(V k, V m) { uint8_t o[32]; hmac256((uint8_t *)STR(k)->s, STR(k)->len, STR(m)->s, STR(m)->len, o); return hex(o, 32); }
static int equal(const void *a, const void *b, size_t n) { const volatile uint8_t *x = a, *y = b; uint8_t d = 0; for (size_t i = 0; i < n; i++) d |= x[i] ^ y[i]; return !d; }
V s_same_secret(V a, V b) { return B(STR(a)->len == STR(b)->len && equal(STR(a)->s, STR(b)->s, STR(a)->len)); }
static void rnd(void *p, size_t n) { if (rt_entropy(p, n)) rt_crash("Random numbers are not available", -1); }
V s_random_token(V n) { double d = D(n); if (d < 1 || d > 1024) rt_crash("random_token needs 1 to 1024 bytes", -1); uint8_t b[1024]; rnd(b, d); return hex(b, d); }
V s_uuid(void) { uint8_t b[16]; rnd(b, 16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const char *h = STR(hex(b, 16))->s; return str_f("%.8s-%.4s-%.4s-%.4s-%s", h, h + 8, h + 12, h + 16, h + 20); }
typedef struct { const char *pw; size_t n; uint8_t salt[16], out[32]; unsigned it; int e; } Kdf; static void kdf(void *p) { Kdf *k = p; k->e = mbedtls_pkcs5_pbkdf2_hmac_ext(MBEDTLS_MD_SHA256, (const uint8_t *)k->pw, k->n, k->salt, 16, k->it, 32, k->out); }
V s_hash_password(V p) { Kdf k = { STR(p)->s, STR(p)->len, { 0 }, { 0 }, 600000, 0 }; rnd(k.salt, 16); co_work(kdf, &k); if (k.e) rt_crash("The password could not be protected", -1); return str_f("pbkdf2-sha256$%u$%s$%s", k.it, STR(hex(k.salt, 16))->s, STR(hex(k.out, 32))->s); }
V s_check_password(V p, V h) { Kdf k = { STR(p)->s, STR(p)->len, { 0 }, { 0 }, 0, 0 }; char s[33], o[65]; uint8_t want[32]; int z = 0; if (sscanf(STR(h)->s, "pbkdf2-sha256$%u$%32[0-9a-f]$%64[0-9a-f]%n", &k.it, s, o, &z) != 3 || z != (int)STR(h)->len || strlen(s) != 32 || strlen(o) != 64 || k.it < 1 || k.it > 10000000 || !unhex(s, 32, k.salt) || !unhex(o, 64, want)) return FALSE_; co_work(kdf, &k); return B(!k.e && equal(k.out, want, 32)); }
static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
size_t b64enc(const uint8_t *s, size_t n, char *o) { char *q = o; for (size_t i = 0; i < n; i += 3) { uint32_t x = s[i] << 16 | (i + 1 < n ? s[i + 1] << 8 : 0) | (i + 2 < n ? s[i + 2] : 0); *q++ = B64[x >> 18]; *q++ = B64[x >> 12 & 63]; *q++ = i + 1 < n ? B64[x >> 6 & 63] : '='; *q++ = i + 2 < n ? B64[x & 63] : '='; } *q = 0; return q - o; }
long b64dec(const char *s, size_t n, uint8_t *o) { while (n && s[n - 1] == '=') n--; if (n % 4 == 1) return -1; uint32_t x = 0; int k = 0; long m = 0; for (size_t i = 0; i < n; i++) { char c = s[i] == '-' ? '+' : s[i] == '_' ? '/' : s[i]; const char *p = c ? strchr(B64, c) : NULL; if (!p) return -1; x = x << 6 | (p - B64); if (++k == 4) { o[m++] = x >> 16; o[m++] = x >> 8; o[m++] = x; k = 0; x = 0; } } if (k == 2) o[m++] = x >> 4; if (k == 3) { o[m++] = x >> 10; o[m++] = x >> 2; } return m; }
V s_to_base64(V a) { char *o; V v = str_raw((size_t)(STR(a)->len + 2) / 3 * 4, &o); b64enc((uint8_t *)STR(a)->s, STR(a)->len, o); return v; }
V s_from_base64(V a) { uint8_t *b = malloc(STR(a)->len + 4); long n = b64dec(STR(a)->s, STR(a)->len, b); V v = NIL; if (n >= 0) { v = str_n((char *)b, n); if (STR(v)->len != (size_t)n || memcmp(STR(v)->s, b, n)) v = NIL; } free(b); return v; }
V s_url_encode(V a) { Sb b = { 0 }; for (uint32_t i = 0; i < STR(a)->len; i++) { uint8_t c = STR(a)->s[i]; if (((c | 32) >= 'a' && (c | 32) <= 'z') || (c >= '0' && c <= '9') || (c && strchr("-_.~", c))) sb(&b, (char *)&c, 1); else { char t[4]; sprintf(t, "%%%02X", c); sb(&b, t, 3); } } return done(&b); } V s_url_decode(V a) { return percent(STR(a)->s, STR(a)->len, 0); }

// ---- time ----
V s_iso_time(V ms) { double d = D(ms); if (!(fabs(d) <= 8.64e15)) rt_crash("This time is out of range", -1); int64_t m = d, day = m / 86400000, r = m % 86400000; if (r < 0) { r += 86400000; day--; } if (day > 2932896 || day < -719162) rt_crash("This time is out of range", -1); return str_f("%sT%02d:%02d:%02d.%03dZ", STR(show(day_n(day), 0))->s, (int)(r / 3600000), (int)(r / 60000 % 60), (int)(r / 1000 % 60), (int)(r % 1000)); }
V s_parse_time(V a) { // 2026-12-24T10:20:30[.123](Z or +05:30), with a T or a space
  const char *s = STR(a)->s; int h, m, sec = 0, n = 0; if (STR(a)->len < 16) return NIL; V d = s_date(str_n(s, 10)); if (d == NIL || (s[10] != 'T' && s[10] != ' ') || strspn(s + 11, "0123456789") != 2 || s[13] != ':' || strspn(s + 14, "0123456789") != 2) return NIL; h = atoi(s + 11); m = atoi(s + 14); const char *p = s + 16; if (*p == ':') { if (strspn(p + 1, "0123456789") != 2) return NIL; sec = atoi(p + 1); p += 3; } int ms = 0; if (*p == '.') { p++; int k = strspn(p, "0123456789"); if (!k || k > 9) return NIL; for (int i = 0; i < 3; i++) ms = ms * 10 + (i < k ? p[i] - '0' : 0); p += k; }
  int off; if (*p == 'Z' && !p[1]) off = 0; else if (*p == '+' || *p == '-') { int oh, om = 0; if (sscanf(p + 1, "%2d:%2d%n", &oh, &om, &n) != 2 && sscanf(p + 1, "%2d%n", &oh, &n) != 1) return NIL; if (p[1 + n] || oh > 23 || om > 59) return NIL; off = (oh * 60 + om) * (*p == '-' ? -1 : 1); } else return NIL; if (h > 23 || m > 59 || sec > 59) return NIL; return N(((Day *)P(d))->n * 86400000.0 + (h * 60.0 + m - off) * 60000 + sec * 1000.0 + ms);
}

// ---- CSV ----
V s_parse_csv(V a, V sep) { if (STR(sep)->len != 1 || strchr("\"\r\n", *STR(sep)->s)) rt_crash("The separator must be one plain character", -1); char q = *STR(sep)->s; const char *p = STR(a)->s, *z = p + STR(a)->len; if (z - p >= 3 && !memcmp(p, "\xEF\xBB\xBF", 3)) p += 3; V rows = list_new(4); while (p < z) { V row = list_new(4); for (;;) { Sb b = { 0 }; if (p < z && *p == '"') { p++; for (; p < z; p++) { if (*p == '"') { if (p + 1 < z && p[1] == '"') p++; else { p++; break; } } sb(&b, p, 1); } } while (p < z && *p != q && *p != '\n' && *p != '\r') sb(&b, p++, 1); list_push(row, done(&b)); if (p < z && *p == q) { p++; continue; } break; } if (p < z && *p == '\r') p++; if (p < z && *p == '\n') p++; list_push(rows, row); } return rows; }
V s_to_csv(V rows, V sep) { if (STR(sep)->len != 1) rt_crash("The separator must be one plain character", -1); Sb b = { 0 }; for (int i = 0; i < rt_list_n(rows); i++) { V r = rt_list_get(rows, i); for (int j = 0; j < rt_list_n(r); j++) { Str *s = STR(rt_list_get(r, j)); if (j) sb(&b, STR(sep)->s, 1); if (strpbrk(s->s, "\"\r\n") || strchr(s->s, *STR(sep)->s) || (rt_list_n(r) == 1 && !s->len)) { sb(&b, "\"", 1); for (uint32_t k = 0; k < s->len; k++) { if (s->s[k] == '"') sb(&b, "\"", 1); sb(&b, s->s + k, 1); } sb(&b, "\"", 1); } else sb(&b, s->s, s->len); } sb(&b, "\n", 1); } return done(&b); }

// ---- patterns ----
static double re_end; bool m_lre_check_stack_overflow(void *o, size_t n) { (void)o; return n > (1 << 20); } int m_lre_check_timeout(void *o) { (void)o; return rt_now() > re_end; } void *m_lre_realloc(void *o, void *p, size_t n) { (void)o; if (!n) { free(p); return NULL; } return realloc(p, n); } const uint64_t *m_lre_hash_key(void *o) { (void)o; static uint64_t k[4]; if (!k[0]) rnd(k, sizeof k); return k; }
typedef struct { uint8_t *bc; int nc, na; uint16_t *u; int n; uint8_t **cap; } Re;
static void re_open(Re *r, V text, V pat) {
  static struct { char *s; size_t n; uint8_t *bc; } cache[32]; static int at; r->bc = NULL; for (int i = 0; i < 32; i++) if (cache[i].s && cache[i].n == STR(pat)->len && !memcmp(cache[i].s, STR(pat)->s, cache[i].n)) r->bc = cache[i].bc;
  if (!r->bc) { char e[128]; int n; uint8_t *b = m_lre_compile(&n, e, sizeof e, STR(pat)->s, STR(pat)->len, 1 << 4, NULL); if (!b) crashf(-1, "The pattern %s is not valid: %s", STR(show(pat, 1))->s, e); free(cache[at].s); free(cache[at].bc); cache[at].s = malloc(STR(pat)->len + 1); memcpy(cache[at].s, STR(pat)->s, STR(pat)->len + 1); cache[at].n = STR(pat)->len; r->bc = cache[at].bc = b; at = (at + 1) % 32; }
  r->nc = m_lre_get_capture_count(r->bc); r->na = m_lre_get_alloc_count(r->bc); r->cap = calloc(r->na + 1, sizeof *r->cap); r->u = malloc((STR(text)->len + 1) * 2); r->n = 0; const uint8_t *p = (uint8_t *)STR(text)->s, *z = p + STR(text)->len; while (p < z) { uint32_t c = utf8_decode(p, &p); if (c > 0xFFFF) { c -= 0x10000; r->u[r->n++] = 0xD800 + (c >> 10); r->u[r->n++] = 0xDC00 + (c & 1023); } else r->u[r->n++] = c; } re_end = rt_now() + 2000;
}
static void re_close(Re *r) { free(r->cap); free(r->u); }
static int re_at(Re *r, int i) { memset(r->cap, 0, r->na * sizeof *r->cap); int x = m_lre_exec(r->cap, r->bc, (uint8_t *)r->u, i, r->n, 1, NULL); if (x < 0) { re_close(r); rt_crash("This pattern takes too long on this text", -1); } return x; }
static V re_text(Re *r, int a, int b) { Sb o = { 0 }; for (int i = a; i < b; i++) { uint32_t c = r->u[i]; if (c >= 0xD800 && c < 0xDC00 && i + 1 < b) c = 0x10000 + ((c - 0xD800) << 10) + (r->u[++i] - 0xDC00); uint8_t e[8]; sb(&o, (char *)e, utf8_encode(e, c)); } return done(&o); }
#define POS(r, k) ((int)((uint16_t *)(r)->cap[k] - (r)->u))
static int next(Re *r, int s, int e) { if (e > s) return e; return e + 1 < r->n && r->u[e] >= 0xD800 && r->u[e] < 0xDC00 ? e + 2 : e + 1; }
V s_Text_matches(V a, V p) { Re r; re_open(&r, a, p); int x = re_at(&r, 0); re_close(&r); return B(x); }
V s_Text_find_all(V a, V p) { Re r; re_open(&r, a, p); V o = list_new(4); for (int i = 0; i <= r.n && re_at(&r, i);) { int s = POS(&r, 0), e = POS(&r, 1); list_push(o, re_text(&r, s, e)); i = next(&r, s, e); } re_close(&r); return o; }
V s_Text_capture(V a, V p) { Re r; re_open(&r, a, p); V o = NIL; if (re_at(&r, 0)) { o = list_new(4); for (int i = 0; i < r.nc; i++) list_push(o, r.cap[i * 2] && r.cap[i * 2 + 1] ? re_text(&r, POS(&r, i * 2), POS(&r, i * 2 + 1)) : str_c("")); } re_close(&r); return o; }
V s_Text_replace_pattern(V a, V p, V by) { Re r; re_open(&r, a, p); V o = list_new(4); int from = 0; for (int i = 0; i <= r.n && re_at(&r, i);) { int s = POS(&r, 0), e = POS(&r, 1); list_push(o, re_text(&r, from, s)); list_push(o, by); from = e; i = next(&r, s, e); } list_push(o, re_text(&r, from, r.n)); re_close(&r); return s_List_join(o, str_c("")); }

// ---- small helpers for text, numbers and lists ----
V s_Text_index_of(V a, V b) { const char *p = STR(b)->len ? memmem(STR(a)->s, STR(a)->len, STR(b)->s, STR(b)->len) : STR(a)->s; if (!p) return NIL; int n = 0; for (const char *q = STR(a)->s; q < p; q++) n += (*q & 0xC0) != 0x80; return N(n); }
V s_Float_fixed(V x, V n) { // rounds the number as it is written, half away from zero
  double d = D(x); int p = D(n); if (D(n) < 0 || D(n) > 15) rt_crash("fixed needs 0 to 15 places", -1); if (!isfinite(d) || fabs(d) >= 1e21) return show(x, 0); char b[64]; Str *t = STR(show(N(fabs(d)), 0)); if (strchr(t->s, 'e')) { snprintf(b, sizeof b, "%.*f", p, 0.0); return str_c(b); } const char *dot = strchr(t->s, '.'); int w = dot ? dot - t->s : (int)t->len; char g[64]; int k = 0; g[k++] = '0'; for (int i = 0; i < w; i++) g[k++] = t->s[i]; for (int i = 0; i < p; i++) g[k++] = dot && (size_t)(w + 1 + i) < t->len ? t->s[w + 1 + i] : '0'; int up = dot && (size_t)(w + 1 + p) < t->len && t->s[w + 1 + p] >= '5'; for (int i = k - 1; up && i >= 0; i--) { if (g[i] == '9') g[i] = '0'; else { g[i]++; up = 0; } } g[k] = 0; int z = 1; for (int i = 0; i < k; i++) z &= g[i] == '0'; const char *q = g; int whole = w + 1; if (*q == '0' && whole > 1) { q++; whole--; } return str_f(p ? "%s%.*s.%s" : "%s%.*s%s", d < 0 && !z ? "-" : "", whole, q, p ? q + whole : "");
}
static int cnt(V n) { double d = D(n); return d < 0 ? 0 : d > 2147483647 ? 2147483647 : (int)d; }
V s_List_take(V l, V n) { return cnt(n) >= rt_list_n(l) ? l : s_List_slice(l, N(0), N(cnt(n))); } V s_List_drop(V l, V n) { return s_List_slice(l, N(cnt(n)), N(rt_list_n(l))); } V s_List_count(V l, V f) { int c = 0; for (int i = 0; i < rt_list_n(l); i++) c += rt_call(f, 1, rt_list_get(l, i), 0) == TRUE_; return N(c); }
V s_List_chunk(V l, V n) { if (D(n) < 1) rt_crash("chunk needs a size of 1 or more", -1); V o = list_new(4); int k = cnt(n); for (int i = 0; i < rt_list_n(l); i += k) { list_push(o, s_List_slice(l, N(i), N((double)i + k))); if (i > 2147483647 - k) break; } return o; } V s_List_flatten(V l) { V o = list_new(4); for (int i = 0; i < rt_list_n(l); i++) { V x = rt_list_get(l, i); for (int j = 0; j < rt_list_n(x); j++) list_push(o, rt_list_get(x, j)); } return o; }
static V pair(V a, V b) { return rt_rec(&T_Pair, (V[]){ a, b }); } V s_List_zip(V a, V b) { V o = list_new(4); for (int i = 0; i < rt_list_n(a) && i < rt_list_n(b); i++) list_push(o, pair(rt_list_get(a, i), rt_list_get(b, i))); return o; } V s_Map_pairs(V m) { return s_List_zip(s_Map_keys(m), s_Map_values(m)); }

// ---- files and commands ----
static const char *why(void) { return errno == ENOENT ? "it does not exist" : errno == EACCES || errno == EPERM ? "you do not have permission" : errno == EISDIR ? "it is a folder" : errno == ENOTEMPTY || errno == EEXIST ? "the folder is not empty" : strerror(errno); }
V s_append_file(V p, V s) { int f = open(rt_c_text(p), O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0644); if (f < 0) failf("Cannot write %s: %s", STR(p)->s, why()); size_t i = 0; while (i < STR(s)->len) { ssize_t n = write(f, STR(s)->s + i, STR(s)->len - i); if (n < 0 && errno == EINTR) continue; if (n < 0) { int e = errno; close(f); errno = e; failf("Cannot write %s: %s", STR(p)->s, why()); } i += n; } close(f); return NIL; }
V s_delete_file(V p) { struct stat s; const char *c = rt_c_text(p); if (lstat(c, &s) || (S_ISDIR(s.st_mode) ? rmdir(c) : unlink(c))) failf("Cannot delete %s: %s", c, why()); return NIL; } V s_is_folder(V p) { struct stat s; return B(!stat(rt_c_text(p), &s) && S_ISDIR(s.st_mode)); }
V s_make_folder(V p) { const char *c = rt_c_text(p); char *b = strdup(c); for (char *q = b + 1; *b && *q; q++) if (*q == '/') { *q = 0; mkdir(b, 0755); *q = '/'; } int r = mkdir(b, 0755); int e = errno; free(b); if (r && !(e == EEXIST && s_is_folder(p) == TRUE_)) { errno = e; failf("Cannot make the folder %s: %s", c, why()); } return NIL; }
V s_list_files(V p) { DIR *d = opendir(rt_c_text(p)); if (!d) failf("Cannot open the folder %s: %s", STR(p)->s, why()); V o = list_new(8); struct dirent *e; while ((e = readdir(d))) if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) list_push(o, str_c(e->d_name)); closedir(d); return s_List_sort(o); }
V s_run_command(V prog, V args, V input) { // starts the program itself; there is no shell that could misread the words
  int n = rt_list_n(args); if (n > 1000) rt_crash("Too many words for one command", -1); const char *av[1002]; av[0] = rt_c_text(prog); for (int i = 0; i < n; i++) av[i + 1] = rt_c_text(rt_list_get(args, i)); av[n + 1] = NULL; int in[2], o[2], e[2], x[2]; if (pipe(in) || pipe(o) || pipe(e) || pipe(x)) failf("Cannot run %s: too many files are open", av[0]); out_flush();
  pid_t k = fork(); if (!k) { signal(SIGPIPE, SIG_DFL); dup2(in[0], 0); dup2(o[1], 1); dup2(e[1], 2); fcntl(x[1], F_SETFD, FD_CLOEXEC); for (int f = 3; f < 1024; f++) if (f != x[1]) close(f); execvp(av[0], (char **)av); int er = errno; if (write(x[1], &er, sizeof er)) {} _exit(127); } close(in[0]); close(o[1]); close(e[1]); close(x[1]); if (k < 0) { close(in[1]); close(o[0]); close(e[0]); close(x[0]); failf("Cannot run %s", av[0]); }
  int fds[] = { in[1], o[0], e[0], x[0] }; for (int i = 0; i < 4; i++) { fcntl(fds[i], F_SETFL, O_NONBLOCK); fcntl(fds[i], F_SETFD, FD_CLOEXEC); } Sb b[2] = { { 0 } }; size_t sent = 0; int open_ = 2, live[2] = { 1, 1 }, wr = 1; if (!STR(input)->len) { close(in[1]); wr = 0; }
  while (open_) { int moved = 0; if (wr) { ssize_t w = write(in[1], STR(input)->s + sent, STR(input)->len - sent); if (w > 0) { sent += w; moved = 1; } if (sent == STR(input)->len || (w < 0 && errno != EAGAIN && errno != EINTR)) { close(in[1]); wr = 0; } } for (int i = 0; i < 2; i++) if (live[i]) { char t[8192]; ssize_t r = read(i ? e[0] : o[0], t, sizeof t); if (r > 0) { sb(&b[i], t, r); moved = 1; } else if (!r || (errno != EAGAIN && errno != EINTR)) { live[i] = 0; open_--; moved = 1; } } if (!moved) co_poll(live[0] ? o[0] : e[0], POLLIN, 20); }
  if (wr) close(in[1]); close(o[0]); close(e[0]); int st, er = 0; while (waitpid(k, &st, WNOHANG) == 0) co_sleep(5); int failed = read(x[0], &er, sizeof er) == sizeof er; close(x[0]); if (failed) { free(b[0].p); free(b[1].p); errno = er; failf("Cannot run %s: %s", av[0], er == ENOENT ? "there is no such program" : why()); } V a = done(&b[0]), c = done(&b[1]); return rt_rec(&T_CommandResult, (V[]){ N(WIFEXITED(st) ? WEXITSTATUS(st) : 128 + WTERMSIG(st)), a, c });
}
V s_warn(V s) { out_flush(); if (!rt_quiet) fprintf(stderr, "%s\n", STR(s)->s); return NIL; } V s_exit(V c) { out_flush(); exit((int)D(c) & 255); }
