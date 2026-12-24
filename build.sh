#!/bin/sh
# Builds the mendra command from source. Needs a C compiler, cmake, make, git and node (node only joins the compiler's files).
set -e
cd "$(dirname "$0")"; ROOT=$PWD; V=${VENDOR:-$ROOT/build/vendor}; B=$ROOT/build; CC=${CC:-cc}; mkdir -p "$B/o" "$V"
[ -d "$V/tinycc" ] || (git clone -q https://github.com/TinyCC/tinycc "$V/tinycc" && cd "$V/tinycc" && git checkout -q 812efdd)
[ -d "$V/quickjs" ] || (git init -q "$V/quickjs" && cd "$V/quickjs" && git fetch -q --depth 1 https://github.com/quickjs-ng/quickjs 1be9d97be830a174ac53ff64fa3d819d264c62df && git checkout -q FETCH_HEAD)
[ -d "$V/mbedtls" ] || git clone -q --depth 1 -b mbedtls-3.6.8 --recurse-submodules --shallow-submodules https://github.com/Mbed-TLS/mbedtls "$V/mbedtls"
[ -f "$V/tinycc/libtcc.a" ] || (cd "$V/tinycc" && ./configure --cc="$CC" --extra-cflags="-O2 -fPIC" >/dev/null && make libtcc.a >/dev/null)
M=$V/mbedtls/build-mendra; [ -f "$M/library/libmbedtls.a" ] || (mkdir -p "$M" && cd "$M" && cmake .. -DENABLE_PROGRAMS=OFF -DENABLE_TESTING=OFF -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER="$CC" -DCMAKE_C_FLAGS="-fPIC -ffunction-sections -fdata-sections" >/dev/null && make -j4 >/dev/null)
F="-O2 -fPIC -w -fno-strict-aliasing -ffunction-sections -fdata-sections -fno-omit-frame-pointer $EXTRA"
for f in core tasks store net main dtoa libunicode; do $CC $F -I"$V/mbedtls/include" -c native/$f.c -o "$B/o/$f.o"; done
rm -rf "$B/libmendra.a" "$B/x" && mkdir "$B/x" && for l in $(find "$M" -name '*.a'); do mkdir -p "$B/x/$(basename $l)" && (cd "$B/x/$(basename $l)" && ar x "$l"); done
ar rcs "$B/libmendra.a" "$B"/o/core.o "$B"/o/tasks.o "$B"/o/store.o "$B"/o/net.o "$B"/o/main.o "$B"/o/dtoa.o "$B"/o/libunicode.o $(find "$B/x" -name '*.o'); [ "$(uname)" = Darwin ] || strip -g "$B/libmendra.a"
node tools/bundle.mjs "$B/compiler.js"
{ echo '#include <string.h>'; echo '#include "mendra.h"'; echo 'extern const Type T_Request, T_Response, T_Instruction; void rt_early(const char *);'; echo '#define Y(x) { #x, (void *)x },'; echo 'const struct { const char *n; void *p; } rt_symbols[] = {'; grep -v '^typedef\|^#\|^static' native/mendra.h | grep -o '\b\(rt\|s\)_[A-Za-z_]*(' | tr -d '(' | sort -u | sed 's/.*/Y(&)/'; for s in memset memcpy memmove T_Request T_Response T_Instruction rt_early; do echo "{ \"$s\", (void *)&$s },"; done; echo '}; const int rt_nsymbols = sizeof rt_symbols / sizeof *rt_symbols;'; } > "$B/symbols.c"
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
$CC -o "$B/mendra" "$B"/o/cmd.o "$B"/o/embed.o "$B"/o/symbols.o "$B"/o/quickjs.o "$B"/o/libregexp.o "$B/libmendra.a" "$V/tinycc/libtcc.a" -lm -lpthread -ldl $EXTRA; [ "$(uname)" = Darwin ] || [ -n "$EXTRA" ] || strip "$B/mendra"
ls -la "$B/mendra"
