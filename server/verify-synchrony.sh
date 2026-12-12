#!/usr/bin/env bash
set -uo pipefail
server_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
settings=/etc/literasift-synchrony.env
failed=0
curl -fsSi http://127.0.0.1:8787/healthz || failed=1
install -d -m 700 -o literasift -g literasift /var/lib/literasift/synchrony-cache
systemd-run --wait --pipe --collect --uid=literasift \
  --property="EnvironmentFile=$settings" \
  --setenv=XDG_CACHE_HOME=/var/lib/literasift/synchrony-cache \
  "$(command -v node)" "$server_dir/smoke-synchrony.mjs" || failed=1
SYNCHRONY_NODE_DIR=/opt/literasift-synchrony-runtime LITERASIFT_TEST_SIDEQUEST=1 \
  node --test --test-name-pattern='a current approval and signature' \
  /opt/literasift-src/test/synchrony-automation.test.mjs || failed=1
exit "$failed"
