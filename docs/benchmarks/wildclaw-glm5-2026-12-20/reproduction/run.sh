#!/bin/sh
set -eu
[ "$#" -eq 0 ] || { echo "Offline audit only. No options accepted." >&2; exit 2; }
cd "$(dirname "$0")"
umask 077
python3 -IB - <<'PY'
import json, subprocess, sys
from pathlib import Path
observed = subprocess.check_output([sys.executable, "-IB", "../verify.py"])
if json.loads(observed) != json.loads(Path("../summary.json").read_bytes()):
    raise SystemExit("summary mismatch")
print("PASS historical score and summary")
PY
python3 -IB verify_usage.py
for check in snapshot review reconcile; do
    python3 -EBs "audit/check_$check.py"
done
