#!/usr/bin/env bash
# Regenerates Cargo.lock with the host's newer Cargo, choosing only dependency versions whose
# declared rust-version is compatible with the platform tools' Cargo 1.84.
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"
cd "$(dirname "$0")/.."

rm -f Cargo.lock
CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo generate-lockfile 2>&1 | tail -3
echo "--- versions that previously broke the build"
grep -A1 -E 'name = "(toml_datetime|toml_edit|proc-macro-crate|indexmap|hashbrown)"' Cargo.lock | grep -E 'name|version'
