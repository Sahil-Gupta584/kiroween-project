#!/usr/bin/env bash
# Builds in WSL's own filesystem (~/hs-build): compiling on /mnt/c is several times slower.
# Copies the synced program id and the build output back to the repo afterwards.
# Logs to /tmp/habit-stakes-build.log.
LOG=/tmp/habit-stakes-build.log
exec >"$LOG" 2>&1
set -uo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$PATH"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$HOME/hs-build"
# Devnet activated SIMD-0500 ("Disable deployment of SBPF v0, v1 and v2 programs") at slot
# 528,768,000, so only SBPFv3 deploys. That needs Agave >= 4.x's cargo-build-sbf (run
# upgrade-toolchain.sh) with its default platform tools; SBF_TOOLS pins another version.
ARCH="${SBF_ARCH:-v3}"
SBF_ARGS=(--arch "$ARCH")
[ -n "${SBF_TOOLS:-}" ] && SBF_ARGS+=(--tools-version "$SBF_TOOLS")
echo "=== start $(date +%H:%M:%S)"

mkdir -p "$WORK/target/deploy"
rsync -a --delete --exclude target --exclude node_modules --exclude .anchor "$SRC/" "$WORK/"
# Keep the program keypair the repo already has, so the program id stays stable across builds.
[ -f "$SRC/target/deploy/habit_stakes_escrow-keypair.json" ] &&
  cp "$SRC/target/deploy/habit_stakes_escrow-keypair.json" "$WORK/target/deploy/"
cd "$WORK"

echo "--- cargo test (host unit tests)"
timeout 1200 cargo test --manifest-path programs/habit-stakes-escrow/Cargo.toml 2>&1 | tail -15
[ "${PIPESTATUS[0]}" -eq 0 ] || { echo "TESTS FAILED"; echo "=== DONE"; exit 1; }

echo "--- anchor build (${SBF_ARGS[*]})"
# --no-idl: anchor forwards `-- <args>` to the IDL's `cargo test` too, which rejects
# --tools-version. The app uses a hand-written codec, not the IDL.
timeout 2400 anchor build --no-idl -- "${SBF_ARGS[@]}" 2>&1 | tail -30
[ "${PIPESTATUS[0]}" -eq 0 ] || { echo "BUILD FAILED"; echo "=== DONE"; exit 1; }

echo "--- anchor keys sync"
anchor keys sync 2>&1 | tail -3
echo "--- rebuild with the synced program id"
timeout 2400 anchor build --no-idl -- "${SBF_ARGS[@]}" 2>&1 | tail -3
grep -n 'declare_id' programs/habit-stakes-escrow/src/lib.rs

echo "--- copying back"
mkdir -p "$SRC/target/deploy" "$SRC/target/idl" "$SRC/target/types"
cp target/deploy/* "$SRC/target/deploy/"
# No IDL is built; a leftover one would make `anchor deploy` upload a stale IDL.
rm -f "$SRC/target/idl/habit_stakes_escrow.json" "$SRC/target/types/habit_stakes_escrow.ts"
cp Anchor.toml "$SRC/Anchor.toml"
cp programs/habit-stakes-escrow/src/lib.rs "$SRC/programs/habit-stakes-escrow/src/lib.rs"
echo "program id: $(solana address -k target/deploy/habit_stakes_escrow-keypair.json)"
ls -la target/deploy/
echo "=== build ok at $(date +%H:%M:%S)"
echo "=== DONE"
