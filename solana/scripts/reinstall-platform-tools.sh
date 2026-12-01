#!/usr/bin/env bash
# Removes a platform-tools download that was cut off (e.g. by a full disk) and reinstalls it.
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"

rm -rf "$HOME/.cache/solana"
rm -rf "$HOME/.local/share/solana/install/active_release/bin/platform-tools-sdk/sbf/dependencies"
rustup toolchain uninstall solana >/dev/null 2>&1 || true

cd "$(dirname "$0")/../programs/habit-stakes-escrow"
echo "--- cargo build-sbf --force-tools-install"
cargo build-sbf --force-tools-install 2>&1 | tail -15
