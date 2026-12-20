# Reproduce the WildClawBench Run 2 calculations

[Published scores and deviations](../README.md) · [Measured L.U.K.A.S. tree](https://github.com/issahareb/Lukas_autonom/tree/7e705b643a7e0216c6170c5525a2c984df5ecc42) · [Host adapter](lukas_harbor.py) · [Run parameters](config.json) · [Orchestration excerpts](reference.md) · [Dataset and trial audit](audit/README.md)

This package makes the historical adapter and the arithmetic behind 46.508% available for review. The default command is an offline audit. It has no provider client, credentials, hosted endpoint, paid mode or automatic inference step. Running the historical agent with a live model is a separate experiment that requires independent infrastructure and the evaluator's own accounts. Costs accrue to the accounts used for those requests. Do not send keys to the authors.

## Verify the published record

Use a fresh checkout of this branch. From this directory on Linux with Python 3.11 or later, run the following command.

```sh
sh run.sh
```

This checks the original summary, 60 task IDs, all 2,494 usage rows, the adapter digest and synthetic audit cases. The usage table contains task numbers, attempt class, model role, token counts and reported USD. Row order is sorted for disclosure. Input includes cached tokens. Output includes any reported reasoning tokens. Raw identifiers, text, payment records and timestamps are omitted. Run 2 reported USD 9.5019199110 including USD 0.4686311124 for superseded attempts. Scores use only the counted attempts. These checks cannot authenticate a bill or establish that a judge was correct.

For an isolated check, build from the parent report directory. Building can download a public Python image. Run with no network, mounted secrets or host volumes.

```sh
cd ..
docker build --network=none -f reproduction/Dockerfile -t lukas-wcb-audit .
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 50 --memory 512m --tmpfs /tmp:rw,noexec,nosuid,size=32m lukas-wcb-audit
```

## Inspect and test the adapter

The archived Python adapter is the file preserved with the second run. It identifies the original base commit. The measured tree also includes the changes described in [the report](../README.md). The file exposes four workspace tools through a loopback MCP bridge, including command execution in the Harbor workspace. Its default image path only supplies local information and optional OCR. The bridge trusts local clients. Never expose it, forward its port or share a network namespace with untrusted clients. Do not use a production API, a user account, existing mail connections or a Docker socket in task containers.

For optional adapter tests, review the dependency list and install it in a fresh virtual environment. Installation accesses the Python package index. The test uses mocks and does not need a provider key. The versions reflect the environment inspected at release time.

```sh
venv=$(mktemp -d)
python3.12 -m venv "$venv"
"$venv/bin/python" -m pip install -r requirements.txt
HARBOR_DISABLE_TELEMETRY=1 OTEL_SDK_DISABLED=true LITELLM_LOCAL_MODEL_COST_MAP=True \
  "$venv/bin/python" -IB tests/test_adapter.py
```

## Independent live evaluation

1. Use a disposable evaluation machine. Pin the measured source, its package lock, Harbor 0.30.0 and the [Harbor dataset](https://huggingface.co/datasets/internlm/WildClawBench-Harbor/tree/c880033a1bd4023ffe0175bb2983b46719a7e36b). This dataset revision matched the preserved task tree during retrospective verification. Follow the [inventory procedure](audit/README.md) before running. Record the image digest, network policy and tool versions. Keep evaluation materials outside the model workspace.
2. Build the measured source in isolation. Record any differences. The [build fingerprints](build-digests.json) use SHA-256 after normalizing the exact generated JavaScript outputDir declaration to the literal string "<DIST>". The source patch uses git diff --binary --full-index between the two commits in config.json.
3. Recreate the service and Harbor interfaces in [reference.md](reference.md). Allocate a new database, API process and private network per task. The local API authenticates with a random per-worker token. LUKAS_POOL maps loopback API ports to MCP ports. WCB_PHASE points to a new phase file in a private directory. Only a separate trusted process may access upstream credentials. Use distinct scoped capabilities for solving and grading. Revoke solver access before grading. Isolate other host services, deny private and metadata destinations and keep logs and raw outputs private.
4. Use the fixed provider, tool list, task deadlines from [results.csv](../results.csv), compact profile and audio exception. Run each task once and log incomplete jobs separately. Preserve all originals. The five historical replacement attempts are disclosed for interpretation only. Do not deliberately reproduce interruptions. Added Brave or external vision access would change the conditions. Use the [audit tools](audit/README.md) and report every difference, including missing graders.
5. The private deployment controller, host firewall, credential provisioning, payment authorization and original trajectories are excluded. This package cannot start the authors' machine or replay its live state. Any evaluator running paid experiments must independently validate isolation, set spending limits, monitor receipts and stop on ambiguous charges. There is no official ranking implied.

The repository license applies to the L.U.K.A.S. code here. The dataset, task images and third-party dependencies remain subject to their own terms.
