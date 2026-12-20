#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Lukas auf einem beliebigen Linux-Server (oder Mac mit Docker) installieren.
#
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
# LUKAS_INSTALL_LANG=en or de overrides the system locale.
# Optionen (als Umgebungsvariablen):
#   LUKAS_DIR=/opt/lukas            Installationsordner
#   LUKAS_DOMAIN=lukas.example.com  HTTPS mit eigener Domain (Caddy, Port 80/443)
#   LUKAS_BIND=0.0.0.0              Port 8080 von außen erreichbar (ohne HTTPS!)
#   LUKAS_PORT=8080
#   LUKAS_REF=main                  Branch, Tag oder Commit, der installiert wird
#   LUKAS_BUILD=1                   Image selbst bauen statt herunterladen
#   LUKAS_ZURUECK=1                 auf die Version vor dem letzten Update zurück
#                                   (inklusive Datenbank aus der Sicherung)
#   LUKAS_OHNE_SICHERUNG=1          vor dem Update keine Sicherung anlegen
#
# Was passiert:
#   1. Docker wird bei Bedarf installiert.
#   2. Der Stand LUKAS_REF wird auf einen festen Commit aufgelöst. Compose-Datei
#      und Image kommen genau von diesem Commit (Image-Tag sha-<commit>), das
#      Image wird danach über seine Prüfsumme (Digest) festgehalten. Ist cosign
#      installiert, wird die Signatur des Images geprüft.
#   3. Läuft schon eine Installation, werden Datenbank und Datenordner vorher
#      nach ./sicherungen gesichert (die letzten 5 bleiben).
#   4. .env mit zufälligen Geheimnissen (chmod 600) wird nur beim ersten Mal
#      angelegt; eigene Einstellungen gehören in lukas.env und bleiben erhalten.
#   5. Der Login-Token wird nur bei der Erstinstallation angezeigt.
# Erneut ausführen = aktualisieren.
set -euo pipefail

REPO="issahareb/Lukas_autonom"
IMAGE_REPO="ghcr.io/issahareb/lukas_autonom"
REF="${LUKAS_REF:-main}"
DIR="${LUKAS_DIR:-$([ "$(id -u)" = 0 ] && echo /opt/lukas || echo "$HOME/lukas")}"
PORT="${LUKAS_PORT:-8080}"
DOMAIN="${LUKAS_DOMAIN:-}"
BIND="${LUKAS_BIND:-127.0.0.1}"
SICHERUNGEN_BEHALTEN=5

farbe() { printf '\033[%sm%s\033[0m\n' "$1" "$2"; }
case "${LUKAS_INSTALL_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}}" in
  de|de[_-]*|de.*|DE|DE[_-]*|DE.*) install_lang=de ;;
  *) install_lang=en ;;
esac
message() {
  if [ "$install_lang" = de ]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi
}
info() { farbe "1;36" "› $(message "$@")"; }
warnung() { farbe "1;33" "! $(message "$@")" >&2; }
fehler() { farbe "1;31" "✗ $(message "$@")" >&2; exit 1; }
success() { farbe "1;32" "$(message "$@")"; }

zufall() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-43
  else head -c 64 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-43; fi
}

SUDO=""
if [ "$(id -u)" != 0 ]; then command -v sudo >/dev/null 2>&1 && SUDO="sudo"; fi

# 1. Docker
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT)
    fehler "Run this installer in a WSL 2 Linux shell with Docker integration. See https://docs.docker.com/desktop/features/wsl/" \
           "Bitte die Linux-Shell von WSL 2 mit Docker-Integration nutzen. Siehe https://docs.docker.com/desktop/features/wsl/" ;;
esac
if ! command -v docker >/dev/null 2>&1; then
  case "$(uname -s)" in
    Linux)
      if [ -n "${WSL_DISTRO_NAME:-}${WSL_INTEROP:-}" ] || grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
        fehler "Start Docker Desktop and enable WSL integration for this distribution. See https://docs.docker.com/desktop/features/wsl/" \
               "Starte Docker Desktop und aktiviere die WSL-Integration für diese Distribution. Siehe https://docs.docker.com/desktop/features/wsl/"
      fi
      info "Docker is missing. Installing it from get.docker.com." "Docker fehlt – wird über get.docker.com installiert"
      curl -fsSL https://get.docker.com | $SUDO sh \
        || fehler "Docker installation failed. Install Docker Engine and try again." "Docker-Installation fehlgeschlagen. Docker Engine installieren und erneut versuchen."
      ;;
    Darwin) fehler "Install and start Docker Desktop (https://docs.docker.com/desktop/mac/) and try again." "Bitte Docker Desktop installieren (https://docs.docker.com/desktop/mac/) und erneut starten." ;;
    *) fehler "Unsupported system $(uname -s). On Windows, use a WSL 2 Linux shell with Docker integration." "Nicht unterstütztes System: $(uname -s). Unter Windows die Linux-Shell in WSL 2 mit Docker-Integration verwenden." ;;
  esac
fi
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER info >/dev/null 2>&1 || fehler "Docker is not running or access was denied. Start Docker and check that 'docker info' works." "Docker läuft nicht (oder keine Rechte). Docker starten und erneut versuchen."
$DOCKER compose version >/dev/null 2>&1 || fehler "Docker Compose v2 is missing. Install the docker-compose-plugin package and check 'docker compose version'." "Docker Compose v2 fehlt (Paket docker-compose-plugin)."

info "Installation directory: $DIR" "Installationsordner: $DIR"
mkdir -p "$DIR"
cd "$DIR"

lies() { grep "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- || true; }
setze() { # Schlüssel in .env setzen/ersetzen
  if grep -q "^$1=" .env; then sed -i.bak "s#^$1=.*#$1=$2#" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}

[ -n "$DOMAIN" ] || DOMAIN="$(lies LUKAS_DOMAIN)"
# Bash 3.2 on macOS treats an empty array as unset under nounset.
compose() {
  if [ -n "$DOMAIN" ]; then set -- --profile https "$@"; fi
  $DOCKER compose "$@"
}

laeuft() { [ -f docker-compose.yml ] && [ -n "$(compose ps -q datenbank 2>/dev/null)" ]; }

# Sicherung: Datenbank (pg_dump) und Datenordner (Volume lukas-daten).
sichere() {
  local marke="$1" ziel
  mkdir -p sicherungen
  chmod 700 sicherungen
  ziel="sicherungen/$(date +%Y%m%d-%H%M%S)-${marke}"
  info "Backing up the database and data files to $ziel.*" "Sichere Datenbank und Datenordner nach $ziel.*"
  compose exec -T datenbank pg_dump -U lukas -d lukas --clean --if-exists | gzip > "$ziel.sql.gz.teil" \
    || fehler "Database backup failed. Update aborted." "Datenbank-Sicherung fehlgeschlagen – Update abgebrochen."
  mv "$ziel.sql.gz.teil" "$ziel.sql.gz"
  if [ -n "$(compose ps -q lukas 2>/dev/null)" ]; then
    compose exec -T lukas tar czf - -C /daten . > "$ziel.daten.tar.gz" 2>/dev/null \
      || { rm -f "$ziel.daten.tar.gz"; warnung "The data directory was not backed up. The container did not respond." "Datenordner nicht gesichert (Container antwortet nicht)."; }
  fi
  chmod 600 "$ziel".* 2>/dev/null || true
  # Nur die letzten Sicherungen behalten.
  ls -1t sicherungen/*.sql.gz 2>/dev/null | tail -n +$((SICHERUNGEN_BEHALTEN + 1)) | while read -r alt; do
    rm -f "$alt" "${alt%.sql.gz}.daten.tar.gz"
  done
}

warte_bereit() {
  info "Waiting for Lukas. The first database migration may take a while." "Warte, bis Lukas antwortet (erste Migration kann etwas dauern)"
  for ((attempt=0; attempt<90; attempt++)); do
    if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  fehler "Lukas is not responding. Check the logs with: cd $DIR && $DOCKER compose logs lukas" "Lukas antwortet nicht. Logs: cd $DIR && $DOCKER compose logs lukas"
}

# Zurück auf die Version vor dem letzten Update.
if [ "${LUKAS_ZURUECK:-0}" = 1 ]; then
  [ -f .env ] || fehler "No installation found in $DIR." "Keine Installation in $DIR gefunden."
  VORHER="$(lies LUKAS_IMAGE_VORHER)"
  [ -n "$VORHER" ] || fehler "No previous version is recorded. An update is required before rollback." "Keine vorherige Version vermerkt (es gab noch kein Update)."
  SICHERUNG="$(ls -1t sicherungen/*-update.sql.gz 2>/dev/null | head -1 || true)"
  [ -n "$SICHERUNG" ] || fehler "No backup was found for the last update. A rollback could leave the database incompatible." "Keine Sicherung vom letzten Update gefunden – Rückweg ohne Datenbankstand wäre riskant."
  if [ -f docker-compose.yml.vorher ]; then cp docker-compose.yml.vorher docker-compose.yml; fi
  sichere "vor-zurueck"
  info "Restoring the database from $SICHERUNG" "Stelle Datenbank aus $SICHERUNG wieder her"
  compose stop lukas
  gunzip -c "$SICHERUNG" | compose exec -T datenbank psql -q -U lukas -d lukas -v ON_ERROR_STOP=1 >/dev/null \
    || fehler "Restore failed. The backup from before this attempt is in ./sicherungen." "Wiederherstellung fehlgeschlagen. Die Sicherung vor diesem Versuch liegt in ./sicherungen."
  setze LUKAS_IMAGE "$VORHER"
  setze LUKAS_IMAGE_VORHER ""
  compose up -d --remove-orphans || fehler "Docker Compose could not start Lukas. Check 'docker compose logs lukas' in $DIR." "Docker Compose konnte Lukas nicht starten. In $DIR 'docker compose logs lukas' prüfen."
  warte_bereit
  success "✓ Restored $VORHER." "✓ Zurück auf $VORHER."
  exit 0
fi

# 2. Festen Stand bestimmen
info "Resolving Git revision '$REF'" "Bestimme den Stand von '$REF'"
COMMIT="$(curl -fsSL -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$REF" 2>/dev/null || true)"
case "$COMMIT" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
  *) fehler "Could not resolve '$REF'. Check the Git ref and your connection to GitHub." "Stand '$REF' nicht gefunden (GitHub nicht erreichbar oder Name falsch)." ;;
esac
KURZ="${COMMIT:0:7}"
info "Installing commit $KURZ" "Installiere Commit $KURZ"

ERSTINSTALLATION=0
[ -f .env ] || ERSTINSTALLATION=1
ALT_IMAGE="$(lies LUKAS_IMAGE)"

[ -f docker-compose.yml ] && cp docker-compose.yml docker-compose.yml.vorher
curl -fsSL "https://raw.githubusercontent.com/$REPO/$COMMIT/docker-compose.yml" -o docker-compose.yml.neu \
  || fehler "Unable to download docker-compose.yml. Check your connection to GitHub." "docker-compose.yml konnte nicht geladen werden. Verbindung zu GitHub prüfen."
mv docker-compose.yml.neu docker-compose.yml

if [ "$ERSTINSTALLATION" = 1 ]; then
  info "Creating .env with random secrets" "Erzeuge .env mit zufälligen Geheimnissen"
  umask 077
  {
    message "# Generated by install.sh. Keep this file private. Losing LUKAS_TRESOR_SCHLUESSEL makes stored model keys unreadable." "# Von install.sh erzeugt. Nicht teilen. Ohne LUKAS_TRESOR_SCHLUESSEL sind gespeicherte KI-Schlüssel verloren."
    message "# Use lukas.env for custom settings. This file is managed by the installer." "# Eigene Einstellungen in lukas.env eintragen – diese Datei verwaltet der Installer."
    echo "POSTGRES_PASSWORD=$(zufall)"
    echo "LUKAS_API_TOKEN=$(zufall)"
    echo "LUKAS_TRESOR_SCHLUESSEL=$(zufall)"
  } > .env
  umask 022
fi
chmod 600 .env
[ -f lukas.env ] || { touch lukas.env; chmod 600 lukas.env; }

setze LUKAS_PORT "$PORT"
setze LUKAS_BIND "$BIND"
if [ -n "$DOMAIN" ]; then
  setze LUKAS_DOMAIN "$DOMAIN"
  setze LUKAS_PUBLIC_URL "https://$DOMAIN"
fi

# 3. Sicherung vor dem Update
if [ "$ERSTINSTALLATION" = 0 ] && laeuft && [ "${LUKAS_OHNE_SICHERUNG:-0}" != 1 ]; then
  sichere "update"
fi

# 4. Image holen und festhalten
if [ "${LUKAS_BUILD:-0}" = 1 ]; then
  info "Building the image from source ($KURZ)" "Baue das Image aus dem Quellcode ($KURZ)"
  rm -rf quelle && git clone --quiet "https://github.com/$REPO.git" quelle
  (cd quelle && git checkout --quiet "$COMMIT" && $DOCKER build -t "lukas:$KURZ" .)
  NEU_IMAGE="lukas:$KURZ"
else
  ZIEL="$IMAGE_REPO:sha-$KURZ"
  info "Pulling image $ZIEL" "Lade das Image $ZIEL"
  $DOCKER pull --quiet "$ZIEL" >/dev/null \
    || fehler "Could not pull the image for $KURZ. Try again after the build finishes or set LUKAS_BUILD=1." "Image für $KURZ nicht ladbar (noch nicht gebaut?). Später erneut versuchen oder LUKAS_BUILD=1 setzen."
  DIGEST="$($DOCKER image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ZIEL" | grep "^$IMAGE_REPO@sha256:" | head -1 || true)"
  [ -n "$DIGEST" ] || fehler "Could not read the image digest." "Prüfsumme des Images nicht lesbar."
  if command -v cosign >/dev/null 2>&1; then
    info "Verifying image signature" "Prüfe die Signatur des Images"
    cosign verify "$DIGEST" \
      --certificate-identity-regexp "^https://github.com/$REPO/\.github/workflows/docker\.yml@" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com >/dev/null 2>&1 \
      || fehler "Signature verification failed for $REPO. Installation stopped." "Signatur passt nicht zu $REPO – Installation abgebrochen."
  else
    warnung "cosign is unavailable. Signature verification skipped. Pinned digest: ${DIGEST#*@}." "cosign nicht installiert – Signatur nicht geprüft (Prüfsumme ist festgehalten: ${DIGEST#*@})."
  fi
  NEU_IMAGE="$DIGEST"
fi
if [ -n "$ALT_IMAGE" ] && [ "$ALT_IMAGE" != "$NEU_IMAGE" ]; then setze LUKAS_IMAGE_VORHER "$ALT_IMAGE"; fi
setze LUKAS_IMAGE "$NEU_IMAGE"
setze LUKAS_VERSION "$KURZ"
compose pull --quiet datenbank >/dev/null 2>&1 || true

# 5. Start
info "Starting Lukas" "Starte Lukas"
compose up -d --remove-orphans || fehler "Docker Compose could not start Lukas. Check 'docker compose logs lukas' in $DIR." "Docker Compose konnte Lukas nicht starten. In $DIR 'docker compose logs lukas' prüfen."
warte_bereit

URL="http://127.0.0.1:$PORT"
[ "$BIND" = "0.0.0.0" ] && URL="http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
[ -n "$DOMAIN" ] && URL="https://$DOMAIN"

echo
success "✓ Lukas is running (version $KURZ)." "✓ Lukas läuft (Version $KURZ)."
echo "  Dashboard:  $URL"
if [ "$ERSTINSTALLATION" = 1 ]; then
  message "  Login token (shown once, also stored in $DIR/.env):" "  Login-Token (wird nur jetzt angezeigt, steht auch in $DIR/.env):"
  echo "    $(lies LUKAS_API_TOKEN)"
else
  message "  Login token unchanged (stored in $DIR/.env)." "  Login-Token unverändert (steht in $DIR/.env)."
  [ -n "$(lies LUKAS_IMAGE_VORHER)" ] && message "  To restore the previous version, run LUKAS_ZURUECK=1 bash install.sh" "  Zurück zur vorherigen Version:  LUKAS_ZURUECK=1 bash install.sh"
fi
if [ "$BIND" = "127.0.0.1" ] && [ -z "$DOMAIN" ]; then
  echo
  message "  Local access only. From your computer, use" "  Nur auf diesem Rechner erreichbar. Vom eigenen PC aus:"
  message "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   then open $URL" "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   dann $URL öffnen"
  message "  Or run with a domain and HTTPS using LUKAS_DOMAIN=lukas.example.com bash install.sh" "  Oder mit Domain + HTTPS neu ausführen:  LUKAS_DOMAIN=lukas.example.com bash install.sh"
fi
echo
message "  Run the installer again to update. To view logs, run cd $DIR && docker compose logs -f lukas" "  Aktualisieren: Installer erneut ausführen (sichert vorher).  Logs: cd $DIR && docker compose logs -f lukas"
