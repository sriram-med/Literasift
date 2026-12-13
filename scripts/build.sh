#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dist_root="$project_root/dist"

rm -rf "$dist_root"
mkdir -p "$dist_root/server" "$dist_root/.openai"
cp "$project_root/worker/index.js" "$dist_root/server/index.js"
printf '%s\n' '{"type":"module"}' > "$dist_root/server/package.json"
mkdir -p "$dist_root/server/modules" && cp "$project_root"/worker/modules/*.js "$dist_root/server/modules/"
# Module folders (worker/modules/intel and later ones) keep their layout, since their files import each other by relative path.
for dir in "$project_root"/worker/modules/*/; do [ -d "$dir" ] && cp -R "$dir" "$dist_root/server/modules/"; done
cp "$project_root/.openai/hosting.json" "$dist_root/.openai/hosting.json"

echo "Built $dist_root"
