#!/bin/sh
# Installs mendra for you alone, in ~/.local/bin. Nothing runs as root.
set -eu
REPO=${MENDRA_REPO:-TheAakashSingh/mendra}; DIR=${MENDRA_DIR:-$HOME/.local/bin}
[ "$(uname -s)" = Linux ] || { echo "Mendra runs on Linux for now. On Windows, use WSL." >&2; exit 1; }
case $(uname -m) in x86_64|amd64) A=x64;; aarch64|arm64) A=arm64;; *) echo "There is no Mendra for $(uname -m) yet." >&2; exit 1;; esac
mkdir -p "$DIR"; T=$(mktemp -d); trap 'rm -r "$T"' EXIT; F=mendra-linux-$A
if [ -n "${1:-}" ]; then cp "$1/$F" "$1/SHA256SUMS" "$T/"; else U=https://github.com/$REPO/releases/latest/download; curl -fsSL "$U/$F" -o "$T/$F"; curl -fsSL "$U/SHA256SUMS" -o "$T/SHA256SUMS"; fi
WANT=$(grep " $F\$" "$T/SHA256SUMS" | cut -d' ' -f1); GOT=$(sha256sum "$T/$F" | cut -d' ' -f1)
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "The file does not match its fingerprint, so it was not installed." >&2; exit 1; }
chmod 755 "$T/$F"; mv "$T/$F" "$DIR/mendra"; echo "Installed Mendra $("$DIR/mendra" version) in $DIR"
case ":$PATH:" in *":$DIR:"*) ;; *) echo "Add this line to your ~/.profile: export PATH=\"$DIR:\$PATH\"";; esac
