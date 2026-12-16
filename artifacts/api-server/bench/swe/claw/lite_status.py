# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only status for the two Lite-80 runs. Writes only a small JSON to stdout."""
import json
from pathlib import Path
import sys

RUNS = {"lukas-v2-lite80-multi": 70, "lukas-v2-lite80-verified": 10}


def status(root):
    log = root / "lite.log"
    finished = False
    if log.is_file():
        with log.open("rb") as stream:
            stream.seek(max(0, log.stat().st_size - 65536))
            finished = any(line.strip() == b"LITE FERTIG" for line in stream)
    out = {"completion_marker": finished, "stop_file": (root / "lite.stopp").exists(), "runs": {}}
    for run, expected in RUNS.items():
        reports = root / "work/logs/run_evaluation" / run
        results = root / "claw-swe-bench/artifacts" / run
        ids, valid, duplicate, malformed = set(), {}, 0, 0
        for file in reports.glob("*/*/report.json"):
            iid = file.parent.name
            if iid in ids:
                duplicate += 1
                valid.pop(iid, None)
                continue
            ids.add(iid)
            try:
                result = json.loads(file.read_bytes())[iid]["resolved"]
                if type(result) is not bool:
                    raise ValueError()
                valid[iid] = result
            except (OSError, ValueError, KeyError, TypeError):
                malformed += 1
        agent = {p.parents[1].name for p in results.glob("*/lukas/result.json")}
        out["runs"][run] = dict(expected=expected, reports_dir=reports.is_dir(),
            valid_reports=len(valid), resolved=sum(valid.values()), duplicates=duplicate,
            malformed=malformed, agent_results=len(agent), matching=len(agent.intersection(valid)))
    return out


if __name__ == "__main__":
    print(json.dumps(status(Path(sys.argv[1] if len(sys.argv) > 1 else "/root/bench")), indent=2))
