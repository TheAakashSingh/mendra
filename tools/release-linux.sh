#!/bin/sh
# Builds mendra for any Linux from 2018 on: sh tools/release-linux.sh x64|arm64 OUT
# Needs zig (or: pip install ziglang), llvm-strip, cmake, make, git, node and a C compiler for one small helper.
set -e
cd "$(dirname "$0")/.."; case $1 in x64) CPU=x86_64;; arm64) CPU=aarch64;; *) echo "Say x64 or arm64"; exit 2;; esac
OUT=${2:-mendra-linux-$1}; case $OUT in /*) ;; *) OUT=$PWD/$OUT;; esac
ZIG=$(command -v zig || echo "python3 -m ziglang"); W=${WORK:-$(mktemp -d)}/$1; mkdir -p "$W"; cp -r compiler native tools build.sh package.json "$W/"; cd "$W"
printf '#!/bin/sh\nexec %s cc -target %s-linux-gnu.2.28 -fno-sanitize=undefined "$@"\n' "$ZIG" "$CPU" > cc.sh; chmod +x cc.sh
if [ ! -f build/vendor/tinycc/tccdefs_.h ]; then # this helper must run on this computer, not on the one we build for
  mkdir -p build/vendor; git clone -q https://github.com/TinyCC/tinycc build/vendor/tinycc; (cd build/vendor/tinycc && git checkout -q 812efdd && cc -DC2STR conftest.c -o c2str.exe && ./c2str.exe include/tccdefs.h tccdefs_.h)
fi
CC="$W/cc.sh" STRIP=llvm-strip TCC_CONFIG="--cpu=$CPU" CMAKE_CONFIG="-DCMAKE_SYSTEM_NAME=Linux -DCMAKE_AR=$(command -v ar) -DCMAKE_RANLIB=$(command -v ranlib)" sh build.sh
cp build/mendra "$OUT"; ls -la "$OUT"
