#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Lukas auf einem beliebigen Linux-Server (oder Mac mit Docker) installieren.
#
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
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
info() { farbe "1;36" "› $*"; }
warnung() { farbe "1;33" "! $*"; }
fehler() { farbe "1;31" "✗ $*" >&2; exit 1; }

zufall() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-43
  else head -c 64 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-43; fi
}

SUDO=""
if [ "$(id -u)" != 0 ]; then command -v sudo >/dev/null 2>&1 && SUDO="sudo"; fi

# 1. Docker
if ! command -v docker >/dev/null 2>&1; then
  case "$(uname -s)" in
    Linux)
      info "Docker fehlt – wird über get.docker.com installiert"
      curl -fsSL https://get.docker.com | $SUDO sh
      ;;
    Darwin) fehler "Bitte Docker Desktop installieren (https://docs.docker.com/desktop/mac/) und erneut starten." ;;
    *) fehler "Nicht unterstütztes System: $(uname -s). Unter Windows: Lukas-Desktop-Programm oder WSL2 nutzen." ;;
  esac
fi
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER info >/dev/null 2>&1 || fehler "Docker läuft nicht (oder keine Rechte). Docker starten und erneut versuchen."
$DOCKER compose version >/dev/null 2>&1 || fehler "Docker Compose v2 fehlt (Paket docker-compose-plugin)."

info "Installationsordner: $DIR"
mkdir -p "$DIR"
cd "$DIR"

lies() { grep "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- || true; }
setze() { # Schlüssel in .env setzen/ersetzen
  if grep -q "^$1=" .env; then sed -i.bak "s#^$1=.*#$1=$2#" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}

PROFIL=()
[ -n "$DOMAIN" ] || DOMAIN="$(lies LUKAS_DOMAIN)"
[ -n "$DOMAIN" ] && PROFIL=(--profile https)
compose() { $DOCKER compose "${PROFIL[@]}" "$@"; }

laeuft() { [ -f docker-compose.yml ] && [ -n "$(compose ps -q datenbank 2>/dev/null)" ]; }

# Sicherung: Datenbank (pg_dump) und Datenordner (Volume lukas-daten).
sichere() {
  local marke="$1" ziel
  mkdir -p sicherungen
  chmod 700 sicherungen
  ziel="sicherungen/$(date +%Y%m%d-%H%M%S)-${marke}"
  info "Sichere Datenbank und Datenordner nach $ziel.*"
  compose exec -T datenbank pg_dump -U lukas -d lukas --clean --if-exists | gzip > "$ziel.sql.gz.teil" \
    || fehler "Datenbank-Sicherung fehlgeschlagen – Update abgebrochen, nichts verändert."
  mv "$ziel.sql.gz.teil" "$ziel.sql.gz"
  if [ -n "$(compose ps -q lukas 2>/dev/null)" ]; then
    compose exec -T lukas tar czf - -C /daten . > "$ziel.daten.tar.gz" 2>/dev/null \
      || { rm -f "$ziel.daten.tar.gz"; warnung "Datenordner nicht gesichert (Container antwortet nicht)."; }
  fi
  chmod 600 "$ziel".* 2>/dev/null || true
  # Nur die letzten Sicherungen behalten.
  ls -1t sicherungen/*.sql.gz 2>/dev/null | tail -n +$((SICHERUNGEN_BEHALTEN + 1)) | while read -r alt; do
    rm -f "$alt" "${alt%.sql.gz}.daten.tar.gz"
  done
}

warte_bereit() {
  info "Warte, bis Lukas antwortet (erste Migration kann etwas dauern)"
  for _ in $(seq 1 90); do
    if curl -fsS "http://127.0.0.1:$PORT/api/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  fehler "Lukas antwortet nicht. Logs: cd $DIR && $DOCKER compose logs lukas"
}

# Zurück auf die Version vor dem letzten Update.
if [ "${LUKAS_ZURUECK:-0}" = 1 ]; then
  [ -f .env ] || fehler "Keine Installation in $DIR gefunden."
  VORHER="$(lies LUKAS_IMAGE_VORHER)"
  [ -n "$VORHER" ] || fehler "Keine vorherige Version vermerkt (es gab noch kein Update)."
  SICHERUNG="$(ls -1t sicherungen/*-update.sql.gz 2>/dev/null | head -1 || true)"
  [ -n "$SICHERUNG" ] || fehler "Keine Sicherung vom letzten Update gefunden – Rückweg ohne Datenbankstand wäre riskant."
  if [ -f docker-compose.yml.vorher ]; then cp docker-compose.yml.vorher docker-compose.yml; fi
  sichere "vor-zurueck"
  info "Stelle Datenbank aus $SICHERUNG wieder her"
  compose stop lukas
  gunzip -c "$SICHERUNG" | compose exec -T datenbank psql -q -U lukas -d lukas -v ON_ERROR_STOP=1 >/dev/null \
    || fehler "Wiederherstellung fehlgeschlagen. Die Sicherung vor diesem Versuch liegt in ./sicherungen."
  setze LUKAS_IMAGE "$VORHER"
  setze LUKAS_IMAGE_VORHER ""
  compose up -d --remove-orphans
  warte_bereit
  farbe "1;32" "✓ Zurück auf $VORHER."
  exit 0
fi

# 2. Festen Stand bestimmen
info "Bestimme den Stand von '$REF'"
COMMIT="$(curl -fsSL -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$REF" 2>/dev/null || true)"
case "$COMMIT" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
  *) fehler "Stand '$REF' nicht gefunden (GitHub nicht erreichbar oder Name falsch)." ;;
esac
KURZ="${COMMIT:0:7}"
info "Installiere Commit $KURZ"

ERSTINSTALLATION=0
[ -f .env ] || ERSTINSTALLATION=1
ALT_IMAGE="$(lies LUKAS_IMAGE)"

[ -f docker-compose.yml ] && cp docker-compose.yml docker-compose.yml.vorher
curl -fsSL "https://raw.githubusercontent.com/$REPO/$COMMIT/docker-compose.yml" -o docker-compose.yml.neu
mv docker-compose.yml.neu docker-compose.yml

if [ "$ERSTINSTALLATION" = 1 ]; then
  info "Erzeuge .env mit zufälligen Geheimnissen"
  umask 077
  {
    echo "# Von install.sh erzeugt. Nicht teilen. Ohne LUKAS_TRESOR_SCHLUESSEL sind gespeicherte KI-Schlüssel verloren."
    echo "# Eigene Einstellungen in lukas.env eintragen – diese Datei verwaltet der Installer."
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
  info "Baue das Image aus dem Quellcode ($KURZ)"
  rm -rf quelle && git clone --quiet "https://github.com/$REPO.git" quelle
  (cd quelle && git checkout --quiet "$COMMIT" && $DOCKER build -t "lukas:$KURZ" .)
  NEU_IMAGE="lukas:$KURZ"
else
  ZIEL="$IMAGE_REPO:sha-$KURZ"
  info "Lade das Image $ZIEL"
  $DOCKER pull --quiet "$ZIEL" >/dev/null \
    || fehler "Image für $KURZ nicht ladbar (noch nicht gebaut?). Später erneut versuchen oder LUKAS_BUILD=1 setzen."
  DIGEST="$($DOCKER image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ZIEL" | grep "^$IMAGE_REPO@sha256:" | head -1)"
  [ -n "$DIGEST" ] || fehler "Prüfsumme des Images nicht lesbar."
  if command -v cosign >/dev/null 2>&1; then
    info "Prüfe die Signatur des Images"
    cosign verify "$DIGEST" \
      --certificate-identity-regexp "^https://github.com/$REPO/\.github/workflows/docker\.yml@" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com >/dev/null 2>&1 \
      || fehler "Signatur passt nicht zu $REPO – Installation abgebrochen."
  else
    warnung "cosign nicht installiert – Signatur nicht geprüft (Prüfsumme ist festgehalten: ${DIGEST#*@})."
  fi
  NEU_IMAGE="$DIGEST"
fi
if [ -n "$ALT_IMAGE" ] && [ "$ALT_IMAGE" != "$NEU_IMAGE" ]; then setze LUKAS_IMAGE_VORHER "$ALT_IMAGE"; fi
setze LUKAS_IMAGE "$NEU_IMAGE"
setze LUKAS_VERSION "$KURZ"
compose pull --quiet datenbank >/dev/null 2>&1 || true

# 5. Start
info "Starte Lukas"
compose up -d --remove-orphans
warte_bereit

URL="http://127.0.0.1:$PORT"
[ "$BIND" = "0.0.0.0" ] && URL="http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
[ -n "$DOMAIN" ] && URL="https://$DOMAIN"

echo
farbe "1;32" "✓ Lukas läuft (Version $KURZ)."
echo "  Dashboard:  $URL"
if [ "$ERSTINSTALLATION" = 1 ]; then
  echo "  Login-Token (wird nur jetzt angezeigt, steht auch in $DIR/.env):"
  echo "    $(lies LUKAS_API_TOKEN)"
else
  echo "  Login-Token unverändert (steht in $DIR/.env)."
  [ -n "$(lies LUKAS_IMAGE_VORHER)" ] && echo "  Zurück zur vorherigen Version:  LUKAS_ZURUECK=1 bash install.sh"
fi
if [ "$BIND" = "127.0.0.1" ] && [ -z "$DOMAIN" ]; then
  echo
  echo "  Nur auf diesem Rechner erreichbar. Vom eigenen PC aus:"
  echo "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   dann $URL öffnen"
  echo "  Oder mit Domain + HTTPS neu ausführen:  LUKAS_DOMAIN=lukas.example.com bash install.sh"
fi
echo
echo "  Aktualisieren: Installer erneut ausführen (sichert vorher).  Logs: cd $DIR && docker compose logs -f lukas"
