#!/usr/bin/env bash
# Prints the Solana toolchain state inside WSL. Safe to run repeatedly.
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
echo "user: $(whoami) | $(uname -sr)"
for tool in rustc cargo solana solana-keygen anchor avm node npm yarn; do
  printf '%-14s' "$tool"
  if command -v "$tool" >/dev/null 2>&1; then "$tool" --version 2>&1 | head -1; else echo MISSING; fi
done
echo "--- ~/.config/solana"
ls -la "$HOME/.config/solana" 2>&1
echo "--- solana config"
solana config get 2>&1 | head -6
echo "--- disk free in home"
df -h "$HOME" | tail -1
