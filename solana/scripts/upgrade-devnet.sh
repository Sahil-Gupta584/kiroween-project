#!/usr/bin/env bash
# Upgrades the deployed program with target/deploy/habit_stakes_escrow.so.
# Needs Agave >= 4.x (upgrade-toolchain.sh): devnet only accepts SBPFv3 since SIMD-0500, and the
# newer CLI extends the program data account automatically.
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cd "${SOLANA_DIR:-$(dirname "$0")/..}"
RPC="https://api.devnet.solana.com"
DEPLOYER="$HOME/.config/solana/id.json"
SO=target/deploy/habit_stakes_escrow.so
PROGRAM_ID="$(solana address -k target/deploy/habit_stakes_escrow-keypair.json)"

echo "built: $(stat -c %s "$SO") bytes, SBPF e_flags $(od -An -t u4 -j 48 -N 4 "$SO" | tr -d ' ')"
solana program deploy "$SO" --program-id target/deploy/habit_stakes_escrow-keypair.json \
  --upgrade-authority "$DEPLOYER" -k "$DEPLOYER" --url "$RPC" --max-sign-attempts 30 2>&1 | tail -4
status=${PIPESTATUS[0]}
solana program show "$PROGRAM_ID" --url "$RPC" | grep -E 'Data Length|Last Deployed'
# A failed deploy leaves a buffer holding its rent; reclaim it.
solana program close --buffers -k "$DEPLOYER" --url "$RPC" --bypass-warning 2>&1 | tail -1
exit "$status"
