# Connect your own model to L.U.K.A.S.

[Choose a benchmark](https://issahareb.github.io/Lukas_autonom/prepare/) · [Inspect the worker](agent.mjs) · [Check the protocol](test_review.py) · [Full repository](https://github.com/issahareb/Lukas_autonom)

You control the evaluation machine, model, scoring and evidence. No L.U.K.A.S.
account, hosted solver, product installation or key submission is required.
Use the small source ZIP on the preparation page or an exact source checkout.
There is no installer in the ZIP.

**Preparation and local checks cost no model credits.** A real inference endpoint,
external user simulator, judge, container or hosted service may cost money.
Avoid customer records and company credentials. Never send anyone a key, a
private transcript, your environment or your gateway configuration.

| What you want to test | Interface | Boundary |
| --- | --- | --- |
| A tool-calling task with a local model or your own gateway | [JSON Lines](review.py) or [Python](lukas_review/client.py) | One session per task. Your runner owns every action. |
| Customer service | [τ² v0.1.3](lukas_review/tau2.py) | Normal policy and tools. The user simulator and scoring stay with the host. |
| File workflows in Harbor | [Text workspace](lukas_review/harbor.py) | Restricted, network-disabled Docker profile. No general shell, external services or multimedia. |
| Official Claw-SWE tasks | [Coding adapter](https://github.com/issahareb/Lukas_autonom/tree/main/artifacts/api-server/bench/swe/claw) | A separate adapter in the full repository. Requires isolated images and the official evaluator. |

This review profile uses the shared L.U.K.A.S. round controller, repetition
signals, argument validation, strict JSON parser and context compaction. It
does not load the product database, memories, connectors, user sessions or
autonomous scheduler. A result belongs to this profile and its exact version.
It does not reproduce an older published run by itself.

## 1. Check the source before inference

Use a fresh private directory. Review the [worker](agent.mjs) and
[client](lukas_review/client.py). The manifest lists the Git revision and the
digest of every other file in the kit. A digest from the same download site
detects corruption. Independently compare with a revision you trust.

### Compare the download before using it

Keep the download unopened next to a separate, clean L.U.K.A.S. source folder.
Obtain the full commit ID and original source independently. Confirm the
revision you intend to review. Inspect the [build script](https://github.com/issahareb/Lukas_autonom/blob/main/bench/build_review.py)
at that revision. Run the copy from **your trusted checkout** with the
original LF line endings. On Windows, use `py -3` in place of `python3`.

```sh
python3 -I -S -B bench/build_review.py --check-starter ../prepare.py
python3 -I -S -B bench/build_review.py --revision FULL_COMMIT_ID --check-zip ../DOWNLOADED_FILENAME.zip
```

Choose the line for your download. For the ZIP, substitute the complete
40-character revision and the downloaded filename. Both checks work offline.
They read bounded bytes without running, importing or extracting the download.
The ZIP check rebuilds in memory. A successful check prints `MATCH` and
the SHA-256 digest. If it prints `HOLD` or exits with an error, stop.
Confirm the version and line endings before downloading a new copy.

`MATCH` establishes byte equality with your local source. It cannot certify
the origin or safety of the local source itself. The ZIP builder takes the
commit as a label and never queries Git. The starter carries no commit label.

### Run the local checks

From the extracted folder or project root, use Python 3.11+ and Node.js
22.18+ or 24 on your PATH. Prefer a current supported security release.
No pip, npm, API token, model download or cloud service is needed.
On Windows replace `python3` with `py -3` and use the Linux guest for Harbor.

```sh
python3 -I -S -B bench/test_prepare.py
node --experimental-strip-types --test bench/agent.test.mjs
python3 -I -S -B bench/test_review.py
python3 -I -S -B bench/test_receipts.py
```

These tests use generated files and temporary IPv4 loopback fixtures.
They send no requests to your model. The directory you downloaded with
[prepare.py](prepare.py) is a separate upstream source snapshot. Keep its
receipt unchanged. Do not execute code from an unfamiliar URL.

## 2. Choose who operates the model

### Local, keyless

Start a model you already trust on your own machine. It must support OpenAI-compatible
Chat Completions, non-streaming JSON, tool calls, and `max_tokens`. Confirm that
this model is local and the server has no provider fallback. A loopback address
alone does not prove that the server stays offline. Enforce egress isolation on
the host if required. The example uses a local model registered as `review-model`
on port 11434. Set the actual alias and port yourself.

```sh
python3 -I -S -B bench/review.py --model review-model --port 11434 --max-calls 4
```

### A provider account you control

Keep the provider key in a separately managed gateway outside this repository.
Only the gateway needs to know the provider hostname and credential. The
worker accepts neither a key nor an arbitrary base URL. Never put a provider
key in the benchmark link, model name, a command line, an issue or a chat.

Use a dedicated single-user evaluation machine. An unauthenticated loopback port
can be reached by other local software. Restrict processes, network access and
port forwarding. Never expose the gateway to tasks, shared hosts or browsers.
Set a separate spending limit at your provider. Disable gateway retries,
fallback routing, tracing and raw prompt logging. Shut down the gateway after
the evaluation. Your provider may receive the policy, prompts, tool schemas,
history and results and may bill you for them.

For an optional example, inspect [reviewer.Caddyfile](reviewer.Caddyfile).
It binds IPv4 loopback, refuses a missing credential and common browser
headers, and accepts only JSON POSTs to the chat endpoint. The upstream
`api.example.invalid` is intentionally unusable. To use it, make a **private
copy outside the project** on your own gateway host. Replace the placeholder
with the reviewed HTTPS origin of a compatible provider that serves
`/v1/chat/completions`. Keep TLS verification on. Supply `OWNER_MODEL_KEY`
through the gateway process's private environment or service manager only.
Start Caddy in that private directory with `caddy run --config reviewer.Caddyfile --adapter caddyfile`.
Never export the provider key into the evaluation shell. Use a proxy you
administer independently if you prefer. Do not disable your gateway's
authentication requirements.

Test this example first with **only a synthetic marker**. With Caddy installed
on Linux, pass its absolute path to the optional local check. The test starts
two loopback listeners and uses the simulated upstream instead of the provider.

```sh
python3 -I -S -B bench/check_gateway.py /absolute/path/to/caddy
```

The example below selects your loopback gateway. It requires both explicit flags.
Only send task frames once you agree to possible charges and data transfer.

```sh
python3 -I -S -B bench/review.py --model review-model --port 4141 --gateway --allow-paid --max-calls 4
```

### What the worker sends

The client starts a Node worker with a minimal environment, restricted file
reads and no provider, proxy or product settings. It sends a POST only to
`http://127.0.0.1:PORT/v1/chat/completions`, without authorization headers,
cookies or redirects. It never opens a public listener. Node permissions are
defense in depth. Enforce isolation independently of the worker. The upstream
host, model server and gateway are separate trust boundaries.

## 3. Exchange one JSON object per line

For [a public question file](https://github.com/issahareb/Lukas_autonom/blob/main/bench/README.md#bring-a-public-question-file),
the bundled [starter](prepare.py) can prepare and check a question set. With
`--check-questions DIR --receipt SHA256 --row 1` it emits the two lines below
using your selected question and a fixed tool-free policy. Inspect them before
starting the reviewer. Separate answer fields are excluded. The starter cannot
recognize a solution or hostile instruction embedded in the question itself.

Send the initialization line over standard input. Wait for
`{"ready":true,"schema":"lukas.agent.v2"}`. The user line triggers the first
model request. This example does not give the model access to any tools.

```jsonl
{"policy":"Answer the user briefly. Never claim access to private systems.","tools":[]}
{"role":"user","content":"What is two plus two?"}
```

The client returns a `message` plus cumulative `stats`. Close standard input to
finish a task. Tool-free requests need no journal.

### Tool receipts and recovery in v2

The v1 tool frame containing only a call ID and text is rejected. For tools,
use the Python host SDK below or launch the JSON Lines driver with
`--journal-dir /absolute/private/directory --task-id RUN_TRIAL`. Create the
directory outside the task, guest, checkout and log exports. On Unix make
it owner-only (0700). On Windows restrict it to the runner account. Use a
durable local filesystem with SQLite locking and one shared journal for all
workers of that run. Never upload the database. Keep it across crashes and
provider changes. A lost journal requires a manual check, never a new empty
one for the same task.

Choose a unique, opaque task ID per authorized trial, including the actual
tenant and workspace in the runner's mapping. Keep it fixed across restarts
and model changes. Never derive it from a provider call ID or model output.
The host owns tool authorization, official schema validation, destination
resolution, sandbox policy and independent verification of executor evidence.

1. Supply ordinary tool definitions. A call is only a proposal. The response
   adds a top-level `action_id` for the durable task and action position.
2. With the same journal and task ID, call `claim` using reviewed arguments
   and the resolved destination. Only the successful claimant may dispatch.
   Use that exact operation and immutable destination. Pass the action ID as
   the executor idempotency key and bind the challenge to the actual request.
3. Validate evidence using the trusted executor channel or its read-only
   status API. Check the source, actual destination, action ID, challenge,
   arguments and result together. Never stamp cached text or the proposal as
   evidence. If the executor cannot substantiate the outcome, stop on hold.
4. Commit the observed result using `confirm`. Send its opaque receipt with
   the exact result. Only the normal tool message reaches the model.

```python
from lukas_review.journal import Journal, Observation

# Host integration sketch. approve and execute_and_verify are trusted host functions.
book = Journal(private_directory, stable_task_id)
name, approved, target = approve(proposal)
ticket = book.claim(envelope["action_id"], name, approved, target)
event = execute_and_verify(ticket, approved, target)
receipt = book.confirm(Observation(
    event.action_id, event.challenge, event.tool, event.actual_arguments,
    event.actual_destination, event.content, event.reference,
))
frame = dict(role="tool", tool_call_id=proposal["id"],
             content=event.content, receipt=receipt)
```

With Python use `Session(..., journal=book)`, `session.action_id` and
`session.step(frame)`. The host journal stores hashes of arguments,
destination, result and reference along with action metadata. The private
pipe binds each accepted result to its own worker, call and arguments.
This protects against mismatched or replayed results. A compromised trusted
host or an executor that lies about the result is outside this guarantee.

After interruption, inspect `book.pending()`. Query by stable action ID using
`book.reconcile(trusted_read_only_lookup)`. The lookup returns a verified
`Observation` or no evidence. An absent, inconsistent or uncertain result
leaves the action blocked. Never re-dispatch to find out what happened.
To continue a verified transcript with Python, supply the complete ordered
history including the original proposals and confirmed results without
transport receipts. The journal checks every pair and rejects truncated
or mismatched history. The CLI starts a fresh transcript and cannot resume
a completed prefix. A new task ID, deleted database or a second filesystem
would defeat deduplication. Use the same host state throughout a trial.

The worker counts every model attempt, including at most one correction of a
malformed response before any tool is called. It never automatically retries
a transport error. Unknown usage stays unknown. A `hold` result ends the
session with exit code 2. Closing the input with a pending tool also causes
a hold. The last known counters accompany the error when available. They
may be incomplete if the worker vanishes. Keep the error and original attempt for review.
Do not score it as a pass or silently start a replacement task. Limits apply
per session. They do not cap charges across jobs, judges or other software.
`--temperature` and `--seed` request specific sampling settings when supported.
Record the provider's actual behavior and all remaining defaults.

## 4. Use a host adapter only after reviewing the upstream

These optional Python interfaces expect the trusted `bench` directory on the
host's import path. They do not download dependencies or run a benchmark on
import. Use a fresh, keyless, isolated host with the intended upstream's
dependencies. Keep all task inputs and service credentials separate. The
upstream runner and verifier have their own logging, environment and network
rules. Review those before importing or running them.

### τ²-Bench

Use the [pinned v0.1.3 source](https://github.com/sierra-research/tau2-bench/tree/5ba9e3e56db57c5e4114bf7f901291f09b2c5619).
For the interface check, use a Python 3.12 environment with the host runtime
dependencies from its `pyproject.toml`, including a version of python-dotenv
that honors `PYTHON_DOTENV_DISABLED`. The check validates the prepared source
before importing it, loads all three domain policies and tool catalogs, and
exercises a synthetic conversation. It runs no benchmark tasks and calls no
real model, customer simulator or judge.

```sh
python3 -I -B bench/check_tau2.py /path/to/lukas-bench-tau2-5ba9e3e56db5
```

For your own reviewed host, set `PYTHON_DOTENV_DISABLED=1`,
`LITELLM_LOCAL_MODEL_COST_MAP=True`, `LITELLM_TELEMETRY=False` and
`TAU2_DATA_DIR` to the verified `source/data` directory before importing any
τ² code. Add the pinned `source/src` and this kit's `bench` directory to the
host Python import path. Register the normal, non-oracle agent in the same
process as the runner.

```python
from tau2.registry import registry
from lukas_review.tau2 import register

register(registry)
agent_settings = dict(
    agent="lukas_review",
    llm_agent="review-model",
    llm_args_agent={"port": 11434, "max_calls": 16, "temperature": 0},
)
```

For tool use, extend the trusted runner to call
`agent.bind_host(book, authorize)` before `get_init_state`. The authorization
callback receives a tool name and proposed arguments and must return the
approved (name, arguments, resolved destination) tuple. Before dispatch,
check the emitted tool against `agent.dispatch_ticket`. Submit independently
verified evidence through `agent.confirm(observation)` before passing the
matching ToolMessage. The stock runner lacks this side channel. With no
binding, a tool proposal stops before it reaches the executor. A prior
unresolved ToolMessage alone is insufficient to resume a trial.

Pass these agent settings to the official runner alongside your independently
chosen task IDs, seeds, user, trial count and grading options. Recreate the
agent for every task. For a provider gateway add `"mode": "gateway"` and
`"allow_paid": True` only after review. Do not pass keys, API base URLs or
a solution. The user simulator and grader need their own model configuration
and budget. The bridge records token usage when available. It does not invent
a monetary charge. An interrupted attempt is not automatically replayed.

### Harbor

The optional [text workspace adapter](lukas_review/harbor.py) targets
[Harbor](https://github.com/harbor-framework/harbor) 0.30.0. Use the import
path `lukas_review.harbor:LukasFilesAgent` in the agent configuration with a
local `model_name` and explicit options, for example
`{"port":11434,"max_calls":16,"isolated_workspace":true,"journal_dir":"/absolute/private/directory","task_id":"TRIAL_ID"}`.
Supply the actual stable trial ID and private directory. On restart after
a lost write response, a fixed read-only check compares the destination
and file contents. A match does not establish authorship and remains on hold.
The probe cannot be selected by the model. Set the isolation
flag only after verifying a dedicated disposable Linux environment. The
adapter requires Docker, network mode `no-network`, no automatic or host
mounts, no custom Compose files, no injected environment variables, a
writable `/tmp_workspace/results` for UID 1000 and `/usr/bin/python3` in the
guest. Do not expose host paths, privileged containers or Docker sockets.
These checks cannot establish whether a daemon or image is trustworthy.

The worker can list supported text files, read pages and create new text
results. It cannot run model-supplied commands, overwrite output or browse.
The framework receives the final answer in `context.metadata["lukas_answer"]`.
Keep the framework's local logs private. Check the adapter with the real
Harbor factory and a simulated workspace, without a Docker daemon.

```sh
python3 -I -S -B bench/test_workspace.py
python3 -I -B bench/check_harbor.py
```

This is a restricted engineering check. The full WildClawBench profile
uses additional task assets, public web access, media tools and judges.
**Do not label results from this profile as a full WildClawBench run.**
The [pinned Harbor task tree](https://huggingface.co/datasets/internlm/WildClawBench-Harbor/tree/c880033a1bd4023ffe0175bb2983b46719a7e36b)
is a separate 15.4 GB download before images and dependencies.

### Claw-SWE-Bench

Use the full source revision and its [coding guide](https://github.com/issahareb/Lukas_autonom/tree/main/artifacts/api-server/bench/swe/claw).
The small review ZIP deliberately excludes build tools, Docker orchestration,
hidden tests, grading code and provider integrations. For a local coding
integration use the adapter's `local:` model route with a dedicated loopback
endpoint. Do not change the model or settings of the historical fixed run
while claiming to reproduce it. Keep images and untrusted code isolated.

## 5. Retain the evidence

Report the L.U.K.A.S. commit, source ZIP digest if used, upstream revision and
receipt, model and provider, host versions, prompts, limits, seeds, task list,
timeouts, missing scores and every attempted trial. Separate model usage from
provider charges, judge and hosting costs. Store raw evidence under your own
control. Inspect and redact before sharing any output. There is no automatic
upload. Follow the [independent review protocol](https://github.com/issahareb/Lukas_autonom/blob/main/docs/benchmarks/README.md#independent-run).

To produce a separate copy of the kit from a trusted source tree, run
`python3 -I -S -B bench/build_review.py --revision YOUR_FULL_COMMIT`.
The builder uses a fixed file list, timestamps and uncompressed bytes.
It creates a new file in the current directory and refuses to overwrite a file.

### Compare three restored Claw-SWE passes without inference

Keep the six original private archives, digests and frozen plan digests
separately. Restore each split as described in the guarded runner guide.
Stop writers. Use an index outside the repository. The index is a JSON array
of three objects, each with keys `verified` and `multilingual`. Each value
has this shape, using absolute paths and digests from the original records.

```json
{"run":"p1-verified","bench":"/private/bench","work":"/private/work","archive":"/private/p1.zip","archive_sha256":"...","plan_sha256":"..."}
```

Run `python3 -I -B bench/verify_three.py /private/index.json` from the root.
The tool rechecks the archives against restored files and the frozen plans
using the existing pilot verifier. Each split must have complete evidence.
An empty patch earns zero. An interrupted or inconsistent pass prevents
aggregation. Keep the original incident reports. Never replace a failed
attempt to make this comparison pass.

The output includes per-pass resolved counts and fractions for the mean
and range. Check distinct runtime keys with the reviewer. Separate machines
can have different Docker daemon IDs. Verify independent execution, archived
provider logs, evaluator settings, billing and external acceptance separately.
This tool cannot certify independence or publish a leaderboard result.
