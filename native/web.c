// Bytes, uploads, files, signed tokens, live connections, and work on several processor cores.
#include "rt.h"
#include "net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <unistd.h>
#include <sched.h>
#include <sys/stat.h>
#include <sys/socket.h>
#include <sys/wait.h>
#ifdef __linux__
#include <sys/prctl.h>
#endif
#include "mbedtls/sha1.h"
typedef struct { char *p; size_t n, c; } Sb;
static void sb(Sb *b, const void *s, size_t n) { if (b->n + n + 1 > b->c) { b->c = (b->n + n + 1) * 2; b->p = realloc(b->p, b->c); if (!b->p) abort(); } memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0; }
#define BY(v) ((Bytes *)P(v))
extern V jv_new(V), json_as(const char *shape, V json); V json_of(V v);

// ---- bytes ----
V bytes_n(const void *p, size_t n) { if (n > 0x7fffff00) rt_crash("These bytes became too long", -1); Bytes *b = gc_alloc(sizeof *b + n, 1); b->kind = K_BYTES; b->n = n; if (n) memcpy(b->b, p, n); return MK(b); }
V s_to_bytes(V a) { return bytes_n(STR(a)->s, STR(a)->len); }
V s_Bytes_length(V a) { return N(BY(a)->n); }
V s_Bytes_slice(V a, V b, V c) { double n = BY(a)->n, i = D(b), j = D(c); if (i < 0) i += n; if (j < 0) j += n; if (i < 0) i = 0; if (j > n) j = n; return i < j ? bytes_n(BY(a)->b + (size_t)i, (size_t)(j - i)) : bytes_n("", 0); }
static V strict(const void *p, size_t n) { V v = str_n(p, n); return STR(v)->len == n && !memcmp(STR(v)->s, p, n) ? v : NIL; } // NIL if it is not proper text
V s_Bytes_text(V a) { return strict(BY(a)->b, BY(a)->n); }
V s_Bytes_base64(V a) { char *o; V v = str_raw((size_t)(BY(a)->n + 2) / 3 * 4, &o); b64enc(BY(a)->b, BY(a)->n, o); return v; }
V s_bytes_from_base64(V a) { uint8_t *b = malloc(STR(a)->len + 4); long n = b64dec(STR(a)->s, STR(a)->len, b); V v = n < 0 ? NIL : bytes_n(b, n); free(b); return v; }
V s_Bytes_sha256(V a) { char h[65]; sha256_hex((char *)BY(a)->b, BY(a)->n, "", 0, h); return str_c(h); }
static const char *why(void) { return errno == ENOENT ? "it does not exist" : errno == EACCES ? "you do not have permission" : errno == EISDIR ? "it is a folder" : strerror(errno); }
static int slurp(const char *path, off_t from, off_t many, V *o) { // reads a whole file, or a part of it if many >= 0
  int f = open(path, O_RDONLY | O_CLOEXEC); if (f < 0) return 0; struct stat s; if (fstat(f, &s) || S_ISDIR(s.st_mode)) { errno = EISDIR; close(f); return 0; } Sb b = { 0 }; char t[65536]; int ok = 1; if (from) lseek(f, from, SEEK_SET);
  if (S_ISREG(s.st_mode)) { off_t n = many >= 0 ? many : s.st_size; b.p = malloc(n + 1); b.c = n + 1; if (!b.p) abort(); }
  while (many < 0 || (off_t)b.n < many) { ssize_t n = read(f, t, many < 0 || many - (off_t)b.n > (off_t)sizeof t ? sizeof t : (size_t)(many - b.n)); if (n < 0 && errno == EINTR) continue; if (n < 0) ok = 0; if (n <= 0) break; sb(&b, t, n); } int e = errno; close(f); if (ok) *o = bytes_n(b.p, b.n); free(b.p); errno = e; return ok;
}
V s_read_bytes(V p) { V o; if (!slurp(rt_c_text(p), 0, -1, &o)) failf("Cannot read %s: %s", STR(p)->s, why()); return o; }
V s_write_bytes(V p, V v) { int f = open(rt_c_text(p), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644); if (f < 0) failf("Cannot write %s: %s", STR(p)->s, why()); for (size_t i = 0; i < BY(v)->n;) { ssize_t n = write(f, BY(v)->b + i, BY(v)->n - i); if (n < 0 && errno == EINTR) continue; if (n < 0) { int e = errno; close(f); errno = e; failf("Cannot write %s: %s", STR(p)->s, why()); } i += n; } close(f); return NIL; }

// ---- json {...} ----
V s_json_value(V v) { if (IS(v, K_JSON)) return v; if (v == NIL || v == TRUE_ || v == FALSE_ || isnum(v) || IS(v, K_STR)) return jv_new(v); return s_parse_json(json_of(v)); }
V rt_json_obj(int n, V *v) { HM *m = hm_new(); for (int i = 0; i + 1 < n; i += 2) hm_put(m, v[i], v[i + 1]); return jv_new(dict_from(m)); }
V rt_json_arr(int n, V *v) { return jv_new(rt_list(n - 1, v + 1)); }

// ---- requests and responses ----
V rt_response(V st, V body, V kind, V hs, V bytes, V sock) { return rt_rec(&T_Response, (V[]){ st, body, kind, hs, bytes, sock }); }
static V failed(int st, const char *m) { HM *o = hm_new(); hm_put(o, str_c("error"), jv_new(str_c(m))); return rt_response(N(st), json_of(jv_new(dict_from(o))), str_c("application/json"), NIL, NIL, NIL); }
V net_header(V h, const char *n) { return h == NIL ? NIL : s_Map_get(h, str_c(n)); }
V s_Request_header(V r, V n) { return SLOT(r, 4) == NIL ? NIL : s_Map_get(SLOT(r, 4), s_Text_lower(n)); }
V s_Request_param(V r, V n) { V v = SLOT(r, 5) == NIL ? NIL : s_Map_get(SLOT(r, 5), n); if (v == NIL) crashf(-1, "This address has no part called :%s", STR(n)->s); return v; }
V s_Request_token(V r) { V h = net_header(SLOT(r, 4), "authorization"); if (h == NIL || strncasecmp(STR(h)->s, "bearer ", 7)) return NIL; const char *p = STR(h)->s + 7; while (*p == ' ') p++; size_t n = strcspn(p, " \t"); return n && p + n == STR(h)->s + STR(h)->len ? str_n(p, n) : NIL; }
V s_bytes_response(V b, V kind, V st) { return rt_response(st, str_c(""), kind, NIL, b, NIL); }

// ---- uploads ----
static int find(const uint8_t *p, size_t n, const char *s, size_t k, size_t *at) { const uint8_t *q = n >= k ? memmem(p, n, s, k) : NULL; if (!q) return 0; *at = q - p; return 1; }
static V value_of(const char *h, size_t n, const char *key) { // name="value" or name=value in a header line; a quote inside is written %22
  size_t k = strlen(key); for (size_t i = 0; i + k < n; i++) if ((i == 0 || h[i - 1] == ';' || h[i - 1] == ' ') && !strncasecmp(h + i, key, k) && h[i + k] == '=') { const char *v = h + i + k + 1, *z = h + n, *e; if (v < z && *v == '"') { v++; e = memchr(v, '"', z - v); if (!e) return NIL; } else { e = v; while (e < z && *e != ';' && *e != ' ') e++; } return s_Text_replace(str_n(v, e - v), str_c("%22"), str_c("\"")); } else if (h[i] == '"') { const char *e = memchr(h + i + 1, '"', n - i - 1); if (!e) return NIL; i = e - h; }
  return NIL;
}
static V plain_name(V v) { // only the last part of a path, without anything a file system could trip over
  const char *s = STR(v)->s, *p = s + STR(v)->len; while (p > s && p[-1] != '/' && p[-1] != '\\') p--; Sb b = { 0 }; for (; *p; p++) if ((unsigned char)*p >= 32 && *p != 127) sb(&b, p, 1); V r = str_n(b.p ? b.p : "", b.n); free(b.p); return !STR(r)->len || rt_is(r, ".") || rt_is(r, "..") ? str_c("file") : r;
}
V s_parse_upload(V r) {
  V ct = net_header(SLOT(r, 4), "content-type"); if (ct == NIL) failf("This request has no form in it"); if (!strncasecmp(STR(ct)->s, "application/x-www-form-urlencoded", 33)) return rt_rec(&T_Form, (V[]){ s_parse_form(SLOT(r, 3)), list_new(0) });
  if (strncasecmp(STR(ct)->s, "multipart/form-data", 19)) failf("This request has no form in it"); V bd = value_of(STR(ct)->s, STR(ct)->len, "boundary"); if (bd == NIL || !STR(bd)->len || STR(bd)->len > 200) failf("This form is damaged");
  V raw = SLOT(r, 6) != NIL ? SLOT(r, 6) : s_to_bytes(SLOT(r, 3)); const uint8_t *p = BY(raw)->b; size_t n = BY(raw)->n, at; char line[256], sep[256]; int ln = sprintf(line, "--%s", STR(bd)->s), sn = sprintf(sep, "\r\n--%s", STR(bd)->s); HM *f = hm_new(); V files = list_new(4); if (!find(p, n, line, ln, &at) || (at && (at < 2 || memcmp(p + at - 2, "\r\n", 2)))) failf("This form is damaged"); size_t i = at + ln;
  for (int parts = 0;; parts++) {
    if (n - i >= 2 && !memcmp(p + i, "--", 2)) break; while (i < n && (p[i] == ' ' || p[i] == '\t')) i++; if (n - i < 2 || memcmp(p + i, "\r\n", 2)) failf("This form is damaged"); i += 2; if (parts >= 1000) failf("This form has too many parts");
    V name = NIL, file = NIL, kind = str_c("text/plain"); for (int k = 0;; k++) { size_t e; if (k > 20 || !find(p + i, n - i, "\r\n", 2, &e) || e > 8192) failf("This form is damaged"); const char *h = (const char *)p + i; i += e + 2; if (!e) break; if (e > 20 && !strncasecmp(h, "content-disposition:", 20)) { name = value_of(h + 20, e - 20, "name"); file = value_of(h + 20, e - 20, "filename"); } else if (e > 13 && !strncasecmp(h, "content-type:", 13)) kind = s_Text_trim(str_n(h + 13, e - 13)); }
    size_t e; if (!find(p + i, n - i, sep, sn, &e)) failf("This form is damaged"); if (name == NIL) failf("This form is damaged"); if (file == NIL) hm_put(f, name, str_n((char *)p + i, e)); else if (e || STR(file)->len) list_push(files, rt_rec(&T_Upload, (V[]){ name, plain_name(file), kind, bytes_n(p + i, e) })); i += e + sn;
  } return rt_rec(&T_Form, (V[]){ dict_from(f), files });
}

// ---- files on the web ----
static const char *kind_of(const char *f) {
  static const char *const K[][2] = { { "html", "text/html" }, { "htm", "text/html" }, { "css", "text/css" }, { "js", "text/javascript" }, { "mjs", "text/javascript" }, { "json", "application/json" }, { "map", "application/json" }, { "txt", "text/plain" }, { "md", "text/plain" }, { "csv", "text/csv" }, { "xml", "text/xml" }, { "svg", "image/svg+xml" }, { "png", "image/png" }, { "jpg", "image/jpeg" }, { "jpeg", "image/jpeg" }, { "gif", "image/gif" }, { "webp", "image/webp" }, { "avif", "image/avif" }, { "ico", "image/x-icon" }, { "pdf", "application/pdf" }, { "zip", "application/zip" }, { "wasm", "application/wasm" }, { "woff", "font/woff" }, { "woff2", "font/woff2" }, { "ttf", "font/ttf" }, { "otf", "font/otf" }, { "mp4", "video/mp4" }, { "webm", "video/webm" }, { "mp3", "audio/mpeg" }, { "wav", "audio/wav" }, { "ogg", "audio/ogg" }, { "webmanifest", "application/manifest+json" } };
  const char *e = strrchr(f, '.'); if (e && !strchr(e, '/')) for (size_t i = 0; i < sizeof K / sizeof *K; i++) if (!strcasecmp(e + 1, K[i][0])) return K[i][1]; return "application/octet-stream";
}
V s_serve_file(V r, V folder, V path) { // never leaves the folder, and never shows files whose name starts with a dot
  const char *p = STR(path)->s; if (strlen(p) != STR(path)->len || strchr(p, '\\')) return failed(404, "Not found"); for (const char *q = p; *q;) { if (*q == '.') return failed(404, "Not found"); q += strcspn(q, "/"); while (*q == '/') q++; } while (*p == '/') p++;
  char root[PATH_MAX], full[PATH_MAX], real[PATH_MAX]; if (!realpath(rt_c_text(folder), root)) return failed(404, "Not found"); size_t rn = strlen(root); if ((size_t)snprintf(full, sizeof full, "%s/%s", root, p) >= sizeof full - 12) return failed(404, "Not found"); struct stat s; if (!stat(full, &s) && S_ISDIR(s.st_mode)) strcat(full, "/index.html");
  if (!realpath(full, real) || strncmp(real, root, rn) || (rn > 1 && real[rn] != '/') || stat(real, &s) || !S_ISREG(s.st_mode)) return failed(404, "Not found"); if (s.st_size > 0x7fffff00) return failed(413, "This file is too big");
  HM *h = hm_new(); V tag = str_f("\"%lx-%lx\"", (long)s.st_mtime, (long)s.st_size); hm_put(h, str_c("etag"), tag); hm_put(h, str_c("cache-control"), str_c("no-cache")); hm_put(h, str_c("x-content-type-options"), str_c("nosniff")); hm_put(h, str_c("accept-ranges"), str_c("bytes")); V kind = str_c(kind_of(real)), hs = SLOT(r, 4), seen = net_header(hs, "if-none-match"), rg = net_header(hs, "range"), o;
  if (seen != NIL && strstr(STR(seen)->s, STR(tag)->s)) return rt_response(N(304), str_c(""), str_c(""), dict_from(h), NIL, NIL); int64_t from = 0, to = s.st_size - 1; int part = 0;
  if (rg != NIL && !strncmp(STR(rg)->s, "bytes=", 6) && !strchr(STR(rg)->s, ',') && s.st_size) { const char *q = STR(rg)->s + 6; char *e; if (*q == '-') { int64_t n = strtoll(q + 1, &e, 10); if (n > 0 && !*e) { from = n >= s.st_size ? 0 : s.st_size - n; part = 1; } } else if (*q >= '0' && *q <= '9') { from = strtoll(q, &e, 10); if (*e == '-') { if (e[1]) { to = strtoll(e + 1, &e, 10); if (to >= s.st_size) to = s.st_size - 1; } else e++; if (!*e) part = 1; } if (part && (from >= s.st_size || from > to)) { hm_put(h, str_c("content-range"), str_f("bytes */%ld", (long)s.st_size)); return rt_response(N(416), str_c(""), str_c(""), dict_from(h), NIL, NIL); } if (!part) { from = 0; to = s.st_size - 1; } } }
  if (part) hm_put(h, str_c("content-range"), str_f("bytes %ld-%ld/%ld", (long)from, (long)to, (long)s.st_size)); if (!slurp(real, from, part ? to - from + 1 : -1, &o)) return failed(404, "Not found"); return rt_response(N(part ? 206 : 200), str_c(""), kind, dict_from(h), o, NIL);
}

// ---- signed tokens (JWT, HS256) ----
static void url64(Sb *b, const void *p, size_t n) { char *t = malloc(n * 4 / 3 + 8); size_t k = b64enc(p, n, t); while (k && t[k - 1] == '=') k--; for (size_t i = 0; i < k; i++) t[i] = t[i] == '+' ? '-' : t[i] == '/' ? '_' : t[i]; sb(b, t, k); free(t); }
static void good_key(V k) { if (s_Text_length(k), STR(k)->len < 32) rt_crash("A key for tokens needs 32 characters or more. Make one with random_token()", -1); }
V s_make_jwt(V claims, V key, V minutes) {
  good_key(key); if (D(minutes) < 1) rt_crash("A token must last 1 minute or more", -1); V j = s_json_value(claims), d = ((JsonV *)P(j))->v; if (!IS(d, K_DICT)) rt_crash("The contents of a token must have fields", -1); double t = (double)(int64_t)(D(s_clock()) / 1000); d = s_Map_put(s_Map_put(d, str_c("iat"), jv_new(N(t))), str_c("exp"), jv_new(N(t + D(minutes) * 60))); V body = json_of(jv_new(d));
  Sb b = { 0 }; const char *h = "{\"alg\":\"HS256\",\"typ\":\"JWT\"}"; url64(&b, h, strlen(h)); sb(&b, ".", 1); url64(&b, STR(body)->s, STR(body)->len); uint8_t sig[32]; hmac256((uint8_t *)STR(key)->s, STR(key)->len, b.p, b.n, sig); sb(&b, ".", 1); url64(&b, sig, 32); V v = str_n(b.p, b.n); free(b.p); return v;
}
static V part(const char *p, size_t n) { V t = s_from_base64(str_n(p, n)); if (t == NIL) return NIL; const char *e; V j = json_parse(STR(t)->s, STR(t)->len, &e); return e || !IS(((JsonV *)P(j))->v, K_DICT) ? NIL : ((JsonV *)P(j))->v; }
static double num_in(V d, const char *k) { V v = s_Map_get(d, str_c(k)); if (v == NIL) return -1; v = ((JsonV *)P(v))->v; return isnum(v) ? D(v) : -2; }
V s_read_jwt(V shape, V token, V key) { // only tokens signed our way, with our key, that have an end and are not past it
  good_key(key); const char *s = STR(token)->s, *a = strchr(s, '.'), *b = a ? strchr(a + 1, '.') : NULL; if (!b || strchr(b + 1, '.') || STR(token)->len > 65536) failf("This is not a valid token"); V h = part(s, a - s), c = part(a + 1, b - a - 1); uint8_t sig[64], want[32]; size_t sn = strlen(b + 1); long n = sn > 60 ? -1 : b64dec(b + 1, sn, sig); if (h == NIL || c == NIL || n < 0) failf("This is not a valid token");
  V alg = s_Map_get(h, str_c("alg")); if (alg == NIL || !IS(((JsonV *)P(alg))->v, K_STR) || !rt_is(((JsonV *)P(alg))->v, "HS256")) failf("This token was signed in another way"); hmac256((uint8_t *)STR(key)->s, STR(key)->len, s, b - s, want); uint8_t d = n != 32; if (n == 32) for (int i = 0; i < 32; i++) d |= sig[i] ^ want[i]; if (d) failf("This token was not signed with our key");
  double now = D(s_clock()) / 1000, e = num_in(c, "exp"), f = num_in(c, "nbf"); if (e < 0) failf("This token never ends, so it is refused"); if (now >= e) failf("This token is too old"); if (f != -1 && !(now >= f && f >= 0)) failf("This token is not valid yet"); return json_as(STR(shape)->s, jv_new(c));
}

// ---- live connections (WebSockets) ----
#define BIGGEST ((size_t)4 << 20)
#define WAITING ((size_t)16 << 20)
typedef struct { Hdr h; Conn *c; Sb out; void *writer; int shut, reading; } Sock; // shut: 1 no more sending, 2 the connection is gone
#define SO(v) ((Sock *)P(v))
static void frame(Sock *s, int op, const void *p, size_t n) { uint8_t h[10] = { 0x80 | op }; int k = 2; if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h[2] = n >> 8; h[3] = n; k = 4; } else { h[1] = 127; for (int i = 0; i < 8; i++) h[2 + i] = (uint64_t)n >> (56 - 8 * i); k = 10; } sb(&s->out, h, k); sb(&s->out, p, n); if (s->writer) { void *w = s->writer; s->writer = NULL; co_wake(w); } }
static void bye(Sock *s, int code) { if (s->shut) return; uint8_t b[2] = { code >> 8, code }; frame(s, 8, b, 2); s->shut = 1; }
static V write_all(V sv) { Sock *s = SO(sv); for (;;) { if (!s->out.n) { if (s->shut) break; s->writer = co_self(); co_block(); continue; } Sb b = s->out; s->out = (Sb){ 0 }; s->c->wend = rt_now() + 20000; int ok = s->shut < 2 && conn_put(s->c, b.p, b.n); free(b.p); if (!ok) { s->shut = 2; shutdown(s->c->fd, SHUT_RDWR); break; } } free(s->out.p); s->out = (Sb){ 0 }; return NIL; }
static V send_it(V sv, int op, const void *p, size_t n) { Sock *s = SO(sv); if (s->shut || !s->c) return FALSE_; if (s->out.n + n > WAITING) { s->shut = 2; shutdown(s->c->fd, SHUT_RDWR); if (s->writer) { void *w = s->writer; s->writer = NULL; co_wake(w); } return FALSE_; } frame(s, op, p, n); return TRUE_; } // a visitor who reads too slowly is let go, so the others need not wait
V s_Socket_send(V s, V t) { return send_it(s, 1, STR(t)->s, STR(t)->len); } V s_Socket_send_bytes(V s, V b) { return send_it(s, 2, BY(b)->b, BY(b)->n); }
V s_Socket_close(V s) { if (SO(s)->c) bye(SO(s), 1000); return NIL; }
static int need(Sock *s, size_t n, int *quiet) { Conn *c = s->c; while (c->n - c->at < n) { if (s->shut == 2) return 0; c->end = rt_now() + 30000; int r = conn_more(c); if (r > 0) { *quiet = 0; continue; } if (!r || !strstr(c->err, "took too long") || ++*quiet > 2 || s->shut) return 0; frame(s, 9, "", 0); } return 1; } // a quiet visitor is asked whether they are still there
static V receive(V sv, int bytes) {
  Sock *s = SO(sv); if (!s->c || s->shut) return NIL; if (s->reading) rt_crash("Two tasks cannot receive from one connection", -1); s->reading = 1; Conn *c = s->c; Sb m = { 0 }; int kind = 0, quiet = 0, code = 0; V r = NIL;
  while (!s->shut) {
    if (!need(s, 2, &quiet)) { s->shut = 2; break; } uint8_t a = c->b[c->at], b = c->b[c->at + 1]; int op = a & 15, fin = a >> 7, k = 2; size_t n = b & 127; if ((a & 0x70) || !(b & 128) || (op > 2 && op < 8) || op > 10 || (op > 7 && (!fin || n > 125)) || (op == 0) != (kind != 0 && op < 8)) { code = 1002; break; }
    if (n == 126) { if (!need(s, 4, &quiet)) { s->shut = 2; break; } n = (uint8_t)c->b[c->at + 2] << 8 | (uint8_t)c->b[c->at + 3]; k = 4; } else if (n == 127) { if (!need(s, 10, &quiet)) { s->shut = 2; break; } uint64_t x = 0; for (int i = 0; i < 8; i++) x = x << 8 | (uint8_t)c->b[c->at + 2 + i]; if (x > BIGGEST) { code = 1009; break; } n = x; k = 10; } if (m.n + n > BIGGEST) { code = 1009; break; }
    if (!need(s, k + 4 + n, &quiet)) { s->shut = 2; break; } uint8_t *mask = (uint8_t *)c->b + c->at + k, *d = mask + 4; for (size_t i = 0; i < n; i++) d[i] ^= mask[i & 3]; c->at += k + 4 + n;
    if (op == 9) { if (s->out.n < 65536) frame(s, 10, d, n); continue; } if (op == 10) continue; if (op == 8) { int w = n >= 2 ? d[0] << 8 | d[1] : 1000; bye(s, n == 1 || w < 1000 || w > 4999 || (w > 1003 && w < 1007) || (w > 1014 && w < 3000) ? 1002 : w); break; }
    if (op) { kind = op; if (op == 2 && !bytes) { code = 1003; break; } } sb(&m, d, n); if (fin) { if (kind == 2) r = bytes_n(m.p, m.n); else { r = strict(m.p, m.n); if (r == NIL) code = 1007; else if (bytes) r = s_to_bytes(r); } break; }
  } if (code) bye(s, code); free(m.p); s->reading = 0; return r;
}
V s_Socket_receive(V s) { return receive(s, 0); } V s_Socket_receive_bytes(V s) { return receive(s, 1); }
void ws_run(Conn *c, V work) { // the connection lasts as long as the function that was given for it
  Sock *s = gc_alloc(sizeof *s, 0); s->h.kind = K_SOCKET; s->c = c; volatile V keep = MK(s); volatile V w = rt_start(write_all, 1, (V[]){ keep }); Handler h; if (!setjmp(h.j)) { handler_push(&h, 1); rt_call(work, 1, keep, 0); handler_pop(); } else { out_flush(); fprintf(stderr, "A live connection stopped: %s\n", STR(rt_last_error)->s); bye(SO(keep), 1011); } s = SO(keep); bye(s, 1000); if (s->writer) { void *x = s->writer; s->writer = NULL; co_wake(x); } rt_wait(w); s->shut = 2; s->c = NULL;
}
static int has(V h, const char *word) { if (h == NIL) return 0; V l = s_Text_split(s_Text_lower(h), str_c(",")); for (int i = 0; i < rt_list_n(l); i++) if (rt_is(s_Text_trim(rt_list_get(l, i)), word)) return 1; return 0; }
V s_open_socket(V r, V work, V origins) {
  V h = SLOT(r, 4), key = net_header(h, "sec-websocket-key"), ver = net_header(h, "sec-websocket-version"), o = net_header(h, "origin"), host = net_header(h, "host"); if (!rt_is(SLOT(r, 0), "GET") || !has(net_header(h, "upgrade"), "websocket") || !has(net_header(h, "connection"), "upgrade") || key == NIL || STR(key)->len != 24 || ver == NIL || !rt_is(ver, "13")) return failed(426, "This address is for live connections (WebSocket)");
  if (o != NIL) { const char *at = strstr(STR(o)->s, "://"); int ok = at && host != NIL && !strcasecmp(at + 3, STR(host)->s); for (int i = 0; !ok && i < rt_list_n(origins); i++) { V x = rt_list_get(origins, i); ok = rt_is(x, "*") || rt_eq(x, o); } if (!ok) return failed(403, "This website may not connect here"); } // another website cannot use a visitor's cookies to get in
  char t[100], a[40]; uint8_t d[20]; sprintf(t, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", STR(key)->s); mbedtls_sha1((uint8_t *)t, strlen(t), d); b64enc(d, 20, a); HM *m = hm_new(); hm_put(m, str_c("sec-websocket-accept"), str_c(a)); hm_put(m, str_c("upgrade"), str_c("websocket")); return rt_response(N(101), str_c(""), str_c(""), dict_from(m), NIL, work);
}

// ---- several processor cores ----
int cpu_count(void) { const char *e = getenv("MENDRA_CORES"); if (e && atoi(e) > 0) return atoi(e) > 256 ? 256 : atoi(e);
#ifdef __linux__
  cpu_set_t s; if (!sched_getaffinity(0, sizeof s, &s)) return CPU_COUNT(&s);
#endif
  long n = sysconf(_SC_NPROCESSORS_ONLN); return n < 1 ? 1 : n; }
V s_cores(void) { return N(cpu_count()); }
static void pack(Sb *b, V v) {
  if (isnum(v) || v == NIL || v == TRUE_ || v == FALSE_) { sb(b, "=", 1); sb(b, &v, 8); return; } Hdr *h = P(v); char k = h->kind; sb(b, &k, 1); uint32_t n;
  switch (h->kind) {
    case K_STR: n = STR(v)->len; sb(b, &n, 4); sb(b, STR(v)->s, n); break; case K_BYTES: n = h->n; sb(b, &n, 4); sb(b, BY(v)->b, n); break; case K_DAY: sb(b, &((Day *)h)->n, 8); break; case K_MONEY: sb(b, ((Money *)h)->cur, 16); break; case K_LIST: n = rt_list_n(v); sb(b, &n, 4); for (uint32_t i = 0; i < n; i++) pack(b, rt_list_get(v, i)); break;
    case K_DICT: { V ks = s_Map_keys(v); n = rt_list_n(ks); sb(b, &n, 4); for (uint32_t i = 0; i < n; i++) { V x = rt_list_get(ks, i); pack(b, x); pack(b, s_Map_get(v, x)); } break; } case K_REC: { Rec *r = (Rec *)h; sb(b, &r->t, sizeof r->t); for (int i = 0; i < r->t->n; i++) pack(b, r->v[i]); break; } case K_JSON: case K_SQL: case K_HTML: pack(b, ((Wrap *)h)->v); break; case K_FACT: pack(b, ((Fact *)h)->t); pack(b, ((Fact *)h)->id); break;
    default: rt_crash("Parallel work can only give back plain values, not functions, tasks or connections", -1);
  }
}
static V unpack(const char **p) {
  char k = *(*p)++; uint32_t n; if (k == '=') { V v; memcpy(&v, *p, 8); *p += 8; return v; }
  switch (k) {
    case K_STR: memcpy(&n, *p, 4); *p += 4 + n; return str_n(*p - n, n); case K_BYTES: memcpy(&n, *p, 4); *p += 4 + n; return bytes_n(*p - n, n); case K_DAY: { double d; memcpy(&d, *p, 8); *p += 8; return day_n(d); } case K_MONEY: { Money *m = gc_alloc(sizeof *m, 1); m->h.kind = K_MONEY; memcpy(m->cur, *p, 16); *p += 16; return MK(m); } case K_LIST: { memcpy(&n, *p, 4); *p += 4; V l = list_new(n); for (uint32_t i = 0; i < n; i++) list_push(l, unpack(p)); return l; }
    case K_DICT: { memcpy(&n, *p, 4); *p += 4; HM *m = hm_new(); for (uint32_t i = 0; i < n; i++) { V x = unpack(p); hm_put(m, x, unpack(p)); } return dict_from(m); } case K_REC: { const Type *t; memcpy(&t, *p, sizeof t); *p += sizeof t; V *v = gc_alloc(t->n * 8 + 8, 0); for (int i = 0; i < t->n; i++) v[i] = unpack(p); return rt_rec(t, v); } case K_FACT: { Fact *f = gc_alloc(sizeof *f, 0); f->h.kind = K_FACT; f->t = unpack(p); f->id = unpack(p); return MK(f); }
    default: { Wrap *w = gc_alloc(sizeof *w, 0); w->h.kind = k; w->v = unpack(p); return MK(w); }
  }
}
void follow_parent(void) {
#ifdef __linux__
  prctl(PR_SET_PDEATHSIG, SIGKILL);
#endif
}
V s_parallel(V l, V f) { // each core works on a copy of the program, so nothing can be changed by two at once
  int n = rt_list_n(l), k = cpu_count(); if (k > n) k = n; if (k < 2) { V o = list_new(n); for (int i = 0; i < n; i++) list_push(o, rt_call(f, 1, rt_list_get(l, i), 0)); return o; } int fd[256][2]; pid_t id[256]; out_flush(); fflush(stderr);
  for (int c = 0; c < k; c++) {
    if (pipe(fd[c])) rt_crash("Cannot start parallel work", -1); fcntl(fd[c][0], F_SETFD, FD_CLOEXEC); fcntl(fd[c][1], F_SETFD, FD_CLOEXEC); id[c] = fork(); if (id[c] < 0) rt_crash("Cannot start parallel work", -1); if (id[c]) { close(fd[c][1]); continue; }
    follow_parent(); Sb b = { 0 }; Handler h; if (!setjmp(h.j)) { handler_push(&h, 1); sb(&b, "+", 1); for (int i = c; i < n; i += k) pack(&b, rt_call(f, 1, rt_list_get(l, i), 0)); handler_pop(); } else { b.n = 0; sb(&b, "!", 1); sb(&b, STR(rt_last_error)->s, STR(rt_last_error)->len); } for (size_t i = 0; i < b.n;) { ssize_t w = write(fd[c][1], b.p + i, b.n - i); if (w < 0 && errno == EINTR) continue; if (w <= 0) _exit(1); i += w; } _exit(0);
  }
  V *o = gc_alloc(n * 8ul + 8, 0); char bad[512] = ""; for (int c = 0; c < k; c++) { Sb b = { 0 }; char t[65536]; fcntl(fd[c][0], F_SETFL, O_NONBLOCK); for (;;) { ssize_t r = read(fd[c][0], t, sizeof t); if (r > 0) { sb(&b, t, r); continue; } if (!r) break; if (errno == EAGAIN || errno == EWOULDBLOCK) co_poll(fd[c][0], POLLIN, -1); else if (errno != EINTR) break; } close(fd[c][0]); int st; while (waitpid(id[c], &st, 0) < 0 && errno == EINTR); const char *p = b.p; if (b.n && *p == '+' && !*bad) { p++; for (int i = c; i < n; i += k) o[i] = unpack(&p); } else if (!*bad) snprintf(bad, sizeof bad, "%s", b.n > 1 ? b.p + 1 : "Parallel work stopped before it was done"); free(b.p); }
  if (*bad) rt_crash(bad, -1); return rt_list(n, o);
}
