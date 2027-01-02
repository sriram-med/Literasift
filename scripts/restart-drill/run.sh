#!/usr/bin/env bash
# Restart drill on the real server with a slow fake PubMed (no outside network): start a 20-molecule background pull, kill the server with -9 mid-pull,
# start it again and time how long until the pull is picked up and finished, then compare the stored PMID set with the expected one.
# Run from the repository root: bash scripts/restart-drill/run.sh
set -u
cd "$(dirname "$0")"
export DATA_DIR=$(mktemp -d) PORT=${PORT:-8799} SESSION_SECRET=$(printf 's%.0s' {1..40}) RUN_TOKEN=$(printf 'r%.0s' {1..40}) COOKIE_SECURE=false INTEL_AGENTS=off FAKE_MOLS=20 FAKE_PER=40 FAKE_DELAY=150
if (echo > /dev/tcp/127.0.0.1/$PORT) 2>/dev/null; then echo "Port $PORT is in use; set PORT to a free one."; exit 1; fi
node setup.mjs >/dev/null; node --import ./fake.mjs ../../server/index.mjs > "$DATA_DIR/server1.log" 2>&1 & P=$!; sleep 5
J=$(node drive.mjs start | sed -E 's/.*"job":"([^"]+)".*/\1/'); sleep 14
echo "before the kill: $(node drive.mjs job "$J")"; kill -9 "$P"; K=$(date +%s); echo "stored at the kill: $(node drive.mjs state)"
node --import ./fake.mjs ../../server/index.mjs > "$DATA_DIR/server2.log" 2>&1 & P=$!; sleep 3
while :; do O=$(node drive.mjs job "$J"); echo "$(( $(date +%s) - K )) s after the kill: $O"; echo "$O" | grep -q '"state":"done"' && break; [ $(( $(date +%s) - K )) -gt 300 ] && break; sleep 5; done
echo "stored at the end: $(node drive.mjs state)"; kill "$P"; rm -rf "$DATA_DIR"
