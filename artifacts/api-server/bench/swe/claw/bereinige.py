#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Keeps a resumed run fair and evaluable.

  bereinige.py <artifacts/run_id> offen <batch file>   -> ids that may still run
  bereinige.py <artifacts/run_id> praediktionen         -> one prediction per instance

Only infrastructure failures may be repeated: a crashed container or a
killed run ("error") and an unreachable model API ("model_error"). When
the agent itself gave up (no_tool_calls, max_turns, timeout, an empty
stop), that first attempt is the result, as on the leaderboard (pass@1).
Without this, every resume would give Lukas another attempt and gloss over
the score.

Each attempt appends a line to predictions.jsonl, and the official
evaluation rejects the whole file on a duplicate instance_id. Kept per
instance: after an agent failure the entry of that first attempt, otherwise
the latest one.
"""
import json
import sys
from pathlib import Path

INFRASTRUKTUR = {"error", "model_error"}


def harness_fehler(lauf: Path) -> dict[str, str]:
    """wiederholen.txt: "<instance_id> <ISO-Zeit>" je Zeile.

    Fuer Instanzen, die nachweislich an einem Fehler des Harness scheiterten
    (nicht an Lukas), zaehlen Fehlschlaege, die VOR dem Fix begannen, als
    Infrastruktur. Ein Fehlschlag nach dem Fix ist endgueltig.
    """
    datei = lauf / "wiederholen.txt"
    eintraege: dict[str, str] = {}
    if datei.exists():
        for zeile in datei.read_text().splitlines():
            teile = zeile.split("#")[0].split()
            if len(teile) == 2:
                eintraege[teile[0]] = teile[1]
    return eintraege


def versuche(lauf: Path) -> dict[str, list[dict]]:
    alle: dict[str, list[dict]] = {}
    datei = lauf / "state.jsonl"
    if datei.exists():
        for zeile in datei.read_text().splitlines():
            try:
                x = json.loads(zeile)
            except json.JSONDecodeError:
                continue
            if x.get("state") in ("patch_collected", "failed", "timeout", "eval_done"):
                alle.setdefault(x["instance_id"], []).append(x)
    return alle


def agent_endgueltig(eintraege: list[dict], fix: str | None = None) -> bool:
    for x in eintraege:
        if x.get("state") not in ("failed", "timeout"):
            return False  # a real patch came first
        # The orchestrator records an agent that ran out of time as its own
        # state "timeout", not as failed/agent_finish_reason=timeout.
        grund = "timeout" if x.get("state") == "timeout" else (x.get("error") or "").removeprefix("agent_finish_reason=")
        if fix and (x.get("started_at") or "") < fix:
            continue  # harness defect, documented in wiederholen.txt
        if grund not in INFRASTRUKTUR:
            return True
    return False


def main() -> None:
    lauf, befehl = Path(sys.argv[1]), sys.argv[2]
    v = versuche(lauf)
    fixe = harness_fehler(lauf)
    endgueltig = {i for i, e in v.items() if agent_endgueltig(e, fixe.get(i))}
    if befehl == "offen":
        for i in Path(sys.argv[3]).read_text().split():
            if i not in endgueltig:
                print(i)
        return
    datei = lauf / "predictions.jsonl"
    if not datei.exists():
        return
    zeilen = [json.loads(z) for z in datei.read_text().splitlines() if z.strip()]
    behalten: dict[str, dict] = {}
    for p in zeilen:
        i = p["instance_id"]
        if i in endgueltig and i in behalten:
            continue  # first attempt after an agent failure counts
        behalten[i] = p
    if len(behalten) != len(zeilen):
        datei.with_suffix(".jsonl.vorher").write_text(datei.read_text())
        datei.write_text("".join(json.dumps(p) + "\n" for p in behalten.values()))
        print(f"praediktionen: {len(zeilen)} -> {len(behalten)} (agent-final: {len(endgueltig)})", file=sys.stderr)


if __name__ == "__main__":
    main()
