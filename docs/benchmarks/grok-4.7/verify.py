# SPDX-License-Identifier: AGPL-3.0-only
"""Recompute the published Grok 4.7 tables with Python only. No live requests."""
import csv
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
BENCH = HERE.parents[2] / "artifacts/api-server/bench/business"
INPUTS = ("portfolio.json", "portfolio-live.jsonl", "portfolio-reverse.jsonl",
          "cases.json", "r1.jsonl", "r2.jsonl", "r3.jsonl", "r4.jsonl")
TABLES = ("cases.csv", "families.csv", "failures.csv", "summary.json", "pilots.json")


def check_files():
    expected = []
    for name in sorted(INPUTS + TABLES):
        path = HERE / "data" / name
        if path.is_symlink() or not path.is_file():
            raise SystemExit(f"Missing regular file: {name}")
        expected.append(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  data/{name}")
    if expected != (HERE / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        raise SystemExit("Data checksum mismatch")


def read_table(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return json.load(stream) if path.suffix == ".json" else list(csv.reader(stream))


def main():
    check_files()
    with tempfile.TemporaryDirectory() as work:
        out = Path(work)
        for name in INPUTS:
            shutil.copyfile(HERE / "data" / name, out / name)
        for script, target in (("check-gold.py", out / "portfolio.json"),
                               ("pilots.py", out), ("analysis.py", out)):
            subprocess.run([sys.executable, "-B", "-E", "-s", "-X", "utf8",
                            str(BENCH / script), str(target)], check=True,
                           cwd=work, stdout=subprocess.DEVNULL)
        for name in TABLES:
            if read_table(out / name) != read_table(HERE / "data" / name):
                raise SystemExit(f"Recomputed table differs: {name}")
        study = read_table(out / "summary.json")
        pilots = read_table(out / "pilots.json")
        sums = study["combined"]
        ticks = sum(row["ticks"] for row in sums.values())
        if ticks + pilots["spent_micro_usd"] * 10000 != round(study["cumulative_usd"] * 1e10):
            raise SystemExit("Pilot and study charges do not reconcile")
        for arm, row in sums.items():
            print(f"{arm:9} {row['passed']}/{row['n']}  {row['calls']} calls  "
                  f"USD {row['usd']:.6f}  USD {row['cost_per_pass']:.6f}/pass")
        for arm, contrast in study["contrasts"].items():
            print(f"L.U.K.A.S. savings vs {arm}: {contrast['saving_pct']:.2f}%")
        print(f"PASS. Main study USD {ticks / 1e10:.6f}. "
              f"Including separate pilots USD {study['cumulative_usd']:.6f}.")


if __name__ == "__main__":
    main()
