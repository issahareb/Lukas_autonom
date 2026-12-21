# Preparing a single Claw-SWE pass

Use [the five setup steps](README.md) with a clean L.U.K.A.S. checkout and an isolated,
disposable Linux runner. Keep a second private copy of the inputs, plan, reports and
hashes on persistent storage. The runner has no automatic upload or paid CI job.

## Rehearse without credits

Point `REFERENCE` at a separate, unmodified copy of the pinned upstream tree.
The installer changes its destination. The rehearsal installs only in a new private
directory. Install local Node dependencies first. The toy tasks use no official
issue text, model, Docker or official grader. The transport blocks sockets, accepts
only fixed local fixture commands, records the outgoing model and reasoning
effort and simulates pressure at each Git collection step. A separate local
checkout must fail before applying the patch and pass afterwards.

```bash
python3 -B "$CLAW_ADAPTER/rehearse.py" "$REFERENCE" "$CLAW_ROOT/toy" --split verified
python3 -B "$CLAW_ADAPTER/pilot.py" snapshot synthetic-pilot --synthetic \
  --bench "$CLAW_ROOT/toy/reference" --work "$CLAW_ROOT/toy/work" \
  --output "$CLAW_ROOT/toy/private.zip"
node --import tsx "$CLAW_ADAPTER/coder.test.mjs"
node --import tsx "$CLAW_ADAPTER/check_go.mjs"
```

Use a fresh directory and `--split multilingual` on both Python commands for
the 300-slot rehearsal. Both rehearsals exercise the same synthetic Python fix
with different expected values. The separate Go check needs Go 1.20+ and uses
a small inventory module, a deliberately wrong first edit, real `go test` and
a fresh patch replay. All answers are scripted. No success rate here estimates
coding performance. The official parser smoke test in step 3 uses two fabricated
pytest logs and the installed grader without contacting a model.

## Check the runner's login policy

A dropped SSH connection can stop a foreground process during a paid attempt.
Before using credits, test a harmless child process in a separate disposable
login. Use an operator-managed execution session with private persistent
stdout and stderr files, an exit record and automatic restarts disabled.
On Linux, `nohup` with stdin redirected from `/dev/null` and both outputs
redirected to private files can protect a single command from `SIGHUP`.
It cannot survive a supervisor killing the entire session, a machine
restart or a lost disk. Shell functions are not executable files. Confirm
the session policy on the grading host and verify a credential-free
rehearsal across an actual disconnect. Reconnect to the original job and
read its status before deciding whether recovery is necessary. A closed
terminal is never proof that a task was not dispatched.

## Read the host before staging images

On a dedicated Linux host, select the same local Docker socket for the CLI and the Python SDK. The default is `unix:///var/run/docker.sock`. For a rootless engine set `DOCKER_HOST` to its absolute `unix:///...` socket after verifying the daemon. A named remote context cannot establish local capacity. The operator must be able to read free space for the actual Docker data directory, adapter and grading volumes. Do not loosen permissions to run a check.

From the installed or pristine pinned checkout use these read-only commands. Omit `--split` to inventory both lists at once.
Use the grading environment for the full check. The `--verify-grader`
option compares its pinned harness, local Docker engine and SDK view of
every paired image with the CLI. This prints only digests and counts.
An initial inventory without that flag can find missing images before
the grader is installed. Always repeat it with the flag before preparation.

```bash
"$SWEBENCH_VENV/bin/python" -I -B "$CLAW_ADAPTER/host_check.py" --verify-grader \
  --bench "$CLAW_BENCH" --work "$SWEBENCH_WORK_DIR"
```

`HOLD` (exit 2) reports blockers. `PREPARE_ONLY` (exit 0) means the selected lists, aggregate alias counts and minimum host resources passed a local check. Neither outcome allows a paid request. The command starts no container, pulls no images and reports no unrelated image tags. The digest covers the available matching image pairs. It cannot prove the identity of a remote registry or predict peak container growth. Keep it with the private setup log.

The guard takes the smallest visible CPU allocation, process allowance and memory headroom across the host and the runner's cgroup ancestry. It checks v2 and standard v1 controllers, CPU affinity, writable volumes and free inodes. Minimums for this serial protocol are two effective CPUs, 512 free process slots under any finite cgroup limit, 4096 free inodes per relevant volume, 10 GiB of available memory and 12 GiB free disk after staging. Reclaimed cold file cache follows Linux Docker accounting. Review Docker quotas, simultaneous work and space for retained artifacts separately.

During a run capacity is checked again before each new inference and before starting the first evaluation of a nonempty patch. If space runs out after collection, preserve the original directory. Once capacity is restored, `recover` can start the first grade without repeating inference. Finish a prepared run with its original pinned protocol files. A new protocol creates a different plan.

## Stage dependencies before any paid call

Populate the two Python environments' Hugging Face caches with the same
public test split while the host has network access. The grader may also need
public requirements files from the original base revisions during preparation.
Keep release, database and unrelated service credentials off this runner.
Use a provider key only when invoking the paid function.

```bash
for py in "$CLAW_PYTHON" "$SWEBENCH_VENV/bin/python"; do
  "$py" -I -B - "$SPLIT" <<'PY'
import sys
from datasets import load_dataset
dataset = {"verified":"princeton-nlp/SWE-bench_Verified",
           "multilingual":"SWE-bench/SWE-bench_Multilingual"}[sys.argv[1]]
print(dataset, len(load_dataset(dataset, split="test")))
PY
done
```

`prepare` checks the upstream files and registration, both task selections,
the installed coder and grader, matching prompts and base revisions, test
specifications, image aliases, available space, process slots and memory.
The full selected split must fit locally plus 12 GiB free on the relevant
volumes and 10 GiB available memory. Select another runner if the images do
not fit. Keep its credentials and Docker daemon dedicated to this comparison.
The worker uses a unique container name, 300 processes, 8 GiB and no network.
The official evaluation container can use the network, unlike the agent tools.
These conditions differ from leaderboard runs with model-host network access.

Each `continue` invocation first checks the entire selected split. The same
pinned evaluator must load every frozen specification, script, image name and
set of target tests without executing a test. The adapter checks every input
record and rendered prompt before admitting a new worker. It checks the current
specification's bytes again just before dispatch. A frozen file changed after
preparation blocks the run even if it belongs to a later task.

The grading interpreter now checks the Docker API it will actually use.
During preparation and again before a batch, it pings its engine, compares
its identity with the CLI, verifies every image ID and checks for reserved
evaluation names, including stopped containers. Only digests go into the
plan. Changes to the engine, grading Python version or Docker client stack
block admission. Keep the same host and virtual environment for the run.

Before each later worker, the grader rechecks that slot. It repeats the
handshake on the client used for grading. If setup fails after an answer
was sealed, restore the original runtime and use `recover` with the same
plan. The grader creates `grading.json` only at handoff. Once that marker
exists, a missing or ambiguous result requires evidence review. Never
delete a marker or replace a first result to advance the cursor. These
checks do not start a container or prove that Docker will remain available.

After each task the runner applies the final archive checks to that slot.
An inconsistent transcript, model request, reasoning level, cost receipt or
grade stops the next dispatch. Preserve all original artifacts for review.
A missing provider price alone is recorded as unknown and prevents a complete
cost claim. Use a provider-enforced spending limit throughout.

The guard calls the pinned upstream `run_one_instance`, observes the original
Git commands, saves the raw and cleaned patch and verifies it before cleanup.
It retries only a failed collection step under resource pressure or a timed-out
read. It can restart the same isolated container after the agent has exited.
The evaluator calls the official `run_instance` with the frozen `TestSpec`,
a 1,800 second evaluation timeout and the pinned image. It retains images and
does not rebuild them. These controls do not establish external provider
availability, correctness of every upstream fixture, or independence of a run.
Do not silently edit test resources, suppress failures or replace results.

## Check the evaluator separately

Where the benchmark rules allow it, an independent operator can run
[private reference controls](controls/README.md) before approving model spend.
These exercise the grader, dependencies, fixtures and log parser outside the
agent environment. No agent or paid workflow starts automatically. Keep
control data separate from every inference and scored run.

## Which evidence survives an interruption?

New plans record the hash of the fully rendered task. The adapter receives
the issue, instance ID and base commit only. The frozen grader holds the tests.
Keep both the evidence directory and grader logs outside the agent workspace.

| Last confirmed step | Recovery behavior |
|---|---|
| A dispatch marker exists without a recorded worker exit | Stop. The worker may have spent credits. Never send the task again automatically. |
| Worker exit recorded, no patch capture | After confirming the original container is stopped, collect only from that exact container and image. |
| Capture saved, upstream prediction or metadata interrupted | Verify the successful worker and original checkpoint. Record a separate submission receipt for the exact cleaned patch. Retain the missing or unfinished fields in the manifest. |
| Submission sealed, grader not started | Perform the first evaluation, provided the image and host checks still pass. |
| Evaluation started, no complete test output | Stop and preserve the original attempt. |
| Complete output, missing report | Run the official parser on the first log and retain a recovery receipt. |
| Existing report | Compare the first verdict against the pinned parser and bind the report, test output, patch and script to one verification receipt. Subsequent resumes check those bytes. |

The archive keeps `submission.json` and `verified.json` alongside original
files. The manifest lists `recoveredSubmissions` and each task's `recovered`
fields. A recovered submission has an exact prediction, original worker,
transcript, usage and grader evidence. Any unavailable upstream bookkeeping
remains explicitly missing. Do not describe that as an uninterrupted run.
No replacement timestamps, predictions ledger entries or upstream statuses
are written. An inconsistent original stops validation. A checksum records
integrity relative to a trusted copy. Retain the original digest off-host.

### Incomplete restores

Each newly prepared run has a distinct plan digest, even for the same
split and machine. A second copy of the binding lives under
`$SWEBENCH_WORK_DIR/.frozen-$RUN_ID/.lukas-plan`. Before the agent or
official grader receives a task, the runner records a corresponding
`.lukas-claim-*` file there. These files contain digests and task IDs.
Keep this directory private. Back up the entire directory, including
hidden files. Keep the agent artifacts, grading logs and frozen directory
from the same point in time. Stop writers before copying.

A missing or mismatched copy blocks continuation before another model
request. The private status and archive report unmatched attempts as
`invalid_evidence`. A claim means that a handoff **may** have occurred.
It does not prove a provider charge. If the machine stopped between the
two writes, preserve both sides, check existing provider and grading
records and leave the attempt unresolved. Never delete or regenerate
claims to get past a hold.

This protects against one-sided restores. Rolling **both** directories
back to the same older snapshot can also roll back both copies. Keep a
separate, current off-machine history and reconcile it before resuming.
If that comparison is impossible, stop. The runner cannot guarantee
exactly-once execution across total storage loss.

If you have the latest independently retained private archive and its
separately recorded SHA-256, stop all writers and compare the restored
evidence before resuming. Use the same software version that wrote the
snapshot. This check is read-only and requires no API key.

```bash
python3 -B "$CLAW_ADAPTER/pilot.py" check-restore "$RUN_ID" \
  --bench "$CLAW_BENCH" --work "$SWEBENCH_WORK_DIR" --split "$SPLIT" \
  --plan-sha256 "$PLAN_SHA256" --archive "${OFFSITE_ZIP:?}" --digest "${OFFSITE_SHA256:?}"
```

A successful match covers the captured files and manifest. Even an
interrupted run can match. It cannot prove the snapshot is current,
verify unarchived files or reconcile provider charges. Check those
separately. For the first authorized `recover` or `continue` after a
restore, add `--restored-from "$OFFSITE_ZIP" "$OFFSITE_SHA256"` to
repeat the comparison under the run lock before dispatch. The option
is explicit because a runner cannot detect all joint rewinds on its
own. After any progress the old snapshot no longer matches. Preserve
it and make a new external copy. Never use a fresh archive of the
restored files as the independent reference.

The directory lock is shared with the historical shell scripts. Use a new
ID for a new plan. Never install a different adapter in a checkout with a
live or paused run. Finish or audit that run with its original pinned
version, then prepare a fresh checkout for this version. Old runs cannot
acquire independent receipts retroactively.

Older plans remain pinned to their original runner. Do not copy new
Python files into an existing installation or mix them with a running
job. The new protection applies to fresh plans. For older jobs preserve
the original artifacts and check for missing history manually.

## Resume without sending the task to the model

```bash
python3 -B "$CLAW_ADAPTER/pilot.py" status "$RUN_ID" --bench "$CLAW_BENCH" \
  --work "$SWEBENCH_WORK_DIR" --split "$SPLIT" --plan-sha256 "$PLAN_SHA256"
"$CLAW_PYTHON" -I -B "$CLAW_ADAPTER/fixed.py" recover "$RUN_ID" --split "$SPLIT" \
  --plan-sha256 "$PLAN_SHA256"
```

The status command returns nonzero for incomplete evidence. Run recovery in
a separate command. It ignores untouched tasks, can collect from the preserved
stopped container after a recorded worker exit, and may perform the **first**
evaluation of a sealed prediction. It can regenerate a missing report from the
exact patch, script and complete existing log using the official parser.
This operation leaves a recovery receipt and never replaces an existing report.
Check remaining Docker storage before continuing. Retain any stopped container
until its checkpoint has been validated and backed up.

A clean agent exit with a verified empty patch counts as an unsolved slot.
It has no grader report and is included in `accounted`, separately from
`graded`. An interrupted collection never qualifies. Snapshots include
the frozen grading specifications and any remaining partial logs, evaluation
scripts, applied patches and recovery receipts. Supply the original plan
digest from preparation to validate the archive against the intended run.

### When only the runner process died

A host restart can leave a stopped workspace. A killed parent process can
leave the isolated container running after the worker has already exited.
The default recovery command refuses a running container.

For this second case, preserve a snapshot and confirm the operator has
exclusive control of the dedicated worker host. If the original worker
finished cleanly and only the original idle container remains, the operator
can opt in to collection during recovery.

```bash
"$CLAW_PYTHON" -I -B "$CLAW_ADAPTER/fixed.py" recover "$RUN_ID" --split "$SPLIT" \
  --plan-sha256 "$PLAN_SHA256" --collect-idle
```

The check binds the original task, base commit, run, container ID, image,
prompt, transcript, usage and successful worker exit. Docker must confirm
the original network-isolated, unmounted workspace. Only its original
`tail -f /dev/null` process may be running. A second PID, active exec,
changed identity or unavailable process information blocks collection.
The guard checks these conditions before and after each original Git
collection command. They are point-in-time checks. Keep other operators
and processes out of the workspace.

This uses the original collector, which stages files in the disposable Git
index. It neither starts a model nor stops the live container. It records
`idle_collection: true` in the capture and manifest. Recovery can perform
the first grade. Preserve the verified archive before operator cleanup.
The option applies only to recovery of runs prepared with this protocol.

If a task or grade may still be running, a log is truncated, an artifact
is missing or a verdict conflicts, preserve all originals and
investigate. Count unscored slots in the denominator and disclose the status.
A host loss before copying the evidence, an upstream bug, a provider outage or
an unrecorded final write can still prevent a valid grade. The guard cannot
guarantee zero infrastructure failures. It does prevent a silent second agent
attempt on a recorded slot. Never use `run-pass.sh` or the legacy `run.sh` to
resume this protocol.

Retain `artifacts/$RUN_ID`, `logs/run_evaluation/$RUN_ID`,
`$SWEBENCH_WORK_DIR/.frozen-$RUN_ID`, the setup record, the original task list
and each private archive. The archive is an inventory, not a backup of Docker
layers or a signature. Store its digest separately. All three full replicates
are needed for a three-run mean. Keep first grades, technical incidents and
additional interpretations separate. A single run does not establish a rank.
