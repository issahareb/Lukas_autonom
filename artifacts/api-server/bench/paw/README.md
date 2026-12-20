# PawBench v1.0 with L.U.K.A.S.

Reference is [AgentScope PawBench, Stand 0f794a8](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f)The 27 published submissions are aggregated results. An average across all models would mix model and agent effects. Only at qwen3.7-max do all three agents report zero missing tasks and zero task errors. Hermes scores 72.29, OpenClaw 72.50 and QwenPaw 77.65 points out of 100, and these values affect the entire task set.

From the repository strain with separate official checkout in PAWBENCH.

```sh
python3 artifacts/api-server/bench/paw/comparison.py "$PAWBENCH" > vergleich.csv
```

## Technical pilot of 15 December 2026

Two closed tasks with purely automatic checking: own working directories, local PostgreSQL in a new test database, runLukasTurn with a tool limited to text files, a maximum of six rounds of tools. The adapter checks the SHA-256 sums of both task files before using the original checked evaluation. No adding any external check scripts without checking them beforehand. No connecting calendar, email or customer systems.

Locally tested with llama.cpp b13344, Qwen3-0.6B Q8_0, Context 8192, Temperature 0, Reasoning off. The results of the first trials are under results. T033 generated a file and received 0.167 of 1.T054 generated no file and received zero for all six criteria. This is not a public ranking, and neither the model nor the tool range matches the full comparison.

## Reproduction of the local development course of 16 December

Requirements are a clean checkout, installed project dependencies, Python 3.12 with PyYAML, PostgreSQL 17 with initdb, llama.cpp b13344, the [lokalen Modellgewichte](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/tree/23749fefcc72300e3a2ad315e1317431b06b590a) and the tester image described below. The local server requires the Qwen3-0.6B-Q8_0 .gguf file with the SHA-256 specified in local_model .py. PAW_GGUF references this file, PAW_LLAMA_SERVER to the executable, and PAW_PG_BIN to the PostgreSQL binary directory.

For each task, an empty PostgreSQL cluster starts on a private Unix socket and a local model process with a one-time key. Only the two previous development cases are enabled for inference; the output directories contain private raw data and do not belong in Git.

```sh
dir="$HOME/lukas-qa/entwicklung-01"
artifacts/api-server/bench/paw/run-local.sh "$PAWBENCH" "$dir"
```

Systemd boot requires a running user manager with a linger, local Docker context and delegated controllers, and the unit receives 6 GiB RAM, a maximum of nine CPU cores, 256 processes and 1100 seconds. An identical call continues running on the same Git tree version. Changing binaries, Image ID, or tree requires a new output directory. If you break down in the middle of the model call, the local task must start again.

Once completed in the same version, test the stored evidence in a private copy with real examiner, blocking any new inference call.

```sh
python3 -B artifacts/api-server/bench/paw/check_recovery.py "$PAWBENCH" "$dir"
```

For full comparison, the other tasks with their files, multimodal capabilities, Internet and service accesses must be supported in the official container harness. model version, evaluation model, cost limit and tool rights documented in advance. Determine incomplete runs separately; do not replace individual failed tasks for the result.

## Isolated automatic test from 16 December

Run from the repository root with active rootless context and delegated CPU, RAM and PID controllers before pilot.py.

```sh
docker --context lukas-rootless build -t lukas-paw-grader:v1 - < artifacts/api-server/bench/paw/Grader.Dockerfile
node_modules/.bin/tsx artifacts/api-server/bench/paw/workspace.test.ts
python3 -B artifacts/api-server/bench/paw/prepare.py "$PAWBENCH" "$HOME/paw-checkpoints"
```

The pre-test provides Exitcode 2 in the event of missing inputs The automatic partial evaluation runs with the original code from the fixed Git object, a single task sheet, events and work files in the volatile container. No host mounts, no network, no judge, the two previous tasks remain a separate technical test, and the advanced tool selection and event format change the trial conditions. The adapter transmits visible model rounds, tool identifiers, answers and errors. Internal reminders and system prompts are excluded. Use only controlled, exclusive QA directories.
