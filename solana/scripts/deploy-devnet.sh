#!/usr/bin/env bash
# Phase 3: deploy to devnet, fund the verifier, create the config account, write SOLANA_* to .env.
# Usage: deploy-devnet.sh [TREASURY_ADDRESS]   (defaults to the deploy wallet)
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"
cd "$(dirname "$0")/.."
REPO="$(cd .. && pwd)"

DEPLOYER="$HOME/.config/solana/id.json"
VERIFIER="$HOME/.config/solana/habit-stakes-verifier.json"
RPC="https://api.devnet.solana.com"
PROGRAM_ID="$(solana address -k target/deploy/habit_stakes_escrow-keypair.json)"
TREASURY="${1:-$(solana address -k "$DEPLOYER")}"

balance() { solana balance -k "$1" --url "$RPC" 2>/dev/null | awk '{print $1}'; }

# The SOL-stake program was replaced by the USDC one; closing it returns its rent (~2 SOL).
OLD_PROGRAM_ID="${OLD_PROGRAM_ID:-6yHA9JEt5Udwf8VH8hvSLUEkAf23pKP313m4uvtR8Btt}"
if [ "$OLD_PROGRAM_ID" != "$PROGRAM_ID" ] && solana program show "$OLD_PROGRAM_ID" --url "$RPC" >/dev/null 2>&1; then
  echo "--- closing old program $OLD_PROGRAM_ID"
  solana program close "$OLD_PROGRAM_ID" --bypass-warning -k "$DEPLOYER" --url "$RPC" 2>&1 | tail -2
fi

for attempt in 1 2 3; do
  current=$(balance "$DEPLOYER")
  awk "BEGIN{exit !(${current:-0} >= 2.6)}" && break
  echo "deployer has ${current:-0} SOL; airdrop attempt $attempt"
  solana airdrop 2 -k "$DEPLOYER" --url "$RPC" 2>&1 | tail -1
  sleep 10
done
current=$(balance "$DEPLOYER")
echo "deployer balance: $current SOL"
if ! awk "BEGIN{exit !(${current:-0} >= 2.6)}"; then
  echo "NEED_SOL: fund $(solana address -k "$DEPLOYER") with ~4 devnet SOL at https://faucet.solana.com"
  exit 2
fi

if solana program show "$PROGRAM_ID" --url "$RPC" >/dev/null 2>&1; then
  echo "--- program already deployed; upgrading"
  # An upgrade fails if the new binary is larger than the program data account.
  deployed=$(solana program show "$PROGRAM_ID" --url "$RPC" | awk '/Data Length/ {print $3}')
  built=$(stat -c %s target/deploy/habit_stakes_escrow.so)
  if [ -n "$deployed" ] && [ "$built" -gt "$deployed" ]; then
    # The loader rejects extensions under 10,240 bytes; 20 KB leaves room for the next upgrade.
    extra=$((built - deployed + 1024))
    [ "$extra" -lt 20480 ] && extra=20480
    echo "--- extending program data by $extra bytes"
    solana program extend "$PROGRAM_ID" "$extra" -k "$DEPLOYER" --url "$RPC" 2>&1 | tail -1
    sleep 2
  fi
fi
echo "--- anchor deploy"
anchor deploy --provider.cluster devnet --provider.wallet "$DEPLOYER" 2>&1 | tail -6 || exit 1
solana program show "$PROGRAM_ID" --url "$RPC" 2>&1 | head -8

verifier_balance=$(balance "$VERIFIER")
if ! awk "BEGIN{exit !(${verifier_balance:-0} >= 0.3)}"; then
  echo "--- funding verifier with 0.5 SOL"
  solana transfer --allow-unfunded-recipient -k "$DEPLOYER" --url "$RPC" \
    "$(solana address -k "$VERIFIER")" 0.5 2>&1 | tail -1
fi
echo "verifier balance: $(balance "$VERIFIER") SOL"

echo "--- initialize config (treasury $TREASURY)"
cd "$REPO"
SOLANA_PROGRAM_ID="$PROGRAM_ID" \
SOLANA_RPC_URL="$RPC" \
SOLANA_VERIFIER_SECRET_KEY="$(cat "$VERIFIER")" \
  node scripts/init-escrow-config.mjs "$TREASURY" "$DEPLOYER" 2>&1 | tail -6

echo "--- writing SOLANA_* to .env (values not printed)"
touch .env
tmp="$(mktemp)"
grep -v -E '^SOLANA_(CLUSTER|RPC_URL|PROGRAM_ID|VERIFIER_SECRET_KEY)=' .env > "$tmp" || true
{
  cat "$tmp"
  echo "SOLANA_CLUSTER=devnet"
  echo "SOLANA_RPC_URL=$RPC"
  echo "SOLANA_PROGRAM_ID=$PROGRAM_ID"
  echo "SOLANA_VERIFIER_SECRET_KEY=$(tr -d '[:space:]' < "$VERIFIER")"
} > .env
rm -f "$tmp"
grep -c -E '^SOLANA_' .env | sed 's/^/SOLANA_ lines in .env: /'
echo "program: $PROGRAM_ID"
echo "explorer: https://explorer.solana.com/address/$PROGRAM_ID?cluster=devnet"
