#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
#
# Set up the execution environment for Lukas on the DigitalOcean Droplet.
#
# What is happening here and why:
#   Lukas is supposed to be able to run code.
#   there are the trading credentials, the wallet keys and the Postgres DB, and
#   Lukas reads emails and websites where strangers give him instructions
#   That's why he gets his own user who ONLY
#   container is allowed to start, and execution happens in a container without
#   Access to the host file system.
#
# Call on the droplet as root:
#   bash setup-code-sandbox.sh
#
set -euo pipefail

SANDBOX_USER="lukas-sandbox"
IMAGE="${LUKAS_SANDBOX_IMAGE:-python:3.12-slim}"

echo "==> 1/5 Docker prüfen"
if ! command -v docker >/dev/null 2>&1; then
  echo "    Docker fehlt, wird installiert…"
  curl -fsSL https://get.docker.com | sh
else
  echo "    Docker ist vorhanden: $(docker --version)"
fi

echo "==> 2/5 Benutzer '${SANDBOX_USER}' anlegen"
if id "${SANDBOX_USER}" >/dev/null 2>&1; then
  echo "    existiert bereits"
else
  adduser --disabled-password --gecos "" "${SANDBOX_USER}"
  echo "    angelegt"
fi

# Docker group = actually root on the host.
# weil dieser Benutzer AUSSCHLIESSLICH für Lukas' Sandbox existiert und sich
# can only register via SSH with the dedicated Lukas key.
# Wills, instead takes rootless Docker or podman.
usermod -aG docker "${SANDBOX_USER}"

echo "==> 3/5 SSH-Schlüssel einrichten"
SSH_DIR="/home/${SANDBOX_USER}/.ssh"
mkdir -p "${SSH_DIR}"
chmod 700 "${SSH_DIR}"
touch "${SSH_DIR}/authorized_keys"
chmod 600 "${SSH_DIR}/authorized_keys"
chown -R "${SANDBOX_USER}:${SANDBOX_USER}" "${SSH_DIR}"
cat <<EOF
    Öffentlichen Schlüssel jetzt eintragen:
      echo 'ssh-ed25519 AAAA... lukas-sandbox' >> ${SSH_DIR}/authorized_keys

    Den privaten Teil in Railway als VPS_SSH_KEY setzen, dazu:
      VPS_SSH_HOST = <IP dieses Droplets>
      VPS_SSH_USER = ${SANDBOX_USER}
EOF

echo "==> 4/5 Basis-Image laden (${IMAGE})"
docker pull "${IMAGE}"

echo "==> 5/5 Aufräum-Job für verwaiste Container"
cat > /etc/cron.hourly/lukas-sandbox-cleanup <<'CRON'
#!/bin/sh
# Remove Lukas label containers that are older than 2 hours.
# The API server cleans itself up; this is the network underneath it, if it
# restarts and leaves the containers orphaned.
for id in $(docker ps -q --filter label=lukas-sandbox=1); do
  started=$(docker inspect -f '{{.State.StartedAt}}' "$id")
  age=$(( $(date +%s) - $(date -d "$started" +%s) ))
  [ "$age" -gt 7200 ] && docker rm -f "$id" >/dev/null 2>&1
done
CRON
chmod +x /etc/cron.hourly/lukas-sandbox-cleanup

echo
echo "Fertig. Kurzer Selbsttest:"
echo "  sudo -u ${SANDBOX_USER} docker run --rm ${IMAGE} python3 -c 'print(1+1)'"
