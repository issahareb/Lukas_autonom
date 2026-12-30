#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Keeps a service of the simulator asleep that has nothing to do with Lukas: it searches the sample photos and
# takes up to two of the four cores of the Mac in CI. simulator.sh starts it there. It ends with the job.
set -uo pipefail
[ -n "${CI:-}" ] || { echo "Only for a Mac in CI."; exit 1; }
# Asleep, not ended: the simulator would start it again. A restarted simulator brings a new one, hence the loop.
for _ in $(seq 1500); do
  pkill -STOP -f 'CoreSimulator/.*/mediaanalysisd' || true
  sleep 4
done
