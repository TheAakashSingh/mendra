#!/bin/sh
# Installs mendra for you alone, in ~/.local/bin. Nothing runs as root.
set -eu
REPO=${MENDRA_REPO:-TheAakashSingh/mendra}; DIR=${MENDRA_DIR:-$HOME/.local/bin}
case "$(uname -s) $(uname -m)" in
  "Linux x86_64") F=mendra-linux-x64;; "Linux aarch64"|"Linux arm64") F=mendra-linux-arm64;; "Darwin arm64") F=mendra-mac-arm64;;
  "Darwin x86_64") echo "Mendra needs a Mac with an Apple chip (M1 or newer) for now." >&2; exit 1;;
  *) echo "There is no Mendra for $(uname -s) $(uname -m) yet. On Windows, use WSL." >&2; exit 1;;
esac
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
mkdir -p "$DIR"; T=$(mktemp -d); trap 'rm -r "$T"' EXIT
if [ -n "${1:-}" ]; then cp "$1/$F" "$1/SHA256SUMS" "$T/"; else U=https://github.com/$REPO/releases/latest/download; curl -fsSL "$U/$F" -o "$T/$F"; curl -fsSL "$U/SHA256SUMS" -o "$T/SHA256SUMS"; fi
WANT=$(grep " $F\$" "$T/SHA256SUMS" | cut -d' ' -f1); GOT=$(sum "$T/$F")
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "The file does not match its fingerprint, so it was not installed." >&2; exit 1; }
chmod 755 "$T/$F"; mv "$T/$F" "$DIR/mendra"; echo "Installed Mendra $("$DIR/mendra" version) in $DIR"
case $(uname -s) in Darwin) P='~/.zprofile';; *) P='~/.profile';; esac
case ":$PATH:" in *":$DIR:"*) ;; *) echo "Add this line to your $P, then open a new terminal: export PATH=\"$DIR:\$PATH\"";; esac
