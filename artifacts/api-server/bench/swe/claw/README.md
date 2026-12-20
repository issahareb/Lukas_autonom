# L.U.K.A.S. for Claw-SWE-Bench

[Check published results offline](../../../../../docs/benchmarks/README.md) ·
[Fixed-effort run](../../../../../docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md) ·
[Record an independent evaluation](../../../../../docs/benchmarks/REVIEW-RECORD.md)

Use the [TokenRhythm reference implementation](https://github.com/TokenRhythm/claw-swe-bench/tree/931b74f86bc3e087167672ddb63f85295025c251).
Preparing the commands needs no model key. Step 4 includes an **optional paid command**
inside a shell function. Only call that function with an approved budget.

The [historical run](ergebnisse/lukas-v3-350-1.md) was one adaptive pass.
It went from 278/350 (79.4%) to 289/350 (82.6%) after 16 credit-related
retries. The original task patches, transcripts and evaluation reports were
lost. This guide prepares a new fixed-effort comparison. It cannot reconstruct
the lost files or reproduce that historical agent version automatically.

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
It leaves the prompts and patch collection unchanged.

## 3. Check registration and preserve the setup

```bash
PYTHONPATH="$CLAW_BENCH" "$CLAW_PYTHON" -B "$CLAW_ADAPTER/upstream/test_lukas_adapter.py"
python3 -B "$CLAW_ADAPTER/test_auswertung.py"
python3 -B "$CLAW_ADAPTER/test_evidence.py"
export RUN_ID="lukas-fixed-mini-$(date -u +%Y%m%dT%H%M%SZ)"
export TASKS="$CLAW_BENCH/config/verified_mini_50.txt"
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

The adapter tests replace the coder process. A successful test demonstrates
registration and option forwarding only. Preserve local changes separately
or start from a clean Lukas commit. Use a fresh run ID for each pass.

## 4. Define the fixed comparison

This example uses 50 Python tasks from `verified_mini_50`. Give every agent
the same task list, model, prompt, evaluation, timeout, turn cap and fixed
`xhigh` request. The model runs on the host. The agent's tools run in a
container with no network. The original leaderboard allowed access to
OpenRouter. Evaluation containers can use the network. Record this difference.

```bash
run_paid_pass() (
  set -euo pipefail
  : "${OPENROUTER_API_KEY:?Provide the key through a secret manager first}"
  export LUKAS_LOCAL_BASE_URL=https://openrouter.ai/api/v1
  export LUKAS_LOCAL_API_KEY="$OPENROUTER_API_KEY"
  export CLAW_SINGLE_PASS=1 CLAW_TIMEOUT=3600 CLAW_WORKERS=1 EVAL_WORKERS=1
  export SWE_NETWORK_WHITELIST=off LUKAS_CONTAINER_NETZ=0 NETZ_CA=off
  export DATENSATZ=verified STAPEL=5 BILDER_BEHALTEN=1
  bash "$CLAW_ADAPTER/lauf.sh" "$RUN_ID" "$TASKS" \
    --model local:deepseek/deepseek-v4.1-flash --max_turns 300 --reasoning_effort xhigh
)
```

**Calling `run_paid_pass` spends money.** Set a provider spending cap first.
The function keeps images and refuses an existing run ID. Limit disk usage
on a disposable runner by setting `BILDER_BEHALTEN=0` in the function, which
removes batch image tags. The legacy `durchlauf.sh` resumes work and may
retry. Keep it out of a single-pass comparison.

For a full replicate, run the 50 and 300 tasks under different IDs. For the
second part set `TASKS="$CLAW_BENCH/config/multilingual_300_instances.txt"`
and change the function's `DATENSATZ` to `multilingual`. Record the setup
again. Three complete fixed-effort replicates are needed to report a
three-run mean. Keep results for each pass and every interruption. A subset
cannot establish an overall rank. An adaptive pass belongs in a separate row.

## 5. Verify the files and keep a private copy off the runner

After each part, inspect the summary and package its individual files
before deleting the server. These commands do not call a model.

```bash
python3 -B "$CLAW_ADAPTER/auswertung.py" "$RUN_ID" "$TASKS"
python3 -B "$CLAW_ADAPTER/evidence.py" "$RUN_ID" "$TASKS" \
  "$CLAW_RESULTS/$RUN_ID/private.zip" --effort xhigh
(cd "$CLAW_RESULTS/$RUN_ID" && sha256sum setup.txt registration.diff private.zip > SHA256SUMS)
```

The ZIP includes an ID list, attempt log, predictions and one patch,
transcript, result and official `report.json` per task, with SHA-256 hashes.
The packer rejects duplicate attempts, missing or ambiguous reports, mismatched
patches, unfinished attempts and model switches. It checks the configured
effort against the requests recorded by the agent for each round. It cannot establish how a provider executed the request.

If a task lacks a report, keep the full artifacts and logs. Investigate the
evaluation separately and report the gap. Do not select the best retry.
The raw folders are `$CLAW_BENCH/artifacts/$RUN_ID` and
`$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID`. Copy the private results
folder and both raw folders to protected storage and verify `sha256sum -c SHA256SUMS`
on the copy. Checksums detect file changes. They cannot establish authorship.

Patches and traces can contain secrets, source and dataset material. Review
permissions, redact sensitive content, record omissions and recompute hashes
for a separate public copy before considering a release asset. Nothing here
publishes the archive or submits a score.
