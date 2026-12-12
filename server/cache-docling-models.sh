#!/usr/bin/env bash
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo "Run as root." >&2; exit 1; }
server_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cache=/var/lib/literasift/docling-models
install -d -m 755 "$cache"
exec 9>"$cache/.download.lock"
flock 9
temporary=$(mktemp "$cache/.download.XXXXXX")
trap 'rm -f "$temporary"' EXIT

fetch_model() {
  local repo="$1" revision="$2" path="$3" checksum="$4"
  local target="$cache/${repo//\//--}/$path"
  if [[ -f $target ]] && printf '%s  %s\n' "$checksum" "$target" | sha256sum -c --status; then
    return
  fi
  install -d -m 755 "$(dirname "$target")"
  curl --fail --location --silent --show-error --retry 5 --retry-max-time 180 \
    --connect-timeout 15 --max-time 300 \
    "https://huggingface.co/$repo/resolve/$revision/$path" -o "$temporary"
  printf '%s  %s\n' "$checksum" "$temporary" | sha256sum -c --status
  install -m 644 "$temporary" "$target"
}

heron=docling-project/docling-layout-heron
heron_rev=8f39ad3c0b4c58e9c2d2c84a38465abf757272d8
fetch_model "$heron" "$heron_rev" config.json fdea30805ce2f5666b147fca941dcdd27ad468e27d6ed21902207d3da056a97d
fetch_model "$heron" "$heron_rev" preprocessor_config.json cd38cd59999e7a95d68e487fbe5132df3d4e5c32a0836add57e6126ba0c4eaf1
fetch_model "$heron" "$heron_rev" model.safetensors 00333a43451945aaf89db8ca9c0a17e75d1537c17db60fdb91aa95f4c7929e0c

table=docling-project/docling-models
table_rev=fc0f2d45e2218ea24bce5045f58a389aed16dc23
table_path=model_artifacts/tableformer/accurate
fetch_model "$table" "$table_rev" "$table_path/tm_config.json" 984e122ceb8ccf84d84c9d2882f6f2302a44b4f1e577babd6289892c36f3cffd
fetch_model "$table" "$table_rev" "$table_path/tableformer_accurate.safetensors" 2a7d6c924b3cd12fb99a09280ca9c33a89c5d60b93253617d2e088c1a40374d9
command -v tesseract >/dev/null
touch "$cache/.ready"

# Use the service account and deny network access during conversion.
systemd-run --wait --pipe --collect --uid=literasift \
  --property=PrivateNetwork=yes \
  --property=EnvironmentFile=/etc/literasift-synchrony.env \
  --setenv=HF_HUB_OFFLINE=1 \
  "$(command -v node)" "$server_dir/smoke-synchrony.mjs" --pdf-only
