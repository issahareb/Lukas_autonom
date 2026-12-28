#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Only local, synthetic data. Run as an unprivileged user from the repo root.
set -euo pipefail
umask 077
export PATH="${ENTERPRISE_PG_BIN:-$(pg_config --bindir)}:$PATH"
bench=artifacts/api-server/bench/regression
mode=${1:-both}
case $mode in both|produce|verify) ;; *) exit 2 ;; esac
scratch=$(mktemp -d)
active=
stop_server() {
  if [[ -n "$active" ]]; then
    pg_ctl -D "$active" -m fast -w stop >/dev/null
    active=
  fi
}
cleanup() {
  stop_server || return 1
  rm -rf -- "$scratch"
}
trap cleanup EXIT
bundle=${2:-$scratch/fixture}
start_server() {
  local data="$scratch/$1" pass port
  pass=$(node -p 'require("crypto").randomBytes(24).toString("hex")')
  port=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
  printf '%s\n' "$pass" > "$scratch/pass"
  initdb -D "$data" -U postgres --no-instructions --auth=scram-sha-256 --pwfile="$scratch/pass" --locale=C --encoding=UTF8 >/dev/null
  rm "$scratch/pass"
  pg_ctl -D "$data" -l "$scratch/$1.log" -o "-h 127.0.0.1 -p $port -c unix_socket_directories= -c jit=off" -w start >/dev/null
  active=$data
  admin="postgresql://postgres:$pass@127.0.0.1:$port/postgres"
}
fixture() {
  env -i PATH="$PATH" HOME="$scratch" TMPDIR="$scratch" TZ=UTC ADMIN_DATABASE_URL="$admin" \
    LUKAS_FIXTURE_ANCHOR="${anchor:-}" LUKAS_FIXTURE_STAGE="$1" LUKAS_FIXTURE_PATH="$bundle" LUKAS_FIXTURE_DIGEST="${2:-}" \
    node "$bench/archive-recovery.mjs" --expanded
}
if [[ "$mode" != verify ]]; then
  start_server source
  fixture produce | tee "$scratch/source-result"
  stop_server
  rm -rf -- "$scratch/source"
  echo 'PASS source cluster removed'
fi
if [[ "$mode" != produce ]]; then
  expected=${3:-}
  anchor=${4:-}
  if [[ "$mode" == both ]]; then
    anchor=$(sed -n 's/^AUDIT_CHECKPOINT=//p' "$scratch/source-result")
    expected=$(sha256sum "$bundle" | cut -d' ' -f1)
  fi
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || exit 2
  [[ "$anchor" =~ ^[1-9][0-9]{0,18}:[0-9a-f]{64}$ ]] || exit 2
  start_server target
  if fixture verify "$(printf '0%.0s' {1..64})" >"$scratch/rejection" 2>&1; then
    echo 'Digest mismatch accepted' >&2
    exit 1
  fi
  grep -q 'Synthetic fixture digest mismatch' "$scratch/rejection"
  fixture verify "$expected"
fi
