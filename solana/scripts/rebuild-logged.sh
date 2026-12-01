#!/usr/bin/env bash
# Build + tests, logged to /tmp/habit-stakes-build.log so progress can be watched.
LOG=/tmp/habit-stakes-build.log
DIR="$(cd "$(dirname "$0")" && pwd)"
{
  echo "=== start $(date +%H:%M:%S)"
  timeout 2400 bash "$DIR/build.sh"
  echo "=== build exit $? at $(date +%H:%M:%S)"
  echo "=== DONE"
} >"$LOG" 2>&1
