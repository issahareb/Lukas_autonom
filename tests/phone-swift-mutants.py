# SPDX-License-Identifier: AGPL-3.0-only
"""Run only with the disposable loopback Cloud and fake mail fixture."""
import os, shutil, subprocess, tempfile
from pathlib import Path
from urllib.parse import urlparse
if urlparse(os.environ["LUKAS_TEST_CLOUD"]).hostname not in ("localhost","127.0.0.1","::1") or not os.environ["LUKAS_TEST_MAIL"]:
    raise SystemExit("Local Cloud fixture required")
cases = [
    ("status == .declined || status == .cancelled", "status == .declined && status == .cancelled"),
    ('"POST", "/cloud/phone-request"', '"PUT", "/cloud/phone-request"'),
    ('"DELETE", "/cloud/phone-request/', '"POST", "/cloud/phone-request/'),
    ('"verified": true', '"verified": false'),
    ('"area": area', '"area": "wrong"'),
    ('"status": "declined"', '"status": "pending"'),
    ('"/cloud/phone-review"', '"/cloud/phone-request"'),
]
with tempfile.TemporaryDirectory() as folder:
    kit=Path(folder)/"LukasKit"
    shutil.copytree("apps/ios/LukasKit",kit,ignore=shutil.ignore_patterns(".git",".build",".swiftpm"))
    file=kit/"Sources/LukasKit/LukasCloud.swift"
    original=file.read_text()
    def run():
        # Baselines and mutations need fresh per-IP windows. Never treat a rate limit as a kill.
        result=subprocess.run(["swift","test","--filter","NumberStatusTests|manualNumberApplication"],cwd=kit,capture_output=True,text=True)
        output=result.stdout+result.stderr
        print(output)
        if any(text in output.lower() for text in ["too many","zu viele","429 ","rate limit","skipped","no matching test"]):
            raise SystemExit("Invalid test fixture")
        return result.returncode
    if run(): raise SystemExit("Baseline failed")
    for before, after in cases:
        if original.count(before)!=1: raise SystemExit("Stale mutant "+before)
        file.write_text(original.replace(before,after))
        subprocess.run(["swift","build"],cwd=kit,check=True)
        if not run(): raise SystemExit("Survived "+before)
    file.write_text(original)
    if run(): raise SystemExit("Fixture must remain healthy")
