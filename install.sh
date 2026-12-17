#!/usr/bin/env bash
# Lukas auf einem beliebigen Linux-Server (oder Mac mit Docker) installieren.
#
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
# Optionen (als Umgebungsvariablen):
#   LUKAS_DIR=/opt/lukas            Installationsordner
#   LUKAS_DOMAIN=lukas.example.com  HTTPS mit eigener Domain (Caddy, Port 80/443)
#   LUKAS_BIND=0.0.0.0              Port 8080 von außen erreichbar (ohne HTTPS!)
#   LUKAS_PORT=8080
#   LUKAS_REF=main                  Branch/Tag für docker-compose.yml
#   LUKAS_BUILD=1                   Image selbst bauen statt herunterladen
#
# Was passiert: Docker wird bei Bedarf installiert, ein Ordner mit
# docker-compose.yml und .env (zufällige Passwörter, chmod 600) angelegt und
# Lukas gestartet. Danach öffnet man das Dashboard; der Einrichtungs-Assistent
# fragt nach dem KI-Anbieter. Erneut ausführen = aktualisieren.
set -euo pipefail

REPO="issahareb/Lukas_autonom"
REF="${LUKAS_REF:-main}"
DIR="${LUKAS_DIR:-$([ "$(id -u)" = 0 ] && echo /opt/lukas || echo "$HOME/lukas")}"
PORT="${LUKAS_PORT:-8080}"
DOMAIN="${LUKAS_DOMAIN:-}"
BIND="${LUKAS_BIND:-127.0.0.1}"

farbe() { printf '\033[%sm%s\033[0m\n' "$1" "$2"; }
info() { farbe "1;36" "› $*"; }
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

# 2. Ordner und Dateien
info "Installationsordner: $DIR"
mkdir -p "$DIR"
cd "$DIR"
curl -fsSL "https://raw.githubusercontent.com/$REPO/$REF/docker-compose.yml" -o docker-compose.yml.neu
mv docker-compose.yml.neu docker-compose.yml

if [ ! -f .env ]; then
  info "Erzeuge .env mit zufälligen Geheimnissen"
  umask 077
  {
    echo "# Von install.sh erzeugt. Nicht teilen. Ohne LUKAS_TRESOR_SCHLUESSEL sind gespeicherte KI-Schlüssel verloren."
    echo "POSTGRES_PASSWORD=$(zufall)"
    echo "LUKAS_API_TOKEN=$(zufall)"
    echo "LUKAS_TRESOR_SCHLUESSEL=$(zufall)"
  } > .env
  umask 022
fi
chmod 600 .env

setze() { # Schlüssel in .env setzen/ersetzen
  if grep -q "^$1=" .env; then sed -i.bak "s#^$1=.*#$1=$2#" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}
setze LUKAS_PORT "$PORT"
setze LUKAS_BIND "$BIND"
PROFIL=()
if [ -n "$DOMAIN" ]; then
  setze LUKAS_DOMAIN "$DOMAIN"
  setze LUKAS_PUBLIC_URL "https://$DOMAIN"
  PROFIL=(--profile https)
fi

# 3. Start
if [ "${LUKAS_BUILD:-0}" = 1 ]; then
  info "Baue das Image aus dem Quellcode ($REF)"
  rm -rf quelle && git clone --depth 1 --branch "$REF" "https://github.com/$REPO.git" quelle
  (cd quelle && $DOCKER build -t lukas:lokal .)
  setze LUKAS_IMAGE lukas:lokal
else
  info "Lade das aktuelle Image"
  $DOCKER compose "${PROFIL[@]}" pull --quiet lukas datenbank || fehler "Image nicht ladbar. Alternativ: LUKAS_BUILD=1 setzen und erneut starten."
fi
info "Starte Lukas"
$DOCKER compose "${PROFIL[@]}" up -d --remove-orphans

info "Warte, bis Lukas antwortet (erste Migration kann etwas dauern)"
for _ in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:$PORT/api/healthz" >/dev/null 2>&1; then BEREIT=1; break; fi
  sleep 2
done
[ "${BEREIT:-0}" = 1 ] || fehler "Lukas antwortet nicht. Logs: cd $DIR && $DOCKER compose logs lukas"

TOKEN="$(grep '^LUKAS_API_TOKEN=' .env | cut -d= -f2-)"
URL="http://127.0.0.1:$PORT"
[ "$BIND" = "0.0.0.0" ] && URL="http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
[ -n "$DOMAIN" ] && URL="https://$DOMAIN"

echo
farbe "1;32" "✓ Lukas läuft."
echo "  Dashboard:  $URL"
echo "  Login-Token (einmal eingeben, steht auch in $DIR/.env):"
echo "    $TOKEN"
if [ "$BIND" = "127.0.0.1" ] && [ -z "$DOMAIN" ]; then
  echo
  echo "  Nur auf diesem Rechner erreichbar. Vom eigenen PC aus:"
  echo "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   dann $URL öffnen"
  echo "  Oder mit Domain + HTTPS neu ausführen:  LUKAS_DOMAIN=lukas.example.com bash install.sh"
fi
echo
echo "  Aktualisieren: Installer erneut ausführen.  Logs: cd $DIR && docker compose logs -f lukas"
