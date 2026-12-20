#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Install Personal with Bash on Linux, macOS or Windows via WSL 2.
# Review the script and run it from a private terminal with Docker Compose v2.
# On macOS or Windows start Docker Desktop first. Enable WSL integration on Windows.
#
# LUKAS_INSTALL_LANG=en or de overrides the system language.
# LUKAS_DIR=/opt/lukas sets the target directory.
# LUKAS_DOMAIN=lukas.example.com enables Caddy HTTPS on ports 80 and 443.
# LUKAS_BIND=0.0.0.0 exposes unencrypted HTTP. Keep the loopback default.
# LUKAS_PORT=8080 sets the local port.
# LUKAS_REF=main selects a branch, tag or commit.
# LUKAS_BUILD=1 builds from source instead of downloading an image.
# LUKAS_ZURUECK=1 restores the previous version and database backup.
# LUKAS_OHNE_SICHERUNG=1 skips the backup before an update.
#
# Pin Compose and the image to the same commit, then store the image digest.
# Existing installations retain five backup sets in ./sicherungen.
# Keep custom settings in lukas.env. Save the login token on the first run.
set -euo pipefail

REPO="issahareb/Lukas_autonom"
IMAGE_REPO="ghcr.io/issahareb/lukas_autonom"
REF="${LUKAS_REF:-main}"
DIR="${LUKAS_DIR:-$([ "$(id -u)" = 0 ] && echo /opt/lukas || echo "$HOME/lukas")}"
PORT="${LUKAS_PORT:-8080}"
DOMAIN="${LUKAS_DOMAIN:-}"
BIND="${LUKAS_BIND:-127.0.0.1}"
BACKUPS_TO_KEEP=5

print_color() { printf '\033[%sm%s\033[0m\n' "$1" "$2"; }
case "${LUKAS_INSTALL_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}}" in
  de|de[_-]*|de.*|DE|DE[_-]*|DE.*) install_lang=de ;;
  *) install_lang=en ;;
esac
message() {
  if [ "$install_lang" = de ]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi
}
info() { print_color "1;36" "› $(message "$@")"; }
warn() { print_color "1;33" "! $(message "$@")" >&2; }
fail() { print_color "1;31" "✗ $(message "$@")" >&2; exit 1; }
success() { print_color "1;32" "$(message "$@")"; }

random_token() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-43
  else head -c 64 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-43; fi
}

SUDO=""
if [ "$(id -u)" != 0 ]; then command -v sudo >/dev/null 2>&1 && SUDO="sudo"; fi

# 1. Docker
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT)
    fail "Run this installer in a WSL 2 Linux shell with Docker integration. See https://docs.docker.com/desktop/features/wsl/" \
           "Bitte die Linux-Shell von WSL 2 mit Docker-Integration nutzen. Siehe https://docs.docker.com/desktop/features/wsl/" ;;
esac
if ! command -v docker >/dev/null 2>&1; then
  case "$(uname -s)" in
    Linux)
      if [ -n "${WSL_DISTRO_NAME:-}${WSL_INTEROP:-}" ] || grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
        fail "Start Docker Desktop and enable WSL integration for this distribution. See https://docs.docker.com/desktop/features/wsl/" \
               "Starte Docker Desktop und aktiviere die WSL-Integration für diese Distribution. Siehe https://docs.docker.com/desktop/features/wsl/"
      fi
      info "Docker is missing. Installing it from get.docker.com." "Docker fehlt – wird über get.docker.com installiert"
      curl -fsSL https://get.docker.com | $SUDO sh \
        || fail "Docker installation failed. Install Docker Engine and try again." "Docker-Installation fehlgeschlagen. Docker Engine installieren und erneut versuchen."
      ;;
    Darwin) fail "Install and start Docker Desktop (https://docs.docker.com/desktop/mac/) and try again." "Bitte Docker Desktop installieren (https://docs.docker.com/desktop/mac/) und erneut starten." ;;
    *) fail "Unsupported system $(uname -s). On Windows, use a WSL 2 Linux shell with Docker integration." "Nicht unterstütztes System: $(uname -s). Unter Windows die Linux-Shell in WSL 2 mit Docker-Integration verwenden." ;;
  esac
fi
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER info >/dev/null 2>&1 || fail "Docker is not running or access was denied. Start Docker and check that 'docker info' works." "Docker läuft nicht (oder keine Rechte). Docker starten und erneut versuchen."
$DOCKER compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing. Install the docker-compose-plugin package and check 'docker compose version'." "Docker Compose v2 fehlt (Paket docker-compose-plugin)."

info "Installation directory: $DIR" "Installationsordner: $DIR"
mkdir -p "$DIR"
cd "$DIR"

read_setting() { grep "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- || true; }
write_setting() { # Write or replace a key in .env
  if grep -q "^$1=" .env; then sed -i.bak "s#^$1=.*#$1=$2#" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}

[ -n "$DOMAIN" ] || DOMAIN="$(read_setting LUKAS_DOMAIN)"
# Bash 3.2 on macOS treats an empty array as unset under nounset.
compose() {
  if [ -n "$DOMAIN" ]; then set -- --profile https "$@"; fi
  $DOCKER compose "$@"
}

is_running() { [ -f docker-compose.yml ] && [ -n "$(compose ps -q datenbank 2>/dev/null)" ]; }

# Backup: database (pg_dump) and data folder (volume of lukas data).
backup() {
  local label="$1" target
  mkdir -p sicherungen
  chmod 700 sicherungen
  target="sicherungen/$(date +%Y%m%d-%H%M%S)-${label}"
  info "Backing up the database and data files to $target.*" "Sichere Datenbank und Datenordner nach $target.*"
  compose exec -T datenbank pg_dump -U lukas -d lukas --clean --if-exists | gzip > "$target.sql.gz.teil" \
    || fail "Database backup failed. Update aborted." "Datenbank-Sicherung fehlgeschlagen – Update abgebrochen."
  mv "$target.sql.gz.teil" "$target.sql.gz"
  if [ -n "$(compose ps -q lukas 2>/dev/null)" ]; then
    compose exec -T lukas tar czf - -C /daten . > "$target.daten.tar.gz" 2>/dev/null \
      || { rm -f "$target.daten.tar.gz"; warn "The data directory was not backed up. The container did not respond." "Datenordner nicht gesichert (Container antwortet nicht)."; }
  fi
  chmod 600 "$target".* 2>/dev/null || true
  # Retain the most recent backups.
  ls -1t sicherungen/*.sql.gz 2>/dev/null | tail -n +$((BACKUPS_TO_KEEP + 1)) | while read -r old; do
    rm -f "$old" "${old%.sql.gz}.daten.tar.gz"
  done
}

wait_for_health() {
  info "Waiting for Lukas. The first database migration may take a while." "Warte, bis Lukas antwortet (erste Migration kann etwas dauern)"
  for ((attempt=0; attempt<90; attempt++)); do
    if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  fail "Lukas is not responding. Check the logs with: cd $DIR && $DOCKER compose logs lukas" "Lukas antwortet nicht. Logs: cd $DIR && $DOCKER compose logs lukas"
}

# Back to the version before the last update.
if [ "${LUKAS_ZURUECK:-0}" = 1 ]; then
  [ -f .env ] || fail "No installation found in $DIR." "Keine Installation in $DIR gefunden."
  PREVIOUS="$(read_setting LUKAS_IMAGE_VORHER)"
  [ -n "$PREVIOUS" ] || fail "No previous version is recorded. An update is required before rollback." "Keine vorherige Version vermerkt (es gab noch kein Update)."
  BACKUP="$(ls -1t sicherungen/*-update.sql.gz 2>/dev/null | head -1 || true)"
  [ -n "$BACKUP" ] || fail "No backup was found for the last update. A rollback could leave the database incompatible." "Keine Sicherung vom letzten Update gefunden – Rückweg ohne Datenbankstand wäre riskant."
  if [ -f docker-compose.yml.vorher ]; then cp docker-compose.yml.vorher docker-compose.yml; fi
  backup "vor-zurueck"
  info "Restoring the database from $BACKUP" "Stelle Datenbank aus $BACKUP wieder her"
  compose stop lukas
  gunzip -c "$BACKUP" | compose exec -T datenbank psql -q -U lukas -d lukas -v ON_ERROR_STOP=1 >/dev/null \
    || fail "Restore failed. The backup from before this attempt is in ./sicherungen." "Wiederherstellung fehlgeschlagen. Die Sicherung vor diesem Versuch liegt in ./sicherungen."
  write_setting LUKAS_IMAGE "$PREVIOUS"
  write_setting LUKAS_IMAGE_VORHER ""
  compose up -d --remove-orphans || fail "Docker Compose could not start Lukas. Check 'docker compose logs lukas' in $DIR." "Docker Compose konnte Lukas nicht starten. In $DIR 'docker compose logs lukas' prüfen."
  wait_for_health
  success "✓ Restored $PREVIOUS." "✓ Zurück auf $PREVIOUS."
  exit 0
fi

# 2. Pin the requested revision
info "Resolving Git revision '$REF'" "Bestimme den Stand von '$REF'"
COMMIT="$(curl -fsSL -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$REF" 2>/dev/null || true)"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || fail "Could not resolve '$REF'. Check the Git ref and your connection to GitHub." "Stand '$REF' nicht gefunden (GitHub nicht erreichbar oder Name falsch)."
SHORT_SHA="${COMMIT:0:7}"
info "Installing commit $SHORT_SHA" "Installiere Commit $SHORT_SHA"

FIRST_INSTALL=0
[ -f .env ] || FIRST_INSTALL=1
OLD_IMAGE="$(read_setting LUKAS_IMAGE)"

# Check availability and signature before touching the installed configuration.
if [ "${LUKAS_BUILD:-0}" = 1 ]; then
  info "Building the image from source ($SHORT_SHA)" "Baue das Image aus dem Quellcode ($SHORT_SHA)"
  (
    src="$(mktemp -d)"
    trap 'rm -rf "$src"' EXIT
    git clone --quiet "https://github.com/$REPO.git" "$src"
    cd "$src"
    git checkout --quiet "$COMMIT"
    $DOCKER build --build-arg "SOURCE_COMMIT=$COMMIT" -t "lukas:$SHORT_SHA" .
  )
  NEW_IMAGE="lukas:$SHORT_SHA"
else
  TARGET="$IMAGE_REPO:sha-$SHORT_SHA"
  info "Pulling image $TARGET" "Lade das Image $TARGET"
  $DOCKER pull --quiet "$TARGET" >/dev/null \
    || fail "Could not pull the image for $SHORT_SHA. Try again after the build finishes or set LUKAS_BUILD=1." "Image für $SHORT_SHA nicht ladbar (noch nicht gebaut?). Später erneut versuchen oder LUKAS_BUILD=1 setzen."
  DIGEST="$($DOCKER image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$TARGET" | grep "^$IMAGE_REPO@sha256:" | head -1 || true)"
  [ -n "$DIGEST" ] || fail "Could not read the image digest." "Prüfsumme des Images nicht lesbar."
  if command -v cosign >/dev/null 2>&1; then
    info "Verifying image signature" "Prüfe die Signatur des Images"
    cosign verify "$DIGEST" \
      --certificate-identity-regexp "^https://github.com/$REPO/\.github/workflows/docker\.yml@" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com >/dev/null 2>&1 \
      || fail "Signature verification failed for $REPO. Installation stopped." "Signatur passt nicht zu $REPO – Installation abgebrochen."
  else
    warn "cosign is unavailable. Signature verification skipped. Pinned digest: ${DIGEST#*@}." "cosign nicht installiert – Signatur nicht geprüft (Prüfsumme ist festgehalten: ${DIGEST#*@})."
  fi
  NEW_IMAGE="$DIGEST"
fi

[ -f docker-compose.yml ] && cp docker-compose.yml docker-compose.yml.vorher
curl -fsSL "https://raw.githubusercontent.com/$REPO/$COMMIT/docker-compose.yml" -o docker-compose.yml.neu \
  || fail "Unable to download docker-compose.yml. Check your connection to GitHub." "docker-compose.yml konnte nicht geladen werden. Verbindung zu GitHub prüfen."
mv docker-compose.yml.neu docker-compose.yml

if [ "$FIRST_INSTALL" = 1 ]; then
  info "Creating .env with random secrets" "Erzeuge .env mit zufälligen Geheimnissen"
  umask 077
  {
    message "# Generated by install.sh. Keep this file private. Losing LUKAS_TRESOR_SCHLUESSEL makes stored model keys unreadable." "# Von install.sh erzeugt. Nicht teilen. Ohne LUKAS_TRESOR_SCHLUESSEL sind gespeicherte KI-Schlüssel verloren."
    message "# Use lukas.env for custom settings. This file is managed by the installer." "# Eigene Einstellungen in lukas.env eintragen – diese Datei verwaltet der Installer."
    echo "POSTGRES_PASSWORD=$(random_token)"
    echo "LUKAS_API_TOKEN=$(random_token)"
    echo "LUKAS_TRESOR_SCHLUESSEL=$(random_token)"
  } > .env
  umask 022
fi
chmod 600 .env
[ -f lukas.env ] || { touch lukas.env; chmod 600 lukas.env; }

write_setting LUKAS_PORT "$PORT"
write_setting LUKAS_BIND "$BIND"
if [ -n "$DOMAIN" ]; then
  write_setting LUKAS_DOMAIN "$DOMAIN"
  write_setting LUKAS_PUBLIC_URL "https://$DOMAIN"
fi

# Backup before the update
if [ "$FIRST_INSTALL" = 0 ] && is_running && [ "${LUKAS_OHNE_SICHERUNG:-0}" != 1 ]; then
  backup "update"
fi

# 4. Pin the verified image
if [ -n "$OLD_IMAGE" ] && [ "$OLD_IMAGE" != "$NEW_IMAGE" ]; then write_setting LUKAS_IMAGE_VORHER "$OLD_IMAGE"; fi
write_setting LUKAS_IMAGE "$NEW_IMAGE"
write_setting LUKAS_VERSION "$SHORT_SHA"
compose pull --quiet datenbank >/dev/null 2>&1 || true

# 5. Start
info "Starting Lukas" "Starte Lukas"
compose up -d --remove-orphans || fail "Docker Compose could not start Lukas. Check 'docker compose logs lukas' in $DIR." "Docker Compose konnte Lukas nicht starten. In $DIR 'docker compose logs lukas' prüfen."
wait_for_health

URL="http://127.0.0.1:$PORT"
[ "$BIND" = "0.0.0.0" ] && URL="http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
[ -n "$DOMAIN" ] && URL="https://$DOMAIN"

echo
success "✓ Lukas is running (version $SHORT_SHA)." "✓ Lukas läuft (Version $SHORT_SHA)."
echo "  Dashboard:  $URL"
if [ "$FIRST_INSTALL" = 1 ]; then
  message "  Login token (shown once, also stored in $DIR/.env):" "  Login-Token (wird nur jetzt angezeigt, steht auch in $DIR/.env):"
  echo "    $(read_setting LUKAS_API_TOKEN)"
else
  message "  Login token unchanged (stored in $DIR/.env)." "  Login-Token unverändert (steht in $DIR/.env)."
  [ -n "$(read_setting LUKAS_IMAGE_VORHER)" ] && message "  To restore the previous version, run LUKAS_ZURUECK=1 bash install.sh" "  Zurück zur vorherigen Version:  LUKAS_ZURUECK=1 bash install.sh"
fi
if [ "$BIND" = "127.0.0.1" ] && [ -z "$DOMAIN" ]; then
  echo
  message "  Local access only. From your computer, use" "  Nur auf diesem Rechner erreichbar. Vom eigenen PC aus:"
  message "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   then open $URL" "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   dann $URL öffnen"
  message "  Or run with a domain and HTTPS using LUKAS_DOMAIN=lukas.example.com bash install.sh" "  Oder mit Domain + HTTPS neu ausführen:  LUKAS_DOMAIN=lukas.example.com bash install.sh"
fi
echo
message "  Run the installer again to update. To view logs, run cd $DIR && docker compose logs -f lukas" "  Aktualisieren: Installer erneut ausführen (sichert vorher).  Logs: cd $DIR && docker compose logs -f lukas"
