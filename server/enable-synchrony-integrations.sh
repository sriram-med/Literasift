#!/usr/bin/env bash
# Run on the LiteraSift VPS after the application update. Optionally pass an
# existing local Temporal server address to enable the follow-up worker.
set -euo pipefail

[[ $(id -u) == 0 ]] || { echo "Run as root." >&2; exit 1; }
server_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
runtime=/opt/literasift-synchrony-runtime
service=literasift
overrides=/etc/systemd/system/literasift.service.d
settings=/etc/literasift-synchrony.env
temporal=${1:-}
if [[ -n $temporal && ! $temporal =~ ^(127\.0\.0\.1|localhost):[0-9]+$ ]]; then
  echo "Provide a loopback address for the VPS's Temporal service." >&2
  exit 1
fi

install -d -m 755 "$runtime"
install -m 644 "$server_dir"/automation-dependencies/package*.json "$runtime/"
npm ci --prefix "$runtime" --no-audit --no-fund
python3 -m venv "$runtime/python"
python="$runtime/python/bin/python"
"$python" -m pip install -r "$server_dir/requirements-biopython.txt" rapidfuzz==3.14.7

# Keep Docling's large model runtime apart from the citation tools.
python3 -m venv "$runtime/docling"
docling="$runtime/docling/bin/python"
"$docling" -m pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision
"$docling" -m pip install docling==2.156.0
runuser -u literasift -- "$python" -c 'from Bio import Entrez; import rapidfuzz'
runuser -u literasift -- "$docling" -c 'from docling.document_converter import DocumentConverter'
runuser -u literasift -- node -e 'require(process.argv[1])' "$runtime/node_modules/mammoth"

install -d -m 755 "$overrides"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dropin="$overrides/60-synchrony-integrations.conf"
if [[ -f $settings ]]; then cp -p "$settings" "$work/previous-env"; fi
if [[ -f $dropin ]]; then cp -p "$dropin" "$work/previous-dropin"; fi
{
  printf 'SYNCHRONY_NODE_DIR=%s\nBIOPYTHON_BIN=%s\nRAPIDFUZZ_PYTHON=%s\nDOCLING_PYTHON=%s\nSYNCHRONY_SIDEQUEST=1\n' "$runtime" "$python" "$python" "$docling"
  if [[ -n $temporal ]]; then printf 'TEMPORAL_ADDRESS=%s\n' "$temporal"; fi
} > "$work/environment"
install -m 600 "$work/environment" "$settings"
printf '[Service]\nEnvironmentFile=%s\n' "$settings" > "$dropin"
systemctl daemon-reload
if systemctl restart "$service"; then
  for attempt in {1..25}; do
    if health=$(curl -fsSi --max-time 3 http://127.0.0.1:8787/healthz 2>/dev/null) &&
      grep -qi '^X-LiteraSift-NCBI: bio-entrez' <<< "$health" &&
      grep -qi '^X-LiteraSift-Synchrony: mammoth,docling,rapidfuzz,sidequest' <<< "$health" &&
      { [[ -z $temporal ]] || grep -qi '^X-LiteraSift-Synchrony: .*temporal' <<< "$health"; }; then
      printf '%s\n' "$health"
      exit 0
    fi
    sleep 2
  done
fi
echo "The requested integrations did not become ready. Restoring the service configuration." >&2
if [[ -f $work/previous-env ]]; then cp -p "$work/previous-env" "$settings"; else rm -f "$settings"; fi
if [[ -f $work/previous-dropin ]]; then cp -p "$work/previous-dropin" "$dropin"; else rm -f "$dropin"; fi
systemctl daemon-reload
systemctl restart "$service"
exit 1
