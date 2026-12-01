#!/usr/bin/env bash
# Reports whether a build is still running and what the last build produced.
cd "$(dirname "$0")/.."
echo "--- running build processes"
pgrep -af 'cargo|anchor|rustc' | grep -v pgrep | cut -c1-160 || echo none
echo "--- target/deploy"
ls -la --time-style=+%H:%M target/deploy 2>&1
echo "--- declare_id in lib.rs"
grep -n 'declare_id' programs/habit-stakes-escrow/src/lib.rs
echo "--- now: $(date +%H:%M)"
