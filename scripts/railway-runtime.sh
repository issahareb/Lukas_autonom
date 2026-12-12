#!/bin/sh
# Railway can apply the monorepo's root config even to Dockerfile services.
# Do not run private migrations or start private tools on an enterprise DB.
set -eu
if [ -n "${ENTERPRISE_TENANT:-}${ENTERPRISE_ISOLATED_DB:-}" ]; then
  test "${ENTERPRISE_ISOLATED_DB:-}" = true
  test -n "${ENTERPRISE_TENANT:-}"
  case "$1" in
    build) npm ci --include=dev --ignore-scripts --no-audit --no-fund
           exec node artifacts/api-server/build-enterprise.mjs ;;
    start) node services/enterprise/provision.mjs
           exec node services/enterprise/server.mjs ;;
    *) exit 2 ;;
  esac
fi
case "$1" in
  build) npm install --include=dev --no-audit --no-fund
         exec npm run build ;;
  start) exec npm run start:deploy ;;
  *) exit 2 ;;
esac
