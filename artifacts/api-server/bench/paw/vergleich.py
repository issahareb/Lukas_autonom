# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Export published PawBench v1.0 results from a pinned, unmodified checkout."""
import csv
import json
from pathlib import Path
import subprocess
import sys

REV = "0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f"
RUN = "pawbench-4models-opusjudge-20260529"
AGENTS = ("hermes", "openclaw", "qwenpaw")


def compare(repo):
    def git(*args):
        return subprocess.check_output(["git", "-C", repo, *args], text=True)
    by_model = {}
    files = git("ls-tree", "-r", "--name-only", REV, "submissions").splitlines()
    for path in files:
        if not path.startswith("submissions/" + RUN + "__") or not path.endswith(".json"):
            continue
        row = json.loads(git("show", REV + ":" + path))
        model, agent = row["model"], row["harness"]
        group = by_model.setdefault(model, {})
        if (row["run"] != RUN or agent not in AGENTS or agent in group
                or row["tasks_total"] != 150 or row["tasks"] != 150 or not 0 <= row["overall"] <= 1):
            raise ValueError(path)
        group[agent] = row
    if len(by_model) != 9 or any(set(g) != set(AGENTS) for g in by_model.values()):
        raise ValueError("Incomplete matrix")
    writer = csv.writer(sys.stdout, delimiter=";")
    writer.writerow(["Modell", "Agent", "Punkte von 100", "Fehlend", "Fehler", "Alle drei vollständig"])
    for model, group in sorted(by_model.items()):
        complete = all(not (d["tasks_missing"] or d["tasks_errored"]) for d in group.values())
        for agent in AGENTS:
            d = group[agent]
            writer.writerow([model, agent, f"{100*d['overall']:.2f}".replace(".", ","),
                             d["tasks_missing"], d["tasks_errored"], "ja" if complete else "nein"])


if __name__ == "__main__":
    compare(Path(sys.argv[1]))
