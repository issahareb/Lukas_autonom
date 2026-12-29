#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
#
# Rehearse a version with real Docker, synthetic data and no provider key.
#   bash scripts/release-rehearsal.sh <installed commit> <commit to publish>
# Both commits need a published image. Everything lives in a new temporary
# directory and is removed at the end, including the Docker volumes.
set -euo pipefail

FROM="$1"
TO="$2"
[[ "$FROM" =~ ^[0-9a-f]{40}$ && "$TO" =~ ^[0-9a-f]{40}$ && "$FROM" != "$TO" ]] ||
  { echo "Pass two different full commit SHAs." >&2; exit 2; }
INSTALLER="$(cd "$(dirname "$0")/.." && pwd)/install.sh"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/lukas-rehearsal.XXXXXX")"
FRESH="$WORK/lukas-rehearsal-fresh"
UPDATE="$WORK/lukas-rehearsal-update"
export LUKAS_INSTALL_LANG=en
unset LUKAS_ROLLBACK LUKAS_ZURUECK LUKAS_SKIP_BACKUP LUKAS_OHNE_SICHERUNG LUKAS_BUILD LUKAS_DOMAIN LUKAS_BIND

finish() {
  status=$?
  for dir in "$FRESH" "$UPDATE"; do
    [ -f "$dir/docker-compose.yml" ] || continue
    [ "$status" = 0 ] || (cd "$dir" && docker compose logs --tail 40 lukas) || true
    (cd "$dir" && docker compose down --volumes --timeout 20 >/dev/null 2>&1) || true
  done
  rm -rf -- "$WORK"
  exit "$status"
}
trap finish EXIT

step() { printf '\n== %s\n' "$1"; }
setting() { grep "^$2=" "$1/.env" | tail -1 | cut -d= -f2-; }

# The installer prints the new login token once. Keep it out of public logs.
install() {
  local dir="$1" port="$2"
  shift 2
  mkdir -p "$dir"
  env LUKAS_DIR="$dir" LUKAS_PORT="$port" "$@" bash "$INSTALLER" > "$WORK/output" 2>&1 ||
    { sed -E 's/[A-Za-z0-9_-]{32,}/[redacted]/g' "$WORK/output"; return 1; }
  sed -E 's/[A-Za-z0-9_-]{32,}/[redacted]/g' "$WORK/output" | grep -E '✓|→|!|Verifying|Backing|Archived' || true
}

request() {
  local dir="$1" port="$2" path="$3"
  shift 3
  curl -sS --max-time 20 -H "Authorization: Bearer $(setting "$dir" LUKAS_API_TOKEN)" "$@" "http://127.0.0.1:$port/api/$path"
}

expect_version() {
  local dir="$1" port="$2" commit="$3" container revision status
  [ "$(setting "$dir" LUKAS_VERSION)" = "${commit:0:7}" ] || { echo "Recorded version differs from ${commit:0:7}"; return 1; }
  container="$(cd "$dir" && docker compose ps -q lukas)"
  revision="$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")"
  [ "$revision" = "$commit" ] || { echo "Running container is $revision, expected $commit"; return 1; }
  request "$dir" "$port" readyz | grep -q '"status":"ok"' || { echo "Database is not ready"; return 1; }
  status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer wrong' "http://127.0.0.1:$port/api/readyz")"
  [ "$status" = 401 ] || { echo "A wrong token returned $status"; return 1; }
  echo "Runs ${commit:0:7}. Sign-in works, a wrong token is refused."
}

remember() {
  request "$1" "$2" anthropic/conversations -H 'Content-Type: application/json' -d "{\"title\":\"$3\"}" | grep -qF "$3" ||
    { echo "Could not store $3"; return 1; }
}
knows() { request "$1" "$2" anthropic/conversations | grep -qF "$3"; }

step "First installation of ${TO:0:7} in an empty directory"
install "$FRESH" 18080 LUKAS_REF="$TO"
expect_version "$FRESH" 18080 "$TO"
(cd "$FRESH" && docker compose down --volumes --timeout 20 >/dev/null 2>&1)

step "Installation of ${FROM:0:7} with data"
install "$UPDATE" 18081 LUKAS_REF="$FROM"
expect_version "$UPDATE" 18081 "$FROM"
remember "$UPDATE" 18081 rehearsal-before-update
token="$(setting "$UPDATE" LUKAS_API_TOKEN)"

step "Update to ${TO:0:7}"
install "$UPDATE" 18081 LUKAS_REF="$TO"
expect_version "$UPDATE" 18081 "$TO"
knows "$UPDATE" 18081 rehearsal-before-update || { echo "The update lost data"; exit 1; }
[ "$(setting "$UPDATE" LUKAS_API_TOKEN)" = "$token" ] || { echo "The update changed the login token"; exit 1; }
remember "$UPDATE" 18081 rehearsal-after-update
echo "Earlier data and the login token are kept."

step "Way back to ${FROM:0:7}"
install "$UPDATE" 18081 LUKAS_ROLLBACK=1
expect_version "$UPDATE" 18081 "$FROM"
knows "$UPDATE" 18081 rehearsal-before-update || { echo "The rollback lost the backup"; exit 1; }
if knows "$UPDATE" 18081 rehearsal-after-update; then echo "Newer data is still in the restored database"; exit 1; fi
archive="$(cd "$UPDATE" && docker compose exec -T datenbank psql -X -qAt -U lukas -d postgres -c \
  "SELECT count(*) FROM pg_database WHERE datname LIKE 'lukas_archive_%' AND NOT datallowconn")"
[ "$archive" = 1 ] || { echo "Expected one locked archive database, found $archive"; exit 1; }
echo "The backup is active. The newer database is archived and locked."

step "Passed"
