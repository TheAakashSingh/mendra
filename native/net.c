// Web calls and the web server.
#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <unistd.h>
#include <time.h>
#include <netdb.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include "mbedtls/ssl.h"
#include "mbedtls/entropy.h"
#include "mbedtls/ctr_drbg.h"
#include "mbedtls/error.h"
#include "psa/crypto.h"
#include "net.h"

static mbedtls_entropy_context ent; static mbedtls_ctr_drbg_context rng; static mbedtls_x509_crt ca; static int rng_ok, ca_ok;
int rt_entropy(void *p, size_t n) { if (!rng_ok) { mbedtls_entropy_init(&ent); mbedtls_ctr_drbg_init(&rng); if (mbedtls_ctr_drbg_seed(&rng, mbedtls_entropy_func, &ent, NULL, 0)) return -1; rng_ok = 1; } return mbedtls_ctr_drbg_random(&rng, p, n); }
static int load_ca(void) { // the certificates the computer already trusts
  if (ca_ok) return 1; if (psa_crypto_init() != PSA_SUCCESS) return 0; mbedtls_x509_crt_init(&ca); const char *e = getenv("SSL_CERT_FILE"); const char *l[] = { e, "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem", "/etc/ssl/ca-bundle.pem", "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem" };
  for (size_t i = 0; i < sizeof l / sizeof *l; i++) if (l[i] && *l[i] && mbedtls_x509_crt_parse_file(&ca, l[i]) >= 0 && ca.version) return ca_ok = 1; return 0;
}
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

static int tsend(void *p, const unsigned char *b, size_t n) { ssize_t r = send(((Conn *)p)->fd, b, n, 0); return r >= 0 ? (int)r : errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ? MBEDTLS_ERR_SSL_WANT_WRITE : -1; }
static int trecv(void *p, unsigned char *b, size_t n) { ssize_t r = recv(((Conn *)p)->fd, b, n, 0); return r >= 0 ? (int)r : errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ? MBEDTLS_ERR_SSL_WANT_READ : -1; }
int conn_hold(Conn *c, int ev) { double left = c->end - now(); if (left <= 0 || !co_poll(c->fd, ev, left)) { strcpy(c->err, "it took too long"); return 0; } return 1; }
int conn_put(Conn *c, const char *s, size_t n) {
  while (n) { ssize_t r; if (c->tls) { r = mbedtls_ssl_write(&c->ssl, (const unsigned char *)s, n); if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) { if (!conn_hold(c, r == MBEDTLS_ERR_SSL_WANT_READ ? POLLIN : POLLOUT)) return 0; continue; } } else { r = send(c->fd, s, n, 0); if (r < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) { if (!conn_hold(c, POLLOUT)) return 0; continue; } if (r < 0 && errno == EINTR) continue; } if (r <= 0) { strcpy(c->err, "the connection was lost"); return 0; } s += r; n -= r; } return 1;
}
int conn_more(Conn *c) { // reads what is there: 1 got something, 0 the other side is finished, -1 an error
  if (c->eof) return 0; if (c->at > 65536 && c->at * 2 > c->n) { memmove(c->b, c->b + c->at, c->n - c->at); c->n -= c->at; c->at = 0; } if (c->c - c->n < 16385) { c->c = c->c * 2 + 32768; c->b = realloc(c->b, c->c); if (!c->b) abort(); }
  for (;;) { ssize_t r; if (c->tls) { r = mbedtls_ssl_read(&c->ssl, (unsigned char *)c->b + c->n, c->c - c->n - 1); if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) { if (!conn_hold(c, r == MBEDTLS_ERR_SSL_WANT_READ ? POLLIN : POLLOUT)) return -1; continue; } if (r == MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET) continue; if (r == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY) r = 0; else if (r == 0 || r == MBEDTLS_ERR_SSL_CONN_EOF) { strcpy(c->err, "the connection was cut off"); return -1; } }
    else { r = recv(c->fd, c->b + c->n, c->c - c->n - 1, 0); if (r < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) { if (!conn_hold(c, POLLIN)) return -1; continue; } if (r < 0 && errno == EINTR) continue; } if (r < 0) { strcpy(c->err, "the connection was lost"); return -1; } if (!r) { c->eof = 1; return 0; } c->n += r; return 1; }
}
void conn_end(Conn *c) { if (c->tls) { mbedtls_ssl_close_notify(&c->ssl); } if (c->tls) { mbedtls_ssl_free(&c->ssl); mbedtls_ssl_config_free(&c->conf); } if (c->fd >= 0) close(c->fd); free(c->b); c->b = NULL; c->fd = -1; }
static void nonblock(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK); fcntl(fd, F_SETFD, FD_CLOEXEC); int one = 1; setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one); }
int conn_dial(Conn *c, const char *host, const char *port) {
  struct addrinfo *a = NULL; int e = co_resolve(host, port, c->end - now(), &a); if (e) { snprintf(c->err, sizeof c->err, e == -9999 ? "it took too long" : "there is no address for %s", host); return 0; } strcpy(c->err, "it did not answer");
  for (struct addrinfo *x = a; x; x = x->ai_next) { int fd = socket(x->ai_family, SOCK_STREAM, 0); if (fd < 0) continue; nonblock(fd); c->fd = fd; int r = connect(fd, x->ai_addr, x->ai_addrlen); if (r && errno == EINPROGRESS) { double full = c->end; if (x->ai_next && c->end - now() > 5000) c->end = now() + 5000; int ok = conn_hold(c, POLLOUT); c->end = full; socklen_t l = sizeof r; r = -1; if (ok) { int so = 0; getsockopt(fd, SOL_SOCKET, SO_ERROR, &so, &l); r = so; if (so) snprintf(c->err, sizeof c->err, "%s", so == ECONNREFUSED ? "it refused the connection" : strerror(so)); } } if (!r) { freeaddrinfo(a); return 1; } close(fd); c->fd = -1; }
  freeaddrinfo(a); return 0;
}
int conn_secure(Conn *c, const char *host, int check) {
  if (check && !load_ca()) { strcpy(c->err, "this computer has no list of trusted certificates"); return 0; } char x; if (rt_entropy(&x, 1)) { strcpy(c->err, "random numbers are not available"); return 0; }
  mbedtls_ssl_init(&c->ssl); mbedtls_ssl_config_init(&c->conf); c->tls = 1; int e = mbedtls_ssl_config_defaults(&c->conf, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT); mbedtls_ssl_conf_authmode(&c->conf, check ? MBEDTLS_SSL_VERIFY_REQUIRED : MBEDTLS_SSL_VERIFY_NONE); if (!check) mbedtls_ssl_conf_max_tls_version(&c->conf, MBEDTLS_SSL_VERSION_TLS1_2); /* 1.3 insists on checking */ mbedtls_ssl_conf_ca_chain(&c->conf, &ca, NULL); mbedtls_ssl_conf_rng(&c->conf, mbedtls_ctr_drbg_random, &rng);
  if (psa_crypto_init() != PSA_SUCCESS) { strcpy(c->err, "secure connections are not available"); return 0; } static const char *alpn[] = { "http/1.1", NULL }; if (!c->raw) mbedtls_ssl_conf_alpn_protocols(&c->conf, alpn); if (!e) e = mbedtls_ssl_setup(&c->ssl, &c->conf); if (!e) e = mbedtls_ssl_set_hostname(&c->ssl, host); mbedtls_ssl_set_bio(&c->ssl, c, tsend, trecv, NULL);
  while (!e && (e = mbedtls_ssl_handshake(&c->ssl))) { if (e != MBEDTLS_ERR_SSL_WANT_READ && e != MBEDTLS_ERR_SSL_WANT_WRITE) break; if (!conn_hold(c, e == MBEDTLS_ERR_SSL_WANT_READ ? POLLIN : POLLOUT)) return 0; e = 0; }
  if (!e) return 1; uint32_t f = mbedtls_ssl_get_verify_result(&c->ssl); if (e == MBEDTLS_ERR_X509_CERT_VERIFY_FAILED && f) snprintf(c->err, sizeof c->err, "its certificate cannot be trusted (%s)", f & MBEDTLS_X509_BADCERT_EXPIRED ? "it has expired" : f & MBEDTLS_X509_BADCERT_CN_MISMATCH ? "it belongs to another site" : "nobody this computer trusts has signed it"); else { char m[128]; mbedtls_strerror(e, m, sizeof m); snprintf(c->err, sizeof c->err, "the secure connection failed: %s", m); } return 0;
}
static ssize_t line(Conn *c, size_t max) { // the length of the next line, or -1
  size_t from = c->at; for (;;) { char *p = c->n > from ? memchr(c->b + from, '\n', c->n - from) : NULL; if (p) return p - (c->b + c->at); if (c->n - c->at > max) { strcpy(c->err, "a line was too long"); return -1; } size_t off = c->n - c->at; int r = conn_more(c); if (r <= 0) { if (!r) strcpy(c->err, "the connection closed too early"); return -1; } from = c->at + off; }
}
static int tok(const char *s, size_t n) { if (!n) return 0; for (size_t i = 0; i < n; i++) if (!((s[i] | 32) >= 'a' && (s[i] | 32) <= 'z') && !(s[i] >= '0' && s[i] <= '9') && !strchr("!#$%&'*+-.^_`|~", s[i])) return 0; return 1; }
static int clean(const char *s, size_t n) { for (size_t i = 0; i < n; i++) if ((unsigned char)s[i] < 32 && s[i] != '\t') return 0; return !memchr(s, 127, n); }
static V headers(Conn *c) { // names in small letters; repeated ones are joined with a comma. NIL on an error
  HM *m = hm_new(); size_t total = 0; for (int i = 0; i < 200; i++) { ssize_t n = line(c, 65536); if (n < 0) return NIL; char *s = c->b + c->at; c->at += n + 1; total += n; if (n && s[n - 1] == '\r') n--; if (!n) return dict_from(m); char *k = memchr(s, ':', n); if (!k || !tok(s, k - s) || !clean(s, n) || total > 262144) { strcpy(c->err, "it sent a bad header"); return NIL; } V name = s_Text_lower(str_n(s, k - s)), v = s_Text_trim(str_n(k + 1, s + n - k - 1)), old = hm_get(m, name); if (old != UNSET && rt_is(name, "content-length")) { if (!rt_eq(old, v)) { strcpy(c->err, "it sent two different lengths"); return NIL; } continue; } hm_put(m, name, old == UNSET ? v : rt_text(3, (V[]){ old, str_c(rt_is(name, "set-cookie") ? "\n" : ", "), v })); } strcpy(c->err, "it sent too many headers"); return NIL;
}
static V head(V h, const char *k) { V v = s_Map_get(h, str_c(k)); return v; }
static int number(V v, int64_t *o) { Str *s = STR(v); if (!s->len || s->len > 15) return 0; *o = 0; for (uint32_t i = 0; i < s->len; i++) { if (s->s[i] < '0' || s->s[i] > '9') return 0; *o = *o * 10 + s->s[i] - '0'; } return 1; }
typedef struct { char *p; size_t n, c; } Sb; static void sb(Sb *b, const char *s, size_t n) { if (b->n + n + 1 > b->c) { b->c = (b->n + n + 1) * 2; b->p = realloc(b->p, b->c); if (!b->p) abort(); } memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0; }
#define SBS(b, s) sb(b, s, strlen(s))
static int take(Conn *c, Sb *o, int64_t n, size_t max) { if ((uint64_t)n > max || o->n + n > max) { strcpy(c->err, "too much was sent"); return 0; } while (n) { size_t have = c->n - c->at; if (!have) { int r = conn_more(c); if (r <= 0) { if (!r) strcpy(c->err, "the connection closed too early"); return 0; } continue; } size_t k = have < (size_t)n ? have : (size_t)n; sb(o, c->b + c->at, k); c->at += k; n -= k; } return 1; }
static int body(Conn *c, V h, Sb *o, int to_end, size_t max) {
  V te = head(h, "transfer-encoding"), cl = head(h, "content-length"); int64_t n; if (te != NIL) { if (!rt_is(s_Text_lower(te), "chunked") || (cl != NIL && !to_end)) { strcpy(c->err, "it sent its data in an unknown way"); return 0; }
    for (;;) { ssize_t l = line(c, 1024); if (l < 1) return 0; char *s = c->b + c->at; int d = 0; n = 0; for (; d < 8 && ((s[d] >= '0' && s[d] <= '9') || ((s[d] | 32) >= 'a' && (s[d] | 32) <= 'f')); d++) n = n * 16 + (s[d] <= '9' ? s[d] - '0' : (s[d] | 32) - 'a' + 10); if (!d || (s[d] != '\r' && s[d] != '\n' && s[d] != ';' && s[d] != ' ')) { strcpy(c->err, "it sent damaged data"); return 0; } c->at += l + 1; if (!n) return headers(c) != NIL; if (!take(c, o, n, max)) return 0; l = line(c, 2); if (l < 0 || l > 1) return 0; c->at += l + 1; } }
  if (cl != NIL) { if (!number(cl, &n)) { strcpy(c->err, "it sent a bad length"); return 0; } return take(c, o, n, max); } if (!to_end) return 1;
  for (;;) { if (c->n > c->at && !take(c, o, c->n - c->at, max)) return 0; int r = conn_more(c); if (r < 0) return 0; if (!r) return 1; }
}

// ---- the client ----
typedef struct { int tls; char host[256], port[8]; V path, auth; } Url;
static int split(V u, Url *o) { // http(s)://host[:port]/path
  Str *s = STR(u); const char *p = s->s, *z = p + s->len; for (const char *q = p; q < z; q++) if ((unsigned char)*q <= 32 || *q == 127) return 0; if (!strncasecmp(p, "https://", 8)) { o->tls = 1; p += 8; } else if (!strncasecmp(p, "http://", 7)) { o->tls = 0; p += 7; } else return 0;
  size_t n = strcspn(p, "/?#"); const char *e = p + n; if (memchr(p, '@', n) || memchr(p, '\\', n)) return 0; const char *h = p, *he; if (*p == '[') { h++; he = memchr(p, ']', n); if (!he) return 0; p = he + 1; } else { he = memchr(p, ':', n); if (!he) he = e; p = he; } if (he == h || he - h > 253) return 0; memcpy(o->host, h, he - h); o->host[he - h] = 0; strcpy(o->port, o->tls ? "443" : "80"); if (p < e) { if (*p != ':' || e - p > 6) return 0; if (e - p > 1) { memcpy(o->port, p + 1, e - p - 1); o->port[e - p - 1] = 0; if (strspn(o->port, "0123456789") != strlen(o->port) || atoi(o->port) > 65535 || !atoi(o->port)) return 0; } }
  size_t pl = strcspn(e, "#"); V path = str_n(e, pl); o->path = *e == '/' ? path : rt_text(2, (V[]){ str_c("/"), path }); return 1;
}
static const char *proxy_for(Url *u) {
  const char *p = getenv(u->tls ? "https_proxy" : "http_proxy"); if (!p && u->tls) p = getenv("HTTPS_PROXY"); if (!p || !*p) return NULL; const char *n = getenv("no_proxy"); if (!n) n = getenv("NO_PROXY"); size_t hl = strlen(u->host);
  while (n && *n) { while (*n == ',' || *n == ' ') n++; size_t k = strcspn(n, ", "); if (k == 1 && *n == '*') return NULL; const char *d = n; size_t dl = k; if (dl > 1 && *d == '*') { d++; dl--; } if (dl > 1 && *d == '.') { d++; dl--; } if (dl && dl <= hl && !strncasecmp(u->host + hl - dl, d, dl) && (dl == hl || u->host[hl - dl - 1] == '.')) return NULL; n += k; } return p;
}
static V join_url(Url *b, V loc) { Str *l = STR(loc); if (!strncasecmp(l->s, "http://", 7) || !strncasecmp(l->s, "https://", 8)) return loc; if (l->len > 1 && l->s[0] == '/' && l->s[1] == '/') return rt_text(2, (V[]){ str_c(b->tls ? "https:" : "http:"), loc }); V root = str_f(strchr(b->host, ':') ? "%s://[%s]:%s" : "%s://%s:%s", b->tls ? "https" : "http", b->host, b->port); if (l->s[0] == '/') return rt_text(2, (V[]){ root, loc }); const char *p = STR(b->path)->s; size_t n = strcspn(p, "?"); while (n && p[n - 1] != '/') n--; return rt_text(3, (V[]){ root, str_n(p, n), loc }); }
static V once(Url *u, V method, V data, V hs, double endt, char *err, V *loc) {
  Conn c = { 0 }; c.fd = -1; c.end = endt; Sb q = { 0 }, o = { 0 }; V r = NIL; const char *px = proxy_for(u); int six = strchr(u->host, ':') != NULL; char where[300]; snprintf(where, sizeof where, six ? "[%s]" : "%s", u->host); int plain = strcmp(u->port, u->tls ? "443" : "80") == 0; char hostport[320]; snprintf(hostport, sizeof hostport, "%s%s%s", where, plain ? "" : ":", plain ? "" : u->port);
  if (px) { Url p; if (!split(str_f(strstr(px, "://") ? "%s" : "http://%s", px), &p) || p.tls) { strcpy(c.err, "the proxy setting is not usable"); goto done; } if (!conn_dial(&c, p.host, p.port)) goto done; if (u->tls) { V t = str_f("CONNECT %s:%s HTTP/1.1\r\nHost: %s:%s\r\n\r\n", where, u->port, where, u->port); if (!conn_put(&c, STR(t)->s, STR(t)->len)) goto done; ssize_t n = line(&c, 4096); if (n < 12) goto done; int st = atoi(c.b + c.at + 9); c.at += n + 1; if (headers(&c) == NIL) goto done; if (st != 200) { snprintf(c.err, sizeof c.err, "the proxy refused it (%d)", st); goto done; } if (c.n > c.at) { strcpy(c.err, "the proxy sent something unexpected"); goto done; } } } else if (!conn_dial(&c, u->host, u->port)) goto done;
  if (u->tls && !conn_secure(&c, u->host, 1)) goto done;
  sb(&q, STR(method)->s, STR(method)->len); SBS(&q, " "); if (px && !u->tls) { SBS(&q, "http://"); SBS(&q, hostport); } sb(&q, STR(u->path)->s, STR(u->path)->len); SBS(&q, " HTTP/1.1\r\n"); V ks = s_Map_keys(hs); int has_host = 0, ua = 0, acc = 0; for (int i = 0; i < rt_list_n(ks); i++) { V k = rt_list_get(ks, i), v = s_Map_get(hs, k); const char *n = STR(k)->s; if (!strcasecmp(n, "content-length") || !strcasecmp(n, "transfer-encoding") || !strcasecmp(n, "connection")) continue; has_host |= !strcasecmp(n, "host"); ua |= !strcasecmp(n, "user-agent"); acc |= !strcasecmp(n, "accept"); sb(&q, n, STR(k)->len); SBS(&q, ": "); sb(&q, STR(v)->s, STR(v)->len); SBS(&q, "\r\n"); }
  if (!has_host) { SBS(&q, "Host: "); SBS(&q, hostport); SBS(&q, "\r\n"); } if (!ua) SBS(&q, "User-Agent: mendra/0.3\r\n"); if (!acc) SBS(&q, "Accept: */*\r\n"); if (STR(data)->len || !(rt_is(method, "GET") || rt_is(method, "HEAD"))) { char t[64]; sprintf(t, "Content-Length: %u\r\n", STR(data)->len); SBS(&q, t); } SBS(&q, "Connection: close\r\n\r\n"); sb(&q, STR(data)->s, STR(data)->len); if (!conn_put(&c, q.p, q.n)) goto done;
  int st; V h; for (;;) { ssize_t n = line(&c, 65536); if (n < 0) goto done; char *s = c.b + c.at; if (n < 12 || strncmp(s, "HTTP/1.", 7) || s[9] < '1' || s[9] > '9') { strcpy(c.err, "it did not answer like a web server"); goto done; } st = atoi(s + 9); c.at += n + 1; h = headers(&c); if (h == NIL) goto done; if (st >= 200) break; }
  if (!rt_is(method, "HEAD") && st != 204 && st != 304 && !body(&c, h, &o, 1, (size_t)100 << 20)) goto done; V kind = head(h, "content-type"); *loc = head(h, "location"); r = rt_rec(&T_Response, (V[]){ N(st), str_n(o.p ? o.p : "", o.n), kind == NIL ? str_c("") : kind, h });
done: strcpy(err, c.err); conn_end(&c); free(q.p); free(o.p); return r;
}
V s_fetch(V url, V method, V data, V hs, V ms) {
  if (!tok(STR(method)->s, STR(method)->len)) failf("%s is not a web method", STR(method)->s); V ks = s_Map_keys(hs); for (int i = 0; i < rt_list_n(ks); i++) { V k = rt_list_get(ks, i), v = s_Map_get(hs, k); if (!tok(STR(k)->s, STR(k)->len) || !clean(STR(v)->s, STR(v)->len)) failf("The header %s is not allowed", STR(show(k, 1))->s); }
  double t = D(ms); if (!(t > 0)) failf("The timeout must be more than zero"); double endt = now() + t; char err[256]; V from = url;
  for (int hop = 0; hop < 10; hop++) {
    Url u; if (!split(url, &u)) failf("%s is not a web address", STR(show(url, 1))->s); V loc = NIL, r = once(&u, method, data, hs, endt, err, &loc); if (r == NIL) failf("Cannot reach %s: %s", u.host, err); int st = D(SLOT(r, 0)); if (loc == NIL || !(st == 301 || st == 302 || st == 303 || st == 307 || st == 308)) return r;
    V next = join_url(&u, loc); Url w; if (!split(next, &w)) failf("%s sent us to a bad address", u.host); if (u.tls && !w.tls) failf("%s sent us from a secure address to an insecure one", u.host); if (strcasecmp(u.host, w.host) || strcmp(u.port, w.port) || u.tls != w.tls) { HM *m = hm_new(); for (int i = 0; i < rt_list_n(ks); i++) { V k = rt_list_get(ks, i); const char *n = STR(k)->s; if (strcasecmp(n, "authorization") && strcasecmp(n, "cookie") && strcasecmp(n, "proxy-authorization") && strcasecmp(n, "host")) hm_put(m, k, s_Map_get(hs, k)); } hs = dict_from(m); ks = s_Map_keys(hs); }
    if (st == 303 || ((st == 301 || st == 302) && rt_is(method, "POST"))) { if (!rt_is(method, "HEAD")) method = str_c("GET"); data = str_c(""); } url = next;
  } failf("%s keeps sending us somewhere else", STR(from)->s);
}

// ---- the server ----
V percent(const char *s, size_t n, int plus) { Sb b = { 0 }; for (size_t i = 0; i < n; i++) { char c = s[i]; if (c == '%' && i + 2 < n + 0 && strspn(s + i + 1, "0123456789abcdefABCDEF") >= 2) { char h[3] = { s[i + 1], s[i + 2], 0 }; c = strtol(h, NULL, 16); i += 2; } else if (c == '+' && plus) c = ' '; sb(&b, &c, 1); } V v = str_n(b.p ? b.p : "", b.n); free(b.p); return v; }
static const char *reason(int s) { static const struct { int c; const char *t; } R[] = { { 200, "OK" }, { 201, "Created" }, { 202, "Accepted" }, { 204, "No Content" }, { 301, "Moved Permanently" }, { 302, "Found" }, { 303, "See Other" }, { 304, "Not Modified" }, { 307, "Temporary Redirect" }, { 308, "Permanent Redirect" }, { 400, "Bad Request" }, { 401, "Unauthorized" }, { 403, "Forbidden" }, { 404, "Not Found" }, { 405, "Method Not Allowed" }, { 408, "Request Timeout" }, { 409, "Conflict" }, { 413, "Content Too Large" }, { 422, "Unprocessable Content" }, { 429, "Too Many Requests" }, { 500, "Internal Server Error" }, { 502, "Bad Gateway" }, { 503, "Service Unavailable" } }; for (size_t i = 0; i < sizeof R / sizeof *R; i++) if (R[i].c == s) return R[i].t; return "Status"; }
static int reply(Conn *c, int st, V kind, V data, V hs, int headonly, int keep) {
  Sb q = { 0 }; char t[128]; sprintf(t, "HTTP/1.1 %d %s\r\n", st, reason(st)); SBS(&q, t); if (STR(kind)->len) { const char *k = STR(kind)->s; SBS(&q, "Content-Type: "); SBS(&q, k); if (!strstr(k, "charset") && (!strncmp(k, "text/", 5) || strstr(k, "json") || strstr(k, "javascript"))) SBS(&q, "; charset=utf-8"); SBS(&q, "\r\n"); }
  if (hs != NIL) { V ks = s_Map_keys(hs); for (int i = 0; i < rt_list_n(ks); i++) { V k = rt_list_get(ks, i), v = s_Map_get(hs, k); const char *n = STR(k)->s; if (!strcasecmp(n, "content-length") || !strcasecmp(n, "transfer-encoding") || !strcasecmp(n, "connection") || (!strcasecmp(n, "content-type") && STR(kind)->len)) continue; SBS(&q, n); SBS(&q, ": "); SBS(&q, STR(v)->s); SBS(&q, "\r\n"); } }
  if (st != 204 && st != 304) { sprintf(t, "Content-Length: %u\r\n", STR(data)->len); SBS(&q, t); } SBS(&q, keep ? "Connection: keep-alive\r\n\r\n" : "Connection: close\r\n\r\n"); if (!headonly && st != 204 && st != 304) sb(&q, STR(data)->s, STR(data)->len); int ok = conn_put(c, q.p, q.n); free(q.p); return ok;
}
static int open_conns;
static V session(V fdv, V handler) {
  Conn c = { 0 }; c.fd = D(fdv); V text = str_c("text/plain"); for (int keep = 1, i = 0; keep; i++) {
    Sb o = { 0 }; c.end = now() + (i ? 60000 : 30000); c.err[0] = 0; while (c.n > c.at && (c.b[c.at] == '\r' || c.b[c.at] == '\n')) c.at++; if (c.n == c.at) { int r = conn_more(&c); if (r <= 0) break; } c.end = now() + 30000; ssize_t n = line(&c, 16384); if (n < 0) { if (!c.eof) reply(&c, strstr(c.err, "took") ? 408 : 400, text, str_c("Bad request"), NIL, 0, 0); break; }
    char *s = c.b + c.at, *z = s + n; c.at += n + 1; if (z > s && z[-1] == '\r') z--; char *a = memchr(s, ' ', z - s), *b = a ? memchr(a + 1, ' ', z - a - 1) : NULL; if (!b || !tok(s, a - s) || (a[1] != '/' && a[1] != '*') || z - b != 9 || strncmp(b + 1, "HTTP/1.", 7)) { reply(&c, 400, text, str_c("Bad request"), NIL, 0, 0); break; }
    int old = b[8] == '0'; V method = str_n(s, a - s); char *q = memchr(a + 1, '?', b - a - 1); V path = percent(a + 1, (q ? q : b) - a - 1, 0); HM *qm = hm_new(); if (q) for (char *p = q + 1; p < b;) { char *e = memchr(p, '&', b - p); if (!e) e = b; char *eq = memchr(p, '=', e - p); if (e > p) hm_put(qm, percent(p, (eq ? eq : e) - p, 1), eq ? percent(eq + 1, e - eq - 1, 1) : str_c("")); p = e + 1; }
    V h = headers(&c); if (h == NIL) { reply(&c, 400, text, str_c("Bad request"), NIL, 0, 0); break; } V ex = head(h, "expect"); if (ex != NIL) conn_put(&c, "HTTP/1.1 100 Continue\r\n\r\n", 25); if (!body(&c, h, &o, 0, (size_t)10 << 20)) { reply(&c, strstr(c.err, "too much") ? 413 : 400, text, str_c(strstr(c.err, "too much") ? "Too much data" : "Bad request"), NIL, 0, 0); free(o.p); break; }
    V con = head(h, "connection"); con = con == NIL ? str_c("") : s_Text_lower(con); keep = old ? strstr(STR(con)->s, "keep-alive") != NULL : strstr(STR(con)->s, "close") == NULL; if (i >= 100000) keep = 0; V req = rt_rec(&T_Request, (V[]){ method, path, dict_from(qm), str_n(o.p ? o.p : "", o.n), h }); free(o.p);
    Handler hd; volatile V res = NIL; V fail = NIL; if (!setjmp(hd.j)) { handler_push(&hd, 1); res = rt_call(handler, 1, req, 0); handler_pop(); } else fail = rt_last_error; if (fail != NIL) { out_flush(); fprintf(stderr, "%s %s: %s\n", STR(method)->s, STR(path)->s, STR(fail)->s); }
    int st = res == NIL ? 500 : D(SLOT(res, 0)), bad = res == NIL || st < 200 || st > 599 || !clean(STR(SLOT(res, 2))->s, STR(SLOT(res, 2))->len); if (!bad && SLOT(res, 3) != NIL) { V ks = s_Map_keys(SLOT(res, 3)); for (int j = 0; j < rt_list_n(ks); j++) { V k = rt_list_get(ks, j), v = s_Map_get(SLOT(res, 3), k); bad |= !tok(STR(k)->s, STR(k)->len) || !clean(STR(v)->s, STR(v)->len); } } if (bad && res != NIL) fprintf(stderr, "%s %s: the answer has a status or header that is not allowed\n", STR(method)->s, STR(path)->s);
    c.end = now() + 60000; if (!(bad ? reply(&c, 500, text, str_c("Server error"), NIL, rt_is(method, "HEAD"), keep) : reply(&c, st, SLOT(res, 2), SLOT(res, 1), SLOT(res, 3), rt_is(method, "HEAD"), keep))) break;
  } shutdown(c.fd, SHUT_WR); conn_end(&c); open_conns--; return NIL;
}
V s_serve(V port, V handler) {
  double p = D(port); if (p < 1 || p > 65535) rt_crash("A port is a number from 1 to 65535", -1); int fd = socket(AF_INET6, SOCK_STREAM, 0), one = 1, zero = 0, r = -1; if (fd >= 0) { setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &zero, sizeof zero); setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one); struct sockaddr_in6 a = { 0 }; a.sin6_family = AF_INET6; a.sin6_port = htons((int)p); a.sin6_addr = in6addr_any; r = bind(fd, (struct sockaddr *)&a, sizeof a); }
  if (r && errno != EADDRINUSE && errno != EACCES) { if (fd >= 0) close(fd); fd = socket(AF_INET, SOCK_STREAM, 0); setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one); struct sockaddr_in a = { 0 }; a.sin_family = AF_INET; a.sin_port = htons((int)p); r = bind(fd, (struct sockaddr *)&a, sizeof a); } if (r || listen(fd, 1024)) crashf(-1, "Cannot open port %d: %s", (int)p, errno == EADDRINUSE ? "another program is using it" : errno == EACCES ? "you do not have permission" : strerror(errno));
  nonblock(fd); out_flush(); fprintf(stderr, "Listening on http://localhost:%d\n", (int)p); for (;;) { co_poll(fd, POLLIN, -1); for (;;) { int c = accept(fd, NULL, NULL); if (c < 0) { if (errno == EMFILE || errno == ENFILE) co_sleep(50); break; } if (open_conns >= 10000) { close(c); continue; } nonblock(c); open_conns++; rt_start(session, 2, (V[]){ N(c), handler }); } }
}
