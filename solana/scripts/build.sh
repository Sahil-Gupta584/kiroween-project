#!/usr/bin/env bash
# Phase 2: compile and unit-test the program, then write the real program id into the source.
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"
cd "$(dirname "$0")/.."

echo "--- cargo test (host unit tests)"
cargo test --manifest-path programs/habit-stakes-escrow/Cargo.toml 2>&1 | tail -15
test_status=${PIPESTATUS[0]}

echo "--- anchor build (first run downloads platform tools)"
anchor build 2>&1 | tail -30
build_status=${PIPESTATUS[0]}
[ "$build_status" -eq 0 ] || { echo "BUILD FAILED ($build_status)"; exit 1; }

echo "--- anchor keys sync"
anchor keys sync 2>&1 | tail -5
echo "--- rebuild with the synced program id"
anchor build 2>&1 | tail -5

echo "program id: $(solana address -k target/deploy/habit_stakes_escrow-keypair.json)"
ls -la target/deploy/
echo "test status: $test_status"
