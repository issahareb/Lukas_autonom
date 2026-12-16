#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs the full 350 comparable to the leaderboard (50 verified_mini + 300
# multilingual) to the end, without anyone having to restart it.
#   setsid nohup bash durchlauf.sh > durchlauf.log 2>&1 &
#
# - Waits while a lauf.sh with the same run_id is still running.
# - Calls lauf.sh again until every instance has an official report, at most
#   DURCHGAENGE times per dataset (resume: evaluated batches are skipped,
#   instances that failed on the infrastructure side get one more attempt).
# - Before each pass: keeps disk space free (build cache, leftover images).
# - At the end: overall evaluation of all 350 via auswertung.py --teil.
#
# Environment (defaults in brackets):
#   LAUF50 [lukas-ds-mini50-1]   LAUF300 [lukas-ds-ml300-1]   NAME [lukas-ds-350-1]
#   STAPEL50 [10]  STAPEL300 [6]  CLAW_WORKERS [2]  EVAL_WORKERS [=CLAW_WORKERS]  DURCHGAENGE [3]
#   MODELL [local:deepseek/deepseek-v4.1-flash]  MAX_TURNS [300]
#   MIN_FREI_GB [12]
set -uo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
CLAW_BENCH="${CLAW_BENCH:-/home/user/bench/claw-swe-bench}"
WORK="${SWEBENCH_WORK_DIR:-$CLAW_BENCH/../work}"
LAUF50="${LAUF50:-lukas-ds-mini50-1}"
LAUF300="${LAUF300:-lukas-ds-ml300-1}"
NAME="${NAME:-lukas-ds-350-1}"
MODELL="${MODELL:-local:deepseek/deepseek-v4.1-flash}"
DURCHGAENGE="${DURCHGAENGE:-3}"
export CLAW_WORKERS="${CLAW_WORKERS:-2}"
export EVAL_WORKERS="${EVAL_WORKERS:-$CLAW_WORKERS}"
export LUKAS_LOCAL_BASE_URL="${LUKAS_LOCAL_BASE_URL:-https://openrouter.ai/api/v1}"
export LUKAS_LOCAL_API_KEY="${LUKAS_LOCAL_API_KEY:-proxy-injected}"
L50="$CLAW_BENCH/config/verified_mini_50.txt"
L300="$CLAW_BENCH/config/multilingual_300_instances.txt"

zeit() { date -u +%H:%M:%S; }
offen() { # instances of the list without an official report
  local n=0 id
  while read -r id; do
    [ -n "$id" ] || continue
    compgen -G "$WORK/logs/run_evaluation/$1/*/$id/report.json" >/dev/null || n=$((n + 1))
  done < "$2"
  echo "$n"
}
warte() { while pgrep -f "lauf.sh $1 " >/dev/null; do sleep 60; done; }
platz() {
  local frei
  frei=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
  if [ "$frei" -lt "${MIN_FREI_GB:-12}" ]; then
    echo "[$(zeit)] nur ${frei} GB frei: raeume Build-Cache und uebrige Bilder auf"
    docker builder prune -af >/dev/null 2>&1 || true
    docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^sweb\.eval\.' | xargs -r docker rmi -f >/dev/null 2>&1 || true
  fi
}

lauf() { # run_id list dataset batch_size
  local id="$1" liste="$2" daten="$3" stapel="$4" d n
  for d in $(seq 1 "$DURCHGAENGE"); do
    warte "$id"
    n=$(offen "$id" "$liste")
    echo "[$(zeit)] $id: noch $n ohne Bericht (Durchgang $d/$DURCHGAENGE)"
    [ "$n" -eq 0 ] && return 0
    platz
    # Ein abgebrochener Lauf kann Arbeitscontainer hinterlassen; sie tragen
    # denselben Namen wie beim naechsten Versuch.
    docker ps -aq --filter name=lukas-swe- | xargs -r docker rm -f >/dev/null 2>&1 || true
    DATENSATZ="$daten" STAPEL="$stapel" bash "$HIER/lauf.sh" "$id" "$liste" \
      --model "$MODELL" --max_turns "${MAX_TURNS:-300}" || echo "[$(zeit)] lauf.sh endete mit Fehler, naechster Durchgang setzt fort"
  done
  echo "[$(zeit)] $id: nach $DURCHGAENGE Durchgaengen $(offen "$id" "$liste") ohne Bericht (zaehlen als nicht geloest)"
}

echo "[$(zeit)] Start: $LAUF50 (50) dann $LAUF300 (300)"
lauf "$LAUF50" "$L50" verified "${STAPEL50:-10}"
python3 "$HIER/auswertung.py" "$LAUF50" "$L50" --bench "$CLAW_BENCH" --work "$WORK" || true
lauf "$LAUF300" "$L300" multilingual "${STAPEL300:-6}"
python3 "$HIER/auswertung.py" "$NAME" --teil "$LAUF50" "$L50" --teil "$LAUF300" "$L300" --bench "$CLAW_BENCH" --work "$WORK"
echo "[$(zeit)] FERTIG: 350 durchgelaufen"
