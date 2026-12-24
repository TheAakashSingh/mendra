// Lightweight tasks. Each has its own stack; a task that waits lets the others run.
#if defined(__APPLE__) // before any other header, or ucontext_t is too small
#define _DARWIN_C_SOURCE
#define _XOPEN_SOURCE 700
#endif
#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <poll.h>
#include <time.h>
#include <signal.h>
#include <unistd.h>
#include <pthread.h>
#include <fcntl.h>
#include <netdb.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <ucontext.h>
#define GUARD 65536
#if defined(__APPLE__) && defined(__aarch64__) && !defined(OWN_SWITCH)
#define OWN_SWITCH // swapcontext does not work reliably there
#endif
#ifdef OWN_SWITCH // saves what a function must keep on its own stack, and goes on with another stack
#ifdef __APPLE__
#define SYM "_mendra_switch"
#else
#define SYM "mendra_switch"
#endif
void mendra_switch(char **from, char *to);
__asm__(".text\n.p2align 2\n.globl " SYM "\n" SYM ":\n sub sp, sp, #160\n stp x19, x20, [sp]\n stp x21, x22, [sp, #16]\n stp x23, x24, [sp, #32]\n stp x25, x26, [sp, #48]\n stp x27, x28, [sp, #64]\n stp x29, x30, [sp, #80]\n stp d8, d9, [sp, #96]\n stp d10, d11, [sp, #112]\n stp d12, d13, [sp, #128]\n stp d14, d15, [sp, #144]\n mov x9, sp\n str x9, [x0]\n mov sp, x1\n"
  " ldp x19, x20, [sp]\n ldp x21, x22, [sp, #16]\n ldp x23, x24, [sp, #32]\n ldp x25, x26, [sp, #48]\n ldp x27, x28, [sp, #64]\n ldp x29, x30, [sp, #80]\n ldp d8, d9, [sp, #96]\n ldp d10, d11, [sp, #112]\n ldp d12, d13, [sp, #128]\n ldp d14, d15, [sp, #144]\n add sp, sp, #160\n ret\n");
typedef char *Ctx;
#define SWITCH(from, to) mendra_switch(from, *(to))
#else
typedef ucontext_t Ctx;
#define SWITCH(from, to) swapcontext(from, to)
#endif
#define TASK_STACK ((size_t)16 << 20)
#define MAIN_STACK ((size_t)512 << 20)
typedef struct Co {
  Ctx c; char *stack; size_t size; char *sp; struct Co *all, *prev, *next; // next: run queue
  Handler *handlers; void (*entry)(void); V handle; void *f; int n; V args[8]; struct Co *waiters, *wnext; int fd, ev, ready; double until; int slot, parked;
} Co;
static Co *cur, *mainco, *all, *qh, *qt, *freeco; static int nfree; static Ctx back; static Co **parked; static int nparked, cparked; static struct pollfd *pf; static int cpf;
static int unseen; static V unseen_v[1] = { NIL };
double rt_now(void); static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
Handler *co_handler(void) { return cur ? cur->handlers : NULL; }
void handler_push(Handler *h, int crash) { h->up = cur->handlers; h->crash = crash; cur->handlers = h; } void handler_pop(void) { cur->handlers = cur->handlers->up; }
V task_self(void) { return cur->handle; }
static void ready(Co *c) { c->next = NULL; if (qt) qt->next = c; else qh = c; qt = c; }
__attribute__((noinline)) static void leave(void) { cur->sp = __builtin_frame_address(0); SWITCH(&cur->c, &back); }
__attribute__((noinline, no_sanitize_address)) void co_scan(void (*range)(char *, char *)) {
  for (Co *c = all; c; c = c->all) { range((char *)c, (char *)(c + 1)); char *sp = c == cur ? (char *)__builtin_frame_address(0) : c->sp ? c->sp - 512 : NULL; if (sp) { if (sp < c->stack + GUARD) sp = c->stack + GUARD; range(sp, c->stack + c->size); } }
}
static void drop(Co *c) { if (c->prev) c->prev->all = c->all; else all = c->all; if (c->all) c->all->prev = c->prev; if (nfree < 64) { c->next = freeco; freeco = c; nfree++; } else { munmap(c->stack, c->size); free(c); } }
static void trampoline(void) {
  Co *c = cur; if (c->entry) { c->entry(); exit(0); }
  Handler h; Task *t = P(c->handle); if (!setjmp(h.j)) { handler_push(&h, 0); V *a = c->args, r; void *f = c->f;
    switch (c->n) { case 0: r = ((V(*)(void))f)(); break; case 1: r = ((V(*)(V))f)(a[0]); break; case 2: r = ((V(*)(V, V))f)(a[0], a[1]); break; case 3: r = ((V(*)(V, V, V))f)(a[0], a[1], a[2]); break; case 4: r = ((V(*)(V, V, V, V))f)(a[0], a[1], a[2], a[3]); break; case 5: r = ((V(*)(V, V, V, V, V))f)(a[0], a[1], a[2], a[3], a[4]); break; case 6: r = ((V(*)(V, V, V, V, V, V))f)(a[0], a[1], a[2], a[3], a[4], a[5]); break; case 7: r = ((V(*)(V, V, V, V, V, V, V))f)(a[0], a[1], a[2], a[3], a[4], a[5], a[6]); break; default: r = ((V(*)(V, V, V, V, V, V, V, V))f)(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]); }
    handler_pop(); t->value = r; } else { t->error = rt_last_error; unseen++; unseen_v[0] = t->error; }
  t->done = 1; t->co = NULL; for (Co *w = c->waiters; w;) { Co *n = w->wnext; ready(w); w = n; } c->waiters = NULL; c->sp = NULL; c->ready = -1; SWITCH(&c->c, &back); abort();
}
static Co *co_new(size_t size) {
  Co *c; if (size == TASK_STACK && freeco) { c = freeco; freeco = c->next; nfree--; char *s = c->stack; memset(c, 0, sizeof *c); c->stack = s; c->size = size; }
  else { c = calloc(1, sizeof *c); c->size = size; c->stack = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); if (c->stack == MAP_FAILED || mprotect(c->stack, GUARD, PROT_NONE)) { free(c); return NULL; } }
  c->all = all; if (all) all->prev = c; all = c; c->prev = NULL; 
#ifdef OWN_SWITCH
  c->c = c->stack + size - 176; memset(c->c, 0, 176); ((void **)c->c)[11] = (void *)trampoline; return c;
#else
  getcontext(&c->c); c->c.uc_stack.ss_sp = c->stack + GUARD; c->c.uc_stack.ss_size = size - GUARD; c->c.uc_link = NULL; makecontext(&c->c, trampoline, 0); return c;
#endif

}
V rt_start(void *f, int n, V *v) {
  if (n > 8) rt_crash("A started function can take at most 8 values", -1); Co *c = co_new(TASK_STACK); if (!c) rt_crash("There are too many tasks at once", -1); Task *t = gc_alloc(sizeof(Task), 0); t->h.kind = K_TASK; t->value = NIL; t->error = NIL; t->co = c; c->handle = MK(t); c->f = f; c->n = n; if (n) memcpy(c->args, v, n * 8ul);
  V keep = c->handle; ready(c); // the new task runs first, up to its first wait, and then this one goes on
  if (qh != c) { Co *p = qh; while (p->next != c) p = p->next; p->next = NULL; c->next = qh; qh = c; qt = p; } Co *me = cur; me->next = c->next; c->next = me; if (qt == c) qt = me; leave(); return keep;
}
V rt_wait(V tv) { Task *t = P(tv); while (!t->done) { if (t->co == cur) rt_crash("A task cannot wait for itself", -1); cur->wnext = t->co->waiters; t->co->waiters = cur; leave(); } if (t->error != NIL) { if (!t->seen) { t->seen = 1; unseen--; } rt_fail(t->error); } return t->value; }
V s_wait_all(V l) { V o = list_new(rt_list_n(l)); for (int i = 0; i < rt_list_n(l); i++) list_push(o, rt_wait(rt_list_get(l, i))); return o; }
int co_poll(int fd, int ev, double ms) { // waits until fd is ready; 0 means the time is up
  cur->fd = fd; cur->ev = ev; cur->ready = 0; cur->until = ms < 0 ? 0 : now() + ms; if (nparked == cparked) { cparked = cparked ? cparked * 2 : 64; parked = realloc(parked, cparked * sizeof *parked); } parked[nparked++] = cur; leave(); return cur->ready;
}
void co_sleep(double ms) { co_poll(-1, 0, ms < 0 ? 0 : ms); } V s_sleep(V ms) { co_sleep(D(ms)); return NIL; }
static void loop(void) {
  for (;;) {
    int spins = 0; while (qh) { Co *c = qh; qh = c->next; if (!qh) qt = NULL; cur = c; SWITCH(&back, &c->c); if (c->ready == -1 && !c->sp) { drop(c); } cur = NULL; if (++spins > 256 && nparked) break; }
    if (!nparked) { if (qh) continue; out_flush(); fprintf(stderr, "Every task is waiting for another one, so nothing can go on\n"); exit(1); }
    if (cpf < nparked) { cpf = nparked * 2; pf = realloc(pf, cpf * sizeof *pf); } double t = now(), first = -1; for (int i = 0; i < nparked; i++) { Co *c = parked[i]; pf[i] = (struct pollfd){ c->fd, c->ev, 0 }; if (c->until && (first < 0 || c->until < first)) first = c->until; }
    int ms = qh ? 0 : first < 0 ? -1 : first <= t ? 0 : first - t > 1e9 ? 1000000000 : (int)(first - t) + 1; if (ms) out_flush(); int k = poll(pf, nparked, ms); if (k < 0 && errno != EINTR) { perror("poll"); exit(1); }
    t = now(); int o = 0; for (int i = 0; i < nparked; i++) { Co *c = parked[i]; int r = k > 0 && c->fd >= 0 && pf[i].revents; if (r || (c->until && c->until <= t)) { c->ready = r; ready(c); } else parked[o++] = c; } nparked = o;
  }
}
static void fault(int sig, siginfo_t *i, void *u) {
  (void)u; char *a = i->si_addr; if (cur && a >= cur->stack && a < cur->stack + GUARD + 4096) { out_flush(); const char m[] = "A function called itself too many times\n"; if (write(2, m, sizeof m - 1)) {} _exit(1); } signal(sig, SIG_DFL); raise(sig);
}
void co_main(void (*f)(void)) {
  gc_root(unseen_v, sizeof unseen_v); gc_root(&rt_last_error, sizeof rt_last_error);
  static char alt[65536]; stack_t s = { .ss_sp = alt, .ss_size = sizeof alt }; sigaltstack(&s, NULL); struct sigaction a = { 0 }; a.sa_sigaction = fault; a.sa_flags = SA_SIGINFO | SA_ONSTACK; sigaction(SIGSEGV, &a, NULL); sigaction(SIGBUS, &a, NULL); signal(SIGPIPE, SIG_IGN);
  size_t size = MAIN_STACK; while (!(mainco = co_new(size)) && size > TASK_STACK) size /= 2; if (!mainco) { fprintf(stderr, "There is not enough memory to start\n"); exit(1); } mainco->entry = f; ready(mainco); loop();
}
int co_busy(void) { int n = 0; for (Co *c = all; c; c = c->all) n += c != mainco; return n; }
void co_finish(void) { while (co_busy()) { Co *c = all; while (c == mainco) c = c->all; Task *t = P(c->handle); V keep = c->handle; (void)keep; if (!t->done) { cur->wnext = c->waiters; c->waiters = cur; leave(); } else co_sleep(0); } if (unseen > 0) { out_flush(); fprintf(stderr, "A task failed and nobody waited for it: %s\n", STR(unseen_v[0])->s); exit(1); } }

V rt_rescue(V body, V other) { Handler h; volatile V o = other, r; if (!setjmp(h.j)) { handler_push(&h, 0); r = rt_call(body, 0, 0, 0); handler_pop(); return r; } return rt_call(o, 1, rt_last_error, 0); }

// Names are looked up on a helper thread, because the system call for it cannot be interrupted.
typedef struct { char *host, *port; struct addrinfo *r; int e, pipe[2], refs; pthread_mutex_t m; } Look;
static void look_done(Look *l) { pthread_mutex_lock(&l->m); int left = --l->refs; pthread_mutex_unlock(&l->m); if (!left) { if (l->r) freeaddrinfo(l->r); close(l->pipe[0]); close(l->pipe[1]); free(l->host); free(l->port); free(l); } }
static void *look(void *p) { Look *l = p; struct addrinfo h = { .ai_socktype = SOCK_STREAM, .ai_flags = AI_ADDRCONFIG }; l->e = getaddrinfo(l->host, l->port, &h, &l->r); if (l->e == EAI_NONAME || l->e == EAI_ADDRFAMILY) { h.ai_flags = 0; l->e = getaddrinfo(l->host, l->port, &h, &l->r); } if (write(l->pipe[1], "x", 1)) {} look_done(l); return NULL; }
int co_resolve(const char *host, const char *port, double ms, void *out) {
  Look *l = calloc(1, sizeof *l); l->host = strdup(host); l->port = strdup(port); l->refs = 2; pthread_mutex_init(&l->m, NULL); if (pipe(l->pipe)) { free(l); return -1; } fcntl(l->pipe[0], F_SETFD, FD_CLOEXEC); fcntl(l->pipe[1], F_SETFD, FD_CLOEXEC);
  pthread_t t; pthread_attr_t a; pthread_attr_init(&a); pthread_attr_setdetachstate(&a, PTHREAD_CREATE_DETACHED); pthread_attr_setstacksize(&a, 1 << 20); if (pthread_create(&t, &a, look, l)) { l->refs = 1; look_done(l); return -1; }
  int ok = co_poll(l->pipe[0], POLLIN, ms), e = -9999; if (ok) { e = l->e; if (!e) { *(struct addrinfo **)out = l->r; l->r = NULL; } } look_done(l); return e;
}

// Waiting for something other than time or a connection, and work that would keep everyone else waiting.
void *co_self(void) { return cur; } void co_block(void) { leave(); } void co_wake(void *c) { ready(c); }
typedef struct { void (*f)(void *); void *a; int fd; } Job; static void *job(void *p) { Job *j = p; j->f(j->a); if (write(j->fd, "x", 1)) {} return NULL; }
void co_work(void (*f)(void *), void *a) { int p[2]; Job j = { f, a, 0 }; pthread_t t; if (pipe(p)) { f(a); return; } j.fd = p[1]; if (pthread_create(&t, NULL, job, &j)) f(a); else { co_poll(p[0], POLLIN, -1); pthread_join(t, NULL); } close(p[0]); close(p[1]); }
double rt_now(void) { return now(); }
// After a fork, a worker keeps only the task that asked for it; the others go on in the first worker.
void co_alone(void) { nparked = 0; qh = qt = NULL; for (Co *c = all, *n; c; c = n) { n = c->all; if (c != cur && c != mainco) { if (c->prev) c->prev->all = c->all; else all = c->all; if (c->all) c->all->prev = c->prev; } } }
