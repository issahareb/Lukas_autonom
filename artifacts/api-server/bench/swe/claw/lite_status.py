# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only status for the two Lite-80 runs. Writes only a small JSON to stdout."""
import json
import os
from pathlib import Path
import sys

from official_report import historical_only, verdict
from sealed_patch import read_json

RUNS = {"lukas-v2-lite80-multi": 70, "lukas-v2-lite80-verified": 10}


def status(root, bench=None, work=None):
    work = work or root / "work"
    bench = bench or root / "claw-swe-bench"
    log = root / "lite.log"
    finished = False
    if log.is_file():
        with log.open("rb") as stream:
            stream.seek(max(0, log.stat().st_size - 65536))
            finished = any(line.strip() == b"LITE FERTIG" for line in stream)
    out = {"completion_marker": finished, "stop_file": (root / "lite.stopp").exists(), "runs": {}}
    for run, expected in RUNS.items():
        reports = work / "logs/run_evaluation" / run
        results = bench / "artifacts" / run
        ids, valid, duplicate, malformed = set(), {}, 0, 0
        for file in reports.glob("*/*/report.json"):
            iid = file.parent.name
            if iid in ids:
                duplicate += 1
                valid.pop(iid, None)
                continue
            ids.add(iid)
            try:
                historical_only(bench, work, run, iid, file.parent)
                result, _, _ = verdict(read_json(file, reports), iid)
                valid[iid] = result == "resolved"
            except (OSError, ValueError, KeyError, TypeError):
                malformed += 1
        agent = {p.parents[1].name for p in results.glob("*/lukas/result.json")}
        out["runs"][run] = dict(expected=expected, reports_dir=reports.is_dir(),
            valid_reports=len(valid), resolved=sum(valid.values()), duplicates=duplicate,
            malformed=malformed, agent_results=len(agent), matching=len(agent.intersection(valid)))
    return out


if __name__ == "__main__":
    if len(sys.argv) > 1:
        result = status(Path(sys.argv[1]))
    else:
        bench = Path(os.environ["CLAW_BENCH"]) if os.getenv("CLAW_BENCH") else None
        root = Path(os.getenv("CLAW_ROOT") or (bench.parent if bench else Path.home() / "bench"))
        result = status(root, bench, Path(os.getenv("SWEBENCH_WORK_DIR") or root / "work"))
    print(json.dumps(result, indent=2))
