# Review completed τ² conversations locally

Use this Python 3.11+ script **after** the run, on private copies of raw
[Results exports](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/data_model/simulation.py#L310-L355).
It reads JSON, writes a report to standard output and returns 0 for
`REVIEW` or 2 for `HOLD`. It cannot run the agent, execute an action,
resume a task, change a grade or publish a result. There are no API keys,
network calls or installed Python dependencies.

## Collect the evidence

1. Keep the first exports, their checksums, any session failures and the
   original task roster outside the checkout. Use a private, empty output
   directory. Keep evaluator inputs and review records away from the solver.
2. Check the installed version and adapter against the pinned source below.
   Review one domain, configuration and arm at a time. Use one combined
   export or several exports with **disjoint task IDs**. Include all trials
   for a task in the same file. Each file needs `info`, `tasks` and
   `simulations`. One file can contain at most 256 MiB.
3. Save the original planned task IDs as an array of strings in `ids.json`.
   Use the pre-run roster. Reconstructing it from surviving sessions would
   hide missing tasks. Omitting `--roster` only checks declared slots.
4. From the repository root, run the following in a POSIX shell. Keep the
   output separate from the inputs. The shell's no-clobber option protects
   previous reports.

```sh
umask 077
set -C
python3 -I -S -B artifacts/api-server/bench/tau2/review.py \
  --roster /private/ids.json /private/exports/*.json > /private/first-review.json
```

5. Inspect every zero, missing slot, limit and case with `other_text` locally.
   `source` and `position` are one-based indexes into the input list and
   its `simulations` array. For context, inspect the requested action, prior
   consent, the actual call, returned error or payload, and the criterion
   that set the grade. A reviewer can record the meaning of the final user
   message in a local JSON object mapping `case` to `affirmative`, `refusal`,
   `farewell`, `other` or `unclear`. Include only messages with `other_text`.
   Repeat the command with `--labels /private/labels.json` and a fresh output.
   A label is bound to the exact file digest and row. Editing a byte
   invalidates the association. A label never becomes an authorization.

## Interpret the report

- `REVIEW` means the input passed the structural checks. It is not approval
  to launch, spend or rank agents. `HOLD` calls for investigation of the
  original records. Neither status is a retry request.
- `declared_slots` is the number of unique declared task IDs times
  `info.num_trials`. A slot is a task ID and a zero-based trial. The script
  retains observed rows even on a duplicate, gaps or changed settings. It
  withholds comparable rates on inconsistent evidence. A roster match alone
  cannot establish the exact dataset contents or identify a replaced file.
  A parse or schema error rejects the input without echoing private values.
- `observed` describes supplied rows. The arithmetic mean is across trials.
  `success` uses the upstream [tolerance](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/metrics/agent_metrics.py#L11-L15)
  for rewards in [0, 1]. It is distinct from pass^k. A zero from a step or
  error limit remains a zero. A missing simulation remains a gap. Some
  [adapters](https://github.com/Exgentic/exgentic/blob/ae8d10f7f1e29d2b08d8a5d41bafa16836004998/src/exgentic/benchmarks/tau2/tau2_eval.py#L475-L492)
  assign zero even without a simulation. Preserve that score in their
  original ledger and investigate the missing file separately.
- `markers` describes a terminal non-tool **user** turn. In
  [v0.1.3](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/user/user_simulator.py#L119-L131)
  a marker anywhere in the text ends the interaction before another
  agent turn. The [loop](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/orchestrator/orchestrator.py#L254-L261)
  can still record a limit on that step. Text beside a marker may be a
  decision, a question or a goodbye. Read the actual message before assigning
  a cause. Never strip a stop marker, extend the conversation or act on it.
- `failed_criteria` lists zero factors in the recorded reward basis and
  breakdown. The [evaluator](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/evaluator/evaluator.py#L90-L130)
  can include diagnostic actions outside the basis. `grader_match`
  preserves that original flag. `trace` separately checks the actor, typed
  inputs (or declared comparison subset) and a unique tool reply by ID.
  This stricter check can disagree with [argument matching](https://github.com/sierra-research/tau2-bench/blob/5ba9e3e56db57c5e4114bf7f901291f09b2c5619/src/tau2/data_model/tasks.py#L166-L183).
  `returned` only means a nonempty reply without a tool error. Inspect its
  contents and actual state before inferring that anything changed.
- Costs use the reported USD totals for **all** attempts, including failed
  tasks. Divide by the count of successes for cost per success. Agent and
  user simulator totals remain separate. The combined figure excludes any
  separate judge, infrastructure and unreported retries. Missing prices,
  incomplete per-message prices and inconsistent sums suppress the affected
  ratios. If nobody succeeded, cost per success is undefined. Amounts are
  decimal strings. They cannot verify actual invoices.
- Keep reports private. They contain file digests, positions, diagnostics and
  aggregate amounts. They omit raw IDs, arguments, participant text, tool
  outputs and file paths. No scoring key or user record is needed for tests.

```sh
python3 -I -S -B -m unittest discover -s artifacts/api-server/bench/tau2
```

Use the [paired comparison protocol](../paired/README.md) to plan future
comparisons. Freeze the same tasks, suite revision, agent model, customer
model, limits, rate card and attempt rules for every arm before launch.
Treat newer τ² releases as separate protocols until their semantics are checked.
