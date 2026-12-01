#!/usr/bin/env bash
# Moves the current program keypair aside so the next build generates a new program id.
# Needed when an account layout changes: the old program's accounts can't be read by the new one.
set -euo pipefail
cd "$(dirname "$0")/.."
key=target/deploy/habit_stakes_escrow-keypair.json
if [ -f "$key" ]; then
  backup="$HOME/.config/solana/habit-stakes-escrow-$(date +%Y%m%d-%H%M%S)-keypair.json"
  mv "$key" "$backup"
  echo "previous program keypair saved to $backup"
fi
