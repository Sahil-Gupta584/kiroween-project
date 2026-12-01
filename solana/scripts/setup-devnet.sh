#!/usr/bin/env bash
# Phase 1: Solana CLI, devnet config, deploy wallet, verifier key, devnet SOL.
# Idempotent: existing keypairs are never overwritten.
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"

KEY_DIR="$HOME/.config/solana"
DEPLOYER="$KEY_DIR/id.json"
VERIFIER="$KEY_DIR/habit-stakes-verifier.json"

major=$(solana --version 2>/dev/null | sed -E 's/solana-cli ([0-9]+).*/\1/')
if [ "${major:-0}" -lt 2 ]; then
  echo "--- installing Agave (Solana CLI) v2.3.0"
  sh -c "$(curl -sSfL https://release.anza.xyz/v2.3.0/install)" >/tmp/agave-install.log 2>&1 \
    || { echo "v2.3.0 failed, trying stable"; sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)" >>/tmp/agave-install.log 2>&1; }
  tail -3 /tmp/agave-install.log
  hash -r
fi
echo "solana: $(solana --version)"

solana config set --url https://api.devnet.solana.com --keypair "$DEPLOYER" >/dev/null
mkdir -p "$KEY_DIR"
[ -f "$DEPLOYER" ] || solana-keygen new --no-bip39-passphrase --silent -o "$DEPLOYER"
[ -f "$VERIFIER" ] || solana-keygen new --no-bip39-passphrase --silent -o "$VERIFIER"
chmod 600 "$DEPLOYER" "$VERIFIER"

echo "deployer: $(solana address -k "$DEPLOYER")"
echo "verifier: $(solana address -k "$VERIFIER")"

for attempt in 1 2 3; do
  balance=$(solana balance -k "$DEPLOYER" 2>/dev/null | awk '{print $1}')
  echo "deployer balance: ${balance:-?} SOL"
  awk "BEGIN{exit !(${balance:-0} >= 4)}" && break
  echo "--- airdrop attempt $attempt"
  solana airdrop 2 -k "$DEPLOYER" 2>&1 | tail -1
  sleep 8
done
echo "final deployer balance: $(solana balance -k "$DEPLOYER")"
echo "verifier balance: $(solana balance -k "$VERIFIER")"
