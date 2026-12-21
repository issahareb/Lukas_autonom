# Matched evaluations

This is an offline scheduler and evidence checker. It cannot launch agents, call
a model, spend money or publish results. It complements the [fixed behavior
reference](../regression/README.md) and the [Claw-SWE run guide](../swe/claw/GUARDED-RUN.md).
Keep the official grader, split and score on official tracks. A business simulation
does not qualify as an official submission.

For an opt-in comparison of a team's current process and assisted work, use the
[separate company pilot procedure](../../../../docs/engineering/BUSINESS-PILOT.md).
It accounts for staff time, supervision, corrections and setup costs.

Run the fixture tests here with Python 3.11 or later.

```sh
python3 -I -B -m unittest discover -s .
```

## Before looking at outcomes

1. The evaluator writes a private JSON file with `config` and `worlds`. See
   [the fixture](test_protocol.py) for exact types and [the validator](protocol.py)
   for the accepted fields. Keep source material, raw seeds and private keys
   outside the agents' environment. Commit to high-entropy private draws.
   Hashing predictable public names alone does not hide a holdout.
2. Freeze the candidate, previous L.U.K.A.S. revision and control. Explicitly
   pin Praetor, OpenClaw and DeepSeek Harness or give a compatibility gap for
   each. Record Kensei only as a separate evaluation variant. It changes the
   evaluator. Do not mix its results with the unmodified track.
3. Record Git revisions, adapter hashes, a dependency and runtime digest,
   exact model snapshot, provider route, effort, clocks, scoring rules and
   frozen tools through their digests. The evaluator retains their preimages.
   Use `common` for identical tools and `native` to document product features
   separately. `scripted` runs have a zero provider budget. A protocol marked
   `live` describes a measurement and cannot authorize spending.
4. Commit to rules for missing evidence, allowed human involvement, incidents,
   holdouts, grading and exclusion before the evaluation. The per-world limits
   cover duration in seconds, tool calls, provider attempts and provider cost
   in billionths of a US dollar. Use an independently enforced aggregate cap
   for any future paid work. This checker detects overruns after the fact.
5. Freeze and retain the printed protocol SHA-256 separately with a trusted
   reviewer and timestamp. Use a new private directory with `umask 077`.
   Restrict its contents to the evaluator.

```sh
python3 -I -B paired.py freeze inputs.json development.json
python3 -I -B paired.py inspect development.json "$DEVELOPMENT_SHA"
python3 -I -B paired.py freeze validation-inputs.json validation.json \
  --parent development.json "$DEVELOPMENT_SHA"
python3 -I -B paired.py freeze replication-inputs.json replication.json \
  --parent validation.json "$VALIDATION_SHA"
```

For each scenario cluster supply the same number of independent draws. Each
world commits to its scenario, seed, initial state, external shocks and expected
state or oracle rule. Fresh sessions must start from that exact state. Decisions
may change later observations. Launch in `cells` order with a unique, strictly
increasing controller tick. Matched arms rotate through positions. Verify the
actual launch configuration at the controller before issuing any calls. The
agent must never see the evaluator, evidence store or future schedule.

Development and evaluation worlds must be disjoint, including scenario families,
seeds and shocks. The validation configuration is frozen for replication. Reusing
a public split three times is a repeatability study on that split. Use the
official protocol for those repeats and report the full dependence.

## Collecting evidence

Use one newline-terminated JSON object per original cell in a separate, append-only
ledger. Retain its SHA-256 outside the runner. [Synthetic records](test_receipts.py)
show the schema. Each row binds the plan cell, conditions, fresh session, observed
initial state, start tick, elapsed milliseconds, tool and human counts, request
ledger, observed state, effects, and references to event, trace and submission
artifacts. Missing submissions stay null. Keep an empty submitted patch as an
actual artifact. Verify every graded outcome with a separate controller.

* Save each artifact as a regular file named by the SHA-256 of its exact bytes
  in one private directory. The trace and proof objects use [canonical JSON](protocol.py)
  and the exact fields in [receipts.py](receipts.py). The proof also binds
  the precommitted oracle and verifier. Retain complete original logs with
  access control. A checksum demonstrates integrity relative to a trusted
  digest. It cannot prove authenticity, independence or truthful instrumentation.
* Record **all** attempts, including failed requests and internal retries, each
  with a unique committed request ID. Use disjoint fresh input, cached input
  and output token buckets. Multiply these counts by a common tariff expressed
  in billionths of a US dollar per token. Keep the provider's recorded charge,
  reserved exposure and full operating cost separate. Overhead includes grading,
  infrastructure and other measured costs in the same currency unit. Use null
  for unavailable usage, charges or overhead. Report known charges and holds
  separately. Unknown billing prevents a clean comparison.
* Keep missing, interrupted, errored and ungraded attempts in the initial
  denominator. No verified success can be inferred for them. An incomplete
  score or cost stays unavailable. A failed but validly graded solution
  remains graded. A technical correction is allowed only for a previously
  ungraded, unchanged submission with the original row digest, new verifier
  proof and additional grading overhead. It affects only the secondary view.
  Preserve separate evidence for any new generation. It cannot replace a row.

```sh
python3 -I -B paired.py audit development.json "$DEVELOPMENT_SHA" \
  objects originals.jsonl "$ORIGINALS_SHA"
# Optional linked grading corrections
python3 -I -B paired.py audit development.json "$DEVELOPMENT_SHA" \
  objects originals.jsonl "$ORIGINALS_SHA" --corrections grading.jsonl "$GRADING_SHA"
```

Exit code 2 means invalid evidence. Code 1 keeps the summaries and signals a
hold for missing grades, an incident, uncertain billing, a limit breach or human
intervention. Code 0 means the supplied records reconciled. It grants no
permission to run, deploy, publish or assert a win.

## Interpreting a result

Choose one primary metric per protocol. Plan for 90% power with a conservative
development estimate of the paired scenario-level standard deviation in millionths
(`sd_ppm`), a two-sided family error rate of 5% and at least 30 distinct clusters.
Use the larger requirement for the efficiency and quality conditions. This normal
approximation is a planning check. For ratios, use the standard deviation of
the paired linearized ratio on the relative scale. For a nonpositive reference
wealth use 20 times the prespecified absolute margin as the scale. Document the
pilot variance, uncertainty, missingness and sensitivity analysis in the policy
record before freezing. No sample size can repair mismatched conditions.

A complete common-tool validation or replication reports paired differences.
The [analysis](reporting.py) resamples whole scenarios 9,999 times using the
protocol digest, keeping all seeds and arms together. It uses two-sided percentile
intervals with Bonferroni adjustment across eligible comparisons, including
the quality checks for efficiency. An undefined denominator in any resample
invalidates that interval. Narrow or degenerate intervals need independent
scrutiny, especially with rare failures.

| Metric | Predeclared diagnostic screen |
| --- | --- |
| Success | At least 5 percentage points higher verified completion at no greater total common-price cost |
| Efficiency | At least 15% lower common-price cost per verified success, no observed quality loss, adjusted quality bound above −2 percentage points |
| Wealth | At least 5% more final wealth for a positive reference, otherwise the frozen absolute margin in minor currency units |
| Official | At least 5 percentage points on a predeclared normalized 0–1 score recorded in millionths, alongside the original official results |

A positive screen also needs a nondegenerate adjusted interval above zero.
The report leaves `public_claim` false. A comparison cannot establish an
overall lead over unsupported systems. Check every eligible comparator, the
predeclared exclusions, adequate independent sample size, safety and the
direction of an independent reproduction before making a claim. An
inconclusive difference does not demonstrate equivalence.
