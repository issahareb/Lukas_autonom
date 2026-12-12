#!/usr/bin/env bash
# Only a new throwaway Compose project. No existing database or credentials.
set -euo pipefail
tmp=$(mktemp -d)
project=lukascheck$(openssl rand -hex 8)
export DB_PASSWORD=$(openssl rand -hex 32) ENTERPRISE_RELEASE=integration
export ENTERPRISE_BOOTSTRAP_TOKEN=$(openssl rand -hex 32)
export ENTERPRISE_TENANT="$project" LOCAL_PORT=0
sed 's/env_file: .env/env_file: check.env/' services/enterprise/compose.yaml > "$tmp/compose.yaml"
printf 'ENTERPRISE_TENANT=%s\nENTERPRISE_BOOTSTRAP_TOKEN=%s\n' "$project" "$ENTERPRISE_BOOTSTRAP_TOKEN" > "$tmp/check.env"
stack(){ docker compose -f "$tmp/compose.yaml" -p "$project" "$@"; }
cleanup(){ stack down -v; unlink "$tmp/check.env"; unlink "$tmp/compose.yaml"; rmdir "$tmp"; }
trap cleanup EXIT
stack up -d --wait --no-build --wait-timeout 130 || { stack logs --tail 20 runtime; exit 1; }
stack restart runtime
stack up -d --wait --no-build --wait-timeout 130
stack exec -T db sh -euc '
 pg_dump -U postgres -Fc lukas > /tmp/backup
 createdb -U postgres restored
 pg_restore --exit-on-error -U postgres -d restored /tmp/backup
 test "$(psql -U postgres restored -Atc "select revision from enterprise_workspace")" = 3
 test "$(psql -U postgres restored -Atc "select count(*) from enterprise_users")" = 1
'
echo "PASS fresh install, restart, backup and restore"
