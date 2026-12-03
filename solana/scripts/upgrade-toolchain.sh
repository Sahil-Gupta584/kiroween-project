#!/usr/bin/env bash
# Installs the current stable Agave toolchain (devnet runs a much newer validator than 2.3),
# closes leftover deploy buffers, and shows which SBPF versions devnet now accepts.
set -uo pipefail
RPC="https://api.devnet.solana.com"
DEPLOYER="$HOME/.config/solana/id.json"

sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)" 2>&1 | tail -3
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
echo "cli now: $(solana --version)"
cargo-build-sbf --help 2>/dev/null | grep -A2 -- '--arch'

echo "--- closing leftover buffers"
solana program close --buffers -k "$DEPLOYER" --url "$RPC" --bypass-warning 2>&1 | tail -2

echo "--- SBPF features on devnet"
solana feature status --url "$RPC" --display-all 2>/dev/null | grep -i -E 'sbpf|sbf' | cut -c1-170
