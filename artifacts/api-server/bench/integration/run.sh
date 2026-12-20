#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Start a disposable database when needed and clean it up even on failure.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
API="$HERE/../.."
cd "$API"

# CI already provisions disposable PostgreSQL 16. Reuse that explicit test
# connection without assuming the runner image ships initdb/pg_ctl locally.
# Only stop a database that this script started itself.
if [ -n "${BENCH_DATABASE_URL:-}" ]; then
  echo "→ Using the supplied test database"
  URL="$BENCH_DATABASE_URL"
else
  trap '"$HERE/stop-postgres.sh" >/dev/null 2>&1 || true' EXIT
  echo "→ Starting PostgreSQL"
  URL="$("$HERE/start-postgres.sh")"
fi
export BENCH_DATABASE_URL="$URL"

# Use exactly the migration path deployed in production.
echo "→ Applying migrations through the deployment command"
DATABASE_URL="$URL" npm run db:deploy --prefix "$API/../.." >/dev/null
node scripts/check-phone-status.mjs
node scripts/check-phone-history.mjs
node scripts/check-callbacks.mjs
node scripts/check-owner-phone-chat.mjs
node scripts/check-read-enquiries.mjs
node scripts/check-website-metrics.mjs
node scripts/check-work-progress.mjs

echo "→ Building integration bundles"
npx esbuild src/lib/network-guard.ts --bundle --format=esm --platform=node --external:undici --outfile=dist/network-guard-bench.mjs --log-level=error
npx esbuild src/lib/run-lock.ts --bundle --format=esm --platform=node --external:pg --external:pino --outfile=dist/run-lock-bench.mjs --log-level=error
npx esbuild src/lib/memory-retrieval.ts --bundle --format=esm --platform=node --external:pg --external:pino --external:undici --outfile=dist/memory-bench.mjs --log-level=error
npx esbuild src/lib/browser-operator-script.ts --bundle --format=esm --platform=node --outfile=dist/browser-script-bench.mjs --log-level=error

echo "→ Running integration checks"
# Let Playwright discover its browser unless the local image provides one.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d /opt/pw-browsers ]; then
  export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
fi
node "$HERE/runner.mjs"
