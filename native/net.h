// One connection, plain or secure. Every wait lets other tasks run.
#ifndef NET_H
#define NET_H
#include "mbedtls/ssl.h"
typedef struct { int fd, tls, eof, raw; double end, wend; mbedtls_ssl_context ssl; mbedtls_ssl_config conf; int shared; char *b; size_t n, c, at; char err[256]; } Conn; // raw: not HTTP; end: when to give up, in ms; wend: the same for writing, if it differs; shared: conf belongs to the server
int conn_hold(Conn *c, int ev); int conn_put(Conn *c, const char *s, size_t n); int conn_more(Conn *c); int conn_dial(Conn *c, const char *host, const char *port); int conn_secure(Conn *c, const char *host, int check); void conn_end(Conn *c);
V percent(const char *s, size_t n, int plus); int rt_entropy(void *p, size_t n);
V net_header(V headers, const char *name); void ws_run(Conn *c, V work);
#endif
