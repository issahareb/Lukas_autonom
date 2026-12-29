#!/bin/sh
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
mkdir -p /data
chown browser:browser /data
if [ "${LUKAS_COMPOSE_BROWSER:-}" = 1 ]; then
  # Only this root entrypoint can write to the dedicated credential volume.
  # The API runs as node (gid 1000), with a read-only mount.
  LUKAS_BROWSER_TOKEN=$(node -e '
    const fs = require("node:fs"), path = "/run/lukas-browser/token";
    if (!fs.existsSync(path)) {
      const token = require("node:crypto").randomBytes(32).toString("hex");
      fs.writeFileSync(path,token,{flag:"wx",mode:0o400});
    }
    const token = fs.readFileSync(path,"utf8");
    if (!/^[a-f0-9]{64}$/.test(token)) process.exit(1);
    fs.chownSync(path,0,1000);
    fs.chmodSync(path,0o440);
    process.stdout.write(token);
  ')
  export LUKAS_BROWSER_TOKEN
fi
exec runuser -u browser -- node /app/server.mjs
