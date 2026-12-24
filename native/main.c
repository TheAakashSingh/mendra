// Starts a compiled program. `mendra build` links this in; `mendra run` calls rt_run directly.
#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>
const Type T_Request = { "Request", 7, (const char *const[]){ "method", "path", "query", "body", "headers", "params", "bytes" }, 0 }, T_Upload = { "Upload", 4, (const char *const[]){ "field", "name", "kind", "content" }, 0 }, T_Form = { "Form", 2, (const char *const[]){ "fields", "files" }, 0 }, T_Response = { "Response", 6, (const char *const[]){ "status", "body", "kind", "headers", "bytes", "socket" }, 0 }, T_Instruction = { "Instruction", 6, (const char *const[]){ "id", "kind", "party", "amount", "note", "about" }, 0 }, T_CommandResult = { "CommandResult", 3, (const char *const[]){ "code", "output", "errors" }, 0 }, T_Pair = { "Pair", 2, (const char *const[]){ "first", "second" }, 0 };
void co_finish(void); static int which = -1; static const char *ledger;
int rt_testing(void) { return which >= 0; }
static void go(void) { store_reset(); rt_prog->init(); store_load(); rt_prog->main(); if (which >= 0) { rt_prog->tests[which](); } co_finish(); out_flush(); }
int rt_run(const Program *p, int argc, char **argv, const char *led) { rt_prog = p; rt_argc = argc; rt_argv = argv; ledger = led; if (led) store_init(led); co_main(go); return 0; }
int rt_test(const Program *p) { // each test runs in its own process, so nothing leaks from one to the next
  int bad = 0; for (int i = 0; i < p->ntests; i++) {
    int fd[2]; if (pipe(fd)) return 1; fflush(stdout); pid_t k = fork(); if (!k) { close(fd[0]); dup2(fd[1], 2); close(fd[1]); rt_quiet = 1; which = i; rt_prog = p; co_main(go); _exit(0); } close(fd[1]); char b[8192]; size_t n = 0; ssize_t r; char c[512]; while ((r = read(fd[0], c, sizeof c)) > 0) for (ssize_t j = 0; j < r; j++) if (n < sizeof b - 8) { if (c[j] == '\n') { memcpy(b + n, "\n     ", 6); n += 6; } else b[n++] = c[j]; } close(fd[0]); int st; waitpid(k, &st, 0); while (n && (b[n - 1] == ' ' || b[n - 1] == '\n')) n--; b[n] = 0; int ok = WIFEXITED(st) && !WEXITSTATUS(st); bad += !ok; printf("%s %s%s%s\n", ok ? "ok  " : "FAIL", p->test_names[i], ok ? "" : "\n     ", ok ? "" : b);
  } printf("%s%d passed, %d failed\n", p->ntests ? "\n" : "There are no tests.\n", p->ntests - bad, bad); return bad ? 1 : 0;
}
int rt_history(const char *p) { extern void store_read(const char *); extern int store_count(void); static const char *f; f = p; static Program none; rt_prog = &none; extern void hist(void); (void)f; rt_argv = (char *[]){ (char *)p }; co_main(hist); return 0; }
void hist(void) { extern void store_read(const char *); extern int store_count(void); store_reset(); store_read(rt_argv[0]); V l = s_history(); for (int i = 0; i < rt_list_n(l); i++) rt_say(rt_list_get(l, i)); rt_say(str_f("\nThe ledger is intact: %d entries.", store_count())); out_flush(); }
