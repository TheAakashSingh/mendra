// Shared inside the runtime only.
#ifndef RT_H
#define RT_H
#define _GNU_SOURCE
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <setjmp.h>
#include "mendra.h"
enum { K_STR = 1, K_DAY, K_MONEY, K_LIST, K_DICT, K_REC, K_FACT, K_FN, K_JSON, K_TASK, K_BOX, K_SQL, K_HTML, K_DB, K_BYTES, K_SOCKET, K_REDIS, K_MONGO };
typedef struct { uint32_t kind, n; } Hdr;
typedef struct { uint32_t kind; int32_t cps; uint32_t len, hash; char s[]; } Str;
typedef struct { Hdr h; double n; } Day;
typedef struct { Hdr h; char cur[8]; int64_t m; } Money;
typedef struct { uint32_t n, cap; V v[]; } Buf;
typedef struct { Hdr h; Buf *b; } List;
typedef struct { uint32_t n, cap, live, mask; V *k; V *v; uint32_t *ix; } HM;
typedef struct Dict { Hdr h; HM *m; struct Dict *next; V key, val; } Dict;
typedef struct { Hdr h; V t, id; } Fact;
typedef struct { Hdr h; V v; } JsonV;
struct Co;
typedef struct { Hdr h; struct Co *co; V value, error; int done, seen; } Task;
typedef struct Handler { jmp_buf j; struct Handler *up; int crash; } Handler;
#define IS(v, K) (((v) >> 48) == 0xFFFA && ((Hdr *)P(v))->kind == (K))
#define MK(p) (PTAG | (V)(uintptr_t)(p))
#define isnum(v) ((v) < NIL)
#define STR(v) ((Str *)P(v))
#define LIST(v) ((List *)P(v))
void *gc_alloc(size_t n, int atomic); void gc_root(void *from, size_t bytes);
V str_n(const char *s, size_t n); V str_c(const char *s); V str_f(const char *f, ...); V str_raw(size_t n, char **out);
V show(V v, int inner); V list_new(int n); void list_push(V l, V x); // list_push is only for lists nobody has seen yet
HM *hm_new(void); void *hm_slot(HM *m, V k); int hm_find(HM *m, V k); void hm_put(HM *m, V k, V v); V hm_get(HM *m, V k); void hm_del(HM *m, V k);
V dict_from(HM *m); HM *dict_table(V d); V json_of(V v); V json_parse(const char *s, size_t n, const char **err); void json_str(char **b, size_t *n, size_t *c, V s);
V rt_call(V f, int n, V a, V b); void failf(const char *f, ...) __attribute__((noreturn)); void crashf(int pos, const char *f, ...) __attribute__((noreturn));
V day_n(double n); double today_n(void); void out_flush(void); extern V rt_last_error;
void co_sleep(double ms); int co_poll(int fd, int events, double ms); void co_main(void (*f)(void)); void handler_push(Handler *h, int crash); void handler_pop(void); V task_self(void);
int co_resolve(const char *host, const char *port, double ms, void *out); // out: struct addrinfo **
void store_init(const char *ledger); void store_load(void); void store_reset(void); extern char **rt_argv; extern int rt_argc; extern const Program *rt_prog; extern int rt_quiet;
extern const Type T_Request, T_Response, T_Instruction, T_CommandResult, T_Pair, T_Upload, T_Form;
typedef struct { uint32_t kind, n; uint8_t b[]; } Bytes; V bytes_n(const void *p, size_t n); V rt_response(V status, V body, V kind, V headers, V bytes, V sock); int store_busy(void); void co_alone(void);
void db_forked(void); void stores_forked(void); void hmac256(const uint8_t *k, size_t kn, const char *m, size_t mn, uint8_t *o); void sha256_hex(const char *s, size_t n, const char *s2, size_t n2, char *out); size_t b64enc(const uint8_t *s, size_t n, char *o); long b64dec(const char *s, size_t n, uint8_t *o); int sha_hex(const char *h, size_t n, uint8_t *o);
void *co_self(void); void co_block(void); void co_wake(void *c); void co_work(void (*f)(void *), void *a); double rt_now(void);
typedef struct { Hdr h; V v; } Wrap; // K_SQL: a list of text, value, text, value, ... text. K_HTML: the page as text
#define WRAP(x_) (((Wrap *)P(x_))->v)
#endif
