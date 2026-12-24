// Facts, decisions, corrections and repairs, and the ledger that remembers them.
#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <errno.h>

// SHA-256
static uint32_t rr(uint32_t x, int n) { return x >> n | x << (32 - n); }
static const uint32_t K[64] = { 0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2 };
static void block(uint32_t *h, const uint8_t *p) {
  uint32_t w[64], a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7]; for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[i * 4] << 24 | p[i * 4 + 1] << 16 | p[i * 4 + 2] << 8 | p[i * 4 + 3]; for (int i = 16; i < 64; i++) w[i] = w[i - 16] + (rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ w[i - 15] >> 3) + w[i - 7] + (rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ w[i - 2] >> 10);
  for (int i = 0; i < 64; i++) { uint32_t x = k + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i], y = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c)); k = g; g = f; f = e; e = d + x; d = c; c = b; b = a; a = x + y; } h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}
void sha256_hex(const char *s, size_t n, const char *s2, size_t n2, char *out) { // the hash of two pieces, one after the other
  uint32_t h[8] = { 0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19 }; uint8_t b[128]; size_t k = 0, t = n + n2;
  for (int part = 0; part < 2; part++) { const uint8_t *p = (const uint8_t *)(part ? s2 : s); size_t m = part ? n2 : n; if (k) { while (k < 64 && m) { b[k++] = *p++; m--; } if (k == 64) { block(h, b); k = 0; } } if (!k) { while (m >= 64) { block(h, p); p += 64; m -= 64; } while (m) { b[k++] = *p++; m--; } } }
  b[k++] = 128; size_t z = k <= 56 ? 64 : 128; memset(b + k, 0, z - k); for (int i = 0; i < 8; i++) b[z - 1 - i] = (uint64_t)t * 8 >> (i * 8); block(h, b); if (z == 128) block(h, b + 64); for (int i = 0; i < 8; i++) sprintf(out + i * 8, "%08x", h[i]);
}

enum { FACT_, CORR, DEC, REP, RECH, DONE }; static const char *TN[] = { "fact", "correction", "decision", "repair", "recheck", "done" };
typedef struct Ev { int seq, type, cause, moved, unplanned, has_was; V fact, field, from, to, on, why, dec, subj, outcome, reason, effects, parties, reads, since, rules, wo, wr, id, fields, line; } Ev;
typedef struct { V first; HM *f; } FactRec; // field name -> list of [seq, value, seq, value, ...]
typedef struct { Ev *e; V since; HM *reads; } Standing;
typedef struct { const char *name, *hash; V (*affects)(V, V); int nr, np; const Rule *r; const Repair *p; } Decl; typedef struct { const char *name; int n; const char *const *f; } FDecl;
static Decl decs[512]; static FDecl fdecls[512]; static int ndecs, nfd;
static struct { V events; HM *facts, *standing, *readers, *rreaders; V last; HM *track; struct Work *work; HM *done; } S; static int view = -1, oldview = -1, busy; static int evn; static Ev **evs;
#define PV(p) ((V)(uintptr_t)(p)) // a plain pointer kept in a map; the collector sees it too
#define EV(i) (evs[i])
static int fd = -1; static char *path, *lockp;
static V cat(V a, const char *s, V b) { return rt_text(3, (V[]){ a, str_c(s), b }); }
static V hkey(V h) { Fact *f = P(h); return cat(f->t, "/", f->id); }
V money_plain(V v);
static V enc(V v) { return isnum(v) || v < PTAG || IS(v, K_STR) ? v : IS(v, K_MONEY) ? money_plain(v) : IS(v, K_FACT) ? ((Fact *)P(v))->id : show(v, 0); }
static const char *ftype(V t, const char *name) { for (int i = 0; i < nfd; i++) if (!strcmp(fdecls[i].name, STR(t)->s)) for (int j = 0; j < fdecls[i].n; j++) if (!strcmp(fdecls[i].f[j * 2], name)) return fdecls[i].f[j * 2 + 1]; return NULL; }
static V mkfact(V t, V id) { Fact *f = gc_alloc(sizeof(Fact), 0); f->h.kind = K_FACT; f->t = t; f->id = id; return MK(f); }
static V decode(const char *t, V v) { if (v == NIL) return v; if (*t == '?') t++; if (!strcmp(t, "Money")) return rt_money(STR(v)->s); if (!strcmp(t, "Date")) return rt_day(STR(v)->s); if (*t == '@') return mkfact(str_c(t + 1), v); return v; }
void store_reset(void) { static int rooted; if (!rooted) { gc_root(&S, sizeof S); gc_root(&evs, sizeof evs); rooted = 1; } memset(&S, 0, sizeof S); S.facts = hm_new(); S.standing = hm_new(); S.readers = hm_new(); S.rreaders = hm_new(); S.done = hm_new(); char z[65]; memset(z, '0', 64); z[64] = 0; S.last = str_c(z); evs = gc_alloc(64 * 8, 0); evn = 0; view = -1; busy = 0; }

// writing entries as JSON, with the fields always in the same order
typedef struct { char *p; size_t n, c; } Sb;
static void w(Sb *b, const char *s, size_t n) { if (b->n + n + 1 > b->c) { b->c = (b->n + n + 1) * 2; b->p = realloc(b->p, b->c); } memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0; }
#define W(s) w(b, s, strlen(s))
static void wv(Sb *b, V v) { V j = json_of(v); w(b, STR(j)->s, STR(j)->len); } static void kv(Sb *b, const char *k, V v) { W(",\""); W(k); W("\":"); wv(b, v); }
static V write_ev(Ev *e) {
  Sb x = { 0 }, *b = &x; char t[64]; sprintf(t, "{\"seq\":%d,\"type\":\"%s\"", e->seq, TN[e->type]); W(t);
  switch (e->type) {
    case FACT_: kv(b, "fact", e->fact); kv(b, "fields", e->fields); break; case CORR: kv(b, "fact", e->fact); kv(b, "field", e->field); kv(b, "from", e->from); kv(b, "to", e->to); kv(b, "on", e->on); kv(b, "why", e->why); break;
    case DEC: kv(b, "decision", e->dec); kv(b, "subject", e->subj); kv(b, "fact", e->fact); kv(b, "outcome", e->outcome); kv(b, "reason", e->reason); kv(b, "effects", e->effects); kv(b, "parties", e->parties); kv(b, "reads", e->reads); kv(b, "on", e->on); kv(b, "since", e->since); if (e->cause) kv(b, "moved", B(e->moved)); kv(b, "rules", e->rules); if (e->cause) { kv(b, "cause", N(e->cause)); W(",\"was\":{\"outcome\":"); wv(b, e->wo); kv(b, "reason", e->wr); W("}"); } break;
    case REP: kv(b, "decision", e->dec); kv(b, "subject", e->subj); kv(b, "from", e->from); kv(b, "to", e->to); kv(b, "effects", e->effects); kv(b, "reads", e->reads); kv(b, "on", e->on); kv(b, "unplanned", B(e->unplanned)); kv(b, "cause", N(e->cause)); break;
    case RECH: kv(b, "why", e->why); kv(b, "on", e->on); break; case DONE: kv(b, "id", e->id); break;
  }
  kv(b, "prev", S.last); size_t n = x.n; char h[65]; sha256_hex(x.p, n, "}", 1, h); W(",\"hash\":\""); W(h); W("\"}"); V r = str_n(x.p, x.n); free(x.p); S.last = str_c(h); return r;
}
static HM *sub(HM *m, V k) { V v = hm_get(m, k); if (v == UNSET) { HM *n = hm_new(); hm_put(m, k, PV(n)); return n; } return (HM *)(uintptr_t)v; }
static Standing *stand(V k) { V v = hm_get(S.standing, k); return v == UNSET ? NULL : (Standing *)(uintptr_t)v; }
static void apply(Ev *e) { // the only place where stored state changes
  if (evn >= 64 && !(evn & (evn - 1))) { Ev **n = gc_alloc(evn * 16ul, 0); memcpy(n, evs, evn * 8ul); evs = n; } evs[evn++] = e;
  if (e->type == FACT_) { FactRec *f = gc_alloc(sizeof *f, 0); f->first = json_of(e->fields); f->f = hm_new(); HM *m = dict_table(e->fields); for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET) hm_put(f->f, m->k[i], rt_list(2, (V[]){ N(e->seq), m->v[i] })); hm_put(S.facts, e->fact, PV(f)); }
  else if (e->type == CORR) { V r = hm_get(S.facts, e->fact), l = r == UNSET ? UNSET : hm_get(((FactRec *)(uintptr_t)r)->f, e->field); if (l == UNSET) rt_crash("The ledger corrects a fact that it does not have", -1); list_push(l, N(e->seq)); list_push(l, e->to); }
  else if (e->type == DEC) {
    V k = cat(e->dec, "/", e->subj); Standing *was = stand(k), *s = gc_alloc(sizeof *s, 0); if (was) for (uint32_t i = 0; i < was->reads->n; i++) if (was->reads->k[i] != UNSET) hm_del(sub(S.readers, was->reads->k[i]), k);
    s->e = e; s->since = was && rt_eq(was->e->outcome, e->outcome) && !e->moved ? was->since : e->since; s->reads = hm_new(); for (int i = 0; i < rt_list_n(e->reads); i++) { V r = rt_list_get(e->reads, i); hm_put(s->reads, r, NIL); hm_put(sub(S.readers, r), k, NIL); } hm_put(S.standing, k, PV(s));
  } else if (e->type == REP) { for (int i = 0; i < rt_list_n(e->reads); i++) hm_put(sub(S.rreaders, rt_list_get(e->reads, i)), cat(e->dec, "/", e->subj), NIL); } else if (e->type == DONE) hm_put(S.done, e->id, NIL);
}
static Ev *ev(int type) { Ev *e = gc_alloc(sizeof *e, 0); e->type = type; return e; } static void emit(Ev *e) { e->seq = evn + 1; e->line = write_ev(e); apply(e); }

// all of it is recorded, or none of it
static void rebuild(int n) { Ev **keep = gc_alloc(n * 8ul + 8, 0); memcpy(keep, evs, n * 8ul); store_reset(); for (int i = 0; i < n; i++) apply(keep[i]); if (n) { Str *l = STR(keep[n - 1]->line); S.last = str_n(l->s + l->len - 66, 64); } }
static void commit(int from) { if (fd < 0) return; Sb x = { 0 }, *b = &x; for (int i = from; i < evn; i++) { w(b, STR(evs[i]->line)->s, STR(evs[i]->line)->len); W("\n"); } if (!x.n) return; size_t i = 0; while (i < x.n) { ssize_t r = write(fd, x.p + i, x.n - i); if (r < 0) { if (errno == EINTR) continue; free(x.p); rt_crash("The ledger could not be saved", -1); } i += r; } free(x.p); if (fsync(fd) && errno != EINVAL) rt_crash("The ledger could not be saved", -1); }
#define ATOMIC(...) do { if (busy) { __VA_ARGS__; } else { Handler h_; volatile int n_ = evn; if (!setjmp(h_.j)) { handler_push(&h_, 1); busy = 1; __VA_ARGS__; busy = 0; handler_pop(); commit(n_); } else { V m_ = rt_last_error; rebuild(n_); again(m_); } } } while (0)
static void again(V m) { // pass a crash on, exactly as it was
  extern void rethrow(V m) __attribute__((noreturn)); rethrow(m); }

static V getf(V h, V name) {
  Fact *f = P(h); V k = hkey(h), rv = hm_get(S.facts, k); if (rv == UNSET) crashf(-1, "%s \"%s\" is not recorded", STR(f->t)->s, STR(f->id)->s); if (S.track) hm_put(S.track, cat(k, ".", name), NIL);
  V l = hm_get(((FactRec *)(uintptr_t)rv)->f, name); const char *t = ftype(f->t, STR(name)->s); if (l == UNSET || !t) crashf(-1, "%s \"%s\" was recorded before the field %s existed", STR(f->t)->s, STR(f->id)->s, STR(name)->s);
  int n = rt_list_n(l); V v = rt_list_get(l, n - 1); if (view >= 0) { v = rt_list_get(l, 1); for (int i = 2; i < n; i += 2) if (D(rt_list_get(l, i)) <= view) v = rt_list_get(l, i + 1); } return decode(t, v);
}
V rt_get(V h, V name) { return getf(h, name); }
void rt_factType(const char *name, int n, const char *const *f) { if (nfd == 512) rt_crash("Too many kinds of fact", -1); fdecls[nfd++] = (FDecl){ name, n, f }; }
void rt_decision(const char *name, const char *hash, V (*affects)(V, V), int nr, const Rule *r, int np, const Repair *p) { if (ndecs == 512) rt_crash("Too many decisions", -1); decs[ndecs++] = (Decl){ name, hash, affects, nr, np, r, p }; }
static Decl *decl(V name) { for (int i = 0; i < ndecs; i++) if (!strcmp(decs[i].name, STR(name)->s)) return &decs[i]; crashf(-1, "The decision %s is in the ledger but not in this program", STR(name)->s); }
V rt_fact(const char *t, V id, int n, const char *const *names, V *v, int pos) { extern int rt_shared; if (rt_shared) rt_crash("Facts and decisions live in one place, so a program that uses them needs workers: 1", pos);
  if (S.track) rt_crash("A fact cannot be recorded inside a decision", pos); if (s_Text_is_empty(s_Text_trim(id)) == TRUE_) crashf(pos, "%s needs an id that is not empty", t);
  V h = mkfact(str_c(t), id), k = hkey(h); HM *m = hm_new(); for (int i = 0; i < n; i++) hm_put(m, str_c(names[i]), enc(v[i])); V fields = dict_from(m), old = hm_get(S.facts, k);
  if (old != UNSET) { if (!rt_eq(((FactRec *)(uintptr_t)old)->first, json_of(fields))) crashf(pos, "%s \"%s\" is already recorded with different values", t, STR(id)->s); return h; } Ev *e = ev(FACT_); e->fact = k; e->fields = fields; ATOMIC(emit(e)); return h;
}
static const Type T_Eff = { "Effect", 4, (const char *const[]){ "kind", "party", "amount", "note" }, 0 };
V rt_effect(V kind, V party, V amount, V note) { if (STR(party)->len && s_Text_is_empty(s_Text_trim(party)) == TRUE_) rt_crash("A party cannot be blank", -1); return rt_rec(&T_Eff, (V[]){ kind, party, amount == NIL ? NIL : money_plain(amount), note }); }
static int64_t minor(V m) { return ((Money *)P(m))->m; }
static V tidy(V l) { // zero payments vanish, a negative payment is a recovery
  V o = list_new(4); for (int i = 0; i < rt_list_n(l); i++) { V x = rt_list_get(l, i); if (SLOT(x, 2) != NIL) { V m = rt_money(STR(SLOT(x, 2))->s); if (!minor(m)) continue; if (minor(m) < 0) x = rt_rec(&T_Eff, (V[]){ str_c(rt_is(SLOT(x, 0), "pay") ? "recover" : "pay"), SLOT(x, 1), money_plain(rt_negM(m)), SLOT(x, 3) }); } list_push(o, x); } return o;
}
static V money_part(V l) { V o = list_new(4); for (int i = 0; i < rt_list_n(l); i++) { V x = rt_list_get(l, i); if (SLOT(x, 2) != NIL) for (int j = 0; j < 3; j++) list_push(o, SLOT(x, j)); } return o; }
static V keys(HM *m) { return s_Map_keys(dict_from(m)); }
typedef struct { V outcome, reason, effects, parties, reads; } Res;
static void evaluate(Decl *d, V h, V on, Res *r) {
  HM *t0 = S.track; int v0 = view; S.track = hm_new(); view = -1; for (int i = 0; i < d->nr; i++) if (d->r[i].when(h, on) == TRUE_) { r->outcome = str_c(d->r[i].outcome); r->reason = d->r[i].because(h, on); r->effects = tidy(d->r[i].effects(h, on)); r->parties = d->affects(h, on); r->reads = keys(S.track); S.track = t0; view = v0; return; } crashf(-1, "%s reached no outcome", d->name);
}
struct Work { HM *dirty, *done, *queue; int cause, changed; V on; struct Work *up; };
static void ensure(struct Work *w, V k);
V rt_decide(V name, V h, V on, int pos) {
  Decl *d = decl(name); V id = ((Fact *)P(h))->id, k = cat(name, "/", id); if (view >= 0) rt_crash("A decision cannot be asked for its old outcome", pos); if (S.work) ensure(S.work, k);
  if (!stand(k)) { if (on == NIL) on = day_n(today_n()); ATOMIC({ Res r; evaluate(d, h, on, &r); Ev *e = ev(DEC); e->dec = name; e->subj = id; e->fact = ((Fact *)P(h))->t; e->outcome = r.outcome; e->reason = r.reason; e->effects = r.effects; e->parties = r.parties; e->reads = r.reads; e->on = e->since = show(on, 0); e->rules = str_c(d->hash); emit(e); }); }
  if (S.track) hm_put(S.track, cat(str_c("decision"), ":", k), NIL); return stand(k)->e->outcome;
}
V rt_reason(V name, V h) { rt_decide(name, h, NIL, -1); return stand(cat(name, "/", ((Fact *)P(h))->id))->e->reason; }
int rt_old_on(void) { int s = view; view = oldview; return s; } void rt_old_off(int s) { view = s; }
static int inlist(const char *l, V o) { size_t n = STR(o)->len; for (const char *p = l; (p = strstr(p, STR(o)->s)); p += n) if ((p == l || p[-1] == ' ') && (p[n] == ' ' || !p[n])) return 1; return 0; }
static void repair(Decl *d, V h, Standing *was, Res *now, int at, V on, int cause) {
  const Repair *c = NULL; int same = rt_eq(was->e->outcome, now->outcome); for (int i = 0; i < d->np && !c; i++) if (inlist(d->p[i].from, was->e->outcome) && (!*d->p[i].to ? same : !same && inlist(d->p[i].to, now->outcome))) c = &d->p[i];
  Ev *e = ev(REP); HM *t0 = S.track; S.track = hm_new(); if (c) { oldview = at; e->effects = tidy(c->effects(h, rt_day(STR(was->e->on)->s), rt_day(STR(was->since)->s), on)); }
  else { e->unplanned = 1; e->effects = rt_list(1, (V[]){ rt_effect(str_c("review"), str_c("a person"), NIL, str_f("No repair is written for %s becomes %s", STR(was->e->outcome)->s, STR(now->outcome)->s)) }); }
  e->reads = keys(S.track); S.track = t0; e->dec = str_c(d->name); e->subj = ((Fact *)P(h))->id; e->from = was->e->outcome; e->to = now->outcome; e->on = show(on, 0); e->cause = cause; emit(e);
}
static void feed(struct Work *w, V key) { V r = hm_get(S.readers, key); if (r == UNSET) return; HM *m = (HM *)(uintptr_t)r; for (uint32_t i = 0; i < m->n; i++) if (m->k[i] != UNSET && hm_find(w->queue, m->k[i]) < 0) hm_put(w->queue, m->k[i], NIL); }
static void redo(struct Work *w, V k) {
  Standing *was = stand(k); Ev *o = was->e; Decl *d = decl(o->dec); V h = mkfact(o->fact, o->subj); Res r; evaluate(d, h, rt_day(STR(o->on)->s), &r); int moved = !rt_eq(r.outcome, o->outcome), cash = !rt_eq(money_part(r.effects), money_part(o->effects));
  if (!moved && !cash && rt_eq(o->reason, r.reason) && !strcmp(STR(o->rules)->s, d->hash) && rt_eq(o->parties, r.parties) && rt_eq(o->reads, r.reads)) return; int at = o->seq;
  Ev *e = ev(DEC); e->dec = o->dec; e->subj = o->subj; e->fact = o->fact; e->outcome = r.outcome; e->reason = r.reason; e->effects = r.effects; e->parties = r.parties; e->reads = r.reads; e->on = o->on; e->since = show(w->on, 0); e->moved = moved || cash; e->rules = str_c(d->hash); e->cause = w->cause; e->wo = o->outcome; e->wr = o->reason; emit(e);
  if (moved || cash) { w->changed++; repair(d, h, was, &r, at, w->on, w->cause); } if (moved) { V x = cat(str_c("decision"), ":", k); hm_put(w->dirty, x, NIL); feed(w, x); }
}
static void ensure(struct Work *w, V k) {
  Standing *s = stand(k); if (!s || hm_find(w->done, k) >= 0) return; hm_put(w->done, k, NIL); for (uint32_t i = 0; i < s->reads->n; i++) { V r = s->reads->k[i]; if (r != UNSET && !strncmp(STR(r)->s, "decision:", 9)) ensure(w, str_n(STR(r)->s + 9, STR(r)->len - 9)); }
  s = stand(k); for (uint32_t i = 0; i < s->reads->n; i++) if (s->reads->k[i] != UNSET && hm_find(w->dirty, s->reads->k[i]) >= 0) { redo(w, k); return; }
}
static int reconsider(HM *dirty, int cause, V on) { // runs every decision that relied on something in `dirty`
  struct Work *w = gc_alloc(sizeof *w, 0); w->dirty = dirty; w->done = hm_new(); w->queue = hm_new(); w->cause = cause; w->on = on; w->up = S.work; for (uint32_t i = 0; i < dirty->n; i++) if (dirty->k[i] != UNSET) feed(w, dirty->k[i]); S.work = w; for (uint32_t i = 0; i < w->queue->n; i++) ensure(w, w->queue->k[i]); S.work = w->up; return w->changed;
}
V rt_correct(V h, V field, V value, V on, V why, int pos) {
  if (S.track) rt_crash("A fact cannot be corrected inside a decision", pos); if (s_Text_is_empty(s_Text_trim(why)) == TRUE_) rt_crash("A correction must say why", pos); V from = enc(getf(h, field)), to = enc(value); if (rt_eq(from, to)) return NIL; if (on == NIL) on = day_n(today_n());
  ATOMIC({
    V key = cat(hkey(h), ".", field); Ev *e = ev(CORR); e->fact = hkey(h); e->field = field; e->from = from; e->to = to; e->on = show(on, 0); e->why = why; emit(e); int cause = evn; V rr0 = hm_get(S.rreaders, key), before = rr0 == UNSET ? list_new(0) : keys((HM *)(uintptr_t)rr0);
    HM *m = hm_new(); hm_put(m, key, NIL); reconsider(m, cause, on);
    HM *fixed = hm_new(); for (int i = cause; i < evn; i++) if (EV(i)->type == REP) hm_put(fixed, cat(EV(i)->dec, "/", EV(i)->subj), NIL);
    for (int i = 0; i < rt_list_n(before); i++) { V k = rt_list_get(before, i); if (hm_find(fixed, k) >= 0) continue; Ev *s = stand(k)->e; Ev *r = ev(REP); r->dec = s->dec; r->subj = s->subj; r->from = r->to = s->outcome; r->effects = rt_list(1, (V[]){ rt_effect(str_c("review"), str_c("a person"), NIL, str_f("An earlier repair used %s, which has now been corrected", STR(key)->s)) }); r->reads = list_new(0); r->on = show(on, 0); r->unplanned = 1; r->cause = cause; emit(r); }
  }); return NIL;
}
V s_recheck(V why) { // the rules themselves were wrong: decide everything again with today's rules
  if (s_Text_is_empty(s_Text_trim(why)) == TRUE_) rt_crash("A recheck must say why", -1); V on = day_n(today_n()); volatile int n = 0; ATOMIC({ Ev *e = ev(RECH); e->why = why; e->on = show(on, 0); emit(e); int cause = evn; HM *m = hm_new(); for (uint32_t i = 0; i < S.standing->n; i++) if (S.standing->k[i] != UNSET) { HM *r = ((Standing *)(uintptr_t)S.standing->v[i])->reads; for (uint32_t j = 0; j < r->n; j++) if (r->k[j] != UNSET) hm_put(m, r->k[j], NIL); } n = reconsider(m, cause, on); }); return N(n);
}
#define EFFECTS(e, x, id) for (int i_ = 0; i_ < evn; i_++) for (Ev *e = EV(i_); e && (e->type == REP || (e->type == DEC && !e->cause)); e = NULL) for (int j_ = 0; j_ < rt_list_n(e->effects); j_++) for (V x = rt_list_get(e->effects, j_), id = N(e->seq * 1000.0 + j_); x && id; x = 0)
V rt_findFact(V t, V id) { V h = mkfact(t, id); return hm_find(S.facts, hkey(h)) >= 0 ? h : NIL; }
V rt_allFacts(V t) { V o = list_new(4); for (uint32_t i = 0; i < S.facts->n; i++) { Str *k = STR(S.facts->k[i]); if (S.facts->k[i] != UNSET && k->len > STR(t)->len && !memcmp(k->s, STR(t)->s, STR(t)->len) && k->s[STR(t)->len] == '/') list_push(o, mkfact(t, str_n(k->s + STR(t)->len + 1, k->len - STR(t)->len - 1))); } return o; }
V s_balance(V who, V cur) { V z = rt_money("0 USD"); if (STR(cur)->len != 3) rt_crash("A currency has three letters, like USD", -1); memcpy(((Money *)P(z))->cur, STR(cur)->s, 4); EFFECTS(e, x, id) if (SLOT(x, 2) != NIL && rt_eq(SLOT(x, 1), who)) { V m = rt_money(STR(SLOT(x, 2))->s); if (!strcmp(((Money *)P(m))->cur, STR(cur)->s)) z = rt_is(SLOT(x, 0), "pay") ? rt_addM(z, m, -1) : rt_subM(z, m, -1); } return z; }
static V about(Ev *e) { return cat(e->dec, " ", e->subj); }
V s_notices(V who) { V o = list_new(4); EFFECTS(e, x, id) if (rt_is(SLOT(x, 0), "notify") && rt_eq(SLOT(x, 1), who)) list_push(o, SLOT(x, 3)); return o; } V s_beyond_repair(void) { V o = list_new(4); EFFECTS(e, x, id) if (rt_is(SLOT(x, 0), "cannot")) list_push(o, SLOT(x, 3)); return o; }
V s_reviews(void) { V o = list_new(4); EFFECTS(e, x, id) if (rt_is(SLOT(x, 0), "review")) { V s = cat(about(e), ": ", SLOT(x, 1)); list_push(o, STR(SLOT(x, 3))->len ? cat(s, " - ", SLOT(x, 3)) : s); } return o; }
V s_instructions(void) { V o = list_new(4); EFFECTS(e, x, id) if (hm_find(S.done, id) < 0 && !rt_is(SLOT(x, 0), "cannot") && !rt_is(SLOT(x, 0), "silent")) list_push(o, rt_rec(&T_Instruction, (V[]){ id, SLOT(x, 0), SLOT(x, 1), SLOT(x, 2) == NIL ? NIL : rt_money(STR(SLOT(x, 2))->s), SLOT(x, 3), about(e) })); return o; }
V s_mark_done(V want) { int ok = 0; EFFECTS(e, x, id) if (D(id) == D(want)) ok = 1; if (!ok) crashf(-1, "There is no instruction %s", STR(show(want, 0))->s); if (hm_find(S.done, want) < 0) { Ev *e = ev(DONE); e->id = want; ATOMIC(emit(e)); } return NIL; }
V s_history(void) {
  V o = list_new(evn); for (int i = 0; i < evn; i++) { Ev *e = EV(i); V l = NIL, sp = str_c(" ");
    switch (e->type) { case FACT_: l = cat(str_c("recorded"), " ", e->fact); break; case CORR: l = rt_text(12, (V[]){ e->on, str_c(" corrected "), e->fact, str_c("."), e->field, str_c(" from "), e->from, str_c(" to "), e->to, str_c(": "), e->why, str_c("") }); break; case DEC: l = rt_text(9, (V[]){ e->cause ? e->since : e->on, sp, e->dec, sp, e->subj, str_c(" is "), e->outcome, str_c(": "), e->reason }); break;
      case REP: l = rt_text(9, (V[]){ e->on, str_c(" repaired "), e->dec, sp, e->subj, str_c(": "), e->from, str_c(" becomes "), e->to }); break; case RECH: l = cat(e->on, " rechecked everything: ", e->why); break; default: l = cat(str_c("finished instruction"), " ", e->id); } list_push(o, l); } return o;
}

// ---- the ledger file ----
static void unlock(void) { if (lockp) unlink(lockp); lockp = NULL; } static void onsig(int s) { unlock(); _exit(128 + s); }
void store_init(const char *p) {
  path = strdup(p); size_t n = strlen(p); char *l = malloc(n + 6); sprintf(l, "%s.lock", p); int k = open(l, O_CREAT | O_EXCL | O_WRONLY, 0600); if (k < 0) { if (errno == EEXIST) fprintf(stderr, "%s is in use by another program. If that is not true, delete %s.\n", p, l); else fprintf(stderr, "Cannot open the ledger %s: %s\n", p, strerror(errno)); exit(1); } close(k); lockp = l; atexit(unlock); signal(SIGINT, onsig); signal(SIGTERM, onsig); signal(SIGHUP, onsig);
}
static V fld(V d, const char *k) { V x = s_Map_get(d, str_c(k)); return x == NIL ? NIL : ((JsonV *)P(x))->v; }
static V plainj(V v) { if (IS(v, K_JSON)) v = ((JsonV *)P(v))->v; if (IS(v, K_LIST)) { V o = list_new(rt_list_n(v)); for (int i = 0; i < rt_list_n(v); i++) list_push(o, plainj(rt_list_get(v, i))); return o; } if (IS(v, K_DICT)) { V k = s_Map_keys(v); HM *m = hm_new(); for (int i = 0; i < rt_list_n(k); i++) hm_put(m, rt_list_get(k, i), plainj(s_Map_get(v, rt_list_get(k, i)))); return dict_from(m); } return v; }
void store_read(const char *p) {
  FILE *f = fopen(p, "rb"); if (!f) { if (errno == ENOENT) return; fprintf(stderr, "Cannot read the ledger %s: %s\n", p, strerror(errno)); exit(1); } char *line = NULL; size_t c = 0; ssize_t n; int i = 0;
  while ((n = getline(&line, &c, f)) > 0) {
    i++; int ended = line[n - 1] == '\n'; while (n && (line[n - 1] == '\n' || line[n - 1] == '\r')) n--; if (!n) { i--; continue; } const char *err; V j = json_parse(line, n, &err); if (err || !ended) crashf(-1, "The ledger is damaged at line %d", i); V d = ((JsonV *)P(j))->v; char h[65]; int bad = !IS(d, K_DICT) || n < 80; if (!bad) { sha256_hex(line, n - 75, "}", 1, h); bad = memcmp(line + n - 75, ",\"hash\":\"", 9) || memcmp(line + n - 66, h, 64) || fld(d, "prev") == NIL || !rt_eq(fld(d, "prev"), S.last) || !rt_eq(fld(d, "seq"), N(i)); }
    int t = -1; V ty = bad ? NIL : fld(d, "type"); if (ty != NIL) for (int k = 0; k < 6; k++) if (rt_is(ty, TN[k])) t = k; if (bad || t < 0) crashf(-1, "The ledger has been changed or damaged at entry %d", i);
    Ev *e = ev(t); e->seq = i; e->line = str_n(line, n); e->fact = fld(d, "fact"); e->field = fld(d, "field"); e->from = fld(d, "from"); e->to = fld(d, "to"); e->on = fld(d, "on"); e->why = fld(d, "why"); e->dec = fld(d, "decision"); e->subj = fld(d, "subject"); e->outcome = fld(d, "outcome"); e->reason = fld(d, "reason"); e->parties = plainj(fld(d, "parties")); e->reads = plainj(fld(d, "reads")); e->since = fld(d, "since"); e->rules = fld(d, "rules"); e->id = fld(d, "id"); e->fields = plainj(fld(d, "fields")); e->moved = fld(d, "moved") == TRUE_; e->unplanned = fld(d, "unplanned") == TRUE_; V ca = fld(d, "cause"); e->cause = isnum(ca) ? D(ca) : 0;
    V fx = fld(d, "effects"); if (fx != NIL) { e->effects = list_new(4); for (int q = 0; q < rt_list_n(fx); q++) { V x = ((JsonV *)P(rt_list_get(fx, q)))->v; list_push(e->effects, rt_rec(&T_Eff, (V[]){ fld(x, "kind"), fld(x, "party"), fld(x, "amount"), fld(x, "note") })); } } S.last = str_n(h, 64); apply(e);
  }
  free(line); fclose(f);
}
void store_load(void) { if (!path) return; store_read(path); fd = open(path, O_CREAT | O_APPEND | O_WRONLY | O_CLOEXEC, 0600); if (fd < 0) { fprintf(stderr, "Cannot write the ledger %s: %s\n", path, strerror(errno)); exit(1); } }
int store_count(void) { return evn; }

int store_busy(void) { return evn > 0; }
int rt_ledger_on(void) { return fd >= 0; }
