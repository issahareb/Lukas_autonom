#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Start a disposable database when needed and clean it up even on failure.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
API="$HERE/../.."
cd "$API"

# The parent owns exactly one disposable cluster. A supplied test database
# (including the CI service) is never started or stopped by this script.
if [ -z "${BENCH_DATABASE_URL:-}" ]; then
  if [ "${BENCH_ENGINE:-postgres}" != "postgres" ]; then
    echo "Missing connection for the requested test engine" >&2
    exit 1
  fi
  exec node "$HERE/local-postgres.mjs"
fi
URL="$BENCH_DATABASE_URL"
BENCH_ENGINE="$(node "$HERE/check-database.mjs")"
export BENCH_ENGINE
echo "→ Verified the disposable test connection ($BENCH_ENGINE)"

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
npx esbuild bench/integration/memory-entry.mjs --bundle --format=esm --platform=node --external:pg --external:pino --external:undici --outfile=dist/memory-bench.mjs --log-level=error
npx esbuild src/lib/browser-operator-script.ts --bundle --format=esm --platform=node --outfile=dist/browser-script-bench.mjs --log-level=error

echo "→ Running integration checks"
# Let Playwright discover its browser unless the local image provides one.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d /opt/pw-browsers ]; then
  export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
fi
node "$HERE/runner.mjs"
