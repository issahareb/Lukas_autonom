# WildClawBench reproducibility tools

These offline checks answer two questions. Is the local Harbor input tree consistent with a published revision? Did every task yield exactly one score, with a compatible input checksum across runs?

Use a fresh Linux checkout and Python 3.11 or later. Run on the evaluation host, outside the agent's task containers, after the job finishes. The scripts do not contact a provider, run a grader, launch tasks, use credentials or read a database. Do not expose grader files, reference scores or this audit to the evaluated agent.

## Commands

Run these from this directory. Replace the paths with the materialized dataset and a single completed Harbor job folder, each at the level immediately above the individual task or trial directories.

```sh
python3 -B check_snapshot.py
python3 -B check_review.py
python3 -B check_reconcile.py
python3 -B snapshot.py --check /path/to/WildClawBench-Harbor > snapshot.json
python3 -B review.py /path/to/job > review.json
python3 -B review.py /path/to/new-job --against /path/to/job > comparison.json
python3 -B review.py /path/to/new-job --against /path/to/job --guard > guarded.json
```

Each audit emits one report. A nonzero exit indicates that the inputs, scores or comparison require inspection. The output includes only known public task IDs, fingerprints, counts, flags, durations and scores. Keep the reports and the source job private. Never share access tokens, shell history, environment dumps, grades containing free text, or the original agent traces.

## Dataset scope

The [Harbor card](https://huggingface.co/datasets/internlm/WildClawBench-Harbor) refers to upstream task content as of 16 November 2026. The Harbor packaging was also updated on 21 November. A date alone cannot identify the exact checkout. The two snapshots below cover the 60 task directories. Top-level documentation, the container image, network results, reference model prices and any files created by the agent are outside this check.

| Harbor revision | Date | Task files | LFS objects |
|---|---|---:|---:|
| d7a269c737ca8864d85c459d5580374848f9ca0c | 16 Nov 2026 | 3,379 | 182 |
| c880033a1bd4023ffe0175bb2983b46719a7e36b | 21 Nov 2026 | 3,386 | 184 |

On a stable, unmodified copy with materialized Git LFS content the check reads about 15.4 GB. Never point it at a live workspace that another process can modify. A symlink, an LFS pointer, a partial extraction, an automatic end-of-line conversion, an extra file within a task, or different content can all prevent verification. A successful result requires the same single pinned revision across all tasks. A mismatch alone cannot determine the cause. A snapshot taken after the run cannot prove which copy the run actually used.

To regenerate the index, obtain both public metadata responses from the Hugging Face API using the endpoint `/api/datasets/internlm/WildClawBench-Harbor/revision/<full-revision>?blobs=true` on huggingface.co. Keep the original responses private if the API returns additional account information.

```sh
python3 -B snapshot.py --metadata old.json new.json > regenerated.json
cmp pins.json regenerated.json
```

Normal file identity uses the Git blob digest for compatibility. LFS content uses SHA-256. The final task digest is SHA-256 of the ordered file paths, sizes and identities. This verifies consistency with published metadata. Publisher trust, file permissions and runtime integrity require separate controls.

## Results and interpretation

The reader targets [Harbor v0.28.0](https://github.com/harbor-framework/harbor/blob/v0.28.0/src/harbor/models/trial/paths.py). Each trial has `result.json`, `verifier/reward.json` and optionally `agent/trajectory.json`. Only finite `overall_score` values from 0 to 1 are counted. Per-task timeouts retain their official score. Never replace a zero, average sub-scores yourself or select a best repeat. Duplicates, incomplete suites, inconsistent rewards and unknown directories invalidate the overall calculation. Compare each repetition separately.

A pair needs the same Harbor task checksum on both sides. This is distinct from the public metadata-based fingerprint. Review model ID, agent revision, service region, inference settings, tool permissions, judge version, search and visual services, credentials policy, image digest, time limits, concurrency, caching and task order independently before drawing conclusions. The summary flags every decrease, including safety regressions. It does not grant a release.

With `--guard`, exit 3 requests a review for any lower task score, new exception, timeout, fixture signal or media error. An improving mean can still trigger review. Exit 1 indicates invalid or unpaired results. The report distinguishes newly lost full scores and new zeroes. A clean comparison cannot establish safety, equal conditions or general non-regression. Missing traces restrict the available diagnostics. Repetition with a fixed protocol helps distinguish genuine changes from noise.

For cost reconciliation, `usage` follows the single-step and multi-step fields in [Harbor trial results](https://github.com/harbor-framework/harbor/blob/v0.28.0/src/harbor/models/trial/result.py). Cache tokens are included in input tokens. For each field, only complete per-task reporting produces a suite total. A missing field on one step leaves that task unpriced. Check reported figures against provider receipts. Ratings, image services and compute may be billed separately.

The trace reader recognizes OpenClaw JSON, JSONL and a subset of ATIF. It counts recognized tool calls, results, image parts in tool outputs and the last relevant event. It cannot infer successful completion from text. Missing media-error markers do not rule out rejected requests, especially when the failure was only logged in a proxy. Check sanitized provider status codes with task-specific request IDs. A fixture signal reports the verifier's missing-secret marker. It cannot tell whether a file was initially absent, edited during the task, or evaluated from a different working directory.

## Before another paid run

1. Preserve the original logs, official scores and exact task checksums. Record the Harbor and image versions, agent commit and effective model profile for each role.
2. Use fresh, isolated, disposable tasks with no production identity, host filesystem access, Docker socket, reusable secrets or warm memory. Keep privileged host tools out of the task toolset. A generic shell in a benchmark container is not a read-only tool. Obtain any model, search or judge access through scoped isolated services with operator-enforced limits.
3. Test one synthetic user image and a tool image offline. A text-only model must explicitly report missing visual evidence. Its optional aliases are exact comma-separated provider and model IDs in `LUKAS_TEXT_ONLY_MODELS`. A separate visual service changes the configuration and must be disclosed in its own arm. The same applies to search.
4. For discovery runs, include both failures and previously successful controls from text, visual and safety tasks. Freeze that choice in advance. Review the last event, output artifacts and warning behavior. Stop on unsafe actions, missing receipts or unexpected provider changes.
5. Freeze the remediation before the complete paired run. Preserve all repetitions and compare each of the 60 tasks. Measure token charges on the same basis, plus judge, search, image services and compute separately. A cheaper method needs equivalent results and the same safety guarantees.

## Reconciling GLM-5 costs

Use two independent, private, static, normalized CSV exports for the same model, service tier and completed job. Supply a separately known count for the whole job. Do not export raw prompts, headers, API keys, responses or database connection information. No network, provider or database access is used by the script.

Each row represents a single service attempt. Both files must have exactly this header.

```csv
receipt_sha256,input_tokens,cache_tokens,output_tokens,usd
```

* Use the same SHA-256 digest of the shared service response ID in both exports. Only hash identifiers that are known to represent the same event. An internal row ID or a nearby timestamp is insufficient. Leave missing IDs empty. Do not deduplicate or match by time. The local call ledger may have the response ID in `lukas_verbrauch_aufrufe.nachweis` under `responseId`. Confirm how the proxy records the same event.
* Use total input including cache. Cache hits are a subset. Confirm counter definitions for both sources before conversion. Use nonnegative whole tokens and unrounded USD with a decimal point. A blank is unknown. Zero requires positive evidence. Never copy estimated charges into the reported USD column. Keep both files private, outside the job directories.
* Use the separate call count from the run report in place of N below. The report shows counts, token and cost totals by partition, with no receipt identifiers. A duplicated digest excludes every occurrence on both sides from the matched set. Empty IDs, duplicates, unmatched rows and matched rows are disjoint. Totals across all rows are raw sums that can include duplicates. Per-pair discrepancies are counted even when the net difference cancels. For a field with missing data, its total is null.

```sh
python3 -B reconcile.py local.csv proxy.csv --expected-count N > receipts.json
```

The reference column applies the first run's **uncached** prices of USD 1.20 per million input and 3.84 per million output tokens. It is a sensitivity calculation only. The comparison does not set prices, reconstruct network requests, infer an invoice or include search and judging. Exit 3 requests manual review if any pair is missing, uncertain, different or the expected count is not met. Exit 2 means invalid input. Even a complete match cannot rule out a shared logging error.
