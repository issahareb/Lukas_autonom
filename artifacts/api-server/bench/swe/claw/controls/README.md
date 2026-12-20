# Check the evaluator before spending model credits

Some tasks depend on package caches, public resources, test fixtures or precise
JVM output. The [December incident log](../../../../../../docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)
shows why matching image names alone cannot confirm that an evaluator works.

## Keep the reference material private

This optional operator check is **separate from any scored run**. Use it
only if the benchmark rules allow an independent evaluator to run controls.
Use a dedicated clean evaluator with the same Docker images, CPU limits, cache
policy and restricted network as the intended grading host. Never run this
inside an agent worktree. Keep the operator's data, outputs, process logs,
reference patches and target tests inaccessible to agents and model providers.
Use a fresh disposable system after the controls. Both systems must reproduce
the pinned image IDs and configuration. Do not tailor the solver to the controls.

Use the grading environment from [the setup guide](../README.md) with its
public dataset cached before starting. Copy the frozen contract and spec
directory from [preparation](../GUARDED-RUN.md). Keep a trusted copy of the
contract digest independent of the working directory. Provide no model or
release credentials. The caller must enforce infrastructure isolation.

## Read the status without starting anything

Point `PRIVATE_CONTROL_DIR` at a new empty directory owned by the operator
with mode `0700` outside all checkouts. Use a different directory per plan.
Set `CONTRACT` to the prepared `contract.json` path and `SPECS` to the
corresponding `.frozen-$RUN_ID` path. Run from a private operator directory.

```bash
tool="$CLAW_ADAPTER/controls/qualify.py"
python3 -I -B "$tool" status --contract "$CONTRACT" \
  --plan-sha256 "$PLAN_SHA256" --output "$PRIVATE_CONTROL_DIR"
```

Status reads the plan, receipts and artifact bytes. It performs no Docker,
dataset or model operations. It returns `HOLD` (exit 2) until every control
passes. Save the aggregate receipt hash separately. A checksum cannot attest
to the origin of the records or the future state of the evaluator.

## Run controls only on an authorized evaluator

The next command **executes third-party tests in Docker**. It uses no LLM
but consumes disk, CPU and potentially billable infrastructure or network.
The official test container can use its network. Keep it off production
networks. No CI or solver command triggers this action.

```bash
"$SWEBENCH_VENV/bin/python" -I -B "$tool" evaluate-controls \
  --contract "$CONTRACT" --plan-sha256 "$PLAN_SHA256" \
  --specs "$SPECS" --output "$PRIVATE_CONTROL_DIR" --max-new 1
```

The evaluator reads each reference patch only in its own process. It passes
the unmodified patch and frozen script to the official single-instance
evaluator under a distinct control ID. It verifies the full parser report
and the target test lists. This inherits the official parser's limitations,
including any implicit pass rules. A supplied batch size bounds new controls.
Review storage and the result of the first batch before choosing a larger one.

To finish checking existing output without launching another test, use
`review-controls` with the same paths and omit `--max-new`. A launch with
missing or conflicting files remains blocked. Never replace a failed control
or a real measurement. If the evaluator must change, preserve its original
evidence and document a fresh environment before starting the entire plan.

`CONTROLS_PASSED` establishes only that the reference checks were consistent
on that setup. It is not a score, spending permission, or a guarantee against
outages. Before inference, separately verify the actual host, provider,
available balance, spending cap and off-host backup.
