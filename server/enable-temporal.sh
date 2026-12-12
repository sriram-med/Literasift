#!/usr/bin/env bash
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo "Run as root." >&2; exit 1; }
server_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
settings=/etc/literasift-synchrony.env
[[ -f $settings ]] || { echo "Enable the Synchrony integrations first." >&2; exit 1; }
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
fi
systemctl enable --now docker
runtime=/opt/literasift-temporal
install -d -m 700 "$runtime"
if [[ ! -s $runtime/.env ]]; then
  (umask 077; printf 'TEMPORAL_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)" > "$runtime/.env")
fi
install -m 600 "$server_dir/temporal-compose.yml" "$runtime/compose.yml"
install -m 644 "$server_dir/temporal-dynamic-config.yml" "$runtime/dynamic-config.yml"
cd "$runtime"
if ! docker compose up -d temporal; then
  docker compose logs --tail 25 schema
  exit 1
fi
cli() {
  docker compose run --rm --no-deps --entrypoint temporal schema "$@" --address temporal:7233
}
for attempt in {1..20}; do
  if cli operator cluster health; then break; fi
  if [[ $attempt == 20 ]]; then
    docker compose logs --tail 30 temporal
    echo "Temporal did not become healthy." >&2
    exit 1
  fi
  sleep 3
done
cli operator namespace describe --namespace default >/dev/null 2>&1 ||
  cli operator namespace create --namespace default

backup=$(mktemp)
cp -p "$settings" "$backup"
trap 'rm -f "$backup"' EXIT
sed -i '/^TEMPORAL_ADDRESS=/d' "$settings"
printf 'TEMPORAL_ADDRESS=127.0.0.1:7233\n' >> "$settings"
install -d -m 700 -o literasift -g literasift /var/lib/literasift/synchrony-cache
if ! grep -q '^XDG_CACHE_HOME=' "$settings"; then
  printf 'XDG_CACHE_HOME=/var/lib/literasift/synchrony-cache\n' >> "$settings"
fi
if systemctl restart literasift; then
  for attempt in {1..30}; do
    if curl -fsSi --max-time 3 http://127.0.0.1:8787/healthz 2>/dev/null |
      grep -qi '^X-LiteraSift-Synchrony: .*temporal'; then
      cli schedule trigger --namespace default --schedule-id literasift-synchrony-followups
      cli schedule describe --namespace default --schedule-id literasift-synchrony-followups
      exit 0
    fi
    sleep 2
  done
fi
cp -p "$backup" "$settings"
systemctl restart literasift
echo "Temporal did not become active in LiteraSift. Service settings restored." >&2
exit 1
