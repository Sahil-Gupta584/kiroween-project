#!/usr/bin/env bash
# Shows which dependencies pull in a crate version that the platform tools can't build.
# Usage: why-dep.sh block-buffer@0.12.1
export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."
cargo tree -i "$1" --target all -e normal,build 2>&1 | head -40
