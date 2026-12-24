#!/bin/sh
# Builds the mendra command from source. Needs a C compiler, cmake, make, git and node (node only joins the compiler's files).
set -e
cd "$(dirname "$0")"; ROOT=$PWD; V=${VENDOR:-$ROOT/build/vendor}; B=$ROOT/build; CC=${CC:-cc}; STRIP=${STRIP:-strip}; mkdir -p "$B/o" "$V"
[ -d "$V/tinycc" ] || (git clone -q https://github.com/TinyCC/tinycc "$V/tinycc" && cd "$V/tinycc" && git checkout -q 812efdd)
[ -d "$V/quickjs" ] || (git init -q "$V/quickjs" && cd "$V/quickjs" && git fetch -q --depth 1 https://github.com/quickjs-ng/quickjs 1be9d97be830a174ac53ff64fa3d819d264c62df && git checkout -q FETCH_HEAD)
[ -d "$V/mbedtls" ] || git clone -q --depth 1 -b mbedtls-3.6.8 --recurse-submodules --shallow-submodules https://github.com/Mbed-TLS/mbedtls "$V/mbedtls"
[ -f "$V/tinycc/libtcc.a" ] || (cd "$V/tinycc" && ./configure $TCC_CONFIG --cc="$CC" --extra-cflags="-O2 -fPIC" >/dev/null && make libtcc.a >/dev/null)
[ -d "$V/sqlite" ] || (mkdir -p "$V/sqlite" && cd "$V/sqlite" && curl -fsSL https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-13.2.0.tgz | tar xz && mv package/deps/sqlite3/sqlite3.[ch] . && rm -rf package)
M=$V/mbedtls/build-mendra; [ -f "$M/library/libmbedtls.a" ] || (mkdir -p "$M" && cd "$M" && cmake .. -DENABLE_PROGRAMS=OFF -DENABLE_TESTING=OFF -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER="$CC" $CMAKE_CONFIG -DCMAKE_C_FLAGS="-fPIC -ffunction-sections -fdata-sections" >/dev/null && make -j4 >/dev/null)
F="-O2 -fPIC -w -fno-strict-aliasing -ffunction-sections -fdata-sections -fno-omit-frame-pointer $EXTRA"
for f in core tasks store net main dtoa libunicode lib db web acme stores; do $CC $F -I"$V/mbedtls/include" -I"$V/sqlite" -c native/$f.c -o "$B/o/$f.o"; done
$CC $F $(for n in lre_compile lre_exec lre_get_alloc_count lre_get_capture_count lre_check_bytecode lre_get_flags lre_get_groupnames lre_parse_escape lre_check_stack_overflow lre_check_timeout lre_realloc lre_hash_key lre_id_start_table_ascii lre_id_continue_table_ascii; do echo "-D$n=m_$n"; done) -D_GNU_SOURCE -c native/libregexp.c -o "$B/o/pattern.o"
[ -f "$B/o/sqlite.o" ] || $CC $F -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_DQS=0 -DSQLITE_DEFAULT_MEMSTATUS=0 -DSQLITE_OMIT_DEPRECATED -DSQLITE_ENABLE_FTS5 -DSQLITE_ENABLE_MATH_FUNCTIONS -c "$V/sqlite/sqlite3.c" -o "$B/o/sqlite.o"
rm -rf "$B/libmendra.a" "$B/x" && mkdir "$B/x" && for l in $(find "$M" -name '*.a'); do mkdir -p "$B/x/$(basename $l)" && (cd "$B/x/$(basename $l)" && ar x "$l"); done
ar rcs "$B/libmendra.a" "$B"/o/core.o "$B"/o/tasks.o "$B"/o/store.o "$B"/o/net.o "$B"/o/main.o "$B"/o/dtoa.o "$B"/o/libunicode.o "$B"/o/lib.o "$B"/o/db.o "$B"/o/web.o "$B"/o/acme.o "$B"/o/stores.o "$B"/o/pattern.o "$B"/o/sqlite.o $(find "$B/x" -name '*.o'); [ "$(uname)" = Darwin ] || $STRIP -g "$B/libmendra.a"
node tools/bundle.mjs "$B/compiler.js"
{ echo '#include <string.h>'; echo '#include "mendra.h"'; echo 'extern const Type T_Request, T_Response, T_Instruction, T_CommandResult, T_Pair, T_Upload, T_Form; void rt_early(const char *);'; echo '#define Y(x) { #x, (void *)x },'; echo 'const struct { const char *n; void *p; } rt_symbols[] = {'; grep -v '^typedef\|^#\|^static' native/mendra.h | grep -o '\b\(rt\|s\)_[A-Za-z_0-9]*(' | tr -d '(' | sort -u | sed 's/.*/Y(&)/'; for s in memset memcpy memmove T_Request T_Response T_Instruction T_CommandResult T_Pair T_Upload T_Form rt_early; do echo "{ \"$s\", (void *)&$s },"; done; echo '}; const int rt_nsymbols = sizeof rt_symbols / sizeof *rt_symbols;'; } > "$B/symbols.c"
SEC='.section .rodata'; U=; [ "$(uname)" = Darwin ] && { SEC='.section __DATA,__const'; U=_; }
cat > "$B/embed.S" <<EOS
$SEC
.globl ${U}js_src, ${U}js_end, ${U}head_src, ${U}head_end, ${U}lib_src, ${U}lib_end
.balign 16
${U}js_src: .incbin "$B/compiler.js"
.byte 0
${U}js_end:
${U}head_src: .incbin "native/mendra.h"
${U}head_end:
.balign 16
${U}lib_src: .incbin "$B/libmendra.a"
${U}lib_end: .byte 0
EOS
[ "$(uname)" = Darwin ] || echo '.section .note.GNU-stack,"",%progbits' >> "$B/embed.S"
$CC -c "$B/embed.S" -o "$B/o/embed.o"; $CC $F -Inative -c "$B/symbols.c" -o "$B/o/symbols.o"; $CC $F -Inative -I"$V/quickjs" -I"$V/tinycc" -c native/mendra-main.c -o "$B/o/cmd.o"
for f in quickjs libregexp; do [ -f "$B/o/$f.o" ] || $CC -O2 -fPIC -w -D_GNU_SOURCE -funsigned-char -c "$V/quickjs/$f.c" -o "$B/o/$f.o"; done
$CC -o "$B/mendra" "$B"/o/cmd.o "$B"/o/embed.o "$B"/o/symbols.o "$B"/o/quickjs.o "$B"/o/libregexp.o "$B/libmendra.a" "$V/tinycc/libtcc.a" -lm -lpthread -ldl $EXTRA; [ "$(uname)" = Darwin ] || [ -n "$EXTRA" ] || $STRIP "$B/mendra"
ls -la "$B/mendra"
