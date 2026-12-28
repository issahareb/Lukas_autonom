#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# See docs/engineering/UBUNTU-30-DAYS.md for mandatory service isolation.
set -euo pipefail
umask 077
hold() { printf 'HOLD %s\n' "$1" >&2; exit 2; }
[[ $# == 3 && ($1 == smoke || $1 == month) && $2 =~ ^/[a-zA-Z0-9._/-]+$ && $3 =~ ^[0-9a-f]{40}$ ]] || hold ARGUMENTS
[[ $EUID != 0 && -z ${DATABASE_URL:-} && -z ${ADMIN_DATABASE_URL:-} ]] || hold ACCOUNT
[[ $(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev) == lo ]] || hold NETWORK
[[ $(awk '/^NoNewPrivs:/ {print $2}' /proc/self/status) == 1 ]] || hold SANDBOX
[[ $(git rev-parse HEAD) == "$3" && -z $(git status --porcelain --untracked-files=normal) ]] || hold REVISION
[[ -z $(find . -name node_modules -prune -o -name .env -print -quit) ]] || hold DOTENV
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || hold NODE
pg=/usr/lib/postgresql/16/bin
for tool in initdb postgres pg_ctl pg_dump pg_restore psql; do [[ -x $pg/$tool ]] || hold POSTGRES; done
[[ ! -e $2 && ! -L $2 ]] || hold REUSED_OUTPUT
out=$2
mkdir -m 700 -- "$out"
[[ $(df -Pk "$out" | awk 'END {print $4}') -ge 10485760 ]] || hold SPACE
tmp=$(mktemp -d "$out/private.XXXXXXXX")
export HOME=$tmp TMPDIR=$tmp TZ=UTC LANG=C.UTF-8 GIT_OPTIONAL_LOCKS=0
export PATH="$pg:$PATH" ENTERPRISE_PG_BIN="$pg"
export TSX_DISABLE_CACHE=1
checks=artifacts/api-server/bench/regression
mode=$1
start=$(date -u +%FT%TZ)
record() {
  printf '{"revision":"%s","mode":"%s","result":"%s","started":"%s","updated":"%s","node":"%s","postgres":"%s"}\n' \
    "$revision" "$mode" "$1" "$start" "$(date -u +%FT%TZ)" "$(node -v)" "$("$pg/postgres" --version | awk '{print $3}')" > "$out/status.next"
  mv "$out/status.next" "$out/status.json"
}
pids=()
clusters=()
revision=$3
cleanup() {
  local exitcode=$?
  trap - EXIT INT TERM
  if (( exitcode != 0 )); then
    for pid in "${pids[@]}"; do kill -TERM "$pid" 2>/dev/null || true; done
  fi
  for db in "${clusters[@]}"; do
    "$pg/pg_ctl" -D "$db" -m fast -w stop >> "$tmp/stop.log" 2>&1 || exitcode=1
  done
  if (( exitcode != 0 )); then record INCOMPLETE; exit "$exitcode"; fi
  record PASS
}
trap cleanup EXIT
trap 'exit 1' INT TERM
record RUNNING
init() {
  local db="$tmp/data$1" secret
  secret=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
  "$pg/initdb" -D "$db" -U auditor -A scram-sha-256 --pwfile=<(printf '%s\n' "$secret") --locale=C --encoding=UTF8 >>"$tmp/init.log" 2>&1
  "$pg/pg_ctl" -D "$db" -w -l "$tmp/pg$1.log" -o "-h 127.0.0.1 -p $1 -c unix_socket_directories= -c jit=off" start >>"$tmp/init.log" 2>&1
  clusters+=("$db")
  export ADMIN_DATABASE_URL="postgres://auditor:$secret@127.0.0.1:$1/postgres"
}
# The service's private network and dedicated account prevent sharing DB listeners.
exec 2>>"$tmp/troubleshooting.log"
args=()
seconds=0
minimum=0
if [[ $mode == month ]]; then args=(--month); seconds=2592600; minimum=2592000; fi
init 57401
access=$ADMIN_DATABASE_URL
init 57402
company=$ADMIN_DATABASE_URL
init 57403
ADMIN_DATABASE_URL=$access RECOVERY_ADMIN_URL=$company node "$checks/archive-recovery.mjs" --expanded >"$tmp/recovery.log"
grep '^PASS {"tool":"enterprise-recovery","distinctCluster":true,' "$tmp/recovery.log" | cut -c6- > "$out/recovery.json"
node "$checks/semantic-storage.mjs" >"$tmp/semantic.log"
printf '{"syntheticArchive":"PASS","semanticStorage":"PASS"}\n' > "$out/preflight.json"
node "$checks/learning-transfer.mjs" "${args[@]}" >"$out/learning.jsonl" & pids+=("$!")
ADMIN_DATABASE_URL=$company node "$checks/company-rehearsal.mjs" "${args[@]}" >"$out/company.jsonl" & pids+=("$!")
ADMIN_DATABASE_URL=$access SOAK_SECONDS=$seconds node "$checks/soak.mjs" "$out/access" >"$tmp/soak.log" & pids+=("$!")
while (( ${#pids[@]} )); do
  wait -n -p finished "${pids[@]}"
  pending=()
  for pid in "${pids[@]}"; do [[ $pid == "$finished" ]] || pending+=("$pid"); done
  pids=("${pending[@]}")
done
node scripts/verify-readiness.mjs "$out" "$mode" >"$out/outcomes.json"
node "$checks/soak-review.mjs" "$out/access" "$minimum" --require-common "$minimum" >"$out/access-review.json"
[[ $(git rev-parse HEAD) == "$revision" && -z $(git status --porcelain --untracked-files=normal) ]] || hold CHANGED
(cd "$out" && sha256sum outcomes.json recovery.json preflight.json company.jsonl learning.jsonl access-review.json access/* > SHA256SUMS && sha256sum -c SHA256SUMS)
