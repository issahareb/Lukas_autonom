# Ubuntu assignment for L.U.K.A.S. – 30 days of synthetic checks

[Deutsch](UBUNTU-30-DAYS.de.md) · [Evaluation goals](FIT-REVIEW.md) · [Access test details](../../artifacts/api-server/bench/regression/README.md)

**For the Ubuntu operator.** Use an existing dedicated test machine only. Additional budget USD 0. Check the full Git revision supplied by the owner in a smoke run first. Start one endurance run only after preflight passes. Startup alone proves no outcome.

## Prerequisites

1. Preserve production services, product code, firewall, AppArmor and approval rules. Do not purchase infrastructure. Exclude customer data, real backups, keys, model calls, external actions and benchmarks. Report `HOLD` with a reason if the host also serves production, account setup is unauthorized or isolation is uncertain.
2. Check Ubuntu 24.04 with systemd, Bash 5.2, Node 24, npm, Git and PostgreSQL 16 with client tools under `/usr/lib/postgresql/16/bin`. Reserve at least 10 GiB free after the build, plus room for 6 GiB RAM and three CPU cores. Monitor disk space. Avoid scheduled interruptions and concurrent stress tests. Never delay security updates for the run.
3. Use a dedicated unprivileged system account `lukas-review` without login, elevated groups, sudo or credentials. On the authorized test host only, provision a fresh account and empty `/srv/lukas-review` and `/srv/lukas-review/evidence` directories owned by that account with mode 0700 as necessary. Preserve existing files. An administrator starts the isolated unit. The account needs no administrative privileges. The example assumes an administration shell able to enter those directories.
4. Obtain `REV` from the separate handover. Compare this guide and the launch files against the pinned revision. Only fetching public source and locked dependencies requires internet access. Stop on discrepancies, inadequate isolation or conflicting sessions in the test directory.

## Execution

Use a dedicated administration shell with `REV` set. All three PostgreSQL clusters listen on loopback in a private network. Database administrators have rights inside those clusters only. No access to a running deployment is required.

```bash
set -euo pipefail
umask 077
: "${REV:?Set the 40-character revision supplied by the owner}"
[[ $REV =~ ^[a-f0-9]{40}$ ]]
root=/srv/lukas-review
src=$root/source
logs=$root/evidence
bin=/usr/local/bin:/usr/bin:/bin
as_reviewer() {
  sudo -u lukas-review /usr/bin/env -i HOME="$root" PATH="$bin" TZ=UTC LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 "$@"
}
as_reviewer git clone --no-checkout https://github.com/issahareb/Lukas_autonom.git "$src"
cd "$src"
as_reviewer git checkout --detach "$REV"
test "$(as_reviewer git rev-parse HEAD)" = "$REV"
as_reviewer git status --porcelain
as_reviewer sha256sum package-lock.json scripts/ubuntu-readiness.sh scripts/verify-readiness.mjs
as_reviewer node --version
as_reviewer npm ci --ignore-scripts --no-audit --no-fund
as_reviewer npm run typecheck:libs
as_reviewer node services/enterprise/build.mjs
as_reviewer bash -c 'cd artifacts/api-server && node build.mjs'
test -z "$(as_reviewer git status --porcelain)"
run_review() {
  local mode=$1
  shift
  sudo systemd-run "$@" --unit="lukas-review-$mode-${REV:0:12}" --service-type=exec \
    --uid=lukas-review --working-directory="$src" \
    -p PrivateNetwork=yes -p PrivateTmp=yes -p NoNewPrivileges=yes \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateDevices=yes \
    -p ProtectKernelTunables=yes -p ProtectControlGroups=yes -p RestrictSUIDSGID=yes \
    -p ReadWritePaths="$logs" -p KillMode=control-group -p Restart=no \
    -p UMask=0077 -p MemoryMax=6G -p CPUQuota=300% -p TasksMax=512 \
    /usr/bin/env -i HOME="$root" PATH="$bin" TZ=UTC LANG=C.UTF-8 GIT_OPTIONAL_LOCKS=0 \
    /bin/bash scripts/ubuntu-readiness.sh "$mode" "$logs/$mode" "$REV"
}
run_review smoke --wait
as_reviewer bash -c 'cd "$1" && sha256sum -c SHA256SUMS && grep -q "\"result\":\"PASS\"" status.json' _ "$logs/smoke"
run_review month
sudo systemctl is-active "lukas-review-month-${REV:0:12}"
```

## Handover and completion

- Report revision, hashes, versions, smoke result, unit name, UTC start, estimated finish and next checkpoint immediately. Check that `month/status.json` says `RUNNING` and initial observations arrive. The unit survives shell disconnects. A host reboot interrupts evidence collection.
- Hourly checks cover 50 employees in five document access groups, suspension, stale writes and daily process restarts. Expect 721 samples including hour zero. Feedback checks cover 100 corrections with control, restart, day 7, day 30 and paused recall. Three access tracks run for 2,592,600 seconds with at least 2,592,000 seconds of common observation. Recovery uses two local test clusters.
- Check service state, disk space and the latest complete samples on days 7 and 30. Report `INCOMPLETE` after errors, gaps or interruption. If other services are threatened, stop only this unit. Never splice logs, change clocks, automatically restart or discard failures.
- After normal completion, reestablish the variables and helper above in the same source directory as needed. Do not repeat the launch block.

```bash
mode=month
as_reviewer bash -c 'cd "$1" && sha256sum -c SHA256SUMS && cat status.json recovery.json' _ "$logs/$mode"
as_reviewer node scripts/verify-readiness.mjs "$logs/$mode" month
as_reviewer node artifacts/api-server/bench/regression/soak-review.mjs "$logs/$mode/access" 2592000 --require-common 2592000
```

Require exit code 0, the exact revision, `PASS`, every checkpoint and successful independent checks before reporting completion. Checksums detect changes but cannot establish independent authorship. Return only reviewed aggregates, deviations, timings, revision and checksums. Never upload logs or databases from `private.*`. Protect originals in place. No publication or deployment.
