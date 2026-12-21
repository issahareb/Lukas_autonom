# Running SWE tasks with Lukas

[English setup and evidence guide](claw/README.md)

Lukas solves real software issues: understanding repository, reproducing errors, fixing, checking. There is a separate coding run that uses Lukas' model layer (routing, prompt cache, result compaction with `lies_ergebnis`, loop detection, adaptive thinking depth), but does not need a database or a server.

```
Host                                         Task container (offline)
┌──────────────────────────────┐  docker exec ┌───────────────────────────┐
│ lukas-coder.mjs              │ ───────────► │ /testbed (Repository)     │
│  Model call (OpenAI/…)       │              │ bash, read_file, search,  │
│  Compaction, finish check    │ ◄─────────── │ str_replace, create_file  │
└──────────────────────────────┘   Output     └───────────────────────────┘
```

The container does not need Internet: the model is called from the host, the tools run via `docker exec` in the container.

## Building blocks

| File | Purpose |
|---|---|
| `src/bench/swe-coder.ts` | The coding agent (tools, system prompt, finish gate, protocol) |
| `build-coder.mjs` | Builds `dist/lukas-coder.mjs` (a node bundle, DB/Logger plunged) |
| `smoke.mjs` | End-to-end sample without real model (scripted server + real container) |
| `claw/lukas.py` | Adapter for Claw-SWE-Bench ( `--claw lukas` ) |
| `claw/install.sh` | Register the adapter in a Claw-SWE-Bench-Checkout |
| `claw/upstream/` | Package for a PR to Claw-SWE-Bench: `setup.sh` builds Lukas there from the source code, `pr.sh` enters adapter, registration and README lines, `PR.md` is the description text |
| `claw/images.sh` | Downloads SWE-bench images (standard: `mirror.gcr.io`) and tags them appropriately |
| `claw/fixed.py` | Prepare, execute and recover the fixed task set with independent attempt records |
| `claw/run.sh` | Historical shell runner with optional batches (`CLAW_BATCH_SIZE=10`) |
| `claw/network-ca.sh` | Gives the evaluation images the certificate of a TLS proxy (otherwise tests that need the Internet will fail) |
| `claw/scoring.py` | Summarizes a run from the official reports and identifies gaps |
| `claw/pipeline-probe.mjs` | Check the chain with the gold patch (must be “resolved”) |
| `claw/mini10.txt` | 10 instances from the official `verified_mini_50` (5 Django, 5 Sphinx) |
| `smoke/` | 7 own Python function tests with publicly available tests and sample solutions |

## Tools and protection

- `bash`, `read_file` (with row numbers), `search`, `list_dir`, `str_replace`, `create_file`, `lies_ergebnis`, `finish`
- Test files are locked: Lukas may not create or modify tests that will be evaluated later.
- finish goal: no `finish` without change and without test run after the last change.
- Long outputs are compressed; the rest remains available via `lies_ergebnis`.
- After two completely failed laps, the depth of thought increases to `high`.
- Dynamic context window: Level 0 = 400,000 characters, reduction of old outputs from 4,000 characters (the 2 youngest remain whole); Level 1 = 2×, from 12,000, 6 spared; Level 2 = 4× (1.6 million characters), from 32,000, 12 spared. The lift is raised at most every 5 laps if Lukas reads a shortened result, cuts the window, two laps fail or round 40/80 is reached. The next task starts again at level 0. `result.json` shows level and reasons. `LUKAS_SWE_KONTEXT=fest` holds level 0 (comparison).
- Fixed depth of thought for comparison runs: `LUKAS_SWE_REASONING_EFFORT=low|medium|high|xhigh` (in the bench: `run_infer.py --reasoning_effort xhigh`, as in the claws of the ranking). `xhigh` is only available via OpenRouter unchanged; the OpenAI path takes its highest level `high` there.

## Setting up

The [Five-step setup guide](claw/README.md) describes the exact revision of [TokenRhythm/claw-swe-bench](https://github.com/TokenRhythm/claw-swe-bench), the checksums of the task sets and the way to secure documents. In order for both instructions to use the same revision, the commands are centrally located there. `CLAW_ROOT` sets the working directory, `CLAW_BENCH` sets up the checkout, `SWEBENCH_WORK_DIR` sets out the location of the evaluation. The account does not need a model key for the setup. A real model run can trigger costs.

For the internal seven functional tests in the directory `artifacts/api-server` :

```bash
docker build -t lukas-aufgabe:py bench/swe/smoke
```

## Model

The coder uses Lukas' code route, which is the default code route from `model-router.ts` without specifying; with `LUKAS_MODEL_CODE`, you select:

```bash
export LUKAS_MODEL_CODE=openai:<model>            # Requires AI_INTEGRATIONS_OPENAI_API_KEY
export LUKAS_MODEL_CODE=anthropic:<model>         # Requires ANTHROPIC_API_KEY
export LUKAS_MODEL_CODE=local:<model>             # Any OpenAI-compatible endpoint
export LUKAS_LOCAL_BASE_URL=https://openrouter.ai/api/v1 LUKAS_LOCAL_API_KEY=...
```

Behind an HTTPS proxy that uses the key itself (cloud environment): set `NODE_USE_ENV_PROXY=1` (Nodes `fetch` does not read `HTTPS_PROXY` otherwise) and enter a placeholder like `proxy-injected` as the key. `run.sh` sets `NODE_USE_ENV_PROXY=1` by itself when `HTTPS_PROXY` is set.

## Running the adapter

```bash
npm run bench:swe:smoke      # Check the pipeline without a model
npm run bench:swe:verify     # Check that the original fails and the reference solution passes
npm run bench:swe:tasks      # Live model calls may incur charges. Writes bench/swe/smoke/result.md
```

### Comparison with other agents

The small comparison set `verified_mini_50` includes 50 Python tasks. Use the same official list for all agents and the guarded `fixed.py` workflow with fixed `xhigh` reasoning from the [guide](claw/README.md). Three separate, complete runs of 350 tasks each are required for comparison with the published means, and the historical adaptive run is to be treated separately.

Web: Lukas' working container runs with `--network none` (the model is called by the host), which is stricter than the ranking, whose agents were allowed to reach exactly openrouter.ai. The evaluation containers have Internet as with the official Harness; behind a TLS proxy, `network-ca.sh` supplements its certificate (counter-sample: the gold patches of the network-dependent Sphinx cases solve 3/3, without certificate 0/3).

`run.sh` set `SWEBENCH_NAMESPACE=swebench`: The published, prebuilt SWE-bench images are used instead of reconstructing them. `<claw-swe-bench>/artifacts/<run_id>/` (Patches, protocols), `result.json` per instance) and the report of the official Harness in the working directory.

## End-to-end check

- `smoke.mjs`: 6 rounds, tools in container without net, test lock, finish gate, patch correctly, cache tokens counted.
- `pipeline-probe.mjs` on `django__django-11790` over `run.sh` : Patch collected, official evaluation **resolved ( 1/1 )**. This only proves the wiring, not Lukas' solvency.

## Results

| Run | Solved | Tokens (fresh / cached / output) | Details |
|---|---|---|---|
| Internal Python Function Test | **7 / 7** | 32,876 / 78,663 / 7,532 | `smoke/result.md` |
| Claw-SWE-Bench `lukas-mini10-1` (Verified, 5 Django + 5 Sphinx) | **7 / 10** | 181,245 / 537,512 / 16,037 | `claw/results/lukas-mini10-1.md` |

Both used the standard code route, the seven tasks check the wiring, the tests and solutions are in the repository and are not suitable for ranking agents, and the ten tasks from the official SWE bench harness are only a small sample.

### Evaluating Lite-80

For the combined report, use both **original** to-do lists from the official checkout. The example runs in the directory `artifacts/api-server/bench/swe`.

```sh
python3 claw/test_scoring.py
python3 claw/scoring.py lukas-v2-lite80 --lite80 \
  --part lukas-v2-lite80-multi "${MULTI_LIST:?}" \
  --part lukas-v2-lite80-verified "${VERIFIED_LIST:?}" \
  --bench "${CLAW_BENCH:?}" --work "${SWEBENCH_WORK_DIR:?}"
```

The check requires ten distinct tasks per language across eight languages, one official verdict per task and the corresponding agent outputs. Use the original files for exact IDs and difficulty levels. If a report is missing, check whether only scoring remains. Record changes, interruptions and retries separately. The report separates partial charges, complete provider totals and a common token tariff. Reconcile it with the provider bill, including failed attempts.

The normal agent loop, Enterprise and the coder use the same continuation logic, and it only applies within a running train with the same model and endpoint, and the vendor blocks are omitted when serialized. Explicites effort is passed as reasoning.effort for the locally configured OpenRouter. LUKAS_SWE_DENKWEG =0 is deactivated for the coder. Save commit and bundle checksum for version comparisons before run start.
