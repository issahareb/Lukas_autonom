# L.U.K.A.S. for Claw-SWE-Bench

[Check published results offline](../../../../../docs/benchmarks/README.md) ·
[Fixed-effort run](../../../../../docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md) ·
[Record an independent evaluation](../../../../../docs/benchmarks/REVIEW-RECORD.md)

Use the [TokenRhythm reference implementation](https://github.com/TokenRhythm/claw-swe-bench/tree/931b74f86bc3e087167672ddb63f85295025c251).
No model key is needed for setup, recovery or the [offline rehearsal](GUARDED-RUN.md).
Only the explicit `continue` command in step 4 can spend model credits. Never
schedule it from a commit, pull request or deployment. After a restore,
[check both sets of receipts](GUARDED-RUN.md#incomplete-restores) before continuing.

The [historical run](results/lukas-v3-350-1.md) was one adaptive pass.
It went from 278/350 (79.4%) to 289/350 (82.6%) after 16 credit-related
retries. The original task patches, transcripts and evaluation reports were
lost. This guide prepares a new fixed-effort comparison. It cannot reconstruct
the lost files or reproduce that historical agent version automatically.

## Keep model access on the evaluation host

Use [the link starter](../../../../../bench/README.md) to review the runner and
task lists before provisioning a test host. It cannot run any task. Leave
the review copy unchanged. The fixed comparison below uses an upstream Git
checkout and a dedicated OpenRouter route. It deliberately refuses another
model or endpoint.

For a separate local integration, the upstream `LukasAdapter` accepts
`model="local:MODEL_NAME"` and a host-side `LUKAS_LOCAL_BASE_URL` such as
`http://127.0.0.1:11434/v1`. Run it in an isolated environment with no
provider credentials. Set `SWE_NETWORK_WHITELIST=off` and `LUKAS_CONTAINER_NETWORK=0`
**before importing the upstream runner**. This switches off its special outbound
proxy so the adapter can use `--network none`. Verify the container has no
network or host mounts and the server supports chat tool calls. The model
endpoint runs on the host. An alternative is an OpenAI-compatible loopback gateway under
the reviewer's control. Put the key in that gateway and set a provider budget
before enabling a remote model. Gateway requests may leave the machine and
incur charges. Identify such a run separately in any report.

The adapter constructs a new environment for the coder and the Docker client.
A shared OpenRouter credential is eligible only with the canonical HTTPS API.
For direct legacy integrations, an explicit local credential must be paired
with its local endpoint. The signed-in desktop, production database, unrelated
provider keys and cloud administrator credentials are unnecessary. Use a
dedicated OS account. Keep traces private even after credential filtering.

## 1. Pick a workspace and pin the upstream revision

Start in a clean L.U.K.A.S. checkout on a dedicated Linux x86-64 machine.
To compare to the 19 December 2026 fixed run, use
[the tested L.U.K.A.S. commit](https://github.com/issahareb/Lukas_autonom/tree/c2a9ed513d899c1352addc60a2becd89e8883625).
Record a different checkout as a new version.
Use Bash 4+, Git, Node.js 22.21+, npm 10+, Python 3.11 with venv and Docker.
Reserve space for datasets, logs and images (roughly 1.5 GB per task before
shared layers). The runner executes third-party code. Keep unrelated data,
credentials and production services off this machine. Use one shell throughout.

```bash
export LUKAS_REPO="$PWD"
export CLAW_ADAPTER="$LUKAS_REPO/artifacts/api-server/bench/swe/claw"
export CLAW_ROOT="${CLAW_ROOT:-$HOME/bench}"
export CLAW_BENCH="${CLAW_BENCH:-$CLAW_ROOT/claw-swe-bench}"
export SWEBENCH_WORK_DIR="${SWEBENCH_WORK_DIR:-$CLAW_ROOT/work}"
export CLAW_RESULTS="$SWEBENCH_WORK_DIR/lukas-results"
umask 077
mkdir -p "$CLAW_ROOT" "$CLAW_RESULTS"
git clone https://github.com/TokenRhythm/claw-swe-bench.git "$CLAW_BENCH"
git -C "$CLAW_BENCH" checkout --detach 931b74f86bc3e087167672ddb63f85295025c251
(cd "$CLAW_BENCH/config" && sha256sum --check <<'SUMS'
4fe0948cceaedfedc06075975e42540641cae4854a3d043507afd4b93d2f1970  verified_mini_50.txt
8fa3330706b6140895176754142f63b8564a2c99c2f58ff8c26dd43168be5320  multilingual_300_instances.txt
SUMS
)
```

Set `CLAW_ROOT` to an absolute directory before starting to relocate everything.
`CLAW_BENCH` and `SWEBENCH_WORK_DIR` can override individual paths.
Stop on any error or checksum mismatch.

## 2. Install the two Python environments and build the agent

The upstream runner reads the dataset. The official evaluator lives in a
separate environment. Version 4.1.0 accepts the harness's `--namespace` flag.

```bash
export CLAW_PYTHON="$CLAW_ROOT/runner-env/bin/python"
export SWEBENCH_VENV="$CLAW_ROOT/swe-bench-env"
python3.11 -m venv "$CLAW_ROOT/runner-env"
"$CLAW_PYTHON" -m pip install -r "$CLAW_BENCH/requirements.txt"
python3.11 -m venv "$SWEBENCH_VENV"
"$SWEBENCH_VENV/bin/python" -m pip install swebench==4.1.0
npm ci --no-audit --no-fund
bash "$CLAW_ADAPTER/install.sh" "$CLAW_BENCH"
```

The installer builds the local coder, registers `lukas` in the upstream
checkout, forwards reasoning effort and enables prebuilt evaluation images.
The guarded path uses the upstream prompt, solver workspace preparation,
patch collector, cleaner, prediction writer and single-instance grader.
All five steps below apply to this revision. The historical checkout
predates the guard and must be documented separately.

## 3. Check registration and preserve the setup

```bash
PYTHONPATH="$CLAW_BENCH" "$CLAW_PYTHON" -B "$CLAW_ADAPTER/upstream/test_lukas_adapter.py"
python3 -B "$CLAW_ADAPTER/test_scoring.py"
python3 -B "$CLAW_ADAPTER/test_cleanup.py"
python3 -B "$CLAW_ADAPTER/test_paths.py"
python3 -B "$CLAW_ADAPTER/test_evidence.py"
export RUN_ID="lukas-fixed-mini-$(date -u +%Y%m%dT%H%M%SZ)"
export TASKS="$CLAW_BENCH/config/verified_mini_50.txt"
export SPLIT=verified
"$SWEBENCH_VENV/bin/python" -I -B "$CLAW_ADAPTER/check_official_parser.py"
PYTHONPATH="$CLAW_BENCH" "$CLAW_PYTHON" -B "$CLAW_ADAPTER/upstream/test_guarded_run.py"
PYTHONPATH="$CLAW_BENCH" "$CLAW_PYTHON" -B "$CLAW_ADAPTER/upstream/test_provider_incidents.py"
mkdir "$CLAW_RESULTS/$RUN_ID"
(
  git -C "$LUKAS_REPO" rev-parse HEAD
  git -C "$LUKAS_REPO" status --porcelain
  git -C "$CLAW_BENCH" rev-parse HEAD
  node --version
  "$CLAW_PYTHON" --version
  "$SWEBENCH_VENV/bin/python" -m pip show swebench
  sha256sum "$TASKS" "$CLAW_BENCH/lukas/lukas-coder.mjs" "$CLAW_BENCH/claw_swebench/claws/lukas.py"
) > "$CLAW_RESULTS/$RUN_ID/setup.txt"
git -C "$CLAW_BENCH" diff > "$CLAW_RESULTS/$RUN_ID/registration.diff"
```

The tests use local fixtures. Use a fresh ID for each comparison. The
runner and grader must both have the selected public dataset in their
local Hugging Face caches. Stage images on the dedicated runner and record
the preflight output away from the server. Review [the operating notes](GUARDED-RUN.md)
before using production-scale storage or credits.

## 4. Prepare, then optionally start a fixed pass

```bash
bash "$CLAW_ADAPTER/images.sh" "$TASKS"
"$CLAW_PYTHON" -I -B "$CLAW_ADAPTER/fixed.py" prepare "$RUN_ID" --split "$SPLIT"
```

Preparation can download public grader prerequisites, run Docker and use
significant disk space. It makes no model calls. Retain the printed plan
digest separately. Use the same ID and digest for the entire part. Copy
the plan and frozen specifications off the disposable runner.

```bash
run_paid_pass() (
  set -euo pipefail
  : "${OPENROUTER_API_KEY:?Provide the key through a secret manager}"
  : "${PLAN_SHA256:?Use the digest printed by prepare}"
  : "${MAX_NEW:?Choose a positive bound on new tasks}"
  "$CLAW_PYTHON" -I -B "$CLAW_ADAPTER/fixed.py" continue "$RUN_ID" --split "$SPLIT" \
    --plan-sha256 "$PLAN_SHA256" --max-new "$MAX_NEW"
)
```

**Calling `run_paid_pass` spends money.** Set an enforced provider spending
cap first. The task bound is not a dollar limit. Use one worker and a
fixed model, 300 turns, 3,600 seconds and `xhigh`. Only untouched tasks
can reach the model. The same command inspects prior attempts first.
Recovery does not select a better score. Use a separate ID and repeat
the setup for `SPLIT=multilingual` with
`TASKS="$CLAW_BENCH/config/multilingual_300_instances.txt"`.

## 5. Verify the files and keep a private copy off the runner

```bash
python3 -B "$CLAW_ADAPTER/pilot.py" snapshot "$RUN_ID" --bench "$CLAW_BENCH" \
  --work "$SWEBENCH_WORK_DIR" --split "$SPLIT" --plan-sha256 "$PLAN_SHA256" --output "$CLAW_RESULTS/$RUN_ID/private.zip"
```

Verify with `pilot.py verify PRIVATE_ZIP RETAINED_SHA256`. Use a new
filename for every snapshot. A partial archive is intentionally useful,
but the command returns nonzero on missing grades, incidents or unknown
costs. The inventory includes every selected ID, even untouched tasks.
Each completed row ties the upstream patch, test log, report, transcript,
model and token receipts to one attempt. On a pause, inspect
`pilot.py status`, then follow [recovery instructions](GUARDED-RUN.md).

After stopping all writers, copy the private results folder and these
three directories to protected storage together.

- `$CLAW_BENCH/artifacts/$RUN_ID`
- `$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID` once grading has started
- `$SWEBENCH_WORK_DIR/.frozen-$RUN_ID` including hidden plan and attempt records

Run `pilot.py verify` on the archive with its separately retained digest.
Before recovery, compare the restored directories against the latest
external snapshot. See [incomplete restores](GUARDED-RUN.md#incomplete-restores).
Checksums detect file changes. They cannot establish authorship.

Patches and traces can contain secrets, source and dataset material. Review
permissions, redact sensitive content, record omissions and recompute hashes
for a separate public copy before considering a release asset. Nothing here
publishes the archive or submits a score.

### Costs and historical runs

The private manifest records known charges separately from complete provider
costs. It divides total model cost, including failed tasks, by the number of
verified passes only after the full selection is accounted for. A second
figure uses the [common token prices](../../../../../docs/benchmark-costs.md).
Missing cache data or separately metered writes leave this comparison
unavailable. Missing prices never authorize another model attempt.

For unguarded historical folders only, `scoring.py RUN LIST` reads existing
reports and writes English summaries under `$CLAW_RESULTS` or
`$SWEBENCH_WORK_DIR/lukas-results`. Use `--check-only --require-complete` to
validate without writing. Use repeated `--part RUN LIST` pairs for disjoint
splits. The older `--teil` option and serialized German fields remain readable.
An incomplete selection has no overall rate. A retry directory suppresses
the price comparison until all attempts can be reconciled.

`run.sh` now reserves fresh single-pass IDs by default. It remains a
historical tool with fewer checks than `fixed.py`. Neither shell entry point
can resume a frozen run. Replaying a historical adaptive workflow requires
an explicit `CLAW_LEGACY_RETRY=1` and `CLAW_SINGLE_PASS=0` for `run.sh`.
`run-pass.sh` selects that second flag only when legacy retry is requested.
Those modes can incur charges and cannot provide a first-pass comparison.
They retain final failures and timeouts. They only consider an empty patch
with a matching infrastructure error for a retry. A separate operator note
cannot override a result. Versioned backups preserve the original predictions.
Use dedicated Linux storage supporting exclusive locks and hard links.
