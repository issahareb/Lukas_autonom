#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# A command: Up database, schema in, build bundles, measure, clean up.
#
# Cleaning up is in a trap — breaks the run in the middle of it, stays
# otherwise a Postgres process and a data directory return.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
API="$HIER/../.."
cd "$API"

# CI already provisions disposable PostgreSQL 16. Reuse that explicit test
# connection without assuming the runner image ships initdb/pg_ctl locally.
# Only stop a database that this script started itself.
if [ -n "${BENCH_DATABASE_URL:-}" ]; then
  echo "→ Bereitgestelltes Test-Postgres verwenden"
  URL="$BENCH_DATABASE_URL"
else
  trap '"$HIER/stop-postgres.sh" >/dev/null 2>&1 || true' EXIT
  echo "→ Postgres starten"
  URL="$("$HIER/start-postgres.sh")"
fi
export BENCH_DATABASE_URL="$URL"

# Denselben Weg wie der Deploy, nicht `push`. Sonst prueft der
# Integration run a scheme that is never delivered like this – and right there
# The imperfect migration chain has been hidden.
echo "→ Schema einspielen (Deploy-Pfad)"
DATABASE_URL="$URL" npm run db:deploy --prefix "$API/../.." >/dev/null
node scripts/check-telefon-status.mjs
node scripts/check-telefon-history.mjs
node scripts/check-rueckrufe.mjs
node scripts/check-owner-phone-chat.mjs
node scripts/check-anfragen-lesen.mjs
node scripts/check-website-kennzahlen.mjs
node scripts/check-work-progress.mjs

echo "→ Bündel bauen"
npx esbuild src/lib/netzschutz.ts --bundle --format=esm --platform=node --external:undici --outfile=dist/netzschutz-bench.mjs --log-level=error
npx esbuild src/lib/lauf-sperre.ts --bundle --format=esm --platform=node --external:pg --external:pino --outfile=dist/lauf-sperre-bench.mjs --log-level=error
npx esbuild src/lib/memory-retrieval.ts --bundle --format=esm --platform=node --external:pg --external:pino --external:undici --outfile=dist/memory-bench.mjs --log-level=error
npx esbuild src/lib/browser-operator-script.ts --bundle --format=esm --platform=node --outfile=dist/browser-script-bench.mjs --log-level=error

echo "→ messen"
# Set the browser path ONLY if it exists.
#
# Hier stand fest "${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}". Das ist der
# Pfad EINER Umgebung (des Entwicklungscontainers, wo Chromium vorinstalliert
# It's not on the CI runner: it's installed there.
# `playwright install` nach ~/.cache/ms-playwright, die Voreinstellung zeigte
# but on an empty directory — Playwright found nothing and the whole
# Browser part fell around (3/12) while it was locally green.
#
# If the variable is set, it applies. If it is not and /opt/pw-browsers
# If it exists, it applies; otherwise Playwright decides for himself.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d /opt/pw-browsers ]; then
  export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
fi
node "$HIER/runner.mjs"
