// Gets and renews free certificates by itself, by the ACME rules (RFC 8555) that Let's Encrypt uses.
#include "rt.h"
#include "net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <fcntl.h>
#include <time.h>
#include <unistd.h>
#include <sys/stat.h>
#include "mbedtls/pk.h"
#include "mbedtls/ecp.h"
#include "mbedtls/x509_csr.h"
#include "mbedtls/x509_crt.h"
#include "mbedtls/pem.h"
#include "mbedtls/oid.h"
extern V jv_new(V); V json_of(V v); static int rnd(void *c, unsigned char *p, size_t n) { (void)c; return rt_entropy(p, n) ? -1 : 0; }
typedef struct { const char *dir; mbedtls_pk_context me; char x[48], y[48]; V urls, nonce, kid; } Acme;
static V T(const char *s) { return jv_new(str_c(s)); }
static V url64(const void *p, size_t n) { char *o; V v = str_raw((n + 2) / 3 * 4, &o); size_t k = b64enc(p, n, o); while (k && o[k - 1] == '=') k--; for (size_t i = 0; i < k; i++) o[i] = o[i] == '+' ? '-' : o[i] == '/' ? '_' : o[i]; return str_n(o, k); }
static V field(V j, const char *k) { V v = IS(((JsonV *)P(j))->v, K_DICT) ? s_Map_get(((JsonV *)P(j))->v, str_c(k)) : NIL; return v == NIL ? NIL : ((JsonV *)P(v))->v; }
static const char *text(V j, const char *k) { V v = field(j, k); if (v == NIL || !IS(v, K_STR)) failf("The certificate service sent something that is not understood"); return STR(v)->s; }
static int is(V j, const char *k, const char *want) { V v = field(j, k); return v != NIL && IS(v, K_STR) && rt_is(v, want); }
static void save(const char *path, const char *s, size_t n) { char t[4200]; snprintf(t, sizeof t, "%s.new", path); int f = open(t, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600); if (f < 0) failf("Cannot write %s: %s", t, strerror(errno)); int ok = write(f, s, n) == (ssize_t)n && !fsync(f); close(f); if (!ok || rename(t, path)) failf("Cannot write %s: %s", path, strerror(errno)); }
static void key(mbedtls_pk_context *k, const char *path) { // reads the key, or makes a new one
  mbedtls_pk_init(k); if (!access(path, F_OK)) { if (mbedtls_pk_parse_keyfile(k, path, NULL, rnd, NULL)) failf("Cannot use the key in %s", path); return; } unsigned char b[1024]; if (mbedtls_pk_setup(k, mbedtls_pk_info_from_type(MBEDTLS_PK_ECKEY)) || mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, mbedtls_pk_ec(*k), rnd, NULL) || mbedtls_pk_write_key_pem(k, b, sizeof b)) failf("Cannot make a key"); save(path, (char *)b, strlen((char *)b));
}
static V call(Acme *a, V url, V payload) { // a signed request. payload NIL only reads
  for (int again = 0;; again++) {
    if (a->nonce == NIL) { V r = s_fetch(str_c(text(a->urls, "newNonce")), str_c("HEAD"), str_c(""), rt_map(0, 0), N(30000), NIL); a->nonce = net_header(SLOT(r, 3), "replay-nonce"); if (a->nonce == NIL) failf("The certificate service sent something that is not understood"); }
    V jwk = rt_json_obj(8, (V[]){ str_c("crv"), T("P-256"), str_c("kty"), T("EC"), str_c("x"), T(a->x), str_c("y"), T(a->y) }); V head = json_of(rt_json_obj(8, (V[]){ str_c("alg"), T("ES256"), str_c("nonce"), jv_new(a->nonce), str_c("url"), jv_new(url), str_c(a->kid == NIL ? "jwk" : "kid"), a->kid == NIL ? jwk : jv_new(a->kid) })); a->nonce = NIL;
    V body = payload == NIL ? str_c("") : json_of(payload), h64 = url64(STR(head)->s, STR(head)->len), b64 = url64(STR(body)->s, STR(body)->len), all = rt_text(3, (V[]){ h64, str_c("."), b64 }); char hx[65]; unsigned char hash[32], der[80], sig[64] = { 0 }; size_t dn = 0; sha256_hex(STR(all)->s, STR(all)->len, "", 0, hx); sha_hex(hx, 64, hash); if (mbedtls_pk_sign(&a->me, MBEDTLS_MD_SHA256, hash, 32, der, sizeof der, &dn, rnd, NULL)) failf("Cannot sign for the certificate service");
    const unsigned char *p = der + 2; for (int i = 0; i < 2; i++) { int n = p[1]; p += 2; const unsigned char *q = p; p += n; while (n > 32) { q++; n--; } memcpy(sig + i * 32 + 32 - n, q, n); }
    V r = s_fetch(url, str_c("POST"), json_of(rt_json_obj(6, (V[]){ str_c("protected"), jv_new(h64), str_c("payload"), jv_new(b64), str_c("signature"), jv_new(url64(sig, 64)) })), rt_map(1, (V[]){ str_c("Content-Type"), str_c("application/jose+json") }), N(30000), NIL); a->nonce = net_header(SLOT(r, 3), "replay-nonce"); if (D(SLOT(r, 0)) < 400) return r;
    const char *e; V j = json_parse(STR(SLOT(r, 1))->s, STR(SLOT(r, 1))->len, &e); if (e) failf("The certificate service answered %d", (int)D(SLOT(r, 0))); V ty = field(j, "type"), d = field(j, "detail"); if (again < 3 && ty != NIL && IS(ty, K_STR) && strstr(STR(ty)->s, "badNonce")) continue; failf("The certificate service said: %s", d != NIL && IS(d, K_STR) ? STR(d)->s : STR(SLOT(r, 1))->s);
  }
}
static V parsed(V r) { return s_parse_json(SLOT(r, 1)); }
static time_t moment(mbedtls_x509_time *x) { struct tm t = { .tm_year = x->year - 1900, .tm_mon = x->mon - 1, .tm_mday = x->day, .tm_hour = x->hour, .tm_min = x->min, .tm_sec = x->sec }; return timegm(&t); }
int acme_state(const char *cert, V names) { // 0: none that works for these names, 1: time to renew, 2: fine. Certificates get shorter every year, so what counts is the last third of its life
  mbedtls_x509_crt c; mbedtls_x509_crt_init(&c); int r = 0; if (!mbedtls_x509_crt_parse_file(&c, cert)) { time_t now = time(NULL), a = moment(&c.valid_from), z = moment(&c.valid_to); if (now < z) r = z - now > (z - a) / 3 ? 2 : 1; for (int i = 0; r && i < rt_list_n(names); i++) { V n = rt_list_get(names, i); int has = 0; for (mbedtls_x509_sequence *s = &c.subject_alt_names; s; s = s->next) if (s->buf.len == STR(n)->len && !memcmp(s->buf.p, STR(n)->s, s->buf.len)) has = 1; if (!has) r = 0; } } mbedtls_x509_crt_free(&c); return r;
}
void acme_get(V names, V email, const char *dir) { // names: a List of web addresses. Writes key.pem and cert.pem into dir, or fails
  Acme a = { dir, { 0 }, "", "", NIL, NIL, NIL }; char path[4200]; snprintf(path, sizeof path, "%s/challenge", dir); mkdir(path, 0700); snprintf(path, sizeof path, "%s/account.pem", dir); key(&a.me, path); unsigned char q[65]; size_t qn; if (mbedtls_ecp_write_public_key(mbedtls_pk_ec(a.me), MBEDTLS_ECP_PF_UNCOMPRESSED, &qn, q, sizeof q) || qn != 65) failf("Cannot use the key in %s", path); strcpy(a.x, STR(url64(q + 1, 32))->s); strcpy(a.y, STR(url64(q + 33, 32))->s);
  const char *base = getenv("MENDRA_ACME"); V r = s_fetch(str_c(base ? base : "https://acme-v02.api.letsencrypt.org/directory"), str_c("GET"), str_c(""), rt_map(0, 0), N(30000), NIL); a.urls = parsed(r);
  V acc = STR(email)->len ? rt_json_obj(4, (V[]){ str_c("termsOfServiceAgreed"), jv_new(TRUE_), str_c("contact"), rt_json_arr(2, (V[]){ NIL, jv_new(rt_text(2, (V[]){ str_c("mailto:"), email })) }) }) : rt_json_obj(2, (V[]){ str_c("termsOfServiceAgreed"), jv_new(TRUE_) }); r = call(&a, str_c(text(a.urls, "newAccount")), acc); V kid = net_header(SLOT(r, 3), "location"); if (kid == NIL) failf("The certificate service sent something that is not understood"); a.kid = kid;
  int n = rt_list_n(names); V ids = list_new(n); for (int i = 0; i < n; i++) list_push(ids, rt_json_obj(4, (V[]){ str_c("type"), T("dns"), str_c("value"), jv_new(rt_list_get(names, i)) })); r = call(&a, str_c(text(a.urls, "newOrder")), rt_json_obj(2, (V[]){ str_c("identifiers"), jv_new(ids) })); V order = parsed(r), at = net_header(SLOT(r, 3), "location"), au = field(order, "authorizations"); if (at == NIL || au == NIL || !IS(au, K_LIST)) failf("The certificate service sent something that is not understood");
  V thumb = json_of(rt_json_obj(8, (V[]){ str_c("crv"), T("P-256"), str_c("kty"), T("EC"), str_c("x"), T(a.x), str_c("y"), T(a.y) })); char hx[65]; unsigned char h[32]; sha256_hex(STR(thumb)->s, STR(thumb)->len, "", 0, hx); sha_hex(hx, 64, h); thumb = url64(h, 32);
  for (int i = 0; i < rt_list_n(au); i++) {
    V url = ((JsonV *)P(rt_list_get(au, i)))->v, z = parsed(call(&a, url, NIL)); if (is(z, "status", "valid")) continue; V cs = field(z, "challenges"), c = NIL; for (int k = 0; cs != NIL && k < rt_list_n(cs); k++) if (is(rt_list_get(cs, k), "type", "http-01")) c = rt_list_get(cs, k); if (c == NIL) failf("The certificate service cannot check this address over the web");
    const char *tok = text(c, "token"); if (strlen(tok) > 200 || strspn(tok, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") != strlen(tok)) failf("The certificate service sent something that is not understood"); snprintf(path, sizeof path, "%s/challenge/%s", dir, tok); V proof = str_f("%s.%s", tok, STR(thumb)->s); save(path, STR(proof)->s, STR(proof)->len); call(&a, str_c(text(c, "url")), rt_json_obj(1, NULL));
    for (int k = 0;; k++) { co_sleep(k < 5 ? 500 : 2000); z = parsed(call(&a, url, NIL)); if (is(z, "status", "valid")) break; if (!is(z, "status", "pending") || k > 45) { V why = NIL; cs = field(z, "challenges"); for (int m = 0; cs != NIL && m < rt_list_n(cs); m++) { V e = field(rt_list_get(cs, m), "error"); if (e != NIL && IS(e, K_DICT)) why = field(jv_new(e), "detail"); } unlink(path); failf("The certificate service could not reach %s: %s", STR(json_of(field(z, "identifier")))->s, why != NIL && IS(why, K_STR) ? STR(why)->s : "no reason was given"); } } unlink(path);
  }
  char kp[4200]; snprintf(kp, sizeof kp, "%s/key.pem", dir); mbedtls_pk_context k; key(&k, kp); mbedtls_x509write_csr w; mbedtls_x509write_csr_init(&w); mbedtls_x509write_csr_set_key(&w, &k); mbedtls_x509write_csr_set_md_alg(&w, MBEDTLS_MD_SHA256); char cn[300]; snprintf(cn, sizeof cn, "CN=%s", STR(rt_list_get(names, 0))->s); mbedtls_x509_san_list *san = gc_alloc(n * sizeof *san, 0); for (int i = 0; i < n; i++) { V nm = rt_list_get(names, i); san[i].node.type = MBEDTLS_X509_SAN_DNS_NAME; san[i].node.san.unstructured_name.p = (unsigned char *)STR(nm)->s; san[i].node.san.unstructured_name.len = STR(nm)->len; san[i].next = i + 1 < n ? &san[i + 1] : NULL; }
  unsigned char csr[8192]; int cl = -1; if (!(strlen(cn) < 67 && mbedtls_x509write_csr_set_subject_name(&w, cn)) && !mbedtls_x509write_csr_set_subject_alternative_name(&w, san)) cl = mbedtls_x509write_csr_der(&w, csr, sizeof csr, rnd, NULL); mbedtls_x509write_csr_free(&w); mbedtls_pk_free(&k); if (cl <= 0) failf("Cannot ask for a certificate"); r = call(&a, str_c(text(order, "finalize")), rt_json_obj(2, (V[]){ str_c("csr"), jv_new(url64(csr + sizeof csr - cl, cl)) }));
  order = parsed(r); for (int i = 0; !is(order, "status", "valid"); i++) { if (is(order, "status", "invalid") || i > 60) failf("The certificate service refused the certificate"); co_sleep(i < 5 ? 500 : 2000); order = parsed(call(&a, at, NIL)); } r = call(&a, str_c(text(order, "certificate")), NIL); V pem = SLOT(r, 1); if (strncmp(STR(pem)->s, "-----BEGIN CERTIFICATE", 22)) failf("The certificate service sent something that is not understood"); snprintf(path, sizeof path, "%s/cert.pem", dir); save(path, STR(pem)->s, STR(pem)->len); mbedtls_pk_free(&a.me);
}
