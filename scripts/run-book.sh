#!/usr/bin/env bash
# Full per-book pipeline. Needs LEDGER and BUDGET_USD in the environment (shared across books: one hard cap).
# Usage: scripts/run-book.sh <Osis>
set -uo pipefail
B="$1"
cd "$(dirname "$0")/.."
export NODE_USE_ENV_PROXY=1
LOG="data/processed/runs/${RUN:-tanakh}/${B}.log"
mkdir -p "$(dirname "$LOG")"
step() { echo "===== $B $1 $(date -u +%H:%M:%S)" >> "$LOG"; shift; node --no-warnings "$@" >> "$LOG" 2>&1 || { echo "===== $B FAILED at $*" >> "$LOG"; exit 1; }; }
step extract   scripts/extract.mjs --book "$B" --concurrency 6
step resolve   scripts/resolve.mjs --book "$B"
step gaps      scripts/extract.mjs --book "$B" --gaps --concurrency 6
step resolve2  scripts/resolve.mjs --book "$B"
step adjudicate scripts/adjudicate.mjs --book "$B"
step enrich    scripts/enrich.mjs --book "$B"
echo "===== $B COMPLETE $(date -u +%H:%M:%S)" >> "$LOG"
