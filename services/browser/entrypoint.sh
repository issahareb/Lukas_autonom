#!/bin/sh
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
mkdir -p /data
chown browser:browser /data
exec runuser -u browser -- node /app/server.mjs
