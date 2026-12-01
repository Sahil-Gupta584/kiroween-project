#!/usr/bin/env bash
# blake3 >= 1.8 pulls digest 0.11 -> block-buffer 0.12 (edition 2024), which the platform-tools
# Cargo 1.84 cannot parse. 1.5.5 uses digest 0.10.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"
cd "$(dirname "$0")/.."
cargo update -p blake3 --precise 1.5.5
grep -A1 'name = "block-buffer"' Cargo.lock
grep -A1 'name = "digest"' Cargo.lock
