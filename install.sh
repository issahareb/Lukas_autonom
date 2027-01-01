#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Install Personal with Bash on Linux, macOS or Windows via WSL 2.
# Review the script and run it from a private terminal with Docker Compose 2.24+.
# On macOS or Windows start Docker Desktop first. Enable WSL integration on Windows.
#
# LUKAS_INSTALL_LANG=en or de overrides the system language.
# LUKAS_DIR=/opt/lukas sets the target directory.
# LUKAS_DOMAIN=lukas.example.com enables Caddy HTTPS on ports 80 and 443.
# LUKAS_BIND=0.0.0.0 exposes unencrypted HTTP. Keep the loopback default.
# LUKAS_PORT=8080 sets the local port.
# A stable release is required unless you explicitly select a tag, branch or commit.
# LUKAS_REF=v0.9.0 selects that tag even if its release has been withdrawn.
# LUKAS_REF=main follows development between releases.
# LUKAS_BUILD=1 builds from source instead of downloading an image.
# LUKAS_ROLLBACK=1 restores the previous version and its paired database backup.
# LUKAS_SKIP_BACKUP=1 skips the backup before an update and disables rollback.
#
# Pin Compose and the image to the same commit, then store the image digest.
# Retain the five newest complete sets plus the active pair in ./sicherungen.
# Keep custom settings in lukas.env. Save the login token on the first run.
set -euo pipefail

REPO="issahareb/Lukas_autonom"
IMAGE_REPO="ghcr.io/issahareb/lukas_autonom"
REF="${LUKAS_REF:-}"
ROLLBACK="${LUKAS_ROLLBACK:-${LUKAS_ZURUECK:-0}}"
DIR="${LUKAS_DIR:-$([ "$(id -u)" = 0 ] && echo /opt/lukas || echo "$HOME/lukas")}"
DOMAIN="${LUKAS_DOMAIN:-}"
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

# Use the install directory's generated credentials, even when a developer
# shell has a different Compose project or API key exported.
unset POSTGRES_PASSWORD LUKAS_API_TOKEN LUKAS_TRESOR_SCHLUESSEL COMPOSE_FILE COMPOSE_ENV_FILES

# 1. Docker
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT)
    fail "Run this installer in a WSL 2 Linux shell with Docker integration. See https://docs.docker.com/desktop/features/wsl/" \
           "Bitte die Linux-Shell von WSL 2 mit Docker-Integration nutzen. Siehe https://docs.docker.com/desktop/features/wsl/" ;;
esac

# A 404 also occurs after the only stable release is withdrawn. Resolve the
# default before installing Docker or creating files. Recovery uses local data.
DEFAULT_REF=0
if [ "$ROLLBACK" != 1 ] && [ -z "$REF" ]; then
  DEFAULT_REF=1
  response="$(curl -q -sSL --max-time 30 --proto '=https' -H 'Accept: application/vnd.github+json' \
    -w '\n%{http_code}' "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null)" || response=""
  case "${response##*$'\n'}" in
    200)
      # GitHub returns compact or pretty JSON. Accept only one stable vMAJOR.MINOR.PATCH.
      body="${response%$'\n'*}"
      fields="$(printf '%s' "$body" | tr ',\r\n{}' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
      REF="$(printf '%s\n' "$fields" | sed -n 's/^"tag_name":[[:space:]]*"\([^"]*\)"$/\1/p')"
      number='(0|[1-9][0-9]*)'
      stable="^v$number[.]$number[.]$number$"
      [[ "$body" =~ ^[[:space:]]*[{].*[}][[:space:]]*$ && "$REF" =~ $stable ]] &&
        [[ "$(printf '%s\n' "$fields" | grep -c '^"tag_name":')" = 1 ]] &&
        [[ "$(printf '%s\n' "$fields" | grep '^"draft":')" =~ ^'"draft":'[[:space:]]*false$ ]] &&
        [[ "$(printf '%s\n' "$fields" | grep '^"prerelease":')" =~ ^'"prerelease":'[[:space:]]*false$ ]] ||
        fail "The latest release has no verified stable version tag. Check GitHub Releases." \
             "Die neueste Version hat keinen bestätigten stabilen Versionsnamen. Prüfe GitHub Releases." ;;
    404)
      fail "No stable release is available. Wait for a release or explicitly choose development with LUKAS_REF=main." \
           "Keine stabile Version verfügbar. Warte auf eine Veröffentlichung oder wähle mit LUKAS_REF=main bewusst den Entwicklungsstand." ;;
    *) fail "Could not look up the latest release. Check your connection to GitHub or set LUKAS_REF." \
            "Die neueste Version ist nicht abrufbar. Prüfe die Verbindung zu GitHub oder setze LUKAS_REF." ;;
  esac
  unset response fields body
fi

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
umask 077
mkdir -p "$DIR"
cd "$DIR"
lock=.lukas-install.lock
mkdir "$lock" 2>/dev/null || fail "Installation locked. Check for another installer in $DIR." "Installation gesperrt. Prüfe, ob in $DIR bereits ein Installer läuft."
cleanup() {
  rm -f "$lock"/{compose,env,env.next,data,db,meta,files,config,state}
  rmdir "$lock" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

read_setting() {
  grep "^$1=" "${2:-.env}" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r' || true
}

# Stage settings without editing the live file, sourcing secrets or
# interpreting replacement characters in values.
write_setting() {
  awk -v key="$1" 'index($0, key "=") != 1 { sub(/\r$/, ""); print }' "$lock/env" > "$lock/env.next"
  printf '%s=%s\n' "$1" "$2" >> "$lock/env.next"
  mv "$lock/env.next" "$lock/env"
}

digest_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum < "$1" | cut -d' ' -f1
  else
    shasum -a 256 < "$1" | cut -d' ' -f1
  fi
}

FIRST_INSTALL=0
[ -f .env ] || FIRST_INSTALL=1
if [ "$FIRST_INSTALL" = 1 ] && { [ -e docker-compose.yml ] || [ -L .env ]; }; then
  fail "Existing Compose file or broken .env. Recover the original credentials or choose an empty LUKAS_DIR." \
       "Compose-Datei vorhanden oder .env beschädigt. Stelle die ursprünglichen Zugangsdaten wieder her oder wähle ein leeres LUKAS_DIR."
fi
if [ "$FIRST_INSTALL" = 0 ]; then
  for setting in LUKAS_API_TOKEN LUKAS_TRESOR_SCHLUESSEL POSTGRES_PASSWORD LUKAS_IMAGE LUKAS_VERSION; do
    [ "$(grep -Ec "^[[:space:]]*(export[[:space:]]+)?$setting[[:space:]]*=" .env)" = 1 ] &&
      [ -n "$(read_setting "$setting")" ] ||
      fail "Missing or ambiguous $setting. Recover the original .env." \
           "Fehlender oder mehrdeutiger Wert für $setting. Stelle die ursprüngliche .env wieder her."
  done
fi
OLD_IMAGE="$(read_setting LUKAS_IMAGE)"
OLD_VERSION="$(read_setting LUKAS_VERSION)"
if [ "$FIRST_INSTALL" = 0 ] && [ ! -f docker-compose.yml ]; then
  fail "This .env has no matching installer release. Check LUKAS_DIR or use the manual Compose instructions." \
       "Zu dieser .env fehlt die installierte Version. Prüfe LUKAS_DIR oder nutze die manuelle Compose-Anleitung."
fi
PORT="${LUKAS_PORT:-$(read_setting LUKAS_PORT)}"
PORT="${PORT:-8080}"
BIND="${LUKAS_BIND:-$(read_setting LUKAS_BIND)}"
BIND="${BIND:-127.0.0.1}"
[ -n "$DOMAIN" ] || DOMAIN="$(read_setting LUKAS_DOMAIN)"
[[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$PORT" -le 65535 ] ||
  fail "Use a port between 1 and 65535." "Wähle einen Port zwischen 1 und 65535."
valid_address() {
  local octet
  [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  for octet in ${1//./ }; do
    [[ "$octet" = 0 || "$octet" != 0* ]] && [ "$octet" -le 255 ] || return 1
  done
}
valid_address "$BIND" || fail "LUKAS_BIND must be an IPv4 address." "LUKAS_BIND muss eine IPv4-Adresse sein."
if [ -n "$DOMAIN" ]; then
  [[ "$DOMAIN" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ && "$DOMAIN" != *..* ]] ||
    fail "Use a hostname for LUKAS_DOMAIN, without https:// or a path." "Gib LUKAS_DOMAIN ohne https:// und ohne Pfad an."
fi
CHECK_HOST="$BIND"
if [ "$BIND" = "0.0.0.0" ]; then CHECK_HOST=127.0.0.1; fi
if [ "$BIND" != 127.0.0.1 ]; then
  warn "HTTP is exposed on $BIND. Use a private network or restrict access." "HTTP ist über $BIND erreichbar. Nutze ein privates Netz oder beschränke den Zugriff."
fi
# Do not let inherited values override the pinned image or mix an old
# running configuration with the staged port, domain or bind address.
unset LUKAS_IMAGE LUKAS_PORT LUKAS_BIND LUKAS_DOMAIN LUKAS_PUBLIC_URL
compose() {
  if [ -n "$DOMAIN" ]; then set -- --profile https "$@"; fi
  $DOCKER compose "$@"
}

validate_compose() {
  # Explicitly keep relative paths and the Compose project in the install directory.
  if [ -n "$DOMAIN" ]; then set -- --profile https; fi
  $DOCKER compose --project-directory "$PWD" --env-file "$lock/env" -f "$lock/compose" "$@" config -q ||
    fail "Compose configuration rejected. Use Compose 2.24 or newer. Existing files are unchanged." "Compose-Konfiguration abgelehnt. Nutze Compose 2.24 oder neuer. Die bisherigen Dateien bleiben erhalten."
}

archive_files() {
  local running
  running="$(compose ps -q lukas)" || return 1
  if [ -n "$running" ]; then
    compose exec -T lukas tar czf - -C /daten .
  else
    # A failed startup must still allow a safety copy. Mount the service
    # volume with only tar as the entry point, without pulling or booting Lukas.
    compose run --rm --no-deps -T --pull never --entrypoint tar lukas czf - -C /daten .
  fi
}

# Record one complete set before selecting it for a downgrade. Never
# infer a relationship from filenames, timestamps or the most recent dump.
backup() {
  local label="$1" destination="$2" base id
  mkdir -p sicherungen
  chmod 700 sicherungen
  id="$(date +%Y%m%d-%H%M%S)-$$-$label"
  base="sicherungen/$id"
  [ ! -e "$base.sql.gz" ] || fail "Backup already exists." "Sicherung ist bereits vorhanden."
  info "Backing up the database and data files to $base.*" "Sichere Datenbank und Datenordner nach $base.*"
  compose exec -T datenbank pg_dump -U lukas -d lukas --clean --if-exists | gzip > "$lock/db" &&
    gzip -dc "$lock/db" | tail -n 12 | grep -q '^-- PostgreSQL database dump complete' ||
    fail "Database backup incomplete. Stopped before changing the installation." "Datenbanksicherung unvollständig. Installation unverändert."
  archive_files > "$lock/files" &&
    tar tzf "$lock/files" >/dev/null ||
    fail "Data backup incomplete. Stopped before changing the installation." "Dateisicherung unvollständig. Installation unverändert."
  cp docker-compose.yml "$lock/config"
  local sql_sha files_sha compose_sha
  sql_sha="$(digest_file "$lock/db")"
  files_sha="$(digest_file "$lock/files")"
  compose_sha="$(digest_file "$lock/config")"
  {
    printf 'image=%s\nversion=%s\nreplaced_by=%s\n' "$OLD_IMAGE" "$OLD_VERSION" "$destination"
    printf 'sql=%s\nfiles=%s\ncompose=%s\n' "$sql_sha" "$files_sha" "$compose_sha"
  } > "$lock/meta"
  BACKUP_SHA="$(digest_file "$lock/meta")"
  chmod 600 "$lock"/{db,files,config,meta}
  mv "$lock/files" "$base.daten.tar.gz"
  mv "$lock/config" "$base.compose.yml"
  mv "$lock/db" "$base.sql.gz"
  mv "$lock/meta" "$base.meta"
  BACKUP_ID="$id"
}

trim_backups() {
  # Only retire complete installer-created sets. Keep the active rollback pair.
  local kept=0 old base
  [ -d sicherungen ] || return 0
  ls -1t sicherungen/*.meta 2>/dev/null | while read -r old; do
    [[ "$old" =~ ^sicherungen/[0-9]{8}-[0-9]{6}-[0-9]+-(update|vor-zurueck)\.meta$ ]] || continue
    base=${old%.meta}
    [ -f "$base.sql.gz" ] && [ -f "$base.daten.tar.gz" ] && [ -f "$base.compose.yml" ] || continue
    kept=$((kept + 1))
    if [ "$kept" -gt "$BACKUPS_TO_KEEP" ] && [ "$base" != "sicherungen/$(read_setting LUKAS_RESTORE_ID)" ]; then
      rm -f "$old" "$base.sql.gz" "$base.daten.tar.gz" "$base.compose.yml"
    fi
  done || true
}

clear_restore() {
  write_setting LUKAS_IMAGE_VORHER ""
  write_setting LUKAS_RESTORE_ID ""
  write_setting LUKAS_RESTORE_SHA256 ""
}

wait_for_health() {
  info "Waiting for Lukas. The first database migration may take a while." "Warte, bis Lukas antwortet (erste Migration kann etwas dauern)"
  for ((attempt=0; attempt<90; attempt++)); do
    if curl -fsS --max-time 3 "http://$CHECK_HOST:$PORT/api/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  fail "Lukas is not responding. Check the logs with: cd $DIR && $DOCKER compose logs lukas" "Lukas antwortet nicht. Logs: cd $DIR && $DOCKER compose logs lukas"
}

# Restore into an empty database. Even an old dump with --clean cannot
# remove objects first created by a newer release. A downgrade must also
# never make a completed action replayable or reverse an emergency stop.
control_sql() {
  compose exec -T datenbank psql -X -qAt -U lukas -d postgres -v ON_ERROR_STOP=1 "$@"
}

check_state() {
  # Only stable, ordered digests leave PostgreSQL. Read identical histories
  # under one snapshot, including optional spend tables when present.
  compose exec -T datenbank psql -X -qAt -U lukas -d "$1" -v ON_ERROR_STOP=1 <<'SQL' > "$lock/state" || return 1
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL timezone = 'UTC';
DO $check$
BEGIN
  IF EXISTS (SELECT FROM public.lukas_aktionen WHERE coalesce(status,'') NOT IN ('erfolgreich','fehlgeschlagen','geklaert'))
    OR EXISTS (SELECT FROM public.lukas_approvals WHERE coalesce(status,'') NOT IN ('used','denied','expired'))
    OR EXISTS (SELECT FROM public.lukas_versand WHERE erledigt IS NOT TRUE)
    OR EXISTS (SELECT FROM public.lukas_action_attempts WHERE coalesce(outcome,'') NOT IN ('applied','absent') OR lease_until>now())
    OR EXISTS (SELECT FROM public.lukas_verbrauch_auftraege WHERE status='laeuft' OR beendet_at IS NULL)
    OR to_regclass('public.enterprise_actions') IS NOT NULL
    OR to_regclass('public.enterprise_recovery_hold') IS NOT NULL THEN
    RAISE EXCEPTION 'Reconcile outstanding work or verify installation type first';
  END IF;
  IF to_regclass('public.lukas_delegation_holds') IS NOT NULL THEN
    IF EXISTS (SELECT FROM public.lukas_delegation_holds) THEN
      RAISE EXCEPTION 'Outstanding spending holds';
    END IF;
  END IF;
END $check$;
SELECT format('SELECT %L; SELECT encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex'') FROM public.%I t ORDER BY 1', relname, relname)
FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')
AND (relname IN ('lukas_aktionen','lukas_approvals','lukas_versand','lukas_notstopp',
  'lukas_actions','lukas_zugaenge','lukas_ki_zugaenge','lukas_mcp_servers','lukas_source_marks',
  'lukas_delegation_holds','lukas_kanal_antworten','lukas_verbrauch_auftraege','lukas_verbrauch_aufrufe',
  'lukas_tageskosten','lukas_telefon_anrufe','lukas_sms','lukas_rueckrufe','lukas_dauerauftraege')
  OR starts_with(relname, 'lukas_spend_') OR starts_with(relname, 'lukas_action_'))
ORDER BY relname
\gexec
COMMIT;
SQL
  [ -s "$lock/state" ] && grep -qx lukas_notstopp "$lock/state" && digest_file "$lock/state"
}

switch_database() {
  local stamp target archive restored current oid
  stamp="$(date +%Y%m%d_%H%M%S)_$$"
  target="lukas_restore_$stamp"
  archive="lukas_archive_$stamp"
  info "Checking the backup in a separate database." "Prüfe die Sicherung in einer separaten Datenbank."
  control_sql -c "CREATE DATABASE $target TEMPLATE template0" ||
    fail "Could not create an isolated restore database." "Separate Datenbank konnte nicht erstellt werden."
  oid="$(control_sql -c "SELECT oid FROM pg_database WHERE datname='$target'")"
  [[ "$oid" =~ ^[1-9][0-9]*$ ]] || fail "Could not identify $target." "Datenbank $target nicht erkannt."
  # Only release the scratch database created by this invocation. Never
  # remove the live database, a pre-existing database or the archived copy.
  hold_restore() {
    control_sql <<SQL || warn "Inspect leftover database $target." "Prüfe die verbliebene Datenbank $target."
SELECT format('DROP DATABASE %I',datname) FROM pg_database WHERE datname='$target' AND oid=$oid
\gexec
SQL
    fail "Restore stopped. Check open jobs, actions, spending and credentials before manual recovery." \
         "Wiederherstellung angehalten. Prüfe vor dem manuellen Eingriff offene Aufträge, Aktionen, Ausgaben und Zugänge."
  }
  gzip -dc "$BASE.sql.gz" | compose exec -T datenbank psql -X -q -U lukas -d "$target" -v ON_ERROR_STOP=1 --single-transaction -f - >/dev/null ||
    hold_restore
  restored="$(check_state "$target")" && current="$(check_state lukas)" && [ "$current" = "$restored" ] || hold_restore

  # Stop writers, repeat the check and exchange names in one transaction
  # from a third database. Other live connections prevent the rename.
  compose stop lukas || hold_restore
  current="$(check_state lukas)" && [ "$current" = "$restored" ] || hold_restore
  control_sql --single-transaction -c "ALTER DATABASE lukas RENAME TO $archive;
    ALTER DATABASE $archive WITH ALLOW_CONNECTIONS false;
    ALTER DATABASE $target RENAME TO lukas;" || hold_restore
  info "Archived the newer database as $archive with connections disabled." \
       "Neuere Datenbank als $archive gesichert. Verbindungen sind gesperrt."
}

# Restore only the exact, verified set selected by the last update.
if [ "$ROLLBACK" = 1 ]; then
  [ -f .env ] || fail "No installation found in $DIR." "Keine Installation in $DIR gefunden."
  PREVIOUS="$(read_setting LUKAS_IMAGE_VORHER)"
  ID="$(read_setting LUKAS_RESTORE_ID)"
  PIN="$(read_setting LUKAS_RESTORE_SHA256)"
  mismatch() {
    fail "No verified backup matches this release. Review older backups offline." \
         "Keine geprüfte Sicherung passt zu dieser Version. Prüfe ältere Sicherungen offline."
  }
  [[ -n "$PREVIOUS" && "$ID" =~ ^[0-9]{8}-[0-9]{6}-[0-9]+-update$ && "$PIN" =~ ^[0-9a-f]{64}$ ]] || mismatch
  BASE="sicherungen/$ID"
  META="$BASE.meta"
  [ -f "$META" ] && [ "$(digest_file "$META")" = "$PIN" ] || mismatch
  [ "$(read_setting image "$META")" = "$PREVIOUS" ] && [ "$(read_setting replaced_by "$META")" = "$OLD_IMAGE" ] || mismatch
  PREVIOUS_VERSION="$(read_setting version "$META")"
  [[ "$PREVIOUS_VERSION" =~ ^[a-f0-9]{7,40}$ ]] || mismatch
  verify_part() {
    local expected
    expected="$(read_setting "$1" "$META")"
    [[ "$expected" =~ ^[0-9a-f]{64}$ ]] && [ -f "$BASE.$2" ] &&
      [ "$(digest_file "$BASE.$2")" = "$expected" ] || mismatch
  }
  verify_part sql sql.gz
  verify_part files daten.tar.gz
  verify_part compose compose.yml
  gzip -t "$BASE.sql.gz" && tar tzf "$BASE.daten.tar.gz" >/dev/null || mismatch
  $DOCKER image inspect "$PREVIOUS" >/dev/null 2>&1 ||
    fail "The previous image must be available locally before rollback." "Lade zuerst das vorherige Image auf diesen Rechner."
  cp "$BASE.compose.yml" "$lock/compose"
  cp .env "$lock/env"
  write_setting LUKAS_IMAGE "$PREVIOUS"
  write_setting LUKAS_VERSION "$PREVIOUS_VERSION"
  clear_restore
  validate_compose
  backup "vor-zurueck" "$PREVIOUS"
  switch_database
  mv "$lock/compose" docker-compose.yml
  mv "$lock/env" .env
  compose up -d || fail "Docker Compose could not start Lukas. Check the logs in $DIR." "Docker Compose konnte Lukas nicht starten. Prüfe die Logs in $DIR."
  wait_for_health
  trim_backups
  success "Restored $PREVIOUS. Data files remain unchanged." "Version $PREVIOUS wiederhergestellt. Die Datendateien bleiben unverändert."
  exit 0
fi

# 2. Pin the requested revision.
info "Resolving Git revision '$REF'" "Bestimme den Stand von '$REF'"
# A full commit needs no question. Without an account GitHub answers only 60 of them an hour for a whole network.
if [[ "$REF" =~ ^[0-9a-f]{40}$ ]]; then COMMIT="$REF"; else
  COMMIT="$(curl -q -fsSL --max-time 30 --proto '=https' -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$REF" 2>/dev/null)" || COMMIT=""
fi
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || fail "Could not resolve '$REF'. Check the Git ref and your connection to GitHub." "Stand '$REF' nicht gefunden (GitHub nicht erreichbar oder Name falsch)."
SHORT_SHA="${COMMIT:0:7}"
info "Installing commit $SHORT_SHA" "Installiere Commit $SHORT_SHA"

# An installation that followed main can be newer than the release. Its database cannot go back.
if [ "$FIRST_INSTALL" = 0 ] && [ "$DEFAULT_REF" = 1 ] && [ "$OLD_VERSION" != "$SHORT_SHA" ]; then
  order="$(curl -q -fsSL --max-time 30 --proto '=https' -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/compare/$OLD_VERSION...$COMMIT?per_page=1" 2>/dev/null |
    tr ',' '\n' | sed -n 's/^.*"status": *"\(ahead\|identical\|behind\|diverged\)".*$/\1/p')" || order=""
  case "$order" in
    ahead|identical) ;;
    *) fail "The installed version $OLD_VERSION is not older than $REF. Nothing was changed. Use LUKAS_REF=main to keep following development or wait for the next release." \
            "Die installierte Version $OLD_VERSION ist nicht älter als $REF. Es wurde nichts geändert. Mit LUKAS_REF=main folgst du weiter der Entwicklung, oder du wartest auf die nächste Version." ;;
  esac
fi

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
  [[ "$DIGEST" = "$IMAGE_REPO@sha256:"* && "${DIGEST#*@sha256:}" =~ ^[0-9a-f]{64}$ ]] || fail "Could not read the image digest." "Prüfsumme des Images nicht lesbar."
  REVISION="$($DOCKER image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$DIGEST")" &&
    [ "$REVISION" = "$COMMIT" ] ||
    fail "The image revision does not match the requested commit." "Das Image gehört nicht zum gewählten Commit."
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

curl -fsSL "https://raw.githubusercontent.com/$REPO/$COMMIT/docker-compose.yml" -o "$lock/compose" ||
  fail "Unable to download docker-compose.yml. Check your connection to GitHub." "Docker-Compose-Datei nicht geladen. Prüfe die Verbindung zu GitHub."

# The installer directory is not a checkout. Pin the browser source in
# the saved Compose file itself so rollback restores the right revision.
if grep -q '^      context: ./services/browser$' "$lock/compose"; then
  browser_source="https://github.com/$REPO.git#$COMMIT:services/browser"
  awk -v url="$browser_source" -v tag="lukas-browser:$COMMIT" '
    $0 == "      context: ./services/browser" {
      print "      context: " url
      print "    image: " tag
      print "    pull_policy: never"
      next
    }
    {print}
  ' "$lock/compose" > "$lock/env.next"
  mv "$lock/env.next" "$lock/compose"
  $DOCKER build -t "lukas-browser:$COMMIT" "$browser_source" ||
    fail "Browser build failed. Existing installation unchanged." "Browser-Build fehlgeschlagen. Installation unverändert."
fi

if [ "$FIRST_INSTALL" = 1 ]; then
  info "Creating .env with random secrets" "Erzeuge .env mit zufälligen Geheimnissen"
  {
    message "# Generated by install.sh. Keep this file private. Losing LUKAS_TRESOR_SCHLUESSEL makes stored model keys unreadable." \
            "# Von install.sh erzeugt. Datei geheim halten. Ohne LUKAS_TRESOR_SCHLUESSEL sind gespeicherte Modellschlüssel unlesbar."
    message "# Use lukas.env for custom settings." "# Eigene Einstellungen gehören in lukas.env."
    for secret in POSTGRES_PASSWORD LUKAS_API_TOKEN LUKAS_TRESOR_SCHLUESSEL; do
      value="$(random_token)" && [[ "$value" =~ ^[A-Za-z0-9_-]{32,64}$ ]] || fail "Could not generate credentials." "Zugangsdaten konnten nicht erzeugt werden."
      printf '%s=%s\n' "$secret" "$value"
    done
    unset value
  } > "$lock/env"
else
  cp .env "$lock/env"
  chmod 600 "$lock/env"
fi
write_setting LUKAS_PORT "$PORT"
write_setting LUKAS_BIND "$BIND"
if [ -n "$DOMAIN" ]; then
  write_setting LUKAS_DOMAIN "$DOMAIN"
  write_setting LUKAS_PUBLIC_URL "https://$DOMAIN"
fi
write_setting LUKAS_IMAGE "$NEW_IMAGE"
write_setting LUKAS_VERSION "$SHORT_SHA"
validate_compose

# Preserve the original pairing on a no-op reinstall. An intentionally
# skipped backup can never authorize a restore from a different release.
if [ "$FIRST_INSTALL" = 0 ] && [ "$OLD_IMAGE" != "$NEW_IMAGE" ]; then
  clear_restore
  if [ "${LUKAS_SKIP_BACKUP:-${LUKAS_OHNE_SICHERUNG:-0}}" = 1 ]; then
    warn "Skipping backup. Automatic rollback is unavailable for this update." "Sicherung übersprungen. Für dieses Update ist keine automatische Wiederherstellung möglich."
  else
    running="$(compose ps -q datenbank)" && [ -n "$running" ] ||
      fail "Start the existing database before updating. Unable to verify a live backup source." \
           "Starte vor dem Update die bisherige Datenbank. Die Sicherungsquelle ist nicht bestätigt."
    backup "update" "$NEW_IMAGE"
    write_setting LUKAS_IMAGE_VORHER "$OLD_IMAGE"
    write_setting LUKAS_RESTORE_ID "$BACKUP_ID"
    write_setting LUKAS_RESTORE_SHA256 "$BACKUP_SHA"
  fi
fi

# All release, Compose and backup checks have passed.
mv "$lock/compose" docker-compose.yml
mv "$lock/env" .env
if [ ! -e lukas.env ] && [ ! -L lukas.env ]; then
  (
    set -C
    if [ "$FIRST_INSTALL" = 1 ]; then
      printf '%s\n' LUKAS_DIRECT_SSH_COMMANDS=false LUKAS_TELEFON_STRENG=true LUKAS_SENSITIVE_PROFILE=none > lukas.env
    else
      : > lukas.env
    fi
  )
fi
compose pull --quiet datenbank >/dev/null 2>&1 || true

# 5. Start
info "Starting Lukas" "Starte Lukas"
compose up -d || fail "Docker Compose could not start Lukas. Check 'docker compose logs lukas' in $DIR." "Docker Compose konnte Lukas nicht starten. In $DIR 'docker compose logs lukas' prüfen."
wait_for_health

trim_backups
URL="http://$CHECK_HOST:$PORT"
[ -n "$DOMAIN" ] && URL="https://$DOMAIN"

echo
success "✓ Lukas is running (version $SHORT_SHA)." "✓ Lukas läuft (Version $SHORT_SHA)."
echo "  Dashboard:  $URL"
if [ "$FIRST_INSTALL" = 1 ]; then
  message "  Login token (shown once, also stored in $DIR/.env):" "  Login-Token (wird nur jetzt angezeigt, steht auch in $DIR/.env):"
  echo "    $(read_setting LUKAS_API_TOKEN)"
else
  message "  Login token unchanged (stored in $DIR/.env)." "  Login-Token unverändert (steht in $DIR/.env)."
  [ -n "$(read_setting LUKAS_RESTORE_ID)" ] && message "  To restore the previous version, run LUKAS_ROLLBACK=1 bash install.sh" "  Zurück zur vorherigen Version:  LUKAS_ZURUECK=1 bash install.sh"
fi
if [ "$BIND" = "127.0.0.1" ] && [ -z "$DOMAIN" ]; then
  echo
  message "  Local access only. From your computer, use" "  Nur auf diesem Rechner erreichbar. Vom eigenen PC aus:"
  message "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   then open $URL" "    ssh -L $PORT:127.0.0.1:$PORT $(whoami)@<server>   dann $URL öffnen"
  message "  Or run with a domain and HTTPS using LUKAS_DOMAIN=lukas.example.com bash install.sh" "  Oder mit Domain + HTTPS neu ausführen:  LUKAS_DOMAIN=lukas.example.com bash install.sh"
fi
echo
message "  Run the installer again to update. To view logs, run cd $DIR && docker compose logs -f lukas" "  Aktualisieren: Installer erneut ausführen (sichert vorher).  Logs: cd $DIR && docker compose logs -f lukas"
