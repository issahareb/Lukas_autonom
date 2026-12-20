# Independent review record

Blank template · [Scope and protocol](README.md#independent-run)

Delete unused sections. Mark missing evidence explicitly. Keep credentials,
private transcripts, customer data and unrestricted logs out of the public copy.

## Before execution

- Reviewer, affiliation, funding and relationship to the project
- Public record of the plan with date, revision and any amendments
- Scope (arithmetic review, patch regrade, Python pilot or full replication)
- Source, adapter and upstream commit IDs, local changes and package locks
- Evaluator version, image digests, host resources, network rules and access to dependencies
- Split names, task counts, ordered task-list hashes and run IDs
- Model, provider, effort, prompt, tool permissions and isolation between attempts
- Per-task limits, parallelism, stopping rule, authorized spending and storage limits
- Primary metric, denominator, handling of missing results, retries and exclusions

## Observed results

Copy this table for each pass. For a full replicate include both split IDs.
Retain the first verdicts even when an evaluation is repeated.

| Field | Observation |
|---|---|
| Run and split IDs | |
| Tasks assigned | |
| Tasks attempted | |
| Original passes | |
| Missing reports | |
| Complete or interrupted | |

For each run include fresh and cached input tokens, output tokens, cost of
retained and discarded attempts, billing source, reference-price calculation,
infrastructure spend and elapsed time. Mark unknown costs explicitly.

## Supporting evidence

- Public manifest location and digest, time range and reviewer contact
- Per-task ID, original verdict, missing-report reason, patch and report hashes
- Evidence of the actual requested model and effort, deviations and interruptions
- Separate log for every retry or regrade with the original ID and reason
- Access procedure for restricted records, redactions and evidence lost
- Arithmetic checks, failed checks and who could inspect the original artifacts

## Conclusion

State exactly what you independently ran or inspected. Report the per-pass
rates and, when all required passes are comparable, their mean and range.
List any discrepancy with the project report and what remains uncertain.
The reviewer decides what conclusions the evidence supports.
